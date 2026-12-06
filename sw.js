'use strict';

const CACHE_NAME = 'flashdeck-shell-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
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
      .catch(() => caches.match(req))
  );
});