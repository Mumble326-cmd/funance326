// Seams between Add all, Undo, sync and statement import. Made-up shops, cards and amounts only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openApp, fakeCloud } from './harness.mjs';

let site, browser; before(async () => { site = await serve(); browser = await launch(); }); after(async () => { await browser.close(); site.close(); });
const at = '2026-12-27T10:00:00.000Z';
const buy = (shop, time, amt, date = '26/12/26') => `Dear Cardholder, Purchase at ${shop} COLOMBO LK for LKR ${amt}.00 on ${date} ${time} has been authorised on your debit card ending #0000.`;
const texts = () => [['a', '19:00', buy('UBER', '07:00 PM', 640)], ['b', '19:02', buy('UBER', '07:02 PM', 650)], ['c', '19:03', 'YOUR TRANSACTION AT UBER ON YOUR CARD ENDING WITH 0000 HAS BEEN CANCELLED.']]
  .map(([id, t, text]) => ({ id, user_id: 'user-1', text, received_at: `2026-12-26T${t}:30+05:30` }));
const wait = async (p, ms) => { for (let i = 0; i < ms / 500; i++) { await p.clock.runFor(500); await p.waitForTimeout(25); } await p.waitForTimeout(80); };
async function open(sms, tz = 'Asia/Colombo', expenses = []) {
  const ledger = { months: { '2026-12': { expenses, income: [] } }, categories: ['Food', 'Transport', 'Other'], liquids: [{ id: 'c', name: 'Main', amount: 100000, cur: 'LKR' }], quickAcct: 'c' };
  const cloud = fakeCloud(); cloud.tables.ledgers.push({ user_id: 'user-1', data: structuredClone(ledger), updated_at: at }); cloud.tables.funance_sms = sms;
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, reducedMotion: 'reduce', timezoneId: tz, serviceWorkers: 'block' });
  await context.clock.install({ time: new Date('2026-12-27T21:00:00+05:30') });
  const p = await openApp(browser, site.url, { context, cloud, ledger, sync: { userId: 'user-1', lastSyncedAt: at, dirty: false } }); await wait(p, 1000);
  return { p, cloud };
}
const amounts = p => p.evaluate(() => allExpenses().map(e => e.amount));
const left = c => c.tables.funance_sms.map(x => x.id).join('');
const addAll = p => p.evaluate(() => { reviewSms(); qlCommit(); });

test('Undo of a second Add all does not bring back the texts of the first', async () => {
  const { p, cloud } = await open(texts()); await addAll(p); await wait(p, 500);
  await p.evaluate(() => { qlRows[0].pick = qlCancelOptions(qlRows[0])[0].v; qlCommit(); undoDelete(); });
  assert.deepEqual(await amounts(p), [640, 650]); await wait(p, 14000);
  assert.equal(left(cloud), 'c'); assert.deepEqual(p.errors, []);
});
test('undoing an ordinary delete does not bring back texts that are already logged', async () => {
  const { p, cloud } = await open(texts().slice(0, 2), undefined, [{ id: 'z', name: 'Old', amount: 5, category: 'Food', date: at }]);
  cloud.mode = 'fail'; await addAll(p); await wait(p, 11000);
  await p.evaluate(() => { removeMonth('expenses', 'z'); undoDelete(); }); cloud.mode = 'ok'; await p.evaluate(() => syncNow()); await wait(p, 5000);
  assert.deepEqual(await amounts(p), [5, 640, 650]); assert.equal(left(cloud), '');
});
test('an Undo button left over from a frozen app does nothing once the texts may be gone', async () => {
  const { p, cloud } = await open(texts().slice(0, 2)); await addAll(p); await wait(p, 3000);
  await p.clock.setSystemTime(new Date('2026-12-27T21:20:00+05:30'));   // the phone froze the app: time passed, timers did not
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(200);
  assert.equal(left(cloud), ''); await p.evaluate(() => undoDelete());
  assert.deepEqual(await amounts(p), [640, 650]); assert.equal(await p.locator('#toast').isVisible(), false);
});
test('Home only says a cancelled payment is counted when there is one to pick', async () => {
  const { p } = await open(texts().slice(2)); assert.equal(await p.locator('#cancelNote').isVisible(), false);
  const { p: q } = await open(texts().slice(2), undefined, [{ id: 'r', name: 'Uber', amount: 640, category: 'Transport', date: '2026-12-26T13:30:00.000Z', time: '19:00', card: '0000' }]);
  assert.match(await q.locator('#cancelNote').innerText(), /1 cancelled payment is still counted/);
});
test('a bank text sent again after a statement import is spotted in any time zone', async () => {
  const { p } = await open([], 'America/Los_Angeles');
  const dup = await p.evaluate(text => { impShow(parseComBank(['BALANCE AS OF 01-12-2026 500,000.00', '09 Dec 2026 09 Dec 2026 PURCHASE ZED SHOP 900.00 499,100.00'])); impCommit();
    document.getElementById('qlText').value = text; qlParse(); return qlRows.map(r => r.dup); }, buy('ZED SHOP', '07:00 PM', 900, '09/12/26'));
  assert.deepEqual(dup, [true]);
});
test('a month that came from a statement does not count its empty weekends as missing', async () => {
  const { p } = await open([]);
  const r = await p.evaluate(() => { const m = ensureMonth('2026-11'); for (let d = 1; d <= 30; d++) if (new Date(2026, 10, d).getDay() % 6) m.expenses.push({ id: 'x' + d, name: 'Shop', amount: 5, category: 'Food', src: 'combank', date: `2026-11-${String(d).padStart(2, '0')}T06:00:00.000Z` });
    return [rBankDated('2026-11'), emptyDays('2026-11', 30).size]; });
  assert.deepEqual(r, [true, 0]);
});
test('a backup with damaged "checked days" cannot block a statement import', async () => {
  const { p } = await open([]);
  assert.deepEqual(await p.evaluate(() => { useBackup({ months: { '2026-12': { expenses: [] } }, checked: { '2026-12': 'ab', '2026-11': [3, 'x', 99], bad: [1] } }); markChecked([{ date: '2026-12-03', bal: 1 }]); return state.checked; }), { '2026-11': [3], '2026-12': [3] });
});
