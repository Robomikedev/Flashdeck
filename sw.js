'use strict';

const CACHE_NAME = 'flashdeck-shell-v3';
const KATEX_CACHE = 'flashdeck-katex-v1';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/base.css',
  './css/presentation.css',
  './css/annotations.css',
  './css/dark.css',
  './css/theme.css',
  './js/telemetry.js',
  './js/state.js',
  './js/media.js',
  './js/anki.js',
  './js/parser.js',
  './js/player.js',
  './js/annotations.js',
  './sets/manifest.js',
  './js/sets.js',
  './js/app.js',
  './js/mixer.js',
  './plugins/feedback/feedback.js'
];
const KATEX_CORE = [
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(CACHE_NAME).then((cache) =>
        Promise.all(CORE_ASSETS.map((url) => cache.add(url).catch(() => {})))
      ),
      caches.open(KATEX_CACHE).then((cache) =>
        Promise.all(KATEX_CORE.map((url) => cache.add(url).catch(() => {})))
      )
    ]).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const keep = new Set([CACHE_NAME, KATEX_CACHE]);
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Cache-first for immutable KaTeX CSS, JS, and .woff2 math fonts
  if (url.origin === 'https://cdn.jsdelivr.net' && (url.pathname.startsWith('/npm/katex@') || url.pathname.startsWith('/npm/pptxgenjs@') || url.pathname.startsWith('/npm/jszip@'))) {
    event.respondWith(
      caches.open(KATEX_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(async (cache) => {
            if (url.searchParams.has('v')) {
              const keys = await cache.keys();
              await Promise.all(
                keys
                  .filter((k) => {
                    const kUrl = new URL(k.url);
                    return kUrl.pathname === url.pathname && k.url !== req.url;
                  })
                  .map((k) => cache.delete(k))
              );
            }
            await cache.put(req, clone);
          }).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const exact = await caches.match(req);
        if (exact) return exact;
        return caches.match(req, { ignoreSearch: true });
      })
  );
});