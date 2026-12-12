// Keeps the built files (their names carry a hash of their contents), the large data engine above all, so they are
// downloaded once per version. Pages are always fetched from the network, so a new version is seen at once.
const CACHE = 'odx-assets';
/** A built file's name without its hash: what an older build's copy shares with a newer one. */
const stem = (url) => url.replace(/-[\w-]{8}(\.\w+)$/, '$1');

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', () => self.clients.claim());
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.includes('/assets/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const kept = await cache.match(request);
    if (kept) return kept;
    const response = await fetch(request);
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil((async () => {
        for (const old of await cache.keys()) if (old.url !== request.url && stem(old.url) === stem(request.url)) await cache.delete(old);
        await cache.put(request, copy);
      })().catch(() => {})); // a full disk only means downloading again next time
    }
    return response;
  })());
});
