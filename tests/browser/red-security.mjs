// Attacks on the places where the lab builds meet: earlier copies and accounts, Reset, updates, shared text. All made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openApp, fakeCloud } from './harness.mjs';

let site, browser;
before(async () => { site = await serve(); browser = await launch(); });
after(async () => { await browser?.close(); site?.close(); });
const mk = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)(new Date());
const ledger = n => ({ months: { [mk]: { expenses: [{ id: n, name: n, amount: 100, category: 'Other', type: 'One-off', date: mk + '-02T06:00:00.000Z' }], income: [] } } });
const cloudFor = id => Object.assign(fakeCloud(), { user: { id, email: id + '@example.com' } });
const phone = () => browser.newContext({ viewport: { width: 412, height: 915 }, reducedMotion: 'reduce', timezoneId: 'Asia/Colombo', serviceWorkers: 'block' });
const open = async o => { const p = await openApp(browser, site.url, o); p.on('dialog', d => d.accept()); await p.waitForTimeout(700); return p; };
const list = async p => { await p.evaluate(() => showCopies()); return p.locator('#copiesList').textContent(); };
const owners = p => p.evaluate(async () => (await copyStore('readonly', s => s.getAll())).map(c => c.owner));

test('Reset while signed out, on a phone that had an account: the promised copy can be found and used', async () => {
  const p = await open({ ledger: ledger('SECRET one'), sync: { userId: 'user-A', lastSyncedAt: '2026-01-01T00:00:00Z' } });
  await p.evaluate(() => resetAll()); await p.waitForTimeout(300);
  await p.evaluate(() => showPage('money'));
  assert.match(await list(p), /before Reset everything/);
  await p.getByRole('button', { name: 'Use this copy' }).click(); await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => allExpenses()[0].name), 'SECRET one');
});

test('a copy made before signing up is still offered afterwards, and signing out removes it', async () => {
  const ctx = await phone(), cloud = cloudFor('user-A'); let p = await open({ context: ctx, ledger: ledger('SECRET one'), cloud, signedIn: false });
  await p.evaluate(async () => { await snapshotLedger('import'); }); await p.close();
  p = await open({ context: ctx, cloud }); assert.equal(cloud.uploads, 1);
  assert.match(await list(p), /before a restore/);
  await p.evaluate(() => signOut()); await p.waitForTimeout(200); assert.deepEqual(await owners(p), []);
});

test('another account on the same phone cannot list, open or download the first one\'s copies', async () => {
  const ctx = await phone(); let p = await open({ context: ctx, ledger: ledger('SECRET A'), cloud: cloudFor('user-A') });
  await p.evaluate(async () => { await snapshotLedger('import'); keepDamaged('SECRET damaged'); });
  assert.match(await list(p), /before a restore.*could not be read/);
  await p.close();                                               // A's sign-in runs out, so nothing was cleaned up
  const cloud = cloudFor('user-B'); p = await open({ context: ctx, cloud });
  await p.evaluate(() => document.getElementById('syncUseCloud').onclick()); await p.waitForTimeout(800);
  assert.ok((await owners(p)).includes('user-A')); assert.match(await list(p), /No earlier copies/);
  for (const id of await p.evaluate(async () => (await copyStore('readonly', s => s.getAll())).map(c => c.id))) await p.evaluate(i => recoverCopy(i), id);
  assert.equal(await p.evaluate(() => allExpenses().length), 0); assert.ok(!JSON.stringify(cloud.tables).includes('SECRET'));
  await p.evaluate(() => signOut()); await p.waitForTimeout(200); assert.match(await list(p), /No earlier copies/);
});

test('signing out removes your copies, the unreadable one too', async () => {
  const p = await open({ ledger: ledger('SECRET A'), cloud: cloudFor('user-A') });
  await p.evaluate(async () => { await snapshotLedger('import'); keepDamaged('SECRET damaged'); await signOut(); });
  assert.deepEqual(await owners(p), []); assert.equal(await p.evaluate(() => localStorage.getItem('ledger_v7_damaged')), null);
});

for (const signedIn of [false, true]) test(`Reset leaves nothing private behind except its one copy (signed ${signedIn ? 'in' : 'out'})`, async () => {
  const p = await open({ ledger: ledger('SECRET one'), cloud: cloudFor('user-A'), signedIn });
  await p.evaluate(async () => {
    localStorage.setItem('funance_reset', JSON.stringify({ email: 'SECRET@example.com', at: Date.now() })); localStorage.setItem('drive_token_v1', JSON.stringify({ t: 'SECRET', exp: Date.now() + 3e6 })); keepDamaged('SECRET');
    await (await caches.open('funance-share')).put('./shared', new Response('SECRET text'));
    buildReport(false); toast('Deleted SECRET.'); showPage('spend'); document.getElementById('expName').value = 'SECRET'; document.getElementById('impPaste').value = 'SECRET';
    await resetAll();
  }); await p.waitForTimeout(400);
  assert.deepEqual(await p.evaluate(async () => [Object.entries({ ...localStorage }).filter(([, v]) => v.includes('SECRET')).map(x => x[0]), !!(await (await caches.open('funance-share')).match('./shared')),
    document.documentElement.outerHTML.includes('SECRET'), [...document.querySelectorAll('input,textarea')].some(e => e.value.includes('SECRET'))]), [[], false, false, false]);
  assert.equal((await owners(p)).length, 1);
});

test('an app update does not reload the page while a statement or a new password is on screen', async () => {
  const update = p => p.evaluate(() => { window.__here = 1; sessionStorage.removeItem('sw-reloaded'); navigator.serviceWorker.dispatchEvent(new Event('controllerchange')); });
  const p = await open({ ledger: ledger('one') }), here = async () => { await p.waitForTimeout(500); return p.evaluate(() => !!window.__here); };
  await p.evaluate(m => { showPage('spend'); openImport(); impShow([{ date: m + '-03', name: 'Test Shop', amount: 5, dir: 'out', bal: 95 }]); }, mk);
  await update(p); assert.ok(await here(), 'the reviewed statement was thrown away');
  await p.evaluate(() => { closeImport(); document.getElementById('passNew').value = 'half typed'; }); await update(p); assert.ok(await here());
  await p.evaluate(() => { document.getElementById('passNew').value = ''; }); await update(p); assert.ok(!await here(), 'with nothing open it should update');
});

test('another website posting to the share address only fills Quick log, with the warning', async () => {
  const ctx = await browser.newContext({ timezoneId: 'Asia/Colombo', reducedMotion: 'reduce' }), p = await ctx.newPage();
  await ctx.route(u => u.origin !== new URL(site.url).origin, r => r.request().url().startsWith('http://evil.test') ? r.fulfill({ contentType: 'text/html',
    body: `<form method=post enctype=multipart/form-data action="${site.url}share"><textarea name=shared_text>Purchase at FAKE SHOP for LKR 9,000.00 on 01/12/26 has been authorised</textarea></form><script>document.forms[0].submit()</script>` }) : r.abort());
  await p.goto(site.url); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(1200);
  await p.goto('http://evil.test/').catch(() => {}); await p.waitForTimeout(3000);
  assert.ok(await p.locator('#qlOutside').isVisible());
  assert.deepEqual(await p.evaluate(async () => [qlRows.length, allExpenses().length, !!(await (await caches.open('funance-share')).match('./shared'))]), [1, 0, false]);
});
