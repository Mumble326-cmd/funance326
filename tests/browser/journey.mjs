// One made-up month, lived end to end, checked against sums done by hand.
//   node --test tests/browser/journey.mjs             before merging: checks waiting on others are marked "todo"
//   MERGED=1 node --test tests/browser/journey.mjs    after merging: every check must pass
//
// It is Sunday 20 December 2026. Test Current starts at 100,000 and Test Savings at 0. 1 USD = 300.
// Bank texts                        Counts as spending   Test Current
//   02 Dec  Demo Mart        4,500.00       4,500.00       - 4,500.00
//   05 Dec  Demo Cabs          600.00       cancelled               0   (one booking, easy)
//   06 Dec  Demo Cabs 2x       750.00         750.00       -   750.00   (two alike, one cancelled)
//   07 Dec  cash machine    10,000.00      10,000.00       -10,000.00
//   08 Dec  Demo Soft       USD 10.00       3,000.00       - 3,000.00   (bank later charges 3,050.00)
//   09 Dec  cash paid in     5,000.00       not spending   + 5,000.00
//   11 Dec  Demo Bakery      1,200.50       1,200.50       - 1,200.50   (Friday; the bank posts it Monday 14)
//                                          ---------       ----------
//                                          19,450.50        85,549.50
// Statement adds Demo Power    3,300.00     3,300.00                0   (an import never moves the balance)
//                                          22,750.50
// Statement closes at 82,199.50. Tap "Set": 85,549.50 - 82,199.50 = 3,350 = power 3,300 + 50 on the dollars.
// Move 20,000 to Test Savings: 62,199.50 and 20,000.00.
// Salary 200,000 - 22,750.50 = 177,249.50 kept, of which 20,000 was put in savings.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openApp, fakeCloud } from './harness.mjs';

const MERGED = !!process.env.MERGED, needs = what => ({ todo: MERGED ? false : 'needs ' + what });
const cloud = fakeCloud(), seen = {};
let site, browser, p, second;

const buy = (shop, amount, when, cur = 'LKR') => `Dear Cardholder, Purchase at ${shop} COLOMBO LK for ${cur} ${amount} on ${when} has been authorised on your debit card ending #0000.`;
const cancel = 'Dear Cardholder, YOUR TRANSACTION AT DEMO CABS COLOMBO LK ON YOUR DEBIT CARD ENDING #0000 HAS BEEN CANCELLED.';
const TEXTS = [   // [when the phone received it, text]
  ['2026-12-02T10:15:20', buy('DEMO MART', '4,500.00', '02/12/26 10:15 AM')],
  ['2026-12-05T08:00:20', buy('DEMO CABS', '600.00', '05/12/26 08:00 AM')],
  ['2026-12-05T08:05:00', cancel],
  ['2026-12-06T09:00:20', buy('DEMO CABS', '750.00', '06/12/26 09:00 AM')],
  ['2026-12-06T09:20:20', buy('DEMO CABS', '750.00', '06/12/26 09:20 AM')],
  ['2026-12-06T09:25:00', cancel],
  ['2026-12-07T10:00:20', 'Cash withdrawal LKR 10,000.00 at DEMO ATM on 07/12/26 10:00 AM using card ending #0000.'],
  ['2026-12-08T14:30:20', buy('DEMO SOFT', '10.00', '08/12/26 02:30 PM', 'USD')],
  ['2026-12-09T11:00:20', 'CRM Deposit at 11:00 for Rs. 5,000.00'],
  ['2026-12-11T13:08:20', buy('DEMO BAKERY', '1,200.50', '11/12/26 01:08 PM')],
];
const STATEMENT = `BALANCE AS OF 01/12/2026 100,000.00
02 Dec 2026 02 Dec 2026 PURCHASE DEMO MART COLOMBO 4,500.00 95,500.00
07 Dec 2026 07 Dec 2026 PURCHASE DEMO CABS COLOMBO 750.00 94,750.00
07 Dec 2026 07 Dec 2026 WITHDRAWAL DEMO ATM 10,000.00 84,750.00
09 Dec 2026 09 Dec 2026 PURCHASE DEMO SOFT COLOMBO 3,050.00 81,700.00
09 Dec 2026 09 Dec 2026 CRM DEPOSIT 5,000.00 86,700.00
10 Dec 2026 10 Dec 2026 PURCHASE DEMO POWER COLOMBO 3,300.00 83,400.00
14 Dec 2026 14 Dec 2026 PURCHASE DEMO BAKERY COLOMBO 1,200.50 82,199.50`;

const newPhone = async () => { const c = await browser.newContext({ viewport: { width: 412, height: 915 }, reducedMotion: 'reduce', timezoneId: 'Asia/Colombo', serviceWorkers: 'block' });
  await c.clock.install({ time: new Date('2026-12-20T12:00:00+05:30') }); return c; };
const totals = page => page.evaluate(() => { const m = state.months['2026-12'], r = reportSplit('2026-12'), a = Object.fromEntries(state.liquids.map(x => [x.name, x.amount])), n = x => +x.toFixed(2);
  return { spent: n(sumAmt(m.expenses)), income: n(sumAmt(m.income)), current: n(a['Test Current']), savings: n(a['Test Savings']), kept: n(r.kept) }; });
const button = name => p.getByRole('button', { name });

before(async () => {
  site = await serve(); browser = await launch();
  cloud.tables.funance_sms = TEXTS.map(([at, text], i) => ({ id: 'sms-' + i, user_id: 'user-1', text, received_at: at + '+05:30' }));
  p = await openApp(browser, site.url, { context: await newPhone(), cloud, ledger: { rates: { LKR: 1, USD: 300 },
    liquids: [{ id: 'cur', name: 'Test Current', amount: 100000, cur: 'LKR' }, { id: 'sav', name: 'Test Savings', amount: 0, cur: 'LKR', savings: true }], quickAcct: 'cur', lastExpAcct: 'cur',
    months: { '2026-12': { expenses: [], income: [{ id: 'pay', name: 'Salary', type: 'Salary', amount: 200000, date: '2026-12-01T06:00:00.000Z', acctId: null, acctAdd: 0 }] } } } });
  await p.waitForTimeout(1200);
});
after(async () => { await browser?.close(); site?.close(); });

test('1. ten bank texts, two of them cancelled rides', async () => {
  assert.equal(await p.locator('#smsCount').textContent(), '10 bank texts');
  await button('Check and add').click();
  seen.cancels = await p.evaluate(() => qlRows.filter(r => r.kind === 'cancel').map(r => !!r.pick));
  // Do what a person would: confirm the ride Funance suggests when it did not pick one itself.
  for (const b of await p.locator('#qlList .likely').all()) await b.click();
  assert.ok(await p.evaluate(() => qlRows.filter(r => r.kind === 'cancel').every(r => r.pick)), 'both cancellations can be matched');
  await button(/^Add all/).click(); await p.waitForTimeout(300);
  assert.deepEqual(await totals(p), { spent: 19450.5, income: 200000, current: 85549.5, savings: 0, kept: 180549.5 });
  assert.equal(await p.evaluate(() => allExpenses().filter(e => /cabs/i.test(e.name)).length), 1);
});
test('1a. the easy cancellation is matched without asking', () => assert.equal(seen.cancels[0], true));
test('1b. two bookings alike: the cancellation picks one by itself', needs('P1 (money)'), () => assert.equal(seen.cancels[1], true));

test('2. the statement adds only the one payment that was missing', async () => {
  await p.evaluate(() => { showPage('spend'); openImport(); });
  await p.locator('#impPaste').fill(STATEMENT); await button('Read pasted text').click();
  const rows = await p.evaluate(() => impRows.map(r => ({ name: r.name, i: r.i, on: r.on })));
  assert.equal(rows.length, 7);
  const bakery = rows.find(r => /bakery/i.test(r.name)); seen.bakeryTicked = bakery.on;
  if (bakery.on) await p.evaluate(i => { impRows[i].on = false; impRender(); }, bakery.i);   // a careful person unticks it
  assert.deepEqual(rows.filter(r => r.on && r !== bakery).map(r => r.name), ['Demo Power Colombo']);
  await p.locator('#impAdd').click(); await p.waitForTimeout(200);
  assert.deepEqual(await totals(p), { spent: 22750.5, income: 200000, current: 85549.5, savings: 0, kept: 177249.5 });
});
test('2a. a Friday purchase the bank posts on Monday is recognised', needs('P2 (money)'), () => assert.equal(seen.bakeryTicked, false));

test('3. the balance is set from the statement, then savings are moved', async () => {
  await button(/^Set Test Current to LKR 82,200/).click();
  await p.evaluate(() => showPage('money'));
  await p.locator('#mvFrom').selectOption('cur'); await p.locator('#mvTo').selectOption('sav'); await p.locator('#mvAmt').fill('20000');
  await button('Move').and(p.locator('.full')).click(); await p.waitForTimeout(200);
  assert.deepEqual(await totals(p), { spent: 22750.5, income: 200000, current: 62199.5, savings: 20000, kept: 177249.5 });
});
test('3a. the report counts that move as savings', needs('P4 (totals)'), async () =>
  assert.equal(await p.evaluate(() => reportSplit('2026-12').saved), 20000));

test('4. everything reaches the account, and the used texts are cleared', async () => {
  await p.waitForTimeout(3500);
  assert.equal(cloud.tables.ledgers.length, 1); assert.equal(cloud.tables.funance_sms.length, 0);
  assert.equal(await p.evaluate(() => syncMeta().dirty), false);
});
test('5. a second device shows the same month, and so does a reload', async () => {
  const want = { spent: 22750.5, income: 200000, current: 62199.5, savings: 20000, kept: 177249.5 };
  second = await openApp(browser, site.url, { context: await newPhone(), cloud }); await second.waitForTimeout(1200);
  assert.deepEqual(await totals(second), want);
  await second.reload(); await second.waitForTimeout(1000); assert.deepEqual(await totals(second), want);
  await p.reload(); await p.waitForTimeout(1000); assert.deepEqual(await totals(p), want);
  assert.equal(await p.locator('#smsCard').isVisible(), false);
  assert.deepEqual([...p.errors, ...second.errors], []);
});
test('5a. both devices say they are backed up', needs('syncState() (data)'), async () => {
  for (const x of [p, second]) assert.equal(await x.evaluate(() => syncState().state), 'synced');
});
