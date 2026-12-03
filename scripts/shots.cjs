const { chromium, devices } = require('playwright');
const OUT = process.argv[2] || '/tmp/claude-0/shots';
const URL = process.argv[3] || 'http://localhost:4173/';
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const [name, ctxOpts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['phone', devices['iPhone 13']]]) {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    const errs = [];
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
    page.on('pageerror', e => errs.push('pageerror: ' + e.message));
    const t0 = Date.now();
    await page.goto(URL);
    await page.waitForSelector('.loading', { state: 'detached', timeout: 90000 });
    console.log(name, 'ready in', Date.now() - t0, 'ms');
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${OUT}/${name}-1-home.png` });
    await page.fill('.search input', 'boots');
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/${name}-2-search.png` });
    await page.click('.results .row');
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `${OUT}/${name}-3-found.png` });
    await page.fill('.search input', 'tent → attic drawers 2');
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/${name}-4-add-preview.png` });
    await page.press('.search input', 'Enter');
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `${OUT}/${name}-5-added.png` });
    await page.fill('.search input', 'scarf → upstairs wardrobe');
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/${name}-6-unknown-spot.png` });
    console.log(name, errs.length ? errs.join('\n') : 'no console errors');
    await ctx.close();
  }
  await browser.close();
})();
