import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openApp, fakeCloud } from './harness.mjs';

let site, browser;
before(async () => { site = await serve(); browser = await launch(); });
after(async () => { await browser?.close(); site?.close(); });

test('opens signed out with no errors', async () => {
  const p = await openApp(browser, site.url);
  assert.deepEqual(p.errors, []);
  assert.ok(await p.locator('#saveState').count());
});
test('signed in, an edit reaches the account', async () => {
  const cloud = fakeCloud(), p = await openApp(browser, site.url, { cloud, ledger: { months: {}, liquids: [{ id: 'a', name: 'Test Bank', amount: 100, cur: 'LKR' }] } });
  await p.waitForTimeout(800);
  await p.evaluate(() => { state.liquids[0].amount = 250; save(); });
  await p.waitForTimeout(3000);
  assert.equal(cloud.tables.ledgers[0].data.liquids[0].amount, 250);
  assert.deepEqual(p.errors, []);
});
