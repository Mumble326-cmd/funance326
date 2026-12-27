// Things found by using the merged app as a normal person would. Everything is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openApp, fakeCloud } from './harness.mjs';

let site, browser;
before(async () => { site = await serve(); browser = await launch(); });
after(async () => { await browser?.close(); site?.close(); });

const me = { id: 'user-1', email: 'test@example.com' };
const LINK = '#access_token=made.up.key&expires_in=3600&refresh_token=x&token_type=bearer&type=recovery';
const ledger = { months: {}, liquids: [{ id: 'a', name: 'Test Bank', amount: 100, cur: 'LKR' }] };
const sync = { userId: 'user-1', lastSyncedAt: '2026-12-20T10:00:00Z' };
const word = p => p.locator('#saveState').textContent();
const phone = () => browser.newContext({ viewport: { width: 412, height: 915 }, reducedMotion: 'reduce', serviceWorkers: 'block' });

for (const [name, s] of [['signed out after having an account', sync], ['never had an account', undefined]])
  test('Reset everything keeps a copy you can really find: ' + name, async () => {
    const cloud = fakeCloud(), p = await openApp(browser, site.url, { ledger, sync: s, cloud, signedIn: false });
    p.on('dialog', d => d.accept());
    await p.evaluate(() => { showPage('money'); return resetAll(); });
    assert.equal(await word(p), 'saved on phone');           // no account left on this device, so nothing is overdue
    await p.evaluate(() => showCopies());
    assert.equal(await p.locator('#copiesList button').count(), 1);
    await p.locator('#authEmail').fill(me.email); await p.locator('#authPass').fill('made-up-pass');
    await p.getByRole('button', { name: 'Sign in', exact: true }).click(); await p.waitForTimeout(600);
    await p.evaluate(() => showCopies());
    assert.equal(await p.locator('#copiesList button').count(), 1, 'can still be found');
    await p.locator('#copiesList button').click(); await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => state.liquids[0].amount), 100);
  });

test('a copy from Reset while signed out stays hidden from a different account', async () => {
  const cloud = fakeCloud(); cloud.user = { id: 'user-2', email: 'other@example.com' };
  const p = await openApp(browser, site.url, { ledger, sync, cloud, signedIn: false }); p.on('dialog', d => d.accept());
  await p.evaluate(() => { showPage('money'); return resetAll(); });
  await p.evaluate(() => { window.__user = { id: 'user-2', email: 'other@example.com' }; });
  await p.locator('#authEmail').fill('other@example.com'); await p.locator('#authPass').fill('made-up-pass');
  await p.getByRole('button', { name: 'Sign in', exact: true }).click(); await p.waitForTimeout(600);
  assert.match(await p.locator('#syncStatus').textContent(), /other@example/);
  await p.evaluate(() => showCopies()); assert.equal(await p.locator('#copiesList button').count(), 0);
});

test("another account's copies stay hidden", async () => {
  const p = await openApp(browser, site.url, { ledger, sync, cloud: fakeCloud(), signedIn: false });
  await p.evaluate(async () => { await snapshotLedger('cloud', state, 'user-7'); await showCopies(); });
  assert.equal(await p.locator('#copiesList button').count(), 0);
});

test('cancelling a password reset says signed out, not syncing', async () => {
  const ctx = await phone(), cloud = fakeCloud(); let p = await openApp(browser, site.url, { context: ctx, ledger, sync, cloud, signedIn: false });
  await p.evaluate(async () => { showPage('money'); document.getElementById('authEmail').value = 'test@example.com'; await forgotPassword(); }); await p.close();
  p = await openApp(browser, site.url, { context: ctx, cloud, signedIn: false, linkUser: me, path: LINK }); await p.waitForTimeout(500);
  assert.equal(await word(p), 'signed out');
  await p.getByRole('button', { name: 'Cancel' }).click(); await p.waitForTimeout(200);
  assert.equal(await word(p), 'signed out');
});

test('a second open window does not sign in or upload before the new password is saved', async () => {
  const cloud = fakeCloud(), p = await openApp(browser, site.url, { ledger, cloud, signedIn: false });
  await p.evaluate(async () => { document.getElementById('authEmail').value = 'test@example.com'; await forgotPassword(); });
  // The real library tells every open window about the link, and again when a window comes back to the front.
  await p.evaluate(u => { onAuth('PASSWORD_RECOVERY', { user: u });
    localStorage.setItem('funance_reset', JSON.stringify({ email: u.email, at: Date.now(), open: true })); onAuth('SIGNED_IN', { user: u }); }, me);
  await p.waitForTimeout(600);
  assert.equal(cloud.uploads, 0); assert.match(await p.locator('#syncStatus').textContent(), /Not signed in/);
  await p.evaluate(u => { localStorage.removeItem('funance_reset'); onAuth('SIGNED_IN', { user: u }); }, me); await p.waitForTimeout(600);
  assert.equal(cloud.uploads, 1, 'finished in the other window: now it may sync');
});

test('sign-in problems are said in plain words', async () => {
  const p = await openApp(browser, site.url, { cloud: fakeCloud(), signedIn: false });
  const say = e => p.evaluate(e => authSay(e), e);
  assert.match(await say({ status: 400, code: 'invalid_credentials', message: 'Invalid login credentials' }), /Wrong email or password/);
  assert.match(await say({ status: 0, message: 'Failed to fetch' }), /Could not reach the server/);
  assert.match(await say({ status: 400, code: 'email_not_confirmed', message: 'Email not confirmed' }), /link in your email/);
  assert.equal(await say({ status: 422, message: 'Something else' }), 'Something else');
});
