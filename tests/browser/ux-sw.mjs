// The offline worker, against a little server we can slow down, break and update.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { launch } from './harness.mjs';

const root = new URL('../../', import.meta.url), site = {};
const types = { html: 'text/html', js: 'text/javascript', json: 'application/json', png: 'image/png', woff2: 'font/woff2' };
let server, browser, url;
before(async () => {
  browser = await launch();
  server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html';
    (site.asked ||= []).push(path);
    if (site.missing.includes(path)) return res.writeHead(404).end('gone');
    if (path === 'index.html' && site.slow) await new Promise(r => setTimeout(r, site.slow));
    if (path === 'index.html' && site.broken) return res.writeHead(503).end('sorry');
    try {
      let body = await readFile(new URL(path, root));
      if (path === 'index.html' || path === 'sw.js') body = String(body).replace(/funance-\d{14}/g, 'funance-2020010100000' + site.version);
      res.writeHead(200, { 'content-type': types[path.split('.').pop()] || 'text/plain', 'cache-control': 'max-age=600' }).end(body);   // GitHub Pages also says "keep for 10 minutes"
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r => server.listen(0, r)); url = `http://localhost:${server.address().port}/`;
});
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); });
beforeEach(() => Object.assign(site, { version: 1, slow: 0, broken: false, missing: [], asked: [] }));

const phone = async () => { const c = await browser.newContext({ viewport: { width: 412, height: 915 }, reducedMotion: 'reduce' });
  await c.route(u => u.origin !== new URL(url).origin, r => r.abort()); return c; };
const open = async (c, settle = 0) => { const p = await c.newPage(), t = Date.now(); await p.goto(url); const ms = Date.now() - t; if (settle) await p.waitForTimeout(settle);
  const build = await p.evaluate(() => document.getElementById('buildStamp')?.textContent.slice(-1)); await p.close(); return { ms, build }; };
const install = async c => { const p = await c.newPage(); await p.goto(url); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(1200); return p; };
const cached = p => p.evaluate(async () => { const o = {}; for (const k of await caches.keys()) o[k.slice(-1)] = (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname.slice(1)); return o; });

test('a stalled server: the saved copy opens after about two seconds', async () => {
  const c = await phone(); await (await install(c)).close(); site.slow = 9000;
  const r = await open(c); assert.ok(r.ms > 1500 && r.ms < 3500, r.ms + 'ms'); assert.equal(r.build, '1'); await c.close();
});
test('offline: opens at once, with its fonts', async () => {
  const c = await phone(); await (await install(c)).close(); await c.setOffline(true);
  const p = await c.newPage(), t = Date.now(); await p.goto(url); const ms = Date.now() - t; assert.ok(ms < 1200, ms + 'ms');
  assert.equal(await p.evaluate(async () => (await document.fonts.load('600 20px Fraunces')).length), 1); await c.close();
});
test('an update shows on the very next launch when the signal is normal', async () => {
  const c = await phone(); await (await install(c)).close(); site.version = 2;
  assert.equal((await open(c)).build, '2'); await c.close();
});
test('an update on a slow signal: old build once, then the new one', async () => {
  const c = await phone(); await (await install(c)).close(); site.version = 2; site.slow = 5000;
  assert.equal((await open(c, 9000)).build, '2');        // opens the saved copy, then swaps itself when the new one is ready
  site.slow = 60000; assert.equal((await open(c)).build, '2'); await c.close();
});
test('install skips the browser cache, so an old page is never saved as the new version', async () => {
  const c = await phone(), p = await install(c); site.version = 2;
  await p.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); }); await p.waitForTimeout(2500);
  const v = await p.evaluate(async () => (await (await (await caches.open('funance-20200101000002')).match('./index.html')).text()).match(/BUILD = '(.*)'/)[1]);
  assert.equal(v.slice(-1), '2'); await c.close();
});
test('one missing picture does not cost you offline, and the older copy of it is kept', async () => {
  const c = await phone(), p = await install(c); site.version = 2; site.missing = ['cat_03_sleepy.png'];
  await p.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); }); await p.waitForTimeout(2500);
  const k = await cached(p); assert.deepEqual(Object.keys(k), ['2']); assert.ok(k[2].includes('index.html') && k[2].includes('cat_03_sleepy.png') && k[2].includes('cat_06_cold.png'), JSON.stringify(k));
  await p.close(); await c.setOffline(true); assert.equal((await open(c)).build, '2'); await c.close();
});
test('first install with a missing picture still works offline', async () => {
  site.missing = ['cat_03_sleepy.png']; const c = await phone(); await (await install(c)).close();
  await c.setOffline(true); assert.equal((await open(c)).build, '1'); await c.close();
});
test('if the page itself cannot be fetched, the new version waits and the old one stays', async () => {
  const c = await phone(), p = await install(c); site.version = 2; site.broken = true;
  await p.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update().catch(() => {}); }); await p.waitForTimeout(1500);
  assert.ok((await cached(p))[1].length > 10); await p.close();
  assert.equal((await open(c)).build, '1');               // a 503 page is not shown either
  await c.close();
});
