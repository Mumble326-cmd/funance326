// Run with:  node --test
// Every shop, card number and amount here is made up. This repo is public.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, read } from './load-app.mjs';

const app = loadApp();
const buy = (shop, amount, when = '05/03/26 01:08 PM', cur = 'LKR') =>
  `Dear Cardholder, Purchase at ${shop} COLOMBO 05 LK for ${cur} ${amount} on ${when} has been authorised on your debit card ending #0000.`;
const entry = (day, amount, category = 'Food', extra = {}) =>
  ({ id: 'x' + day + amount, name: 'Test Shop', date: `2026-03-${String(day).padStart(2, '0')}T06:00:00.000Z`, amount, category, type: 'One-off', ...extra });

beforeEach(() => app.setState({ months: {}, rates: { LKR: 1, USD: 300 } }));

/* ---- Money ---- */
test('dollars become rupees, and back again', () => {
  assert.equal(app.call('toLkr', 10, 'USD'), 3000);
  assert.equal(app.call('fromLkr', 3000, 'USD'), 10);
  assert.equal(app.call('toLkr', 500, 'LKR'), 500);
});

test('entry totals add up, and no entries is zero', () => {
  assert.equal(app.call('sumAmt', [{ amount: 100 }, { amount: 250.5 }]), 350.5);
  assert.equal(app.call('sumAmt', undefined), 0);
});

test('account totals convert each account from its own currency', () => {
  assert.equal(app.call('sumLkr', [{ amount: 1000 }, { amount: 2, cur: 'USD' }]), 1600);
});

test('savings count as money kept, not money spent', () => {
  app.setState({ months: { '2026-03': { income: [entry(1, 100000)], expenses: [entry(2, 1000), entry(3, 20000, 'Savings')] } } });
  const r = app.call('reportSplit', '2026-03', null);
  assert.deepEqual([r.inn, r.out, r.saved, r.left, r.kept], [100000, 1000, 20000, 79000, 99000]);
});

/* ---- Reading bank texts ---- */
test('a card purchase is read correctly', () => {
  const r = app.call('parseComBankSMS', buy('TEST CAFE', '2,060.50'));
  assert.equal(r.type, 'expense');
  assert.equal(r.amount, 2060.5);
  assert.equal(r.date, '2026-03-05');
  assert.equal(r.time, '13:08');
  assert.equal(r.card, '0000');
  assert.match(r.merchant, /TEST CAFE/);
});

test('a foreign purchase is converted and keeps the original amount', () => {
  const r = app.call('parseComBankSMS', buy('TEST SITE', '10.00', undefined, 'USD'));
  assert.equal(r.amount, 3000);
  assert.deepEqual(r.fx, { cur: 'USD', amt: 10 });
});

test('a currency with no rate is flagged, never guessed', () => {
  assert.equal(app.call('parseComBankSMS', buy('TEST SITE', '10.00', undefined, 'CHF')).type, 'norate');
});

test('a declined purchase is not spending', () => {
  assert.equal(app.call('parseComBankSMS', buy('TEST CAFE', '500.00').replace('authorised', 'declined')).type, 'void');
});

test('a shop with "Refund" in its name still counts', () => {
  assert.equal(app.call('parseComBankSMS', buy('REFUND CAFE', '500.00')).type, 'expense');
});

test('a cancellation is recognised', () => {
  assert.equal(app.call('parseComBankSMS', 'YOUR TRANSACTION AT TEST RIDES ON YOUR CARD ENDING WITH 0000 HAS BEEN CANCELLED.').type, 'cancel');
});

test('midnight and noon are not mixed up', () => {
  assert.equal(app.call('qlTime', '12:05 AM'), '00:05');
  assert.equal(app.call('qlTime', '12:05 PM'), '12:05');
});

test('typed shorthand works', () => {
  const r = app.call('parseTypedLine', 'lunch 1,850 food');
  assert.deepEqual([r.merchant, r.amount, r.cat], ['lunch', 1850, 'food']);
});

test('two pasted texts stay two entries', () => {
  assert.equal(app.call('qlSplit', buy('CAFE ONE', '100.00') + '\n' + buy('CAFE TWO', '200.00')).length, 2);
});

/* ---- Cash machines and HNB ---- */
const cash = 'Withdrawal at TEST BANK MAIN ST LK for LKR 3,000.00 on 05/03/26 01:52 PM from card ending #0000.';
const hnb = (way, amount, reason, time = '07:39:49') =>
  `LKR ${amount} ${way} to Ac No:00100XXXXX00 on 05/03/26 ${time} Reason:${reason} Bal:LKR 10.00 Protect from scams *DO NOT SHARE ACCOUNT DETAILS /OTP* Hotline 0110000000`;

test('"Withdrawal at" is cash from a machine', () => {
  const r = app.call('parseComBankSMS', cash);
  assert.deepEqual([r.type, r.atm, r.merchant, r.amount, r.date, r.time, r.card], ['expense', true, 'ATM TEST BANK MAIN ST', 3000, '2026-03-05', '13:52', '0000']);
});

test('a declined withdrawal is not spending', () => {
  assert.equal(app.call('parseComBankSMS', cash.replace('from card', 'has been declined on card')).type, 'void');
});

test('HNB money out is spending, named by its reason', () => {
  const r = app.call('parseComBankSMS', hnb('debited', '2,000.00', 'MB:rent March'));
  assert.deepEqual([r.type, r.merchant, r.amount, r.date, r.time, r.bank], ['expense', 'rent March', 2000, '2026-03-05', '07:39', 'HNB']);
});

test('HNB money in is a deposit, and interest is income', () => {
  const a = app.call('parseComBankSMS', hnb('credited', '2,000.00', 'CEFT-MYSELF'));
  const b = app.call('parseComBankSMS', hnb('credited', '1.50', '00100XXXXX00:Int.Pd:01-02-2026 to 28-02-2026'));
  assert.deepEqual([a.type, a.merchant, a.date, a.flow], ['transfer', 'MYSELF', '2026-03-05', undefined]);
  assert.deepEqual([b.merchant, b.amount, b.flow], ['Interest', 1.5, 'income']);
});

test('HNB texts pasted on lines one after another stay separate', () => {
  const lines = [cash, hnb('debited', '2,000.00', 'MB:rent'), hnb('credited', '2,000.00', 'CEFT-MYSELF')];
  assert.deepEqual(app.call('qlSplit', lines.join('\n')), lines);
});

test('HNB texts use the HNB account, or none, never another bank', () => {
  const liquids = [{ id: 'a', name: 'Main', amount: 5000 }, { id: 'b', name: 'HNB Savings', amount: 9000 }];
  app.setState({ months: {}, liquids });
  assert.equal(app.call('rowAcctId', { bank: 'HNB' }), 'b');
  assert.equal(app.call('rowAcctId', {}), 'a');
  app.setState({ months: {}, liquids: liquids.slice(0, 1) });
  assert.equal(app.call('rowAcctId', { bank: 'HNB' }), null);
});

test('adding both kinds moves the right balances', () => {
  app.setState({ months: {}, liquids: [{ id: 'a', name: 'Main', amount: 5000 }, { id: 'b', name: 'HNB Savings', amount: 9000 }] });
  app.run(`globalThis.sfx ??= () => {}; sb=null; qlParse([${JSON.stringify(cash)}, ${JSON.stringify(hnb('debited', '2,000.00', 'MB:rent'))}].map((text,i)=>({id:i+1,text,day:'2026-03-06',at:'2026-03-06T00:00:00Z'}))); qlCommit();`);
  assert.deepEqual(app.run('state.liquids.map(a=>a.amount)'), [2000, 7000]);
  assert.equal(app.run("state.months['2026-03'].expenses.length"), 2);
});

test('the SMS function keeps these texts and still drops login codes', () => {
  // Runs the real filter from the function, with its type labels taken off.
  const src = read('supabase/functions/sms/index.ts');
  const js = src.slice(src.indexOf('const ALERTS'), src.indexOf('const MAX_WAITING')).replace(/\((t): string\)/g, '($1)');
  const keeps = new Function(js + '; return t => isAlert(t) && !givesCode(t);')();
  for (const t of [cash, hnb('debited', '2,000.00', 'MB:rent'), hnb('credited', '2,000.00', 'CEFT-MYSELF'), buy('TEST CAFE', '500.00')]) assert.equal(keeps(t), true, t);
  for (const t of ['Your OTP is 123456 *DO NOT SHARE ACCOUNT DETAILS /OTP* Hotline 0110000000', 'OTP 123456 for LKR 2,000.00 debited from Ac No:00100XXXXX00 *DO NOT SHARE ACCOUNT DETAILS /OTP*', 'Lunch at 1?']) assert.equal(keeps(t), false, t);
});

/* ---- Duplicates ---- */
test('the same purchase twice has the same key, a different time does not', () => {
  const e = { amount: 500, date: '2026-03-05', time: '13:08', name: 'Test Cafe' };
  assert.equal(app.call('qlKey', e), app.call('qlKey', { ...e, amount: '500.00' }));
  assert.notEqual(app.call('qlKey', e), app.call('qlKey', { ...e, time: '13:20' }));
});

test('changing the exchange rate cannot hide a foreign duplicate', () => {
  const e = { date: '2026-03-05', time: '13:08', name: 'Test Site', fx: { cur: 'USD', amt: 10 } };
  assert.equal(app.call('qlKey', { ...e, amount: 3000 }), app.call('qlKey', { ...e, amount: 3300 }));
});

/* ---- Unlogged days ---- */
test('4 empty days in a row are "not logged", 3 are not', () => {
  app.setState({ months: { '2026-03': { expenses: [1, 5, 10].map(d => entry(d, 100)) } } });   // gaps: 2-4 and 6-9
  assert.deepEqual(app.run("[...rGaps('2026-03',10)]"), [6, 7, 8, 9]);
});

/* ---- Safety ---- */
test('login codes are spotted, and "never share your OTP" is not one', () => {
  assert.equal(app.call('givesCode', 'Your OTP is 123456'), true);
  assert.equal(app.call('givesCode', buy('TEST CAFE', '500.00') + ' Never share your OTP.'), false);
});

test('the app and the SMS function use the same code filter', () => {
  const rules = src => ['one[\\s-]?time', 'account\\s+details', 'never|not|don', 'has\\s+been\\s)'].map(p => src.split('\n').find(l => l.includes(p) && l.includes('/'))?.match(/\/.*\/[gimsuy]*/)?.[0]);
  const a = rules(read('index.html')), b = rules(read('supabase/functions/sms/index.ts'));
  assert.ok(a.every(Boolean), 'filter not found in index.html');
  assert.deepEqual(a, b);
});

test('text from a shop name cannot become code on the page', () => {
  assert.equal(app.call('esc', `<img onerror="x">'&`), '&lt;img onerror=&quot;x&quot;&gt;&#39;&amp;');
});

test('an old or empty save is filled in without losing anything', () => {
  app.setState({ months: { '2026-03': { expenses: [entry(1, 100)] } }, liquids: [{ id: 'a', name: 'Cash', amount: 5 }] });
  assert.equal(app.run("state.months['2026-03'].expenses.length"), 1);
  assert.equal(app.run('state.liquids[0].amount'), 5);
  assert.deepEqual(app.run('state.goals'), []);
});

/* ---- Housekeeping ---- */
test('index.html and sw.js carry the same version', () => {
  assert.equal(read('index.html').match(/const BUILD = '([^']+)'/)[1], read('sw.js').match(/const CACHE = '([^']+)'/)[1]);
});
