// Development tool, not loaded by the game. Takes a screenshot of a page
// served from the repo root and reports console problems.
//
//   python3 -m http.server 8765 --bind 127.0.0.1      (from the repo root)
//   node tools/preview/shoot.cjs "<url>" <out.png> [width] [height]
//
// Needs Playwright with a Chromium browser. It waits for the page to mark
// itself ready, and for people to load on the main game page.

const { chromium } = require('playwright');

const [url, out, width = '1280', height = '720'] = process.argv.slice(2);
if (!url || !out) {
  console.error('usage: node tools/preview/shoot.cjs "<url>" <out.png> [width] [height]');
  process.exit(2);
}

(async () => {
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({
    viewport: { width: Number(width), height: Number(height) },
    deviceScaleFactor: 1,
  });
  const origin = new URL(url).origin;
  let problems = 0;
  page.on('console', (m) => {
    const text = m.text();
    if (text.startsWith('[arena]') || text.startsWith('[preview]') || text.startsWith('[gym]')) console.log(text);
    else if (m.type() === 'error' || m.type() === 'warning') {
      problems++;
      console.log(`[${m.type()}] ${text.slice(0, 400)}`);
    }
  });
  page.on('pageerror', (e) => { problems++; console.log(`[pageerror] ${String(e).slice(0, 600)}`); });
  page.on('requestfailed', (r) => { problems++; console.log(`[failed] ${r.url()}`); });
  page.on('response', (r) => { if (r.status() >= 400) { problems++; console.log(`[${r.status()}] ${r.url()}`); } });
  page.on('request', (r) => { if (!r.url().startsWith(origin)) { problems++; console.log(`[external] ${r.url()}`); } });

  await page.goto(url);
  try {
    await page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 300000 });
    if (!url.includes('/tools/preview/')) {
      await page.waitForFunction(() => document.documentElement.dataset.people === 'ready', null, { timeout: 300000 });
      // On the gym, the 3D scene fades in behind a veil once the fighter is loaded; wait for it to lift.
      if (await page.evaluate(() => Boolean(document.querySelector('.cr-gym:not([hidden])')))) {
        await page.waitForFunction(() => document.querySelector('.cr-gym-veil') && !document.querySelector('.cr-gym-veil.is-on'), null, { timeout: 300000 });
      }
      await page.waitForTimeout(1500);
    }
    await page.waitForTimeout(500);
    await page.screenshot({ path: out, timeout: 300000 });
    console.log(`saved ${out} (${width}x${height}), problems: ${problems}`);
  } catch (e) {
    problems++;
    console.log(`[timeout] ${String(e).split('\n')[0]}`);
  }
  await browser.close();
  process.exit(problems ? 1 : 0);
})();
