/* Funance service worker — offline support.
   Cache version is bumped automatically by .githooks/pre-commit on every commit. */
const CACHE = 'funance-20261226132639';
const SHARE = 'funance-share';   // holds one shared text until the page picks it up
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './vendors.json',
  './icon-192.png',
  './icon-512.png',
  './digi-funance-clean.png',
  './funance_01_thriving.png',
  './funance_02_content.png',
  './funance_03_sleepy.png',
  './funance_04_sad.png',
  './funance_05_sick.png',
  './funance_06_cold.png'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(ASSETS).catch(()=>{}))
  );
  self.skipWaiting();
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
  e.respondWith(
    fetch(req)
      .then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(key, copy));
        return res;
      })
      .catch(() => caches.match(key))
  );
});
