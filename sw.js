/* Funance service worker — offline support.
   Cache version is bumped automatically by .githooks/pre-commit on every commit. */
const CACHE = 'funance-20261201172315';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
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
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  // For page navigations (the HTML shell), bypass the BROWSER HTTP cache so a
  // fresh deploy is picked up immediately. Network-first alone isn't enough:
  // fetch() otherwise reads GitHub Pages' ~10-min cached copy of index.html.
  const isNav = e.request.mode === 'navigate' || e.request.destination === 'document';
  const req = isNav ? new Request(e.request.url, { cache: 'no-store' }) : e.request;
  // Pages are cached under their bare address (no ?query). A shared SMS
  // (index.html?shared_text=…) is never written into the cache, and offline
  // a share still opens the cached app instead of failing.
  const key = isNav ? url.origin + url.pathname : e.request;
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
