// The new fields in a backup, the two copies of the code filter, and ledgers saved by the version before the lab.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { loadApp, read } from './load-app.mjs';

const app = loadApp(), mk = '2026-03';
const e = x => ({ id: 'a', name: 'Test Shop', amount: 5, category: 'Food', type: 'One-off', date: '2026-03-05T06:30:00.000Z', ...x });
const clean = d => app.call('checkBackup', { months: { [mk]: { expenses: [] } }, ...d });
const day = x => clean({ months: { [mk]: { expenses: [e(x)] } } }).months[mk].expenses[0];

test('a backup may only keep a real day, in the month it is filed under', () => {
  assert.equal(day({ day: '2026-03-05' }).day, '2026-03-05');
  assert.equal(day({ day: '2026-03-06' }).day, '2026-03-06');            // a phone in another time zone: still right
  for (const bad of ['2026-02-31', '2026-13-45', ['2026-03-05'], '<b>', 5, null, '2026-04-05']) assert.equal('day' in day({ day: bad }), false, String(bad));
});
test('a date changed by the older version on another device wins over the day it did not know about', () => {
  assert.equal('day' in day({ day: '2026-03-05', date: '2026-03-20T06:30:00.000Z' }), false);
});
test('a nonsense time cannot push an entry to another day', () => {
  assert.equal(day({ day: '2026-03-05', time: '99:99' }).time, null); assert.equal(day({ time: '23:59' }).time, '23:59');
});
test('checked days, paid ticks and the savings mark are cleaned', () => {
  const d = clean({ checked: { [mk]: ['1', 2, 2, 1.5, 0, 99, null, { a: 1 }], x: [1], '2026-04': 'xx' }, paidTicks: { [mk]: ['test landlord', 'test landlord', 5, { a: 1 }], '2026-04': 7 }, liquids: [{ id: 'a', savings: 'yes' }, { id: 'b', savings: true }] });
  assert.deepEqual(d.checked, { [mk]: [2] }); assert.deepEqual(d.paidTicks, { [mk]: ['test landlord'] }); assert.deepEqual(d.liquids.map(a => a.savings), [undefined, true]);
  assert.deepEqual(clean({ checked: [1], paidTicks: 'x' }).checked, {});
});

test('the app and the SMS function filter codes with exactly the same steps', () => {
  const html = read('index.html'), ts = read('supabase/functions/sms/index.ts');
  const body = s => s.slice(s.indexOf('function givesCode'), s.indexOf('.test(t);', s.indexOf('function givesCode'))).match(/\/(?:\\.|\[(?:\\.|[^\]])*\]|[^\/\n])+\/[a-z]+/g).join('\n');
  assert.equal(html.match(/^\s*code:(\/.*\/i),$/m)[1], ts.match(/^const CODE = (\/.*\/i);$/m)[1]);
  assert.ok(body(html).length > 100); assert.equal(body(html), body(ts));
});
test('no bank format used anywhere in the tests is thrown away', () => {
  app.setState({ months: {}, rates: { LKR: 1, USD: 300 } });
  const ts = read('supabase/functions/sms/index.ts');
  const keeps = new Function(ts.slice(ts.indexOf('const ALERTS'), ts.indexOf('const MAX_WAITING')).replaceAll('(t: string)', '(t)') + ';return t=>isAlert(t)&&!givesCode(t)')();
  const files = [...readdirSync(new URL('.', import.meta.url)).filter(f => f.endsWith('.mjs')), ...readdirSync(new URL('browser/', import.meta.url)).map(f => 'browser/' + f)];
  const texts = new Set(files.flatMap(f => read('tests/' + f).match(/(?:Dear Cardholder|Purchase at|Your transaction at|YOUR TRANSACTION AT|Cash withdrawal|CRM Deposit at|LKR 5,000\.00 credited)[^'`\n]*/g) || [])
    .map(t => t.replace(/\\n.*/, '').replaceAll('${shop}', 'TEST SHOP').replaceAll('${cur}', 'LKR').replaceAll('${amount}', '500.00').replaceAll('${when}', '05/03/26 01:08 PM')).filter(t => !t.includes('${') && !/482/.test(t) && app.call('parseComBankSMS', t)?.type));
  assert.ok(texts.size > 10, 'found only ' + texts.size);
  for (const t of texts) { assert.equal(app.call('givesCode', t), false, t); assert.equal(keeps(t), true, t); }
});

test('a ledger saved by the version before the lab loads with the same money in it', () => {
  const { want, ledger } = JSON.parse(read('tests/fixtures/ledger-before-lab.json')); app.setState(ledger);
  assert.deepEqual(app.run('state.liquids.map(a=>[a.name,a.amount])'), want.balances);
  assert.equal(app.run('+sumLkr(state.liquids).toFixed(2)'), want.cash);
  for (const [k, w] of Object.entries(want.months)) {
    const got = app.call(`k=>{ const n=v=>+v.toFixed(2), m=state.months[k], r=reportSplit(k); return { expenses:n(sumAmt(m.expenses)), income:n(sumAmt(m.income)), transfers:n(sumAmt(m.transfers)), out:n(r.out), saved:n(r.saved), left:n(r.left), kept:n(r.kept),
      tags:Object.fromEntries(Object.entries(catSpendTo(k)).map(([a,b])=>[a,n(b)])), days:m.expenses.map(e=>dateOf(e).getDate()) }; }`, k);
    assert.deepEqual(got, w, k);
  }
});
