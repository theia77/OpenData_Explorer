// Keeps the built files (their names carry a hash of their contents), the large data engine above all, so they are
// downloaded once per version. The app's page comes from the network, so a new version is seen at once, and without a
// connection from the copy src/app/offline.ts keeps. Files shared to the installed app are put aside for it.
const CACHE = 'odx-assets';
/** A built file's name without its hash: what an older build's copy shares with a newer one. */
const stem = (url) => url.replace(/-[\w-]{8}(\.\w+)$/, '$1');

/** The host can answer "200 OK" with nothing in it. Keeping that would leave the app broken until its next version. */
const isEmpty = (response) => response.headers.get('content-length') === '0';

/** The app's page, whatever its query. */
const isAppPage = (url) => [self.registration.scope, `${self.registration.scope}index.html`].includes(url.origin + url.pathname);

async function keepShared(request) {
  const files = (await request.formData()).getAll('files');
  const shared = await caches.open('odx-shared');
  for (const old of await shared.keys()) await shared.delete(old);
  for (const [i, file] of files.entries()) {
    await shared.put(`${self.registration.scope}shared/${i}`, new Response(file, { headers: { 'x-name': encodeURIComponent(file.name) } }));
  }
  return new Response(null, { status: 303, headers: { location: `${self.registration.scope}?shared=1` } });
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', () => self.clients.claim());
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method === 'POST' && request.url === `${self.registration.scope}share`) {
    event.respondWith(keepShared(request));
    return;
  }
  if (request.method === 'GET' && isAppPage(url)) {
    if (request.mode !== 'navigate') return;
    event.respondWith((async () => {
      const keptPage = async () => (await caches.open('odx-page')).match(self.registration.scope);
      try {
        const page = await fetch(request);
        return (isEmpty(page) && await keptPage()) || page;
      } catch (offline) {
        const kept = await keptPage();
        if (kept) return kept;
        throw offline;
      }
    })());
    return;
  }
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.includes('/assets/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const kept = await cache.match(request);
    if (kept && !isEmpty(kept)) return kept;
    const response = await fetch(request);
    if (response.ok && !isEmpty(response)) {
      const copy = response.clone();
      event.waitUntil((async () => {
        for (const old of await cache.keys()) if (old.url !== request.url && stem(old.url) === stem(request.url)) await cache.delete(old);
        await cache.put(request, copy);
      })().catch(() => {})); // a full disk only means downloading again next time
    }
    return response;
  })());
});
