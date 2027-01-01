// Tapping around in "Play this month". Made-up shops and amounts only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, openApp, launch } from './harness.mjs';

let browser, site; before(async () => { site = await serve(); browser = await launch(); }); after(async () => { await browser.close(); site.close(); });
const entry = (mk, d, name, amount, category, note) => ({ id: `${mk}-${d}-${name}`, name, amount, category, type: 'One-off', date: `${mk}-${String(d).padStart(2, '0')}T06:30:00.000Z`, ...(note ? { note } : {}) });
const month = (mk, n) => ({ income: [{ id: 'i' + mk, type: 'Salary', name: 'Salary', amount: 200000, date: `${mk}-01T06:30:00.000Z` }],
  expenses: Array.from({ length: n }, (_, i) => entry(mk, i + 1, i % 3 ? 'Acme Cabs' : '<b>Bad</b> Cafe', 500 + i * 10, i % 3 ? 'Transport' : 'Food', i === 0 ? '<img src=x onerror=window.__bad=1>' : ''))
    .concat(entry(mk, 5, 'Acme Fridge', 90000, 'Shopping')) });
const ledger = { months: { '2026-11': month('2026-11', 28), '2026-12': month('2026-12', 30) }, categories: ['Food', 'Transport', 'Shopping', 'Savings', 'Other'], liquids: [{ id: 'c', name: 'Main', amount: 100000, cur: 'LKR' }], quickAcct: 'c' };
const open = async (at = '2026-12-31T21:00:00+05:30', back = 0) => { const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', timezoneId: 'Asia/Colombo', serviceWorkers: 'block' });
  await context.clock.install({ time: new Date(at) }); const p = await openApp(browser, site.url, { context, ledger });
  p.tick = async () => { await p.clock.runFor(2500); await p.waitForTimeout(80); };
  p.next = async () => { await p.click('[data-go="1"]'); await p.tick(); }; p.head = () => p.locator('#story h1').innerText(); p.sheet = () => p.locator('.st-sheet').innerText();
  p.until = async rx => { for (let i = 0; i < 9 && !rx.test(await p.head()); i++) await p.next(); assert.match(await p.head(), rx); };
  await p.evaluate(n => { viewIndex = n; render(); openStory(); }, back); await p.tick(); await p.tick(); return p; };

test('a square says what it was, and a name or note can never run code', async () => {
  const p = await open('2027-01-02T10:00:00+05:30', -1), title = await p.head(), box = await p.evaluate(() => { const r = document.querySelector('.st-text').getBoundingClientRect(); return r.bottom + 26; });
  await p.touchscreen.tap(40, box + 15);   // the first square is the first day
  assert.match(await p.sheet(), /<b>Bad<\/b> Cafe[\s\S]*500[\s\S]*1 Dec[\s\S]*Food[\s\S]*onerror/i); assert.equal(await p.head(), title, 'a tap on a square does not skip ahead');
  assert.match(await p.sheet(), /One of 10 this month[\s\S]*November: 10 for/);
  await p.click('text=See all 10'); assert.equal(await p.locator('.sh-row').count(), 10);
  await p.click('.sh-row >> nth=0'); await p.click('text=‹ Back'); assert.equal(await p.locator('.sh-row').count(), 10);
  await p.keyboard.press('Escape'); assert.ok(await p.locator('.st-sheet').isHidden()); assert.ok(await p.locator('#story').count(), 'Escape closes the panel first, not the replay');
  assert.equal(await p.evaluate(() => window.__bad), undefined); assert.deepEqual(p.errors, []);
});
test('the replay waits while a panel is open', async () => {
  const p = await open(); await p.click('.st-pause'); await p.next(); const h = await p.head();
  await p.click('#story button.st-lab >> nth=0'); await p.clock.runFor(20000); assert.equal(await p.head(), h);
  await p.click('[data-do=shut]'); await p.clock.runFor(9000); assert.notEqual(await p.head(), h); assert.deepEqual(p.errors, []);
});
test('groups, tags, days and months all open, and add up', async () => {
  const p = await open(); await p.next();
  await p.click('#story button.st-lab >> nth=0'); assert.match(await p.sheet(), /Everyday[\s\S]*30 payments[\s\S]*Transport[\s\S]*Food/); await p.click('.sh-row >> nth=0'); assert.match(await p.sheet(), /Transport[\s\S]*20 payments/); await p.click('[data-do=shut]');
  await p.until(/took the most everyday/); await p.click('#story button.st-lab >> nth=1'); assert.match(await p.sheet(), /^.*Food/s); await p.click('[data-do=shut]');
  await p.until(/day 10/); await p.touchscreen.tap(30, 800); assert.match(await p.sheet(), /1 Dec/); await p.click('[data-do=shut]');
  await p.until(/came in/); await p.touchscreen.tap(100, 600); assert.match(await p.sheet(), /November 2026[\s\S]*Came in\s*200,000/);
  await p.click('text=Play November'); await p.tick(); assert.match(await p.head(), /November 2026/); assert.equal(await p.evaluate(() => viewKey()), '2026-11'); assert.deepEqual(p.errors, []);
});
test('choosing how many to skip changes the number here, in the sums and at the end', async () => {
  const p = await open(); await p.until(/Transport trips/); const win = () => p.locator('.st-win').innerText(), a = await win();
  await p.click('[data-n="1"]'); await p.tick(); const b = await win(); assert.notEqual(a, b); assert.match(await p.locator('.st-step').innerText(), /Skip 6/);
  for (let i = 0; i < 30; i++) await p.click('[data-n="-1"]'); assert.match(await p.locator('.st-step').innerText(), /Skip 1$|Skip 1\b/); await p.click('[data-n="1"]'); await p.tick();
  await p.click('.st-win'); assert.match(await p.sheet(), /Skip 2 trips/); await p.click('[data-do=shut]');
  await p.until(/Next month/); assert.match(await p.head(), /2 fewer Transport trips/); assert.deepEqual(p.errors, []);
});
test('edit from a square opens that entry in Spending', async () => {
  const p = await open(), y = await p.evaluate(() => document.querySelector('.st-text').getBoundingClientRect().bottom + 41); await p.touchscreen.tap(40, y);
  await p.click('.st-sheet [data-do=edit]'); assert.equal(await p.locator('#story').count(), 0); assert.ok(await p.locator('#edName').isVisible()); assert.equal(await p.inputValue('#edName'), '<b>Bad</b> Cafe'); assert.deepEqual(p.errors, []);
});
test('swiping moves between screens', async () => {
  const p = await open(), h = await p.head(); const swipe = (a, b) => p.evaluate(([a, b]) => { const s = document.getElementById('story'), e = (t, x) => s.dispatchEvent(new PointerEvent(t, { clientX: x, clientY: 500, bubbles: true })); e('pointerdown', a); e('pointerup', b); }, [a, b]);
  await swipe(300, 100); await p.tick(); assert.notEqual(await p.head(), h); await swipe(100, 300); await p.tick(); assert.equal(await p.head(), h);
});
test('a long note with no spaces stays inside the panel, on a small phone too', async () => {
  const p = await open(); await p.setViewportSize({ width: 320, height: 568 }); await p.tick();
  await p.evaluate(() => { state.months['2026-12'].expenses.forEach(e => { e.note = 'x'.repeat(140); }); document.getElementById('story').remove(); openStory(); }); await p.tick(); await p.tick();
  const y = await p.evaluate(() => document.querySelector('.st-text').getBoundingClientRect().bottom + 36); await p.touchscreen.tap(36, y);
  assert.match(await p.sheet(), /x{20}/); assert.ok(await p.evaluate(() => { const s = document.querySelector('.st-sheet'); return s.scrollWidth <= s.clientWidth + 1; })); assert.deepEqual(p.errors, []);
});
test('a quiet start with a heavy finish is called out, and an even month is not', async () => {
  const p = await open(); await p.evaluate(() => { state.months['2026-12'].expenses.forEach(e => { if (dateOf(e).getDate() > 20) e.amount *= 4; }); document.getElementById('story').remove(); openStory(); }); await p.tick(); await p.tick();
  await p.until(/went after day 20/); const q = await open(); await q.until(/gone by day 10/); assert.deepEqual([...p.errors, ...q.errors], []);
});
