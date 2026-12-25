// Lets a phone reopen the app when the venue signal is weak or gone.
// Newest version first; after 4 seconds without an answer, use the saved copy.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open('battle');
    const fresh = fetch(e.request.url, { cache: 'no-cache' }).then(r => { if (r.ok) cache.put(e.request.url, r.clone()); return r; });
    const saved = await cache.match(e.request.url);
    if (!saved) return fresh;
    fresh.catch(() => {});
    return Promise.race([fresh, new Promise(done => setTimeout(done, 4000, saved.clone()))]).catch(() => saved);
  })());
});
