// Flies to every spot and saves one picture each, plus a contact sheet.
const { chromium, devices } = require('playwright');
const OUT = process.argv[2] || '/tmp/claude-0/tour';
const phone = process.argv[3] === 'phone';
(async () => {
  require('fs').mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await b.newContext(phone ? devices['iPhone 13'] : { viewport: { width: 1200, height: 760 } });
  const p = await ctx.newPage();
  await p.goto('http://localhost:4173/?debug');
  await p.waitForSelector('.loading', { state: 'detached', timeout: 90000 });
  const ids = await p.evaluate(() => [...window.house.spots.keys()]);
  for (const id of ids) {
    await p.evaluate(i => window.house.focusSpot(i, true), id);
    await p.waitForTimeout(1500);
    await p.screenshot({ path: `${OUT}/${id}.png` });
  }
  await b.close();
  console.log(ids.join(' '));
})();
