// Totals in the real page. Made-up shops, cards and amounts only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, fakeCloud, openApp, launch } from './harness.mjs';

let browser, site; before(async () => { site = await serve(); browser = await launch(); }); after(async () => { await browser.close(); site.close(); });
const shots = process.env.SHOTS;   // set to a folder to keep pictures
const now = new Date('2026-12-27T21:00:00+05:30');
const day = n => `2026-12-${String(n).padStart(2, '0')}T06:30:00.000Z`;
const ledger = (days, extra = {}) => ({ months: { '2026-12': { income: [{ id: 'i', type: 'Salary', name: 'Salary', amount: 200000, date: day(24) }],
  expenses: days.map(d => ({ id: 'e' + d, name: 'Acme Cafe', amount: 2000, category: 'Food', type: 'One-off', date: day(d) })) } },
  categories: ['Food', 'Transport', 'Savings', 'Other'], liquids: [{ id: 'c', name: 'Main', amount: 100000, cur: 'LKR' }, { id: 's', name: 'Put away', amount: 0, cur: 'LKR' }], quickAcct: 'c', ...extra });
const buy = (t, ap, amt) => `Dear Cardholder, Purchase at UBER COLOMBO LK for LKR ${amt}.00 on 26/12/26 ${t} ${ap} has been authorised on your debit card ending #0000.`;
const texts = () => [['a', '19:00', buy('07:00', 'PM', 640)], ['b', '19:02', buy('07:02', 'PM', 650)], ['c', '19:03', 'YOUR TRANSACTION AT UBER ON YOUR CARD ENDING WITH 0000 HAS BEEN CANCELLED.']]
  .map(([id, t, text]) => ({ id, user_id: 'user-1', text, received_at: `2026-12-26T${t}:30+05:30` }));
const open = async (opt) => { const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', timezoneId: 'Asia/Colombo', serviceWorkers: 'block' });
  await context.clock.install({ time: now }); return openApp(browser, site.url, { context, ...opt }); };
const shot = (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png`, fullPage: true });
const txt = (p, s) => p.locator(s).innerText();
const spent = p => p.evaluate(() => reportSplit('2026-12').out);
const synced = l => { const at = '2026-12-27T10:00:00.000Z'; const cloud = fakeCloud(); cloud.tables.ledgers.push({ user_id: 'user-1', data: l, updated_at: at }); cloud.tables.funance_sms = texts();
  return { ledger: l, cloud, sync: { userId: 'user-1', lastSyncedAt: at, dirty: false } }; };

test('unmatched cancellation: said on the cards, said after Add all, and Undo brings the texts back', async () => {
  const s = synced(ledger([1, 2, 3])), p = await open(s);
  await p.waitForSelector('#smsCard:not([hidden])'); await p.click('text=Check and add');
  assert.match(await txt(p, '#qlList'), /1 cancellation is not matched, so your total may be too high/); await shot(p, 'cards');
  await p.click('text=Add all (2)');
  assert.match(await txt(p, '#toast'), /Added 2 expenses\. 1 cancellation is not matched/); await shot(p, 'added');
  assert.equal(await spent(p), 7290);
  await p.click('#toastUndo'); assert.equal(await spent(p), 6000);
  assert.equal(await p.locator('.ql-card').count(), 3);
  await p.clock.runFor(4000); await p.waitForTimeout(300);
  assert.equal(s.cloud.tables.funance_sms.length, 3, 'the texts are still on the server');
  assert.equal(await p.evaluate(() => state.months['2026-12'].expenses.length), 3);
  assert.deepEqual(p.errors, []);
});
test('picking the ride on the leftover card removes it and clears the last text', async () => {
  const s = synced(ledger([1])), p = await open(s);
  await p.waitForSelector('#smsCard:not([hidden])'); await p.click('text=Check and add'); await p.click('text=Add all (2)');
  await p.click('text=/Probably .*650/'); await p.click('text=Add all (1)');
  assert.equal(await spent(p), 2640); assert.equal(await p.locator('.ql-card').count(), 0);
  await p.clock.runFor(15000); await p.waitForTimeout(300); await p.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); }); await p.clock.runFor(4000); await p.waitForTimeout(300);
  assert.equal(s.cloud.tables.funance_sms.length, 0); assert.deepEqual(p.errors, []);
});
test('Close for now puts a waiting cancellation back on the Home card', async () => {
  const p = await open(synced(ledger([1])));
  await p.waitForSelector('#smsCard:not([hidden])'); await p.click('text=Check and add'); await p.click('text=Add all (2)');
  await p.click('text=Close for now'); await p.waitForSelector('#smsCard:not([hidden])');
  assert.match(await txt(p, '#smsCount'), /1 bank text/);
});
test('half a month logged: one grey line, no forecast, no praise', async () => {
  const p = await open({ ledger: ledger([1, 2, 5, 6, 9, 10, 13, 14, 17, 18, 22, 23, 27]) });
  assert.match(await txt(p, '#monthInsights'), /14 of 27 days logged, so nothing is compared/);
  await p.click('#dot1'); assert.doesNotMatch(await txt(p, '#heroBreakContent'), /At this pace/);
  assert.doesNotMatch(await p.locator('#moodMsg').textContent(), /caught up|Looking good/); await shot(p, 'low');
});
test('savings: tick an account, move money, and Home, report and replay agree', async () => {
  const p = await open({ ledger: ledger(Array.from({ length: 27 }, (_, i) => i + 1)) });
  await p.click('#tab-money'); await p.locator('.acct-save input').nth(1).check(); await shot(p, 'money');
  await p.selectOption('#mvFrom', 'c'); await p.selectOption('#mvTo', 's'); await p.fill('#mvAmt', '30000'); await p.click('#moveCard button.full');
  await p.click('#tab-home'); await p.click('#dot1'); const home = await txt(p, '#heroBreakContent');
  for (const x of [/Spent\s+LKR 54,000/, /Kept\s+\+LKR 146,000/, /Saved\s+LKR 30,000/, /Left over\s+LKR 116,000/]) assert.match(home, x);
  assert.match(await txt(p, '#heroBreakContent'), /At this pace, you keep/); await shot(p, 'savings');
  const r = await p.evaluate(() => { const d = storyData(); return [d.kept, d.tiles.filter(t => t.kind === 'saved')[0].amt, reportMonth()]; });
  assert.deepEqual(r.slice(0, 2), [146000, 30000]); assert.match(r[2], /30,000 went to savings and 116,000 was left over/);
  await p.reload(); await p.waitForTimeout(400); assert.equal(await p.evaluate(() => state.liquids[1].savings), true);
  await p.evaluate(() => openStory()); await p.clock.runFor(40000); assert.deepEqual(p.errors, []);
});
test('statement: a Friday purchase posted on Monday starts unticked, and says why', async () => {
  const l = ledger([4]), p = await open({ ledger: l });
  await p.click('#tab-spend'); await p.click('text=/Import statement/');
  await p.fill('#impPaste', 'BALANCE AS OF 01-12-2026 500,000.00\n07 Dec 2026 07 Dec 2026 PURCHASE ACME CAFE 2,000.00 498,000.00'); await p.click('text=Read pasted text');
  assert.match(await txt(p, '#impPreview'), /your 04 Dec entry\?/); assert.equal(await p.locator('.imp-row input[type=checkbox]').isChecked(), false); await shot(p, 'statement');
  await p.click('text=Nothing new. Mark these days as checked'); assert.match(await txt(p, '#impStatus'), /already logged/); assert.equal(await spent(p), 2000);
});
