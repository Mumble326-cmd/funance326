// ATM and HNB texts from arrival to Add all, Undo and upload. Everything here is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openApp, fakeCloud } from './harness.mjs';

let site, browser;
before(async () => { site = await serve(); browser = await launch(); });
after(async () => { await browser.close(); site.close(); });

const foot = ' Protect from scams *DO NOT SHARE ACCOUNT DETAILS /OTP* Hotline 0110000000';
const texts = [
  'Withdrawal at TEST BANK MAIN ST LK for LKR 3,000.00 on 05/03/26 01:52 PM from card ending #0000.',
  'LKR 2,000.00 debited to Ac No:00100XXXXX00 on 05/03/26 07:39:49 Reason:MB:rent Bal:LKR 10.00' + foot,
  'LKR 500.00 credited to Ac No:00100XXXXX00 on 05/03/26 07:34:41 Reason:CEFT-MYSELF Bal:LKR 10.00' + foot,
  'LKR 1.50 credited to Ac No:00100XXXXX00 on 28/02/26 21:28:21 Reason:00100XXXXX00:Int.Pd:01-02-2026 to 28-02-2026 Bal:LKR 10.00' + foot,
];
const start = () => {
  const ledger = { months: {}, categories: ['Food', 'Cash', 'Rent', 'Other'], rates: { LKR: 1 }, quickAcct: 'a',
    liquids: [{ id: 'a', name: 'Main', amount: 10000, cur: 'LKR' }, { id: 'b', name: 'HNB Savings', amount: 9000, cur: 'LKR', savings: true }] };
  const cloud = fakeCloud(), at = '2026-03-05T09:00:00.000Z';
  cloud.tables.ledgers.push({ user_id: 'user-1', data: ledger, updated_at: at });
  cloud.tables.funance_sms = texts.map((text, i) => ({ id: 's' + i, user_id: 'user-1', text, received_at: at }));
  return { ledger, cloud };
};
const amounts = p => p.evaluate(() => state.liquids.map(a => a.amount));

// The 500 that arrives at HNB is money moved from Main, so it leaves Main too.
test('ATM and HNB texts reach the right accounts, and Undo puts everything back', async () => {
  const { cloud } = start(), page = await openApp(browser, site.url, { cloud });
  await page.waitForFunction(() => smsRows.length === 4);
  await page.evaluate(() => reviewSms());
  assert.deepEqual(await page.evaluate(() => qlRows.map(r => r.kind)), ['expense', 'expense', 'transfer', 'transfer']);
  await page.evaluate(() => qlCommit());
  assert.deepEqual(await amounts(page), [6500, 7501.5]);
  assert.match(await page.textContent('#qlStatus'), /Main and HNB Savings updated/);
  await page.evaluate(() => qlCommit());                       // tapping again adds nothing twice
  assert.deepEqual(await amounts(page), [6500, 7501.5]);
  await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Undo').click());
  assert.deepEqual(await amounts(page), [10000, 9000]);
  assert.equal(await page.evaluate(() => qlRows.length), 4);
  assert.equal(cloud.tables.funance_sms.length, 4);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('after Undo has passed, the ledger is uploaded and the texts are cleared', async () => {
  const { cloud } = start(), page = await openApp(browser, site.url, { cloud });
  await page.waitForFunction(() => smsRows.length === 4);
  await page.evaluate(() => { reviewSms(); qlCommit(); });
  for (let i = 0; i < 60 && cloud.tables.funance_sms.length; i++) await page.waitForTimeout(500);
  assert.equal(cloud.tables.funance_sms.length, 0);
  assert.deepEqual(cloud.tables.ledgers[0].data.liquids.map(a => a.amount), [6500, 7501.5]);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});
