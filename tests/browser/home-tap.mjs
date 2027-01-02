// Tapping the charts on Home. Made-up shops and amounts only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, openApp, launch } from './harness.mjs';

let browser, site; before(async () => { site = await serve(); browser = await launch(); }); after(async () => { await browser.close(); site.close(); });
const entry = (mk, d, name, amount, category, more) => ({ id: `${mk}-${d}-${name}`, name, amount, category, type: 'One-off', date: `${mk}-${String(d).padStart(2, '0')}T06:30:00.000Z`, ...more });
const month = (mk, n, each) => ({ income: [{ id: 'i' + mk, type: 'Salary', name: 'Salary', amount: 200000, date: `${mk}-01T06:30:00.000Z` }],
  expenses: [...Array.from({ length: n }, (_, i) => entry(mk, i + 1, i % 3 ? 'Acme Cabs' : '<b>Bad</b> Cafe', each, i % 3 ? 'Transport' : "Food & 'Drink'", i === 0 ? { note: '<img src=x onerror=window.__bad=1>' } : {})),
    entry(mk, 5, 'Acme Fridge', 90000, 'Shopping'), entry(mk, 6, 'Acme Rent', 40000, 'Rent', { type: 'Recurring' }), entry(mk, 7, 'Pot', 10000, 'Savings')] });
const made = () => ({ months: { '2026-11': month('2026-11', 30, 1000), '2026-12': month('2026-12', 30, 2000), '2027-01': { income: [], expenses: [entry('2027-01', 1, 'Acme Cabs', 700, 'Transport')] } },
  categories: ["Food & 'Drink'", 'Transport', 'Shopping', 'Rent', 'Savings', 'Other'], liquids: [{ id: 'c', name: 'Main', amount: 100000, cur: 'LKR' }], quickAcct: 'c' });
const open = async (back = 0, ledger = made()) => { const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', timezoneId: 'Asia/Colombo', serviceWorkers: 'block' });
  await context.clock.install({ time: new Date('2027-01-02T10:00:00+05:30') }); const p = await openApp(browser, site.url, { context, ledger });
  p.sheet = () => p.locator('#peek').innerText(); p.big = async () => num(await p.locator('#peek .sh-amt').innerText());
  p.rows = async (n = 0) => (await p.locator('#peek .sh-list').nth(n).locator('.sh-row b').allInnerTexts()).map(num);
  await p.evaluate(n => { viewIndex = n; render(); }, back); return p; };
const num = t => Number(t.replace(/[^\d.−-]/g, '').replace('−', '-')), sum = a => a.reduce((x, y) => x + y, 0);

test('every step adds up to the number you tapped: month, tag, shop, payment', async () => {
  const p = await open(-1); await p.locator('#chartView .tl-head[aria-label^="December"]').tap();
  assert.equal(await p.big(), 190000, 'the month: 30 x 2,000 + 90,000 + 40,000, savings left out'); assert.equal(sum(await p.rows()), 190000);
  await p.locator('#peek .sh-row', { hasText: 'Transport' }).tap(); assert.equal(await p.big(), 40000); assert.equal(sum(await p.rows()), 40000);
  assert.match(await p.sheet(), /November: 20 for[\s\S]*20,000/);
  await p.locator('#peek .sh-row', { hasText: 'Acme Cabs' }).tap(); assert.equal(await p.big(), 40000); assert.equal((await p.rows()).length, 20);
  await p.locator('#peek .sh-row').first().tap(); assert.equal(await p.big(), 2000); assert.match(await p.sheet(), /One of 20/);
  for (const big of [40000, 40000, 190000]) { await p.click('#peek >> text=‹ Back'); assert.equal(await p.big(), big); }
  await p.keyboard.press('Escape'); assert.equal(await p.locator('#peek[open]').count(), 0); assert.deepEqual(p.errors, []);
});
test('pie slices, the legend, the small cards, the month slide and insights all open something', async () => {
  const p = await open(-1); await p.click('#tabPie');
  for (const s of await p.locator('#chartView g[role=button]').all()) { const l = await s.getAttribute('aria-label'); await s.press('Enter'); assert.ok(l.startsWith(await p.locator('#peek h2').innerText())); await p.keyboard.press('Escape'); }
  await p.locator('.legend-item', { hasText: 'Food' }).tap(); assert.equal(await p.big(), 20000); await p.keyboard.press('Escape');
  await p.locator('.mini', { hasText: 'Spent' }).tap(); assert.equal(await p.big(), 190000); await p.keyboard.press('Escape');
  await p.locator('.mini', { hasText: 'Income' }).tap(); assert.equal(await p.big(), 200000); await p.keyboard.press('Escape');
  await p.click('#dot1'); await p.locator('button.hb-cat-row').first().tap(); assert.equal(await p.big(), 90000); await p.keyboard.press('Escape');
  await p.locator('.ins-split-txt button').first().tap(); assert.equal(await p.big(), 40000); assert.equal(sum(await p.rows()), 40000); await p.keyboard.press('Escape');
  await p.locator('.ins-split-txt button').last().tap(); assert.equal(await p.big(), 150000); assert.equal(sum(await p.rows()), 150000);
  await p.locator('#peek .sh-row', { hasText: 'Acme Cabs' }).tap(); assert.equal(await p.big(), 40000); await p.keyboard.press('Escape');
  const n = await p.locator('.ins button.pk').count(); assert.ok(n >= 2); for (let i = 0; i < n; i++) { await p.locator('.ins button.pk').nth(i).tap(); assert.ok(await p.locator('#peek[open]').count()); await p.keyboard.press('Escape'); }
  assert.deepEqual(p.errors, []);
});
test('a shop name, tag or note can never run code', async () => {
  const p = await open(-1); await p.click('#tabPie'); await p.locator('.legend-item', { hasText: 'Food' }).tap(); assert.match(await p.locator('#peek h2').innerText(), /^Food & 'Drink'$/);
  await p.locator('#peek .sh-row').first().tap(); assert.match(await p.sheet(), /<b>Bad<\/b> Cafe[\s\S]*onerror/); assert.equal(await p.locator('#peek img').count(), 0); assert.equal(await p.evaluate(() => window.__bad), undefined);
});
test('hidden figures stay blurred in the panel', async () => {
  const p = await open(-1); await p.evaluate(() => togglePrivacy()); await p.locator('#chartView .tl-head[aria-label^="December"]').tap(); await p.locator('#peek .sh-row', { hasText: 'Transport' }).tap();
  for (const s of ['.sh-amt', '.sh-row b', '.m']) assert.match(await p.locator('#peek ' + s).first().evaluate(el => getComputedStyle(el).filter), /blur/, s);
});
test('looking changes nothing, Edit opens the right entry and Open goes to that month', async () => {
  const p = await open(), was = await p.evaluate(() => JSON.stringify(state.months)); await p.locator('#chartView .tl-head[aria-label^="December"]').tap();
  await p.locator('#peek .sh-row', { hasText: 'Shopping' }).tap(); await p.locator('#peek .sh-row').first().tap(); assert.equal(await p.evaluate(() => JSON.stringify(state.months)), was);
  await p.click('#peek >> text=Edit or add a note'); assert.equal(await p.locator('#edName').inputValue(), 'Acme Fridge'); assert.equal(await p.evaluate(() => viewKey()), '2026-12');
  await p.evaluate(() => { closeEdit(); viewIndex = 0; render(); showPage('home'); }); await p.locator('#chartView .tl-head[aria-label^="November"]').tap(); await p.click('#peek >> text=Open November');
  assert.equal(await p.evaluate(() => viewKey()), '2026-11'); assert.equal(await p.locator('#peek[open]').count(), 0);
  await p.locator('.mini', { hasText: 'Income' }).tap(); await p.locator('#peek .sh-row').first().tap(); await p.click('#peek >> text=Edit or add a note'); assert.equal(await p.locator('#edName').inputValue(), 'Salary');
});
test('a new month is not compared, and an empty app does not break', async () => {
  const p = await open(); await p.click('#tabPie'); await p.locator('.legend-item').first().tap(); assert.equal(await p.big(), 700); assert.doesNotMatch(await p.sheet(), /\bbefore\b|None in/);
  const e = await open(0, { months: {}, categories: ['Food'], liquids: [], quickAcct: '' }); await e.locator('.mini', { hasText: 'Spent' }).tap(); assert.match(await e.sheet(), /Nothing spent yet/); await e.keyboard.press('Escape');
  await e.locator('.mini', { hasText: 'Income' }).tap(); assert.match(await e.sheet(), /Nothing logged yet/); assert.deepEqual([...p.errors, ...e.errors], []);
});
test('a tap on the dark part closes it, and a slide out of view cannot be reached', async () => {
  const p = await open(-1); await p.locator('.mini', { hasText: 'Spent' }).tap(); await p.touchscreen.tap(200, 60); assert.equal(await p.locator('#peek[open]').count(), 0);
  assert.deepEqual(await p.evaluate(() => [...document.getElementById('heroTrack').children].map(x => x.inert)), [false, true, true]);
});
test('closing and tapping again at once does not leave an empty panel', async () => {
  const p = await open(-1); await p.evaluate(() => { peek('month', '2026-12'); pkShut(); peek('income', '2026-12'); }); await p.waitForTimeout(100);
  assert.equal(await p.big(), 200000); assert.equal(await p.evaluate(() => pkTrail.length), 1);
});
