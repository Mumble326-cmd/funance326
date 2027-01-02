import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openApp, fakeCloud } from './harness.mjs';

let site, browser;
before(async () => { site = await serve(); browser = await launch(); });
after(async () => { await browser?.close(); site?.close(); });
const sal = d => ({ id: 's' + d, name: 'Salary', type: 'Salary', amount: 200000, date: d + 'T12:00:00+05:30', day: d });
const rent = { id: 'rent-nov', name: 'Test landlord', amount: 50000, category: 'Rent', type: 'Recurring', date: '2026-11-20T06:30:00Z', day: '2026-11-20' };
const ledger = (extra = {}) => ({ months: { '2026-11': { expenses: [rent], income: [sal('2026-11-01')] }, '2026-12': { expenses: [], income: [sal('2026-12-01')] } }, quickAcct: 'a', goals: [{ id: 'g', name: 'Test trip', target: 100000, saved: 0 }],
  liquids: [{ id: 'a', name: 'Test Bank', cur: 'LKR', amount: 80000 }, { id: 'b', name: 'Test Pot', cur: 'LKR', amount: 0 }], ...extra });
const open = async (now, opts) => {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', timezoneId: 'Asia/Colombo', serviceWorkers: 'block' });
  await ctx.clock.install({ time: new Date(now) });
  return openApp(browser, site.url, { context: ctx, ...opts });
};
const big = p => p.locator('#paydayBig').textContent();
const shot = (p, n) => process.env.SHOTS ? p.screenshot({ path: process.env.SHOTS + '/' + n + '.png' }) : null;

test('waiting texts lower the payday figure as soon as the app opens', async () => {
  const cloud = fakeCloud();
  cloud.tables.funance_sms.push({ id: 't1', user_id: 'user-1', received_at: '2026-12-28T04:31:00Z', text: 'Dear Cardholder, Purchase at TEST MART LK for LKR 18,000.00 on 28/12/26 10:00 AM has been authorised on your debit card ending #1234.' });
  const p = await open('2026-12-28T20:00:00+05:30', { cloud, ledger: ledger() }); await p.clock.runFor(3000);
  assert.match(await big(p), /12,000 has to last until 1 Jan/); assert.match(await p.locator('#paydaySub').textContent(), /18,000 in texts you haven't checked/);
  await p.locator('#paydayCard').scrollIntoViewIfNeeded(); await shot(p, '1-waiting');
  await p.getByRole('button', { name: 'Check and add' }).click(); assert.match(await big(p), /12,000/);        // still counted while you check them
  await p.getByRole('button', { name: /Add all/ }).click(); assert.match(await big(p), /12,000/); await p.clock.runFor(15000); assert.match(await big(p), /12,000/);
  assert.deepEqual(p.errors, []);
});
test('ticking rent asks first, and each answer does what it says', async () => {
  for (const [name, free, bal] of [['No, take it off', /30,000/, 30000], ['Yes, just tick it', /80,000/, 80000]]) {
    const p = await open('2026-12-28T20:00:00+05:30', { ledger: ledger() });
    await p.evaluate(() => showPage('money')); await p.getByRole('button', { name: 'Test landlord is paid' }).click(); await p.locator('.fx-ask').scrollIntoViewIfNeeded(); await shot(p, '2-rent');
    await p.getByRole('button', { name }).click(); await p.evaluate(() => showPage('home'));
    assert.match(await big(p), free); assert.equal(await p.evaluate(() => state.liquids[0].amount), bal); assert.deepEqual(p.errors, []);
  }
});
test('payday with no salary asks for it, and Log salary opens the right form', async () => {
  const p = await open('2027-01-01T09:00:00+05:30', { ledger: ledger() });
  assert.equal(await big(p), 'Did your salary land?'); await shot(p, '3-payday');
  await p.getByRole('button', { name: /A different amount|Log salary/ }).click(); assert.equal(await p.locator('#incType').inputValue(), 'Salary');
  await p.locator('#incAmt').fill('200000'); await p.evaluate(() => { document.getElementById('incAcct').value = 'a'; addIncome(); showPage('home'); });
  assert.match(await big(p), /has to last until 1 Feb/); assert.deepEqual(p.errors, []);
});
test('keep some first, from the question to the goal, then undo', async () => {
  const l = ledger(); l.liquids[1].savings = true;
  const p = await open('2026-12-29T09:00:00+05:30', { ledger: l }), card = p.locator('#planCard');
  assert.match(await card.textContent(), /Payday is in 3 days/); await p.locator('#planAmt').fill('20000'); await p.locator('#planWhat').fill('Test trip');
  await p.evaluate(() => render()); assert.equal(await p.locator('#planAmt').inputValue(), '20000');            // a redraw keeps what you typed
  await card.scrollIntoViewIfNeeded(); await shot(p, '4-ask'); await p.getByRole('button', { name: 'Keep it' }).click();
  assert.match(await card.textContent(), /You're keeping LKR 20,000 for Test trip/);
  await p.evaluate(() => { ensureMonth('2026-12').income.push({ id: 's9', name: 'Salary', type: 'Salary', amount: 200000, date: new Date().toISOString(), day: '2026-12-29' }); state.liquids[0].amount += 200000; render(); save(); });
  assert.match(await card.textContent(), /Your salary is in. Move LKR 20,000 for Test trip now/); await card.scrollIntoViewIfNeeded(); await shot(p, '5-move');
  await p.getByRole('button', { name: "I've moved it" }).click();
  assert.match(await card.textContent(), /20,000 kept for Test trip.*20,000 of LKR 100,000 so far/); assert.deepEqual(await p.evaluate(() => state.liquids.map(a => a.amount)), [260000, 20000]); await shot(p, '6-done');
  await p.reload(); await p.waitForTimeout(400); assert.match(await card.textContent(), /kept for Test trip/); assert.deepEqual(p.errors, []);
});
test('if you set the balance after payday, it asks before taking the money off, and deleting undoes the lot', async () => {
  const l = ledger({ plan: { months: { '2027-01': { keep: 20000, what: 'Test trip' } } }, balanceLog: [{ id: 'l', date: '2027-01-01T10:00:00Z', acctId: 'a', name: 'Test Bank', cur: 'LKR', from: 280000, to: 260000, by: 'you' }] });
  l.months['2027-01'] = { expenses: [], income: [sal('2027-01-01')] }; l.liquids[0].amount = 260000;
  const p = await open('2027-01-01T20:00:00+05:30', { ledger: l }), card = p.locator('#planCard');
  assert.equal(await p.locator('#planTo').inputValue(), '');                                              // a pass-through account is never the default
  await p.locator('#planTo').selectOption('b'); await p.getByRole('button', { name: "I've moved it" }).click();
  assert.match(await card.textContent(), /Has LKR 20,000 already come off Test Bank here\?/); await shot(p, '7-already');
  await p.getByRole('button', { name: 'Yes, it has' }).click();
  assert.deepEqual(await p.evaluate(() => [state.liquids.map(a => a.amount), state.goals[0].saved]), [[260000, 20000], 20000]);
  await p.evaluate(() => { const t = state.months['2027-01'].transfers[0]; removeMove('2027-01', t.id); });
  assert.deepEqual(await p.evaluate(() => [state.liquids.map(a => a.amount), state.goals[0].saved, planStep().step]), [[260000, 0], 0, 'move']); assert.deepEqual(p.errors, []);
});
test('moving an older entry to another account and back leaves the balance you set', async () => {
  const l = ledger({ balanceLog: [{ id: 'l', date: '2026-12-28T10:00:00Z', acctId: 'a', name: 'Test Bank', cur: 'LKR', from: 20000, to: 21200, by: 'you' }] }); l.liquids[0].amount = 21200;
  l.months['2026-12'].expenses = [{ id: 'randomid1234', name: 'Test ride', amount: 1200, category: 'Transport', type: 'One-off', date: '2026-12-28T04:00:00Z', day: '2026-12-28', acctId: 'a', acctCur: 'LKR', acctDeduct: 1200 }];
  const p = await open('2026-12-28T20:00:00+05:30', { ledger: l }), edit = (acct, day) => p.evaluate(([a, d]) => { showPage('spend'); openEdit('expenses', 'randomid1234'); document.getElementById('edAcct').value = a; if (d) document.getElementById('edDate').value = d; saveEdit(); return state.liquids[0].amount; }, [acct, day]);
  await edit('b'); assert.equal(await edit('a'), 21200); await edit(''); assert.equal(await edit('a'), 21200);
  await edit('a', '2026-12-29'); assert.equal(await p.evaluate(() => { removeMonth('expenses', 'randomid1234'); return state.liquids[0].amount; }), 21200);
});
test('a forgotten purchase from before you set the balance is logged without touching it', async () => {
  const l = ledger({ balanceLog: [{ id: 'l', date: '2026-12-28T10:00:00Z', acctId: 'a', name: 'Test Bank', cur: 'LKR', from: 20000, to: 21200, by: 'you' }] }); l.liquids[0].amount = 21200;
  const p = await open('2026-12-28T20:00:00+05:30', { ledger: l });
  const add = d => p.evaluate(d => { document.getElementById('expAmt').value = 900; document.getElementById('expAcct').value = 'a'; document.getElementById('expDate').value = d; addExpense(); return [state.liquids[0].amount, allExpenses().length]; }, d);
  assert.deepEqual(await add('2026-12-20'), [21200, 2]); assert.deepEqual(await add('2026-12-28'), [20300, 3]);
});
test('stop asking hides it, and Money turns it back on', async () => {
  const p = await open('2026-12-29T09:00:00+05:30', { ledger: ledger() });
  await p.getByRole('button', { name: 'Stop asking' }).click(); assert.ok(await p.locator('#planCard').isHidden());
  await p.evaluate(() => showPage('money')); await p.locator('#planOn').click(); await p.evaluate(() => showPage('home')); assert.ok(await p.locator('#planCard').isVisible());
});
test('a goal name is shown as text, never run', async () => {
  const p = await open('2026-12-29T09:00:00+05:30', { ledger: ledger({ plan: { months: { '2027-01': { keep: 5, what: '<img src=x onerror=window.bad=1>' } } } }) });
  assert.match(await p.locator('#planCard').textContent(), /<img src=x/); assert.equal(await p.evaluate(() => window.bad), undefined);
});
test('paste a transfer receipt, and finish an instalment with one tap', async () => {
  const p = await open('2026-12-28T20:00:00+05:30', { ledger: ledger() });
  await p.evaluate(() => { document.getElementById('qlText').closest('details').open = true; });
  await p.locator('#qlText').fill("Bank Reference Number Sender’s Account Number Sender's Name Transfer Amount Transfer Currency Commission Purpose of Payment Beneficiary Name Beneficiary Account Number Beneficiary's Account Narration Transaction Date/Time Payment Date Bank/Branch Name Status [e-Receipt Reference 00A0] T0001 11***22 MR TEST PERSON 3,000.00 LKR 25.00 LKR Other Payments Test Friend 100200300400 movie 28/12/2026 09:07 AM 28-12-26 Test Trust Bank Completed");
  await p.evaluate(() => qlParse()); await p.locator('#qlRows, #qlList').first().scrollIntoViewIfNeeded().catch(() => {}); await shot(p, '8-receipt');
  await p.getByRole('button', { name: /Add all/ }).click(); assert.equal(await p.evaluate(() => state.liquids[0].amount), 76975);
  await p.evaluate(() => showPage('money')); await shot(p, '9-fixed'); await p.getByRole('button', { name: /Test landlord is finished/ }).click();
  assert.equal(await p.locator('.fx-end').count(), 0); assert.deepEqual(p.errors, []);
});
