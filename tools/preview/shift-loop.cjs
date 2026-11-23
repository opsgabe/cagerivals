// Development tool, not loaded by the game. Runs the real Gym through a loop of its tabs (Gym, Customize, Shop, Social, Gym, ...)
// under a layout-shift observer that started at the first paint, and prints every shift the page had that no click caused, with the
// boxes that moved, and the layout positions the invite tag stood at. Nothing the page lays over the picture may move its box when the camera moves between poses (docs/UI-GYM-HUB.md
// 9.1 rule 5, 7.2, 9.12): the party's tags are moved by a transform only. The exit status is 1 when any shift is above the limit.
//
//   python3 -m http.server 8765 --bind 127.0.0.1      (from the repo root)
//   node tools/preview/shift-loop.cjs <port> <width> <height> <quality: high|medium|lite> [loops=2] [limit=0.0005]
//
// A shift happens only if the camera's move toggles a class of the party's tag at the moment (the toggles depend on the frame times,
// which a slow machine changes), so the check also samples the one thing that must never change: the layout position of the invite
// tag (offsetTop and offsetLeft, which a transform does not move) on every frame and on every class change of the root. More than one
// position while it is drawn is a failure whether or not a shift was seen.
//
// Needs Playwright with a Chromium browser. Each tab change waits until the camera has stopped moving (its distance, which the drift
// does not change, is steady), so it does not depend on the frame rate; on software rendering one loop takes several minutes.

const { chromium } = require('playwright');

const [port, width, height, quality, loopsArg = '2', limitArg = '0.0005'] = process.argv.slice(2);
if (!port || !width || !height || !quality) {
  console.error('usage: node tools/preview/shift-loop.cjs <port> <width> <height> <high|medium|lite> [loops] [limit]');
  process.exit(2);
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await (await browser.newContext({ viewport: { width: Number(width), height: Number(height) }, deviceScaleFactor: 1 })).newPage();
  page.setDefaultTimeout(600000);
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => problems.push(String(e).slice(0, 300)));
  await page.addInitScript(() => {
    window.__shifts = [];
    window.__anchors = {};
    const sample = () => {
      const tag = document.querySelector('.cr-party-gym .cr-party-slot2');
      if (tag && tag.offsetParent !== null) window.__anchors[`${tag.offsetTop},${tag.offsetLeft}`] = (window.__anchors[`${tag.offsetTop},${tag.offsetLeft}`] || 0) + 1;
    };
    const watch = () => {
      const root = document.querySelector('.cr-gym');
      if (!root) { requestAnimationFrame(watch); return; }
      new MutationObserver(sample).observe(root, { attributes: true, attributeFilter: ['class'] });
      const tick = () => { sample(); requestAnimationFrame(tick); };
      tick();
    };
    watch();
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          window.__shifts.push({
            value: entry.value,
            input: entry.hadRecentInput,
            at: Math.round(entry.startTime),
            sources: (entry.sources || []).map((s) => ({
              node: s.node ? (s.node.className || s.node.id || s.node.nodeName) : '?',
              from: [s.previousRect.x, s.previousRect.y, s.previousRect.width, s.previousRect.height].map(Math.round),
              to: [s.currentRect.x, s.currentRect.y, s.currentRect.width, s.currentRect.height].map(Math.round),
            })),
          });
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch (e) { /* no observer in this browser */ }
  });

  await page.goto(`http://127.0.0.1:${port}/?screen=gym&quality=${quality}`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true');
  await page.waitForFunction(() => document.documentElement.dataset.people === 'ready');
  await page.waitForFunction(() => document.querySelector('.cr-gym-veil') && !document.querySelector('.cr-gym-veil.is-on'));

  const distance = () => page.evaluate(() => { const c = window.cageRivalsShell.gymLook().camera; return Math.hypot(c[0], c[2]); });
  async function settle() {
    let before = -1;
    for (let i = 0; i < 80; i += 1) {
      await page.waitForTimeout(2500);
      const now = await distance();
      if (Math.abs(now - before) < 0.005) break;
      before = now;
    }
    await page.waitForTimeout(1500);
  }

  await settle(); // first paint to rest
  const tabs = await page.evaluate(() => [...document.querySelectorAll('.cr-gym-tab')].map((tab) => tab.dataset.tab));
  const order = [];
  for (let loop = 0; loop < Number(loopsArg); loop += 1) for (const id of [...tabs.filter((tab) => tab !== 'gym'), 'gym']) order.push(id);
  const steps = [];
  for (const id of order) {
    const mark = await page.evaluate(() => window.__shifts.length);
    await page.click(`.cr-gym-tab[data-tab="${id}"]`);
    await settle();
    const fresh = await page.evaluate((from) => window.__shifts.slice(from), mark);
    steps.push({ to: id, shifts: fresh.filter((s) => !s.input).map((s) => ({ value: s.value, sources: s.sources })) });
  }

  const anchors = await page.evaluate(() => window.__anchors);
  const all = await page.evaluate(() => window.__shifts);
  const counted = all.filter((s) => !s.input);
  const total = counted.reduce((sum, s) => sum + s.value, 0);
  const worst = counted.reduce((max, s) => Math.max(max, s.value), 0);
  console.log(JSON.stringify({
    size: `${width}x${height}`, quality, transitions: steps.length, shifts: counted.length, total: Math.round(total * 1e6) / 1e6, worst, anchors, steps, problems,
  }));
  await browser.close();
  process.exit(worst > Number(limitArg) || Object.keys(anchors).length > 1 || problems.length ? 1 : 0);
})();
