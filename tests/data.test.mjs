// Data safety rules that need no browser. Everything here is made up.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './load-app.mjs';

const app = loadApp();
const row = (id, amount, date = '2026-03-05T06:00:00.000Z') => ({ id, name: 'Test Shop', amount, date, category: 'Food' });
beforeEach(() => app.setState({}));

test('time stamps match however the database writes them, but one microsecond apart is different', () => {
  const same = (a, b) => app.call('sameStamp', a, b);
  assert.equal(same('2026-03-05T10:00:00.120Z', '2026-03-05T10:00:00.12+00:00'), true);
  assert.equal(same('2026-03-05T10:00:00.000Z', '2026-03-05T10:00:00+00:00'), true);
  assert.equal(same('2026-03-05T10:00:00.120Z', '2026-03-05T10:00:00.120000+00:00'), true);
  assert.equal(same('2026-03-05T10:00:00.120Z', '2026-03-05T10:00:00.120001+00:00'), false);
  assert.equal(same('2026-03-05T10:00:00.120Z', '2026-03-05T10:00:00.121Z'), false);
  assert.equal(same(null, '2026-03-05T10:00:00.121Z'), false);
});

test('amounts with thousands commas are read, unclear ones are counted', () => {
  const read = v => app.run(`String(readNumber(${JSON.stringify(v)}))`);
  assert.equal(read('1,234.50'), '1234.5');
  assert.equal(read('1,00,000'), '100000');
  assert.equal(read('1,50'), 'NaN');
  assert.equal(read(''), 'NaN');
  const noAmount = row('c', 1); delete noAmount.amount;
  const out = app.run(`(()=>{ const f={}, d=checkBackup(${JSON.stringify({ months: {
    '2026-03': { expenses: [row('a', '1,234.50'), row('b', 'abc'), noAmount, row('d', 5, 'nope'), { id: 'e', amount: 5 }] },
    '2026-3': { expenses: [row('f', 5)] } } })}, f); return { f, amounts:d.months['2026-03'].expenses.map(e=>e.amount) }; })()`);
  assert.deepEqual(out.amounts, [1234.5, 0, 0]);
  assert.deepEqual(out.f, { dropped: 3, zeroed: 2 });
});

test('a backup made by Funance passes the check with nothing lost or changed', () => {
  app.setState({ months: { '2026-03': { expenses: [{ ...row('a', 10.01), fx: { cur: 'USD', amt: 1 }, note: 'hi' }], income: [row('b', 5)], transfers: [row('c', 9)] } },
    liquids: [{ id: 'l', name: 'Test Bank', amount: 12.5, cur: 'USD' }], rules: [{ id: 'r', kw: 'abc', cat: 'Food' }], budgets: { Food: 9 } });
  const before = app.run('state');
  assert.deepEqual(app.run('checkBackup(JSON.parse(JSON.stringify(state)))'), before);
});

test('sizes are worded for people', () => {
  assert.equal(app.call('sizeText', { months: { '2026-03': { expenses: [row('a', 1)] } }, liquids: [] }), '1 entry, 0 accounts');
});
