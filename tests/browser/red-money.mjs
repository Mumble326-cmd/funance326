// Sync corners found by attacking the merged build. Made-up data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openApp, fakeCloud } from './harness.mjs';

let site, browser;
before(async () => { site = await serve(); browser = await launch(); });
after(async () => { await browser?.close(); site?.close(); });
const phone = () => browser.newContext({ reducedMotion: 'reduce', timezoneId: 'Asia/Colombo', serviceWorkers: 'block' });
const wait = ms => new Promise(r => setTimeout(r, ms));
const ledger = (n = 1) => ({ liquids: [{ id: 'a', name: 'Main', amount: 1000, cur: 'LKR' }], months: { '2026-12': { expenses: Array.from({ length: n }, (_, i) => ({ id: 'e' + i, name: 'Old ' + i, amount: 10, category: 'Food', type: 'One-off', date: '2026-12-10T06:30:00.000Z', day: '2026-12-10' })) } } });
const add = (p, name) => p.evaluate(name => { document.getElementById('expName').value = name; document.getElementById('expAmt').value = 5; addExpense(); }, name);
const names = p => p.evaluate(() => allExpenses().map(e => e.name).sort());
const state = p => p.evaluate(() => syncState().state);
const inCloud = c => Object.values(c.tables.ledgers[0].data.months).flatMap(m => m.expenses || []).map(e => e.name).sort();

test('an edit in a second tab during an upload is still sent, even if that tab closes', async () => {
  const cloud = fakeCloud(), context = await phone();
  const a = await openApp(browser, site.url, { cloud, context, ledger: ledger() }); await wait(2600);
  const b = await openApp(browser, site.url, { cloud, context }); await wait(500);
  let once = true; cloud.hook = async q => { if (q.table === 'ledgers' && q.op === 'update' && once) { once = false; await wait(1500); } };
  await add(a, 'from A'); await wait(2300); await add(b, 'from B'); await b.close(); await wait(4500);
  assert.deepEqual(inCloud(cloud), ['Old 0', 'from A', 'from B']); assert.equal(await state(a), 'synced');
});
test('Reset while signed out of an old account: the copy it promises can be found', async () => {
  const cloud = fakeCloud(), p = await openApp(browser, site.url, { cloud, context: await phone(), ledger: ledger(3) }); p.on('dialog', d => d.accept());
  await wait(2600); await p.evaluate(() => signOut()); await p.evaluate(() => resetAll()); assert.deepEqual(await names(p), []);
  const copies = await p.evaluate(() => myCopies()); assert.equal(copies.length, 1);
  await p.evaluate(id => recoverCopy(id), copies[0].id); assert.equal((await names(p)).length, 3); assert.equal(inCloud(cloud).length, 3);
});
test('lost replies, then signing out and in again, asks nothing', async () => {
  const cloud = fakeCloud(), p = await openApp(browser, site.url, { cloud, context: await phone(), ledger: ledger() }); await wait(2600);
  cloud.mode = 'lost'; await add(p, 'x'); await wait(2300); await p.evaluate(() => signOut()); cloud.mode = 'ok';
  await p.evaluate(() => sb.auth.signInWithPassword({})); await wait(1000);
  assert.equal(await state(p), 'synced'); assert.deepEqual(inCloud(cloud), await names(p));
});
test('an account copy that does not fit on the phone is never called synced', async () => {
  const cloud = fakeCloud(), p = await openApp(browser, site.url, { cloud, context: await phone(), ledger: ledger() }); await wait(2600);
  Object.assign(cloud.tables.ledgers[0], { data: { ...cloud.tables.ledgers[0].data, ...ledger(400) }, updated_at: '2026-12-28T01:00:00.123456+00:00' });
  await p.evaluate(() => { let s = 'x'.repeat(1 << 20); for (let n = 0; s.length;) try { localStorage.setItem('fill' + n++, s); } catch { s = s.slice(0, s.length >> 1); } });
  await p.evaluate(() => syncNow()); assert.equal(await state(p), 'failed'); assert.equal((await names(p)).length, 1);
  await p.evaluate(() => { Object.keys(localStorage).filter(k => k.startsWith('fill')).forEach(k => localStorage.removeItem(k)); return syncNow(); });
  assert.equal(await state(p), 'synced'); assert.equal((await names(p)).length, 400);
});
test('if the account has lost its row, this device puts it back', async () => {
  const cloud = fakeCloud(), p = await openApp(browser, site.url, { cloud, context: await phone(), ledger: ledger() }); await wait(2600);
  cloud.tables.ledgers = []; await p.evaluate(() => syncNow()); await wait(300); assert.deepEqual(inCloud(cloud), ['Old 0']);
});
