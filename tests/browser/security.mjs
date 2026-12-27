// Password reset, shared text, and hostile data on every screen. Everything is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openApp, fakeCloud } from './harness.mjs';

let site, browser;
before(async () => { site = await serve(); browser = await launch(); });
after(async () => { await browser?.close(); site?.close(); });

const LINK = '#access_token=made.up.key&expires_in=3600&refresh_token=x&token_type=bearer&type=recovery';
const me = { id: 'user-1', email: 'test@example.com' }, attacker = { id: 'user-9', email: 'attacker@example.com' };
const ledger = { months: {}, liquids: [{ id: 'a', name: 'Test Bank', amount: 100, cur: 'LKR' }] };
const msg = p => p.locator('#syncMsg').textContent();
const phone = () => browser.newContext({ viewport: { width: 412, height: 915 }, reducedMotion: 'reduce', timezoneId: 'Asia/Colombo', serviceWorkers: 'block' });
/* A phone where "Forgot password" was tapped for `email`, then the emailed link opened. */
async function afterLink({ email = me.email, linkUser = me, cloud = fakeCloud(), asked = true } = {}) {
  const ctx = await phone(); let p;
  p = await openApp(browser, site.url, { context: ctx, ledger, cloud, signedIn: false });
  if (asked) await p.evaluate(async e => { showPage('money'); document.getElementById('authEmail').value = e; await forgotPassword(); }, email);
  await p.close();
  p = await openApp(browser, site.url, { context: ctx, cloud, signedIn: false, linkUser, path: LINK });
  await p.waitForTimeout(600);
  return { p, cloud, ctx };
}

/* ---- Forgot password ---- */
test('forgot password: fixed address, and the same words whatever the server says', async () => {
  const p = await openApp(browser, site.url, { ledger, cloud: fakeCloud(), signedIn: false }), said = [];
  await p.evaluate(() => showPage('money'));
  await p.getByRole('button', { name: 'Forgot password?' }).click();
  assert.match(await msg(p), /Type your email/);
  await p.locator('#authEmail').fill('Test@Example.com');
  for (const err of [null, { status: 429, message: 'only once every 60 seconds' }, { status: 400, message: 'User not found' }]) {
    await p.evaluate(e => { window.__resetError = e; }, err);
    await p.getByRole('button', { name: 'Forgot password?' }).click(); await p.waitForTimeout(50);
    said.push(await msg(p));
  }
  assert.equal(new Set(said).size, 1); assert.match(said[0], /If that email has an account/);
  assert.deepEqual(await p.evaluate(() => window.__reset[1]), { redirectTo: 'https://mumble326-cmd.github.io/funance326/' });
  await p.evaluate(() => { window.__resetError = { status: 0, message: 'Failed to fetch' }; return forgotPassword(); });
  assert.match(await msg(p), /Could not reach the server/);
});

test('reset link: asks for the password, syncs nothing before it, and clears the address', async () => {
  const { p, cloud } = await afterLink();
  assert.ok(await p.locator('#passNew').isVisible()); assert.ok(!await p.locator('#passNow').isVisible()); assert.ok(!await p.locator('#authForm').isVisible());
  assert.match(await p.locator('#passFor').textContent(), /test@example\.com/);
  assert.ok(!p.url().includes('access_token'));
  await p.evaluate(() => { state.liquids[0].amount = 250; save(); return Promise.all([syncNow(), pushNow()]); });
  await p.waitForTimeout(2500);
  assert.equal(cloud.uploads, 0, 'nothing may be uploaded before the new password is saved');
  await p.locator('#passNew').fill('short'); await p.getByRole('button', { name: 'Save new password' }).click();
  assert.match(await msg(p), /8 or more/); assert.equal(await p.evaluate(() => window.__updated), undefined);
  await p.locator('#passNew').fill('made-up-pass'); await p.getByRole('button', { name: 'Save new password' }).click();
  await p.waitForTimeout(3000);
  assert.deepEqual(await p.evaluate(() => [window.__updated[0].password, window.__signOuts, window.authHold, localStorage.getItem('funance_reset')]), ['made-up-pass', ['others'], false, null]);
  assert.equal(cloud.tables.ledgers[0].data.liquids[0].amount, 250);
  assert.match(await p.locator('#syncStatus').textContent(), /Signed in as test@example\.com/);
  assert.ok(!await p.locator('#passForm').isVisible()); assert.deepEqual(p.errors, []);
});

test('reset link: closing the app before choosing a password does not skip it', async () => {
  const { p, cloud } = await afterLink();
  await p.goto(site.url); await p.waitForTimeout(800);
  assert.ok(await p.locator('#passNew').isVisible()); assert.equal(cloud.uploads, 0);
  await p.getByRole('button', { name: 'Cancel' }).click(); await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => window.authHold), false); assert.match(await p.locator('#syncStatus').textContent(), /Not signed in/);
  await p.reload(); await p.waitForTimeout(500);
  assert.ok(!await p.locator('#passNew').isVisible()); assert.equal(cloud.uploads, 0);
});

test('a reset link nobody here asked for is ignored', async () => {
  const { p, cloud } = await afterLink({ asked: false, linkUser: attacker });
  assert.match(await p.locator('#syncStatus').textContent(), /Not signed in/); assert.match(await msg(p), /browser where you asked/);
  assert.ok(!p.url().includes('access_token')); assert.equal(cloud.uploads, 0);
});

test('a reset link for another account never gets your ledger', async () => {
  const { p, cloud } = await afterLink({ linkUser: attacker });
  assert.match(await p.locator('#syncStatus').textContent(), /Not signed in/); assert.match(await msg(p), /different email/);
  await p.evaluate(() => { state.liquids[0].amount = 1; save(); }); await p.waitForTimeout(2500);
  assert.equal(cloud.uploads, 0); assert.equal(await p.evaluate(() => localStorage.getItem('__ses')), null);
});

test('an expired link says so', async () => {
  const p = await openApp(browser, site.url, { ledger, cloud: fakeCloud(), signedIn: false, path: '#error=access_denied&error_code=otp_expired&error_description=x' });
  assert.match(await msg(p), /expired or was already used/); assert.ok(!p.url().includes('error')); assert.ok(await p.locator('#authEmail').isVisible());
});

test('change password needs the current one', async () => {
  const cloud = fakeCloud(), p = await openApp(browser, site.url, { ledger, cloud });
  await p.waitForTimeout(500); await p.evaluate(() => { showPage('money'); window.__badPass = true; });
  await p.getByRole('button', { name: 'Change password' }).click();
  await p.locator('#passNow').fill('wrong'); await p.locator('#passNew').fill('made-up-pass');
  await p.getByRole('button', { name: 'Save new password' }).click(); await p.waitForTimeout(100);
  assert.match(await msg(p), /not your current/); assert.equal(await p.evaluate(() => window.__updated), undefined);
  await p.evaluate(() => { window.__badPass = false; });
  await p.getByRole('button', { name: 'Save new password' }).click(); await p.waitForTimeout(100);
  assert.deepEqual(await p.evaluate(() => [window.__updated[0].password, window.__signOuts, document.getElementById('passNew').value]), ['made-up-pass', ['others'], '']);
  assert.ok(await p.locator('#passBtn').isVisible());
});

/* ---- Text from outside ---- */
test('shared text is labelled until it is cleared, and your own paste is not', async () => {
  const p = await openApp(browser, site.url, { ledger, path: '?shared_text=' + encodeURIComponent('test cafe 500') }), note = p.locator('#qlOutside');
  await p.waitForTimeout(1800);
  assert.ok(await note.isVisible()); assert.equal(await p.evaluate(() => allExpenses().length), 0);
  await p.locator('#qlCard').getByRole('button', { name: 'Parse' }).click(); assert.ok(await note.isVisible());
  await p.locator('#qlCard').getByRole('button', { name: 'Clear', exact: true }).click(); assert.ok(!await note.isVisible());
  await p.locator('#qlText').fill('test cafe 600'); await p.locator('#qlCard').getByRole('button', { name: 'Parse' }).click();
  assert.ok(!await note.isVisible());
});

/* ---- Hostile data: a backup, an account copy and bank texts that try to run code ---- */
const P = `"'><img data-pwn src=x onerror="window.__pwn=1"><svg data-pwn onload=window.__pwn=1>');window.__pwn=1;('`;
const day = back => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - back); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-02`; };
function hostile() {
  // Browsers ignore brackets in a date, so a "valid" date can carry markup too.
  const e = (i, category, type, amount, on) => ({ id: P + i, name: P + i, amount, category, type, date: `${on} (${P.replace(/[()]/g, '')})`, day: i % 2 ? on + P : P, time: P, card: P, src: P, note: P,
    acctId: P + 'a', acctCur: P, acctDeduct: P, fx: { cur: P, amt: P }, ref: P });
  const month = on => ({ expenses: [0, 1, 2].map(i => e(i, P + 'cat', 'One-off', 20000, on)).concat([3, 4, 5, 6, 7, 8].map(i => e(i, P + 'cat', 'One-off', 300, on)), [9, 10].map(i => e(i, P + 'reg', 'Recurring', 500, on)), e(11, 'Other', P, 700, on), e(12, 'Savings', P, 700, on)),
    income: [e(20, P, 'Salary', 90000, on), e(21, P, P, 900, on)], transfers: [e(30, P, P, 100, on)] });
  return { months: { [day(0).slice(0, 7)]: month(day(0)), [day(1).slice(0, 7)]: month(day(1)), [P]: month(day(0)) }, categories: [P + 'cat', P + 'reg', 'Other', P], currencies: ['LKR', P, 'USD'], rates: { [P]: P, USD: 300 },
    viewCur: P, baselineCur: P, incomeBaseline: P, budgets: { [P + 'cat']: P, [P + 'reg']: 100 }, acctExclude: [P], payday: P, driveHint: P, quickAcct: P,
    liquids: [{ id: P + 'a', name: P, amount: P, cur: P, savings: P }, { id: P + 'b', name: P, amount: 5, cur: 'USD', savings: true }], goals: [{ id: P, name: P, target: 1000, saved: 10 }],
    checked: { [day(0).slice(0, 7)]: [P, 2, 2], [P]: [P] }, paidTicks: { [day(0).slice(0, 7)]: [P, P + 9, { a: P }], [P]: P },
    rules: [{ id: P, kw: P, cat: P, type: P }], aliases: [{ has: 'x', name: P }], cancels: [P], cancelledKeys: [P],
    balanceLog: [{ id: P, date: day(0), acctId: P, name: P, cur: P, from: 1, to: 500, by: P, explained: P }] };
}
/* Every screen in turn. Returns the ones where injected markup or code appeared. */
async function tour(p, texts) {
  const bad = []; await p.evaluate(() => { window.__csp = []; addEventListener('securitypolicyviolation', e => __csp.push(e.violatedDirective + ' ' + e.blockedURI)); });
  const steps = {
    home: () => showPage('home'), spending: () => showPage('spend'), edit: () => openEdit('expenses', allExpenses()[0].id), 'edit income': () => openEdit('income', viewMonth().income[0].id),
    search: () => { closeEdit(); setExpQuery('img'); }, 'no match': () => setExpQuery('<img data-pwn src=x>zz'), pie: () => { setExpQuery(''); showChart('pie'); }, trend: () => showChart('trend'), money: () => showPage('money'),
    'month report': () => buildReport(false), 'all report': () => buildReport(true), 'last month': () => { document.getElementById('report').remove(); stepMonth(-1); }, 'last month report': () => buildReport(false), 'this month': () => stepMonth(1),
    'quick log': t => { showPage('home'); document.getElementById('qlCard').open = true; document.getElementById('qlText').value = t; qlParse(); },
    'update file': async t => { showPage('spend'); openImport(); const h = t.split('\n')[0]; await impFromJson(new File([JSON.stringify({ funance_update: 1, rows: ['out', 'in'].map((dir, i) => ({ date: new Date().toISOString().slice(0, 10), dir, name: h, amount: 5 + i, category: h, type: h, note: h, ref: h + i })) })], 'a.json')); },
    replay: () => openStory(),
  };
  const look = async name => { await p.waitForTimeout(120); if (await p.evaluate(() => (window.__pwn || 0) + document.querySelectorAll('[data-pwn]').length)) bad.push(name); };
  for (const [name, f] of Object.entries(steps)) { await p.evaluate(`(${f})(${JSON.stringify(texts)})`); await look(name); }
  assert.ok(await p.locator('#story').count(), 'the replay must really have opened');
  for (let i = 0; i < 7; i++) { await p.keyboard.press('ArrowRight'); await p.waitForTimeout(250); await look('replay scene ' + i); }
  // Run every button's own code that carries hostile text.
  const fired = await p.evaluate(() => { window.confirm = () => false; window.prompt = () => null; let n = 0;
    for (const a of [...document.querySelectorAll('[onclick]')].map(b => b.getAttribute('onclick')).filter(a => a.includes('pwn'))) { n++; try { new Function(a)(); } catch {} } return n; });
  await look('buttons'); assert.deepEqual(await p.evaluate(() => __csp), [], 'the page asked for something its own policy blocks');
  return { bad, fired };
}
const TEXTS = [P, `Purchase at ${P} for LKR 500.00 on 01/12/26 08:15 PM has been authorised`, `Purchase at ${P} for USD 5.00 on 01/12/26 has been authorised`, `Your transaction at ${P} has been cancelled`, 'LKR 50.00 credited to A/c 1'].join('\n\n');
const importIt = (p, data) => p.evaluate(d => { useBackup(d); }, data);

test('a hostile backup shows as plain text on every screen', async () => {
  const p = await openApp(browser, site.url, {}); await importIt(p, hostile());
  assert.equal(await p.evaluate(() => allExpenses().length), 26);
  const { bad, fired } = await tour(p, TEXTS);
  assert.deepEqual(bad, []); assert.ok(fired > 15, 'expected many buttons to test, got ' + fired); assert.deepEqual(p.errors, []);
});

/* An earlier copy is stored as it was, so a hostile one must be harmless when listed AND when brought back. */
test('a hostile earlier copy shows as plain text, and so does the ledger it restores', async () => {
  const p = await openApp(browser, site.url, { ledger }); p.on('dialog', d => d.accept());
  const id = await p.evaluate(([data, P]) => copyStore('readwrite', s => s.add({ at: Date.now(), reason: P, owner: '', size: P, data })), [JSON.stringify(hostile()), P]);
  await p.evaluate(() => showCopies());
  assert.ok((await p.locator('#copiesList').textContent()).includes('data-pwn')); assert.equal(await p.locator('[data-pwn]').count(), 0);
  await p.evaluate(i => recoverCopy(i), id); await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => allExpenses().length), 26);
  const { bad } = await tour(p, TEXTS); assert.deepEqual(bad, []); assert.deepEqual(p.errors, []);
});

test('a hostile note about unsent changes does no harm', async () => {
  const cloud = fakeCloud(), p = await openApp(browser, site.url, { cloud, ledger, sync: { userId: 'user-1', dirty: true, since: P, lastSyncedAt: P, pending: { user: 'user-1', at: [P] }, clear: { funance_sms: [P], funance_inbox: [P] } } });
  await p.waitForTimeout(1200); await p.evaluate(() => { showPage('home'); drawSyncStatus(); });
  assert.equal(await p.evaluate(() => (window.__pwn || 0) + document.querySelectorAll('[data-pwn]').length), 0); assert.deepEqual(p.errors, []);
});

test('a hostile account copy, inbox and bank texts show as plain text', async () => {
  const cloud = fakeCloud(), on = day(0);
  cloud.tables.ledgers.push({ user_id: 'user-1', data: hostile(), updated_at: new Date().toISOString() });
  cloud.tables.funance_inbox.push({ id: P, user_id: 'user-1', ref: P, date: on, dir: 'out', name: P, amount: 5, category: P, type: P, note: P });
  TEXTS.split('\n\n').forEach((text, i) => cloud.tables.funance_sms.push({ id: P + i, user_id: 'user-1', text, received_at: new Date().toISOString() }));
  const p = await openApp(browser, site.url, { cloud }); await p.waitForTimeout(1000);
  assert.equal(await p.evaluate(() => allExpenses().length), 26);
  const { bad } = await tour(p, TEXTS); assert.deepEqual(bad, []);
  for (const f of ['reviewInbox()', 'reviewSms()', 'qlCommit()']) { await p.evaluate(`document.getElementById('story')?.remove();${f}`); await p.waitForTimeout(150);
    assert.equal(await p.evaluate(() => (window.__pwn || 0) + document.querySelectorAll('[data-pwn]').length), 0, f); }
  assert.deepEqual(p.errors, []);
});

test('proof that the hostile test works: with esc() switched off, it is caught', async () => {
  const off = html => { const out = html.replace(/function esc\(s\)\{ return .*\n/, 'function esc(s){ return String(s); }\n'); assert.notEqual(out, html); return out; };
  const p = await openApp(browser, site.url, { patch: off }); await importIt(p, hostile()).catch(() => {});
  assert.ok(await p.evaluate(() => (window.__pwn || 0) + document.querySelectorAll('[data-pwn]').length) > 0);
});
