/* global window document */
// Dialog sizes in real headless Chrome (jsdom has no layout): every Preferences tab and every Worlds view
// (each world, a new world, nothing selected) must leave the dialog's bounding box exactly where it was,
// and a small window must clamp the dialog to 90% of it.
//   node scripts/dialog-size-check.mjs [baseUrl]   baseUrl serves the app with the mock engine and the debug
//                                                  hook (npm run dev). Chrome: CHROME_PATH.
import puppeteer from 'puppeteer-core';

const base = process.argv[2] || 'http://localhost:5173/';
const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await puppeteer.launch({ executablePath: chrome, headless: 'new' });
const page = await browser.newPage();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok, what, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + extra}`);
};
const box = () =>
  page.evaluate(() => {
    const r = document.querySelector('.dialog')?.getBoundingClientRect();
    return r ? [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(',') : 'none';
  });
const ui = (fn, arg) => page.evaluate(fn, arg);

async function run(w, h) {
  await page.setViewport({ width: w, height: h });
  await page.goto(`${base}${base.includes('?') ? '&' : '?'}mock=1`);
  await page.waitForFunction(() => window.__squat && window.__squat.ui.getState().engine);
  await sleep(800);
  await ui(() => {
    // no remembered sizes: the dialogs' own
    const s = window.__squat.settings.getState();
    s.set({ ...s.settings, dialogSizes: {} });
    window.__squat.ui.getState().openDialog(null);
  });

  // Preferences: every tab
  await ui(() => window.__squat.ui.getState().openPrefs('general'));
  await sleep(300);
  const tabs = await page.$$eval('.prefs-side [role="tab"]', (b) => b.map((x) => x.id));
  const first = await box();
  const odd = [];
  for (const id of tabs) {
    await page.click(`#${id}`);
    await sleep(60);
    const b = await box();
    if (b !== first) odd.push(`${id}: ${b}`);
  }
  check(tabs.length > 5 && odd.length === 0, `${w}x${h} Preferences keeps ${first} over ${tabs.length} tabs`, odd.join('; '));
  const [, , pw, ph] = first.split(',').map(Number);
  check(pw <= w * 0.9 + 0.5 && ph <= h * 0.9 + 0.5, `${w}x${h} Preferences fits 90% of the window`, first);

  // Worlds: nothing selected, each world, a new one
  await ui(() => window.__squat.ui.getState().openDialog('worlds'));
  await sleep(300);
  const wfirst = await box();
  const wodd = [];
  const worlds = await page.$$('.worldlist li button');
  for (let i = 0; i < worlds.length; i++) {
    const bs = await page.$$('.worldlist li button');
    await bs[i].click();
    await sleep(60);
    const b = await box();
    if (b !== wfirst) wodd.push(`world ${i}: ${b}`);
  }
  const add = await page.$$('xpath/.//button[contains(., "Add world")]');
  if (add[0]) {
    await add[0].click();
    await sleep(60);
    const b = await box();
    if (b !== wfirst) wodd.push(`add: ${b}`);
  }
  check(wodd.length === 0, `${w}x${h} Worlds keeps ${wfirst} over ${worlds.length} worlds and a new one`, wodd.join('; '));

  // About and Libraries open at their own size, not their content's
  for (const d of ['about', 'libraries']) {
    await ui((x) => window.__squat.ui.getState().openDialog(x), d);
    await sleep(200);
    const [, , bw, bh] = (await box()).split(',').map(Number);
    const want = d === 'about' ? [520, 460] : [640, 560];
    check(
      Math.abs(bw - Math.min(want[0], w * 0.9)) < 2 && Math.abs(bh - Math.min(want[1], h * 0.9)) < 2,
      `${w}x${h} ${d} is ${want.join('x')} (clamped)`,
      `${bw}x${bh}`,
    );
  }
  await ui(() => window.__squat.ui.getState().openDialog(null));
}

await run(1400, 900);
await run(800, 560);
await browser.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
