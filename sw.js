/* Funance service worker — offline support.
   Cache version is bumped automatically by .githooks/pre-commit on every commit. */
const CACHE = 'funance-20261228021328';
const SHARE = 'funance-share';   // holds one shared text until the page picks it up
const SLOW = 2000;               // after this long, open the saved copy instead of a blank screen
const ASSETS = [                 // nice to have offline. The page itself is saved separately in install.
  './manifest.json',
  './vendors.json',
  './logo-tile-192.png',
  './logo-tile-512.png',
  './cat_01_thriving.png',
  './cat_02_content.png',
  './cat_03_sleepy.png',
  './cat_04_sad.png',
  './cat_05_sick.png',
  './cat_06_cold.png',
  './fonts/fraunces-latin.woff2',
  './fonts/spline-sans-mono-latin.woff2',
  './fonts/spline-sans-latin.woff2'
];

/* The page must be saved, or this version refuses to install and the old one carries on.
   Everything else may fail on its own: a missing picture keeps its older copy and never costs you offline.
   'reload' skips the browser's own 10-minute copy, which could still be the previous version. */
self.addEventListener('install', e => {
  const get = async u => { const r = await fetch(new Request(u, { cache: 'reload' })); if (!r.ok) throw new Error(u + ' ' + r.status); return r; };
  e.waitUntil((async () => {
    const page = await get('./index.html'), c = await caches.open(CACHE);
    await c.put('./', page.clone());
    await c.put('./index.html', page);
    await Promise.all(ASSETS.map(async u => {
      const r = await get(u).catch(() => caches.match(u));
      if (r) await c.put(u, r);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE && k !== SHARE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

/* Android share: the phone POSTs the text or .md file to ./share. We answer it here, on
   the device, so shared bank SMS never reach GitHub's server. */
async function receiveShare(req) {
  try {
    const form = await req.formData();
    const parts = [form.get('shared_text')];
    for (const f of form.getAll('shared_file')) if (f && f.text && f.size < 1e6) parts.push(await f.text());
    const text = parts.filter(Boolean).join('\n\n');
    const c = await caches.open(SHARE);
    await c.put('./shared', new Response(text));
  } catch (err) { /* open the app anyway */ }
  return Response.redirect('./index.html?share=1', 303);
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/share')) {
    e.respondWith(receiveShare(e.request));
    return;
  }
  if (e.request.method !== 'GET') return;
  if (url.origin !== location.origin) return;
  // For page navigations (the HTML shell), bypass the BROWSER HTTP cache so a
  // fresh deploy is picked up immediately. Network-first alone isn't enough:
  // fetch() otherwise reads GitHub Pages' ~10-min cached copy of index.html.
  const isNav = e.request.mode === 'navigate' || e.request.destination === 'document';
  // Pages are cached under their bare address (no ?query). A shared SMS
  // (index.html?shared_text=…) is never written into the cache, and offline
  // a share still opens the cached app instead of failing.
  // The request itself also drops the ?query, so older installs don't send SMS text either.
  const key = isNav ? url.origin + url.pathname : e.request;
  const req = isNav ? new Request(key, { cache: 'no-store' }) : e.request;
  // Fonts never change under the same name, so the saved copy is always right.
  if (url.pathname.endsWith('.woff2')) {
    e.respondWith(caches.match(key).then(hit => hit || fetch(req)));
    return;
  }
  // Ask the network first. If it is slow (SLOW), broken or gone, use the saved copy. The slow
  // answer is still saved when it arrives, ready for the next launch.
  const saved = () => caches.open(CACHE).then(c => c.match(key));
  const net = fetch(req);
  const store = net.then(async res => {
    if (res.ok) { const copy = res.clone(), c = await caches.open(CACHE); await c.put(key, copy); }   // never keep an error page
  }).catch(() => {});
  e.waitUntil(store);
  const good = net.then(res => { if (!res.ok) throw res; return res; });
  const late = new Promise(ok => setTimeout(ok, SLOW)).then(saved).then(hit => hit || Promise.reject());
  // Offline fails at once, and then the saved copy opens at once too, without waiting for SLOW.
  e.respondWith(Promise.any([good.catch(async () => (await saved()) || net), late]));
});
