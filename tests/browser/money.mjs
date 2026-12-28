// Fixed-cost tick, missing rates and time zones, in the real page. Made-up data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openApp, fakeCloud } from './harness.mjs';

let site, browser;
before(async () => { site = await serve(); browser = await launch(); });
after(async () => { await browser?.close(); site?.close(); });
const main = { id: 'a', name: 'Main', amount: 100000, cur: 'LKR' };
const key = i => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + i); return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' }).slice(0, 7); };
const rent = { id: 'r', name: 'Test Landlord', amount: 40000, category: 'Rent', type: 'One-off', date: key(-1) + '-15T06:30:00.000Z' };

test('ticking a fixed cost clears it, survives a reload and reaches the account', async () => {
  const cloud = fakeCloud(), p = await openApp(browser, site.url, { cloud, ledger: { months: { [key(-1)]: { expenses: [rent] } }, liquids: [main] } });
  const read = () => p.evaluate(() => ({ sum: document.getElementById('fixedSummary').textContent, big: document.getElementById('leftBig').textContent, spent: document.getElementById('cashMini').textContent }));
  await p.locator('#tab-money').click();
  const was = await read(); assert.match(was.sum, /LKR 40,000 still to come/);
  const tick = p.locator('.fx-tick'); assert.equal(await tick.getAttribute('aria-pressed'), 'false'); await tick.click(); await p.getByRole('button', { name: 'Yes, just tick it' }).click();
  const now = await read(); assert.match(now.sum, /LKR 0 still to come/); assert.deepEqual([now.big, now.spent], [was.big, was.spent]);
  await p.waitForTimeout(3000); assert.deepEqual(Object.values(cloud.tables.ledgers[0].data.paidTicks), [['test landlord']]);
  await p.reload(); await p.waitForTimeout(400); assert.equal(await p.locator('.fx-tick').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(p.errors, []);
});
test('an account with no rate is left out of the total, and the page says so', async () => {
  const p = await openApp(browser, site.url, { ledger: { months: {}, currencies: ['LKR', 'CHF'], viewCur: 'CHF', baselineCur: 'CHF', incomeBaseline: 5000, liquids: [{ id: 'c', name: 'Swiss', amount: 100, cur: 'CHF' }, main] } });
  assert.equal(await p.locator('#leftBig').textContent(), 'LKR 100,000');
  assert.match(await p.locator('#rateNote').textContent(), /Swiss, CHF 100/); assert.ok(await p.locator('#rateNote').isVisible());
  assert.doesNotMatch(await p.locator('body').innerText(), /NaN/);
  await p.evaluate(() => { showPage('money'); setRate('CHF', 350); });
  assert.equal(await p.locator('#leftBig').textContent(), 'LKR 135,000'); assert.ok(await p.locator('#rateNote').isHidden());
  assert.deepEqual(p.errors, []);
});
test('saying no to a currency change puts the dropdown back', async () => {
  const p = await openApp(browser, site.url, { ledger: { months: {}, liquids: [main] } });
  let asked = ''; p.once('dialog', d => { asked = d.message(); d.dismiss(); });
  await p.locator('#tab-money').click(); const pick = p.locator('#liquidsList select'); await pick.selectOption('USD');
  assert.match(asked, /30,000,000/); assert.equal(await pick.inputValue(), 'LKR');
});
