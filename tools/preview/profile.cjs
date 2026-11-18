// Development tool, not loaded by the game. Measures the arena from every
// named viewpoint, under both lighting presets, with the glow on and off.
//
//   python3 -m http.server 8765 --bind 127.0.0.1      (from the repo root)
//   node tools/preview/profile.cjs <out-dir> [quality] [width] [height]
//
// Needs Playwright with a Chromium browser. Writes <out-dir>/profile.json and
// one screenshot per view and preset to <out-dir>/. Set PORT to profile a
// copy served on another port, for before-and-after comparisons, and GPU=1
// to draw with the graphics chip instead of in software.
//
// Per row: draw calls and triangles, the frame time with the shadow map drawn
// every frame (a fight, with fighters moving) and with it reused (the tour,
// menu and walkout before the fighters load), and the time of the first frame
// after the change (shader compiles show up there). Times are only comparable
// between runs on the same machine; under software rendering they mostly
// measure geometry, not a real graphics chip.
//
// The page's internals are reached by appending one line to src/main.js as it
// is served; nothing in the repo is changed.

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const [outDir, quality = 'high', width = '960', height = '540'] = process.argv.slice(2);
if (!outDir) {
  console.error('usage: node tools/preview/profile.cjs <out-dir> [quality] [width] [height]');
  process.exit(2);
}
const BASE = `http://127.0.0.1:${process.env.PORT || 8765}/`;
const HOOK = '\nwindow.__profile = { renderer, scene, camera, arena, lighting, postFx, cameraRig };\n';
const VIEWS = ['cageside', 'frontrow', 'lower', 'upper', 'overview', 'walkout'];
const LIGHTS = ['house', 'fight'];
const GLOW = ['on', 'off'];

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  // GPU=1 uses the machine's graphics chip, in a visible window; otherwise
  // the browser draws in software, which works anywhere but slowly.
  const browser = await chromium.launch(process.env.GPU
    ? { headless: false, args: ['--ignore-gpu-blocklist'] }
    : { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: Number(width), height: Number(height) }, deviceScaleFactor: 1 });
  await page.route('**/src/main.js', async (route) => {
    const response = await route.fetch();
    route.fulfill({ response, body: (await response.text()) + HOOK, headers: { ...response.headers(), 'content-type': 'text/javascript' } });
  });
  const problems = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`[${m.type()}] ${m.text().slice(0, 300)}`);
  });
  page.on('pageerror', (e) => problems.push(`[pageerror] ${String(e).slice(0, 400)}`));
  page.on('requestfailed', (r) => problems.push(`[failed] ${r.url()}`));
  page.on('request', (r) => { if (!r.url().startsWith(BASE)) problems.push(`[external] ${r.url()}`); });
  await page.addInitScript(() => {
    window.__longTasks = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__longTasks.push([Math.round(e.startTime), Math.round(e.duration)]);
    }).observe({ type: 'longtask', buffered: true });
  });

  const start = Date.now();
  await page.goto(`${BASE}?screen=tour&view=overview&quality=${quality}`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 900000 });
  const firstFrameMs = Date.now() - start;
  await page.waitForFunction(() => document.documentElement.dataset.people === 'ready', null, { timeout: 900000 });
  const peopleMs = Date.now() - start;
  const load = await page.evaluate(() => {
    const { renderer } = window.__profile;
    const gl = renderer.getContext();
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      graphics: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : '',
      pixelRatio: renderer.getPixelRatio(),
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      programs: renderer.info.programs.length,
      longTasks: window.__longTasks,
    };
  });
  const result = { quality, viewport: `${width}x${height}`, load: { firstFrameMs, peopleMs, ...load }, rows: [] };

  for (const light of LIGHTS) {
    for (const glow of GLOW) {
      for (const view of VIEWS) {
        const row = await page.evaluate(({ light, glow, view }) => {
          const { renderer, camera, arena, lighting, postFx, cameraRig } = window.__profile;
          const gl = renderer.getContext();
          const pixel = new Uint8Array(4);
          const finish = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          renderer.setAnimationLoop(null);
          if (lighting.preset !== light) {
            lighting.setPreset(light);
            arena.refreshBackdrop();
          }
          postFx.enabled = glow === 'on';
          cameraRig.setView(view);
          cameraRig.update();
          camera.updateMatrixWorld();
          postFx.setCamera(camera);
          arena.update(10, camera);
          const frame = (shadows) => {
            renderer.shadowMap.autoUpdate = shadows;
            renderer.shadowMap.needsUpdate = false;
            renderer.info.autoReset = false;
            renderer.info.reset();
            const t = performance.now();
            postFx.render();
            finish();
            const ms = performance.now() - t;
            const { calls, triangles } = renderer.info.render;
            renderer.info.autoReset = true;
            return { ms, calls, triangles };
          };
          const first = frame(true);
          frame(true);
          const median = (list) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)];
          const moving = [frame(true), frame(true), frame(true)];
          const still = [frame(false), frame(false), frame(false)];
          renderer.shadowMap.autoUpdate = false;
          return {
            light, glow, view,
            calls: moving[0].calls, triangles: moving[0].triangles,
            callsStill: still[0].calls, trianglesStill: still[0].triangles,
            msShadowsEveryFrame: Math.round(median(moving.map((f) => f.ms))),
            msShadowsReused: Math.round(median(still.map((f) => f.ms))),
            msFirstFrame: Math.round(first.ms),
          };
        }, { light, glow, view });
        result.rows.push(row);
        console.log(JSON.stringify(row));
        if (glow === 'on') await page.screenshot({ path: path.join(outDir, `${view}-${light}.png`) });
      }
    }
  }
  result.problems = problems;
  fs.writeFileSync(path.join(outDir, 'profile.json'), JSON.stringify(result, null, 1));
  console.log(`saved ${outDir}/profile.json, problems: ${problems.length}`);
  for (const problem of problems) console.log(problem);
  await browser.close();
  process.exit(problems.length ? 1 : 0);
})();
