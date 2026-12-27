// Data safety in a real browser, against a made-up server. Everything here is made up.
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve, launch, openApp, fakeCloud } from './harness.mjs';

let site, browser, open = [];
before(async () => { site = await serve(); browser = await launch(); });
after(async () => { await browser?.close(); site?.close(); });
afterEach(async () => { for (const p of open.splice(0)) await p.context().close(); });

const month = new Date().toISOString().slice(0, 7), today = new Date().toISOString();
const e = name => ({ id: name, name, amount: 100, category: 'Other', type: 'One-off', date: today });
const ledger = (...names) => ({ months: { [month]: { expenses: names.map(e), income: [] } } });
const names = d => Object.values(d.months).flatMap(m => m.expenses.map(x => x.name));
const phone = async o => { const p = await openApp(browser, site.url, o); open.push(p); p.asked = []; p.say = true;
  p.on('dialog', d => { p.asked.push(d.message()); return p.say ? d.accept() : d.dismiss(); });
  await p.evaluate(() => { SYNC_MS = 600; }); await p.waitForTimeout(400); return p; };
const add = (p, name) => p.evaluate(x => { ensureMonth(thisKey()).expenses.push(x); render(); return save(); }, e(name));
const sent = p => p.evaluate(() => { clearTimeout(pushTimer); return pushNow(); });
const local = p => p.evaluate(() => Object.values(state.months).flatMap(m => m.expenses.map(x => x.name)));
const st = p => p.evaluate(() => syncState().state);
const inCloud = c => names(c.tables.ledgers[0].data);
const wake = async p => { await p.evaluate(() => syncNow()); await p.waitForTimeout(150); };
const pick = async (p, id) => { await p.evaluate(i => document.getElementById(i).onclick(), id); await p.waitForTimeout(150); };
const copies = p => p.evaluate(async () => (await copyStore('readonly', s => s.getAll())).map(c => ({ owner: c.owner, reason: c.reason, data: JSON.parse(c.data) })));
const fill = p => p.evaluate(() => { let k = 0; for (let n = 1 << 20; n > 0;) try { localStorage.setItem('fill' + k++, 'x'.repeat(n)); } catch { n >>= 1; } });
const pair = async () => { const cloud = fakeCloud(), a = await phone({ cloud, ledger: ledger('one') }), b = await phone({ cloud }); return { cloud, a, b }; };
/* Hold writes back, to let them arrive late. */
const holdWrites = cloud => { const held = []; cloud.hook = q => { if (q.table === 'ledgers' && ['update', 'insert'].includes(q.op)) { held.push(q); return new Promise(() => {}); } }; return held; };
const arrive = (cloud, q) => { const at = q.filters.find(f => f[1] === 'updated_at')[2], r = cloud.tables.ledgers[0];
  if (r.updated_at === at) { Object.assign(r, q.body); return 1; } return 0; };

/* ---- Sync: the nine situations, and real conflicts ---- */
test('1. two devices take turns without questions', async () => {
  const { cloud, a, b } = await pair();
  assert.deepEqual(await local(b), ['one']);
  await add(b, 'two'); await sent(b); await wake(a);
  assert.deepEqual(await local(a), ['one', 'two']); assert.equal(await st(a), 'synced');
  await add(a, 'three'); assert.equal(await st(a), 'waiting'); await sent(a);
  assert.deepEqual(inCloud(cloud), ['one', 'two', 'three']);
});
test('2. a lost reply is not mistaken for another device', async () => {
  const { cloud, a } = await pair();
  cloud.mode = 'lost'; await add(a, 'two'); await sent(a); assert.equal(await st(a), 'failed');
  cloud.mode = 'ok'; await add(a, 'three'); await a.reload(); await a.waitForTimeout(900);
  assert.equal(await st(a), 'synced'); assert.deepEqual(inCloud(cloud), ['one', 'two', 'three']);
});
test('3. the very first upload can lose its reply too', async () => {
  const cloud = fakeCloud(); cloud.mode = 'lost';
  const a = await phone({ cloud, ledger: ledger('one') }); assert.equal(cloud.uploads, 1);
  cloud.mode = 'ok'; await a.reload(); await a.waitForTimeout(900);
  assert.equal(await st(a), 'synced');
});
test('4. a lost reply followed by a REAL edit elsewhere still asks', async () => {
  const { cloud, a, b } = await pair();
  cloud.mode = 'lost'; await add(a, 'two'); await sent(a); cloud.mode = 'ok';
  await wake(b); await add(b, 'fromB'); await sent(b);
  await add(a, 'three'); await sent(a);
  assert.equal(await st(a), 'choose'); assert.deepEqual(inCloud(cloud), ['one', 'two', 'fromB']);
});
test('5. another device writing between our check and our upload is not overwritten', async () => {
  const { cloud, a } = await pair();
  cloud.hook = q => { if (q.op === 'update') { cloud.hook = null; Object.assign(cloud.tables.ledgers[0], { data: ledger('one', 'fromB'), updated_at: '2031-01-01T00:00:00.000Z' }); } };
  await add(a, 'two'); await sent(a);
  assert.deepEqual(inCloud(cloud), ['one', 'fromB']); assert.equal(await st(a), 'choose');
});
test('6. an upload that arrives late cannot overwrite newer work', async () => {
  const { cloud, a, b } = await pair(), held = holdWrites(cloud);
  await add(a, 'two'); await sent(a); assert.equal(held.length, 1); cloud.hook = null;
  await add(a, 'three'); await sent(a); await wake(b); await add(b, 'fromB'); await sent(b);
  assert.equal(arrive(cloud, held[0]), 0); await wake(a);
  assert.deepEqual(await local(a), ['one', 'two', 'three', 'fromB']);
});
test('7. our late upload landing just before the retry causes no question', async () => {
  const { cloud, a } = await pair(), held = holdWrites(cloud);
  await add(a, 'two'); await sent(a);
  cloud.hook = q => { if (q.op === 'update') { cloud.hook = null; assert.equal(arrive(cloud, held[0]), 1); } };
  await add(a, 'three'); await sent(a);
  assert.equal(await st(a), 'synced'); assert.deepEqual(inCloud(cloud), ['one', 'two', 'three']);
});
test('8. a choice you threw away cannot come back late', async () => {
  const { cloud, a, b } = await pair(), held = holdWrites(cloud);
  await add(a, 'two'); await sent(a); cloud.hook = null;
  await add(b, 'fromB'); await sent(b); await wake(a); assert.equal(await st(a), 'choose');
  await pick(a, 'syncUseCloud'); assert.equal(arrive(cloud, held[0]), 0);
  assert.deepEqual(await local(a), ['one', 'fromB']);
  assert.ok((await copies(a)).some(c => names(c.data).includes('two')), 'the discarded edits are kept');
});
test('9. if the account changes while you choose, it asks again', async () => {
  const { cloud, a, b } = await pair();
  cloud.mode = 'fail'; await add(a, 'offA'); await sent(a); cloud.mode = 'ok';
  await add(b, 'offB'); await sent(b); await wake(a);
  assert.match(await a.textContent('#syncAsk'), /This device: 2 entries.*Your account: 2 entries/);
  await add(b, 'later'); await sent(b); await pick(a, 'syncUseLocal');
  assert.equal(await st(a), 'choose'); assert.deepEqual(inCloud(cloud), ['one', 'offB', 'later']);
  await pick(a, 'syncUseLocal'); assert.deepEqual(inCloud(cloud), ['one', 'offA']); assert.equal(await st(a), 'synced');
  assert.ok((await copies(a)).some(c => names(c.data).includes('later')), 'the replaced account copy is kept');
});
test('a plain conflict between two offline devices still asks', async () => {
  const { cloud, a, b } = await pair();
  cloud.mode = 'fail'; await add(a, 'offA'); await sent(a); cloud.mode = 'ok';
  await add(b, 'offB'); await sent(b); await a.reload(); await a.waitForTimeout(900);
  assert.equal(await st(a), 'choose'); assert.deepEqual(inCloud(cloud), ['one', 'offB']);
});
test('works when the database writes times its own way, with microseconds', async () => {
  const cloud = fakeCloud(), a = await phone({ cloud, ledger: ledger('one') }), r = cloud.tables.ledgers[0];
  const pg = t => t.replace('Z', '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') + '+00:00';
  const strict = () => { cloud.hook = q => { if (q.op !== 'update') return;
    if (q.filters.find(f => f[1] === 'updated_at')[2] !== r.updated_at) return { data: [], error: null };   // exact text only
    Object.assign(r, q.body, { updated_at: pg(q.body.updated_at) }); return { data: [{ updated_at: r.updated_at }], error: null }; }; };
  r.updated_at = pg(r.updated_at); strict();
  for (const n of ['two', 'three']) { await add(a, n); await sent(a); assert.equal(await st(a), 'synced'); }
  Object.assign(r, { updated_at: '2031-01-01T00:00:00.123456+00:00', data: ledger('micro') });     // set by the server's own clock
  await wake(a); assert.deepEqual(await local(a), ['micro']);
  await add(a, 'four'); await sent(a); assert.deepEqual(names(r.data), ['micro', 'four']); assert.equal(await st(a), 'synced');
});
test('a request that never answers does not block later uploads', async () => {
  const { cloud, a } = await pair();
  cloud.mode = 'hang'; await add(a, 'two'); await sent(a); assert.equal(await st(a), 'failed');
  cloud.mode = 'ok'; await add(a, 'three'); await sent(a);
  assert.equal(await st(a), 'synced'); assert.deepEqual(inCloud(cloud), ['one', 'two', 'three']);
});
test('a copy the database refuses is explained in plain words', async () => {
  const { cloud, a } = await pair();
  cloud.hook = q => q.op === 'update' ? { data: null, error: { code: '23514', message: 'violates check constraint' } } : undefined;
  await add(a, 'two'); await sent(a);
  const s = await a.evaluate(() => syncState()); assert.equal(s.state, 'failed'); assert.match(s.detail, /did not accept/); assert.doesNotMatch(s.detail, /constraint/);
  assert.ok(Date.now() - s.since < 60000);
});
test('syncState: signed out, offline, and since stays with the oldest edit', async () => {
  const p = await phone({ ledger: ledger('one') }); assert.deepEqual(await p.evaluate(() => syncState()), { state: 'signedout', since: null, detail: '' });
  const { a } = await pair(); await a.context().setOffline(true); await add(a, 'x'); const first = await a.evaluate(() => syncState());
  assert.equal(first.state, 'offline'); await a.waitForTimeout(30); await add(a, 'y');
  assert.equal(await a.evaluate(() => syncState().since), first.since);
});

/* ---- Bank texts are deleted last ---- */
const withTexts = async () => { const cloud = fakeCloud(), a = await phone({ cloud, ledger: ledger('one') });
  cloud.tables.funance_sms = ['s1', 's2'].map(id => ({ id, text: 'made up', received_at: today })); return { cloud, a }; };
const left = c => c.tables.funance_sms.length;
test('phone full: nothing claims to be saved, no text is deleted, nothing is uploaded', async () => {
  const { cloud, a } = await withTexts(); await fill(a); const ups = cloud.uploads;
  assert.equal(await a.evaluate(x => { ensureMonth(thisKey()).expenses.push({ ...x, note: 'y'.repeat(5000) }); const ok = save(); toast('Added 1 expense.'); clearLater('funance_sms', ['s1', 's2']); return ok; }, e('big')), false);
  assert.match(await a.textContent('#toastMsg'), /Not saved/); assert.equal(await st(a), 'storage');
  await sent(a); await a.waitForTimeout(300); assert.equal(left(cloud), 2); assert.equal(cloud.uploads, ups);
  await a.evaluate(() => { Object.keys(localStorage).filter(k => k.startsWith('fill')).forEach(k => localStorage.removeItem(k)); return save(); });   // room again
  await sent(a); await a.waitForTimeout(200); assert.equal(left(cloud), 0); assert.ok(inCloud(cloud).includes('big'));
});
test('texts wait for the upload, survive closing the app, then go', async () => {
  const { cloud, a } = await withTexts(); cloud.mode = 'fail'; await add(a, 'two'); await a.evaluate(() => clearLater('funance_sms', ['s1', 's2'])); await sent(a);
  cloud.mode = 'fail'; assert.equal(left(cloud), 2); cloud.mode = 'ok';
  await a.reload(); await a.waitForTimeout(900); assert.equal(left(cloud), 0);
});
test('texts wait until Undo has expired, and Undo keeps them', async () => {
  const { cloud, a } = await withTexts();
  await a.evaluate(x => { const before = JSON.stringify(state); ensureMonth(thisKey()).expenses.push(x); save(); toast('Added.', before, { rows: [], sms: ['s1'], text: '' }); window.undoUntil = Date.now() + 1200; clearLater('funance_sms', ['s1']); }, e('two'));
  await sent(a); await a.waitForTimeout(200); assert.equal(left(cloud), 2, 'uploaded, but Undo is still possible');
  await a.waitForTimeout(1300); assert.equal(left(cloud), 1);
  await a.evaluate(x => { const before = JSON.stringify(state); ensureMonth(thisKey()).expenses.push(x); save(); toast('Added.', before, { rows: [], sms: ['s2'], text: '' }); window.undoUntil = Date.now() + 700; clearLater('funance_sms', ['s2']); }, e('three'));
  await sent(a); await a.evaluate(() => undoDelete()); await sent(a); await a.waitForTimeout(1000);
  assert.equal(left(cloud), 1); assert.deepEqual(inCloud(cloud), ['one', 'two']);
});

/* ---- Nothing is replaced without a copy ---- */
const dir = await mkdtemp(join(tmpdir(), 'funance-'));
const restore = async (p, data) => { const f = join(dir, 'b.json'); await writeFile(f, typeof data === 'string' ? data : JSON.stringify(data));
  const [c] = await Promise.all([p.waitForEvent('filechooser'), p.evaluate(() => importJSON())]); await c.setFiles(f); await p.waitForTimeout(400); };
test('restore shows counts, warns about an empty file, and can be taken back', async () => {
  const p = await phone({ ledger: ledger('one', 'two') });
  p.say = false; await restore(p, { months: {} }); assert.match(p.asked.at(-1), /EMPTY/); assert.deepEqual(await local(p), ['one', 'two']);
  p.say = true; const bad = ledger('new'); bad.months[month].expenses.push({ ...e('undated'), date: 'nope' }, { ...e('odd'), amount: 'abc' });
  await restore(p, bad); assert.match(p.asked.at(-1), /has 2 entries/); assert.match(p.asked.at(-1), /1 of its rows have no usable date/); assert.match(p.asked.at(-1), /1 amounts could not be read/);
  assert.deepEqual(await local(p), ['new', 'odd']);
  await p.evaluate(() => showCopies()); assert.match(await p.textContent('#copiesList'), /2 entries, 0 accounts, before a restore/);
  await p.evaluate(() => document.querySelector('#copiesList button').onclick()); await p.waitForTimeout(400); assert.deepEqual(await local(p), ['one', 'two']);
  await restore(p, '{"months":'); assert.match(p.asked.at(-1), /Import failed/); assert.deepEqual(await local(p), ['one', 'two']); assert.deepEqual(p.errors, []);
});
test('Reset keeps a copy, and only the last 3 are kept', async () => {
  const p = await phone({ ledger: ledger('one') }); await p.evaluate(() => resetAll()); assert.deepEqual(await local(p), []);
  assert.deepEqual((await copies(p)).map(c => names(c.data)), [['one']]);
  for (const n of ['a', 'b', 'c']) await p.evaluate(d => snapshotLedger('import', d), ledger(n));
  assert.deepEqual((await copies(p)).map(c => names(c.data)[0]), ['a', 'b', 'c']);
  await p.evaluate(() => copyStore('readwrite', s => { s.add({ at: Date.now() - 31 * 864e5, owner: '', data: '{}' }); })); await p.reload(); await p.waitForTimeout(500);
  assert.equal((await copies(p)).length, 3, 'a 31 day old copy is dropped on start');
});
test('if no copy can be made, it asks before going on', async () => {
  const p = await phone({ ledger: ledger('one') }); await p.evaluate(() => { copyStore = () => Promise.reject(new Error('no')); });
  await p.evaluate(() => { window.n = 0; window.confirm = m => ++n === 1; return resetAll(); }); assert.deepEqual(await local(p), ['one']);
});
test('copies are never offered to another account, and signing out removes your own', async () => {
  const cloud = fakeCloud(), p = await phone({ cloud, ledger: ledger('mine') }); await p.evaluate(() => snapshotLedger('import'));
  assert.equal((await copies(p))[0].owner, 'user-1');
  const seen = () => p.evaluate(async () => (await myCopies()).length); assert.equal(await seen(), 1);
  await p.evaluate(() => { sbUser = { id: 'user-2', email: 'two@example.com' }; }); assert.equal(await seen(), 0);
  await p.evaluate(() => { sbUser = { id: 'user-1', email: 'test@example.com' }; return signOut(); }); assert.equal((await copies(p)).length, 0);
  assert.deepEqual(await local(p), ['mine']);
});
test('another account starting empty: the old owner keeps a copy, the new one cannot see it', async () => {
  const cloud = fakeCloud(); cloud.user = { id: 'user-2', email: 'two@example.com' };
  const p = await phone({ cloud, ledger: ledger('hers'), sync: { userId: 'user-1', dirty: true } });
  assert.equal(await st(p), 'choose'); await pick(p, 'syncUseCloud');
  assert.deepEqual(await local(p), []); assert.equal((await copies(p))[0].owner, 'user-1'); assert.equal(await p.evaluate(async () => (await myCopies()).length), 0);
});
test('an account emptied elsewhere empties this device, but a copy stays', async () => {
  const { a, b } = await pair(); await b.evaluate(() => resetAll()); await sent(b); await wake(a);
  assert.deepEqual(await local(a), []); assert.deepEqual((await copies(a)).map(c => names(c.data)), [['one']]);
});

/* ---- Unreadable save, Google Drive ---- */
test('an unreadable save with no room at all: it does not claim a copy was kept', async () => {
  const p = await phone({}); await p.evaluate(() => localStorage.setItem('ledger_v7', '{bad' + 'y'.repeat(300000))); await fill(p);
  await p.reload(); await p.waitForTimeout(900); assert.match(await p.textContent('#toastMsg'), /no room to keep a copy/);
  assert.equal(await p.evaluate(() => localStorage.getItem('ledger_v7').length), 300004, 'still there until something is saved');
});
test('an unreadable save on a nearly full phone: the copy is really kept', async () => {
  const p = await phone({}); await p.evaluate(() => { localStorage.setItem('spare', 'z'.repeat(200)); localStorage.setItem('ledger_v7', '{bad' + 'y'.repeat(300000)); }); await fill(p); await p.evaluate(() => localStorage.removeItem('spare'));
  await p.reload(); await p.waitForTimeout(900);
  assert.equal(await p.evaluate(() => (localStorage.getItem('ledger_v7_damaged') || '').length), 300004); assert.match(await p.textContent('#toastMsg'), /A copy was kept/);
});
const drive = async (p, when = '2026-01-02T00:00:00Z') => { const puts = []; await p.route('https://www.googleapis.com/**', r => { const q = r.request();
  if (q.method() === 'PATCH') { puts.push(q.postData()); return r.fulfill({ json: { id: 'f1' } }); } return r.fulfill({ json: { files: [{ id: 'f1', modifiedTime: when }] } }); });
  await p.evaluate(() => setCachedToken('made-up')); return puts; };
test('an empty phone cannot quietly replace the Drive backup', async () => {
  const p = await phone({}), puts = await drive(p); p.say = false;
  await p.evaluate(() => driveBackupNow()); assert.match(p.asked[0], /EMPTY/); assert.equal(puts.length, 0); assert.match(await p.textContent('#driveMsg'), /not touched/);
  await p.evaluate(() => { state.driveConnected = true; state.driveFileId = 'f1'; return maybeWeeklyBackup(); }); assert.equal(puts.length, 0); assert.equal(p.asked.length, 1, 'the weekly one never asks');
  p.say = true; await p.evaluate(() => driveBackupNow()); assert.equal(puts.length, 1);
});
test('a normal Drive backup asks nothing, and a late weekly one says so', async () => {
  const p = await phone({ ledger: { ...ledger('one'), driveConnected: true, driveFileId: 'f1', lastBackupTimestamp: Date.now() - 9 * 864e5 } });
  assert.match(await p.textContent('#driveLast'), /overdue/); const puts = await drive(p);
  await p.evaluate(() => driveBackupNow()); assert.equal(puts.length, 1); assert.equal(p.asked.length, 0); assert.doesNotMatch(await p.textContent('#driveLast'), /overdue/);
});
