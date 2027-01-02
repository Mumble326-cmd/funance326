// The timeline, the days after pay, the salary question, "What was that?", the statement check and the
// rolling balance. Made-up shops and amounts only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, openApp, launch } from './harness.mjs';

let browser, site; before(async () => { site = await serve(); browser = await launch(); }); after(async () => { await browser.close(); site.close(); });
let n = 0; const out = (day, name, amount, category = 'Food', more) => ({ id: 'x' + n++, name, amount, category, type: 'One-off', day, date: day + 'T06:30:00.000Z', ...more });
const pay = (day, amount, type = 'Salary') => ({ id: 'p' + n++, name: type, type, amount, day, date: day + 'T06:30:00.000Z' });
const daily = (mk, to, amt) => Array.from({ length: to }, (_, i) => out(`${mk}-${String(i + 1).padStart(2, '0')}`, 'Acme Cafe', amt));
const book = (months, more) => ({ months, categories: ['Food', 'Transport', 'Shopping', 'Rent', 'Savings', 'Other'], liquids: [{ id: 'c', name: 'Main', amount: 100000, cur: 'LKR' }], quickAcct: 'c', plan: { off: true, months: {} }, ...more });
const open = async (at, ledger, motion = 'reduce') => { const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, reducedMotion: motion, timezoneId: 'Asia/Colombo', serviceWorkers: 'block' });
  await context.clock.install({ time: new Date(at) }); const p = await openApp(browser, site.url, { context, ledger }); await p.evaluate(() => document.getElementById('boot')?.remove());
  p.sheet = () => p.locator('#peek').innerText(); p.big = async () => num(await p.locator('#peek .sh-amt').innerText()); p.rows = async i => (await p.locator('#peek .sh-list').nth(i).locator('.sh-row b').allInnerTexts()).map(num); return p; };
const num = t => Number(t.replace(/[^\d.−-]/g, '').replace('−', '-'));
const two = () => book({
  '2026-12': { income: [pay('2026-12-01', 200000), pay('2026-12-21', 100000, 'Bonus')], expenses: [...daily('2026-12', 31, 1000), out('2026-12-22', 'Acme Fridge', 60000, 'Shopping'), out('2026-12-22', 'Acme Rent', 40000, 'Rent'), out('2026-12-23', 'Pot', 5000, 'Savings')] },
  '2027-01': { income: [pay('2027-01-01', 200000)], expenses: [out('2027-01-01', 'Acme Cabs', 700, 'Transport')] } });

test('each day adds up, the days add up to the month, and the month to the Spent card', async () => {
  const p = await open('2027-01-02T10:00:00+05:30', two());
  await p.locator('[data-day="2026-12-22"]').evaluate(el => el.click()); assert.equal(await p.big(), 101000); assert.deepEqual(await p.rows(0), [60000, 40000, 1000]); await p.keyboard.press('Escape');
  await p.locator('[data-day="2026-12-23"]').evaluate(el => el.click()); assert.equal(await p.big(), 1000, 'savings are not spending'); assert.match(await p.sheet(), /Put in savings/); await p.keyboard.press('Escape');
  const t = await p.evaluate(() => ({ days: tlDays('2026-12').reduce((s, d) => s + d.v, 0), month: reportSplit('2026-12').out })); assert.equal(t.days, 131000); assert.equal(t.month, 131000);
  assert.equal(await p.locator('.tl-day.cut').count(), 1, 'the huge day is cut off, so it cannot flatten the rest'); assert.equal(await p.locator('.tl-pay').count(), 3);
  assert.equal(await p.locator('[data-k="2027-01"] .tl-day').count(), 2, 'this month stops at today'); assert.deepEqual(p.errors, []);
});
test('after pay: counted by hand, with regular costs and savings kept apart', async () => {
  const p = await open('2027-01-02T10:00:00+05:30', two());
  await p.locator('[data-day="2026-12-21"]').evaluate(el => el.click()); await p.click('text=What happened after it landed');
  assert.equal(await p.big(), 70000, '10 x 1,000 + the 60,000 fridge'); assert.deepEqual(await p.rows(0), [63000, 67000, 70000, 40000]); assert.match(await p.sheet(), /After Bonus, 21 Dec[\s\S]*70% of what came in[\s\S]*63% of that pay/);
  await p.keyboard.press('Escape'); const line = p.locator('button.tl-key'); assert.match(await line.innerText(), /Since payday on 01 Jan: LKR 700, 0% of it, in 2 days/);
  await line.click(); assert.equal(await p.big(), 700); assert.deepEqual(await p.rows(0), [700]); assert.match(await p.sheet(), /Up to today \(day 2\)[\s\S]*After the one before, on 01 Dec: LKR 2,000 over the same/); assert.deepEqual(p.errors, []);
});
test('days nobody logged are dashed and never read as thrifty', async () => {
  const b = two(); b.months['2026-12'].expenses = b.months['2026-12'].expenses.filter(e => !(e.day > '2026-12-23' && e.day < '2026-12-30')); const p = await open('2027-01-02T10:00:00+05:30', b);
  assert.equal(await p.locator('[data-k="2026-12"] .tl-day.gap').count(), 6); await p.evaluate(() => peek('pay', '2026-12', state.months['2026-12'].income[1].id)); assert.match(await p.sheet(), /6 of these days have nothing logged, so it may be more/);
});
test('the timeline opens at today, keeps its place, follows the month and works from a keyboard', async () => {
  const p = await open('2027-01-02T10:00:00+05:30', two()), at = () => p.evaluate(() => { const t = document.querySelector('.tl'); return [Math.round(t.scrollLeft), t.scrollWidth - t.clientWidth]; });
  let [x, max] = await at(); assert.ok(max > 300 && Math.abs(x - max) < 2); await p.evaluate(() => { document.querySelector('.tl').scrollLeft = 200; }); await p.waitForTimeout(50);
  await p.evaluate(() => { showPage('spend'); render(); showPage('home'); }); assert.equal((await at())[0], 200); await p.evaluate(() => { stepMonth(-1); }); assert.ok((await at())[0] < 5);
  await p.locator('.tl-day[tabindex="0"]').focus(); await p.keyboard.press('ArrowLeft'); assert.equal(await p.evaluate(() => document.activeElement.dataset.day), '2026-12-31'); await p.keyboard.press('Enter'); assert.match(await p.sheet(), /31 December/);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'the page itself never scrolls sideways');
});
test('one tap adds the salary once, with last salary not the bonus, and undo takes it back', async () => {
  const b = two(); b.months['2026-12'].income = [pay('2026-12-01', 200000), pay('2026-12-20', 150000)]; b.months['2026-11'] = { income: [pay('2026-11-01', 190000)], expenses: [] }; b.months['2027-01'].income = []; const p = await open('2027-01-02T10:00:00+05:30', b);
  assert.match(await p.locator('#paydayCard').innerText(), /Did your salary land\?[\s\S]*Payday was 01 Jan/); await p.getByRole('button', { name: 'Yes, add LKR 200,000' }).click();
  const now = () => p.evaluate(() => [state.liquids[0].amount, (state.months['2027-01'].income || []).map(e => [e.amount, e.day, e.type])]); assert.deepEqual(await now(), [300000, [[200000, '2027-01-01', 'Salary']]]);
  await p.evaluate(() => addUsualSalary()); assert.equal((await now())[1].length, 1, 'never twice'); await p.click('#toastUndo'); assert.deepEqual(await now(), [100000, []]); assert.deepEqual(p.errors, []);
});
test('a balance you set after payday is left alone by the one tap salary', async () => {
  const b = two(); b.months['2026-12'].income.pop(); b.months['2027-01'].income = []; const p = await open('2027-01-02T10:00:00+05:30', b);
  await p.evaluate(() => { correctBalance('c', 250000, 'you'); addUsualSalary(); }); assert.equal(await p.evaluate(() => state.liquids[0].amount), 250000); assert.match(await p.locator('#toastMsg').innerText(), /stays the same/);
});
test('"What was that?" asks about vague ones only, saves a note, and a skip is for good', async () => {
  const b = two(); b.months['2026-12'].expenses.push(out('2026-12-30', 'Unexplained', 900, 'Other'), out('2026-12-29', '<img src=x onerror=window.__bad=1>', 800, 'Other'), out('2026-12-28', 'Acme Gift', 700, 'Other', { note: 'known' }), out('2026-10-01', 'Old Thing', 500, 'Other'));
  const p = await open('2027-01-02T10:00:00+05:30', b), card = p.locator('#askCard'); await p.evaluate(() => showPage('spend')); assert.match(await card.innerText(), /3 to go[\s\S]*LKR 900 at Unexplained on 30 Dec/i);
  await p.fill('#askNote', 'half typed'); await p.evaluate(() => render()); assert.equal(await p.inputValue('#askNote'), 'half typed'); await p.fill('#askNote', 'lost bet'); await p.keyboard.press('Enter');
  assert.equal(await p.evaluate(() => allExpenses().find(e => e.name === 'Unexplained').note), 'lost bet'); assert.match(await card.innerText(), /onerror/); assert.equal(await p.evaluate(() => window.__bad), undefined);
  await card.getByText('Skip this one').click(); assert.match(await card.innerText(), /Acme Fridge/); await card.getByText('Skip this one').click(); assert.ok(await card.isHidden()); await p.evaluate(() => render()); assert.ok(await card.isHidden());
  assert.equal(await p.evaluate(() => checkBackup(JSON.parse(JSON.stringify(state))).months['2026-12'].expenses.filter(e => e.noAsk).length), 2, 'skips survive a backup'); assert.deepEqual(p.errors, []);
});
test('statement check: dropped charges are listed, matched ones are not, and only Delete deletes', async () => {
  const acct = { acctId: 'c', acctCur: 'LKR' }, e = (...a) => out(a[0], a[1], a[2], 'Food', { ...acct, acctDeduct: a[2] });
  const b = book({ '2026-12': { income: [], expenses: [e('2026-12-02', 'Acme Cafe', 1000), e('2026-12-10', 'Dropped Cabs', 800), e('2026-12-12', 'Tip Diner', 2000), e('2026-12-30', 'Late Shop', 300), out('2026-12-11', 'Other Bank', 50, 'Food', { acctId: 'h' }), e('2026-11-30', 'Before It', 70)] } }, { liquids: [{ id: 'c', name: 'Main', amount: 100000, cur: 'LKR' }, { id: 'h', name: 'Second', amount: 1, cur: 'LKR' }] });
  const p = await open('2027-01-05T10:00:00+05:30', b); await p.evaluate(() => { showPage('spend'); openImport(); });
  await p.fill('#impPaste', ['BALANCE AS OF 30/11/2026 10,000.00', '02 Dec 2026 02 Dec 2026 PURCHASE ACME CAFE 1,000.00 9,000.00', '14 Dec 2026 14 Dec 2026 PURCHASE TIP DINER 2,200.00 6,800.00', '31 Dec 2026 31 Dec 2026 PURCHASE NEW SHOP 100.00 6,700.00'].join('\n')); await p.click('text=Read pasted text');
  const box = p.locator('#impNever'); assert.match(await box.innerText(), /not on the statement: 3[\s\S]*Dropped Cabs, LKR 800[\s\S]*Tip Diner, LKR 2,000[\s\S]*The bank has LKR 2,200 on 14 Dec[\s\S]*Late Shop[\s\S]*Could still be on the next statement/); assert.doesNotMatch(await box.innerText(), /Acme Cafe|Other Bank|Before It/);
  assert.equal(await p.evaluate(() => allExpenses().length), 6, 'looking deletes nothing'); await box.getByRole('button', { name: /Delete Dropped Cabs/ }).click(); assert.equal(await p.evaluate(() => state.liquids[0].amount), 100800); assert.match(await box.innerText(), /statement: 2/);
  await p.evaluate(() => impCommit()); assert.match(await box.innerText(), /statement: 2/, 'the list stays after adding'); await p.evaluate(() => closeImport()); assert.equal(await box.innerText(), ''); assert.deepEqual(p.errors, []);
});
test('the balance rolls, always ends on the real number, and holds still when it should', async () => {
  const p = await open('2027-01-02T10:00:00+05:30', two(), 'no-preference'), big = p.locator('#leftBig'), set = v => p.evaluate(x => { state.liquids[0].amount = x; render(); }, v); await p.clock.runFor(6000);
  assert.equal(await big.textContent(), 'LKR 100,000'); await set(98750); assert.ok(await big.locator('.roll').count() > 0); assert.equal(await big.getAttribute('aria-label'), 'LKR 98,750'); await set(123456); await p.clock.runFor(2500); assert.equal(await big.textContent(), 'LKR 123,456'); assert.equal(await big.locator('.roll').count(), 0);
  await p.evaluate(() => togglePrivacy()); await set(5); assert.equal(await big.textContent(), 'LKR 5'); const q = await open('2027-01-02T10:00:00+05:30', two()); await q.evaluate(() => { state.liquids[0].amount = 7; render(); }); assert.equal(await q.locator('#leftBig .roll').count(), 0); assert.deepEqual([...p.errors, ...q.errors], []);
});
test('hidden figures stay hidden in every new place, and an empty app is fine', async () => {
  const b = two(); b.months['2026-12'].expenses.push(out('2026-12-30', 'Unexplained', 900, 'Other')); const p = await open('2027-01-02T10:00:00+05:30', b); await p.evaluate(() => togglePrivacy());
  for (const s of ['.tl-n', '.tl-head span', '.tl-key b', '.ask-card b']) assert.match(await p.locator(s).first().evaluate(el => getComputedStyle(el).filter), /blur/, s);
  const e = await open('2027-01-02T10:00:00+05:30', book({})); assert.match(await e.locator('#chartView').innerText(), /once you log something/); assert.ok(await e.locator('#askCard').isHidden()); assert.deepEqual([...p.errors, ...e.errors], []);
});
