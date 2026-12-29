// Copied bank transfer receipts, and costs that are finished. Made-up people, accounts and numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './load-app.mjs';
process.env.TZ = 'Asia/Colombo';
const app = loadApp(); app.run('globalThis.sfx=()=>{}; 0');
const LABELS = "Bank Reference Number Sender’s Account Number Sender's Name Transfer Amount Transfer Currency Commission Purpose of Payment Beneficiary Name Beneficiary Account Number Beneficiary's Account Narration Transaction Date/Time Payment Date Bank/Branch Name Status [e-Receipt Reference 00A0-00B0-00C0-00D0] ";
const receipt = (o = {}) => { const x = { amount: '3,000.00', fee: '25.00', purpose: 'Other Payments', to: 'Test Friend', why: 'movie', bank: 'Test Trust Bank', status: 'Completed', ...o };
  return `${LABELS}T000000000001 11******22 MR TEST ALPHA PERSON ${x.amount} LKR ${x.fee} LKR ${x.purpose} ${x.to} 100200300400 ${x.why} 15/03/2026 09:07 AM 15-03-26 ${x.bank} ${x.status} Generated at 03/15/26 9:09 AM`; };
const setup = (extra = {}) => app.setState({ months: {}, categories: ['Food', 'Fun', 'Bills', 'Other', 'Rent', 'Savings'], rates: { LKR: 1 }, quickAcct: 'a', liquids: [{ id: 'a', name: 'Main', cur: 'LKR', amount: 60000 }, { id: 'b', name: 'HNB Test', cur: 'LKR', amount: 0 }], ...extra });
const paste = t => app.run('qlRead(qlSplit(' + JSON.stringify(t) + ')); qlRows');

test('a receipt copied from the bank becomes the payment and its fee', () => {
  setup(); const [a, b, ...rest] = paste(receipt()); assert.equal(rest.length, 0);
  assert.deepEqual([a.kind, a.name, a.amount, a.date, a.time, a.note, a.on], ['expense', 'Test Friend', 3000, '2026-03-15', '09:07', 'movie', true]);
  assert.deepEqual([b.name, b.amount, b.cat], ['Transfer fee', 25, 'Bills']);
  app.run('qlCommit(); 0'); assert.equal(app.run('state.liquids[0].amount'), 56975);
  assert.ok(!/100200300400|11\*+22|T000000000001/.test(app.run('JSON.stringify(state)')), 'no account or reference numbers are kept');
  assert.deepEqual(paste(receipt()).map(r => r.on), [false, false]);                        // the same receipt again
});
test('line breaks and blank lines from a PDF do not matter, and two receipts are two', () => {
  setup(); const t = receipt(); assert.deepEqual(paste(t.replace(/ (?=Transfer|Commission|Beneficiary|15\/03|Test Trust)/g, '\n\n')).map(r => r.amount), [3000, 25]);
  assert.deepEqual(paste(t + '\n' + receipt({ amount: '4,500.50', to: 'Other Friend', fee: '0.00' })).map(r => r.amount), [3000, 25, 4500.5]);
});
test('label and value in pairs reads the same', () => {
  setup(); const [a, b] = paste("Bank Reference Number\nT1\nSender's Account Number\n11***22\nSender's Name\nMR TEST ALPHA PERSON\nTransfer Amount\n3,000.00\nTransfer Currency\nLKR\nCommission\n25.00 LKR\nPurpose of Payment\nOther Payments\nBeneficiary Name\nTest Friend\nBeneficiary Account Number\n100200300400\nBeneficiary's Account Narration\nmovie\nTransaction Date/Time\n15/03/2026 09:07 PM\nPayment Date\n15-03-26\nBank/Branch Name\nTest Trust Bank\nStatus\nCompleted");
  assert.deepEqual([a.name, a.amount, a.time, a.note, b.amount], ['Test Friend', 3000, '21:07', 'movie', 25]);
});
test('no narration, another purpose, no fee', () => {
  setup(); assert.deepEqual(paste(receipt({ why: '', purpose: 'Utility Payments', fee: '0.00' })).map(r => [r.name, r.note, r.amount]), [['Test Friend', undefined, 3000]]);
});
test('a transfer that did not go through adds nothing', () => { for (const status of ['Failed', 'Pending', 'Rejected']) { setup(); assert.deepEqual(paste(receipt({ status })).map(r => r.kind), ['bad'], status); } });
test('what it was for picks the tag, and a person never becomes a rule', () => {
  setup(); assert.equal(paste(receipt({ why: 'rent' }))[0].cat, 'Rent');
  setup(); const r = paste(receipt({ why: 'zzz' }))[0]; assert.equal(r.unsure, true); app.run("qlRows[0].cat='Fun'; qlRows[0].picked=true; qlCommit(); 0"); assert.equal(app.run('(state.rules||[]).length||0'), 0);
});
test('sent to yourself at HNB is a move, not spending, and the HNB text for it is caught', () => {
  setup(); const rows = paste(receipt({ to: 'TEST ALPHA PERSON', bank: 'Hatton National Bank', why: 'seetu', amount: '50,000.00' }));
  assert.deepEqual([rows[0].kind, rows[0].flow, rows[1].amount], ['transfer', 'move', 25]); app.run('qlCommit(); 0');
  assert.deepEqual(app.run('state.liquids.map(a=>a.amount)'), [9975, 50000]);
  app.run("qlRead(['LKR 50,000.00 credited to Ac No:00100XXXXX00 on 15/03/26 09:07:49 Reason:CEFT Bal:LKR 5.00'],[{id:'1',day:'2026-03-15',at:'2026-03-15T03:40:00Z'}]); 0"); assert.equal(app.run('qlRows[0].dup'), true);
});
test('a finished cost stops counting, and paying it again later brings it back', () => {
  const now = Date.now(), k = i => app.run(`keyFromIndex(${i})`), day = (i, d) => k(i) + '-' + d;
  setup(); const e = (i, id) => ({ id, name: 'Test instalment', amount: 5000, category: 'Bills', type: 'Recurring', date: day(i, '10') + 'T06:30:00Z', day: day(i, '10') });
  setup({ months: { [k(-1)]: { expenses: [e(-1, 'x')] } } }); assert.equal(app.run('regularCosts().length'), 1);
  app.run("state.ended={'test instalment':keyFromIndex(-1)}; 0"); assert.equal(app.run('regularCosts().length'), 0);
  setup({ months: { [k(-1)]: { expenses: [e(-1, 'x')] }, [k(0)]: { expenses: [e(0, 'y')] } }, ended: { 'test instalment': k(-1) } }); assert.equal(app.run('regularCosts().length'), 1);
  assert.deepEqual(app.call('checkBackup', { months: {}, ended: { a: '2026-12', b: 5, c: 'x' } }).ended, { a: '2026-12' });
});
