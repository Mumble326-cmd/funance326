import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openApp, fakeCloud } from './harness.mjs';

let site, browser;
before(async () => { site = await serve(); browser = await launch(); });
after(async () => { await browser?.close(); site?.close(); });

const HOUR = 36e5;
const ledger = () => {
  const now = new Date(), key = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  const e = (id, name, category, amount) => ({ id, name, category, amount, type: 'One-off', date: now.toISOString() });
  return { categories: ['Food', 'Transport', 'Other'], budgets: { Food: 5000 },
    months: { [key]: { expenses: [e('e1', 'Corner Bistro', 'Food', 900), e('e2', 'City Cabs', 'Transport', 400)], income: [{ id: 'i1', name: 'Salary', type: 'Salary', amount: 9000, date: now.toISOString() }],
      transfers: [{ id: 't1', name: 'Deposit', amount: 100, date: now.toISOString() }] } },
    liquids: [{ id: 'a', name: 'Test Bank', amount: 100, cur: 'LKR' }, { id: 'b', name: 'Cash', amount: 50, cur: 'LKR' }],
    goals: [{ id: 'g', name: 'Holiday', target: 1000, saved: 100 }], rules: [{ id: 'r', kw: 'bistro', cat: 'Food' }] };
};
const setSync = (p, state, ago, detail = '') => p.evaluate(([state, ago, detail]) => {
  const since = ago == null ? null : Date.now() - ago; window.syncState = () => ({ state, since, detail }); drawSyncStatus(); }, [state, ago, detail]);
const seen = p => p.evaluate(() => ({ word: document.getElementById('saveState').textContent, warn: document.getElementById('saveState').classList.contains('warn'),
  card: document.getElementById('alertCard').hidden ? null : document.getElementById('alertText').textContent, cards: [...document.querySelectorAll('#page-home .alert')].filter(x => !x.hidden).length }));

test('sync status: right word, and a Home card only when it matters', async () => {
  const p = await openApp(browser, site.url, { ledger: ledger() });
  for (const [state, ago, word, warn, card] of [
    ['synced', null, 'synced', false, null],
    ['waiting', 5e3, 'syncing…', false, null],
    ['waiting', 3 * 6e4, 'not synced', true, null],                     // stuck, not just busy
    ['failed', 5e3, 'syncing…', false, null],                           // one blip is not news
    ['failed', 3 * 6e4, 'not synced', true, null],
    ['failed', 23 * HOUR, 'not synced', true, null],
    ['failed', 25 * HOUR, 'not synced', true, /^Not backed up since /],
    ['offline', 25 * HOUR, 'saved on phone', false, null],              // merely offline: no nagging
    ['offline', 71 * HOUR, 'saved on phone', false, null],
    ['offline', 73 * HOUR, 'not synced', true, /^Not backed up since /],
    ['signedout', 99 * HOUR, 'saved on phone', false, null],
    ['choose', null, 'choose a copy', true, /Two copies of your data/],
    ['storage', null, 'not saved', true, /could not save/],
    ['synced', null, 'synced', false, null],                            // clears itself
  ]) {
    await setSync(p, state, ago);
    const s = await seen(p), at = `${state} ${ago}`;
    assert.equal(s.word, word, at); assert.equal(s.warn, warn, at);
    if (card) assert.match(s.card || '', card, at); else assert.equal(s.card, null, at);
    assert.ok(s.cards <= 1, at);
  }
  assert.deepEqual(p.errors, []);
});

test('sync status: changes by itself once two minutes pass', async () => {
  const p = await openApp(browser, site.url, { ledger: ledger() });
  await setSync(p, 'failed', 2 * 6e4 - 800);
  assert.equal((await seen(p)).word, 'syncing…');
  await p.waitForTimeout(1200);
  assert.equal((await seen(p)).word, 'not synced');
});

test('sync status: safe when syncState is missing or broken', async () => {
  const p = await openApp(browser, site.url, { ledger: ledger() });
  await p.evaluate(() => { window.syncState = undefined; drawSyncStatus(); window.syncState = () => null; drawSyncStatus(); });
  assert.deepEqual(p.errors, []);
  assert.equal((await seen(p)).card, null);
});

test('sync status: a tap opens the sync card, and Try again asks for a sync', async () => {
  const p = await openApp(browser, site.url, { ledger: ledger(), cloud: fakeCloud() });
  await setSync(p, 'choose', null);
  await p.tap('#alertBtn'); await p.waitForTimeout(200);
  assert.ok(await p.evaluate(() => { const r = document.getElementById('syncCard').getBoundingClientRect(); return !document.getElementById('page-money').hidden && r.top < innerHeight && r.bottom > 0; }));
  await p.tap('#tab-home'); await p.tap('#saveState');
  assert.ok(await p.evaluate(() => !document.getElementById('page-money').hidden));
  await p.tap('#tab-home');
  await p.evaluate(() => { window.__n = 0; syncNow = async () => { window.__n++; }; });
  await setSync(p, 'failed', 30 * HOUR); await p.tap('#alertBtn'); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => window.__n), 1);
  assert.match(await p.textContent('#toastMsg'), /safe on this phone/);
});

test('cancelled payments still counted are named inside the bank texts card', async () => {
  const p = await openApp(browser, site.url, { ledger: ledger() });
  await p.evaluate(() => drawSyncStatus()); assert.equal(await p.locator('#cancelNote').isHidden(), true);
  await p.evaluate(() => { document.getElementById('smsCard').hidden = false; window.unmatchedCancels = 2; drawSyncStatus(); });
  assert.match(await p.textContent('#cancelNote'), /^2 cancelled payments are still counted/);
  await p.evaluate(() => { window.unmatchedCancels = 0; drawSyncStatus(); }); assert.equal(await p.locator('#cancelNote').isHidden(), true);
});

test('everything that can be tapped is a named control the keyboard can reach, at least 24px', async () => {
  const p = await openApp(browser, site.url, { ledger: ledger() });
  for (const page of ['home', 'spend', 'money']) {
    await p.evaluate(x => { showPage(x); document.getElementById('ratesBox').classList.add('open'); document.querySelectorAll('details').forEach(d => { d.open = true; });
      document.querySelectorAll('.cat-head[aria-expanded=false]').forEach(h => h.click()); }, page);
    const bad = await p.evaluate(() => [...document.querySelectorAll('button,input,select,textarea,summary,[onclick],[role=button]')].filter(e => e.getClientRects().length && e.type !== 'file').flatMap(e => {
      const r = e.getBoundingClientRect(), name = (e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].textContent) || e.textContent).trim(), out = [];
      if (e.tabIndex < 0) out.push('no keyboard'); if (!name || name === '✕') out.push('no name'); if (r.width < 24 || r.height < 24) out.push(`${Math.round(r.width)}x${Math.round(r.height)}`);
      return out.length ? [`${e.id || e.className || e.tagName} ${name.slice(0, 20)}: ${out}`] : []; }));
    assert.deepEqual(bad, [], page);
  }
  assert.deepEqual(p.errors, []);
});

test('a category opens from the keyboard and says whether it is open', async () => {
  const p = await openApp(browser, site.url, { ledger: ledger(), path: '#spend' });
  const h = p.locator('.cat-head').first();
  assert.equal(await h.getAttribute('aria-expanded'), 'false');
  await h.focus(); await p.keyboard.press('Enter');
  assert.equal(await h.getAttribute('aria-expanded'), 'true');
  assert.ok(await p.locator('.cat-items').first().isVisible());
  const x = p.locator('.cat-items .x').first();
  assert.match(await x.getAttribute('aria-label'), /^Delete Corner Bistro/);
  await x.focus(); await p.keyboard.press('Enter');
  assert.equal(await p.evaluate(() => Object.values(state.months)[0].expenses.length), 1);
});

test('forms say what is missing instead of doing nothing', async () => {
  const p = await openApp(browser, site.url, { path: '#money' });
  const msg = () => p.textContent('#toastMsg'), focus = () => p.evaluate(() => document.activeElement.id);
  await p.fill('#liqName', 'New Bank'); await p.evaluate(() => addAccount());
  assert.match(await msg(), /balance/); assert.equal(await focus(), 'liqAmt');
  await p.fill('#liqAmt', '0'); await p.evaluate(() => addAccount());
  assert.equal(await p.evaluate(() => state.liquids.length), 1);
  await p.evaluate(() => addAccount()); assert.match(await msg(), /name/); assert.equal(await focus(), 'liqName');
  await p.fill('#goalName', 'Holiday'); await p.evaluate(() => addGoal());
  assert.match(await msg(), /target/); assert.equal(await focus(), 'goalAmt');
  assert.equal(await p.evaluate(() => state.goals.length), 0);
});

test('colours on the Month slide pass 4.5 to 1', async () => {
  const p = await openApp(browser, site.url, { ledger: ledger() });
  const low = await p.evaluate(() => {
    const L = c => { const v = c.map(x => x / 255).map(x => x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
    const bg = L([15, 127, 72]);   // the lightest green behind these figures, read off a screenshot
    return ['hb-in', 'hb-out'].map(k => { const s = document.createElement('span'); s.className = 'hb-val ' + k; document.body.append(s); const c = getComputedStyle(s).color.match(/\d+/g).map(Number); s.remove(); return [k, (L(c) + .05) / (bg + .05)]; }).filter(x => x[1] < 4.5); });
  assert.deepEqual(low, []);
});

test('results are announced, and fonts come from this site only', async () => {
  const p = await openApp(browser, site.url, { ledger: ledger() });
  for (const id of ['qlStatus', 'impStatus', 'syncMsg', 'driveMsg']) assert.equal(await p.getAttribute('#' + id, 'role'), 'status', id);
  const f = await p.evaluate(async () => { await Promise.all(['600 20px Fraunces', '400 14px "Spline Sans Mono"', '600 14px "Spline Sans"'].map(x => document.fonts.load(x)));
    return { loaded: [...document.fonts].filter(x => x.status === 'loaded').map(x => x.family.replace(/"/g, '')).sort(), google: /fonts\.g(oogleapis|static)/.test(document.documentElement.outerHTML) }; });
  assert.deepEqual(f, { loaded: ['Fraunces', 'Spline Sans', 'Spline Sans Mono'], google: false });
});
