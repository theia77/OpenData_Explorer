const here = (path: string) => new URL(path, window.location.href.split(/[?#]/)[0]).href;

/**
 * Downloads every part of this version that is not on the device yet (the service worker, public/sw.js, keeps them),
 * so the app opens and works without a connection. The page itself is kept once its own script is, and only when it is
 * still this version's page: a page without its script would open empty.
 */
export async function keepOffline(): Promise<void> {
  const worker = navigator.serviceWorker;
  if (!worker) return;
  await worker.ready;
  if (!worker.controller) await new Promise((ok) => { worker.addEventListener('controllerchange', ok, { once: true }); });
  const assets = await caches.open('odx-assets');
  const keep = async (url: string) => {
    if (await assets.match(url)) return;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    await response.arrayBuffer(); // to the end
  };
  const own = [...document.querySelectorAll<HTMLElement>('script[src], link[rel="stylesheet"]')]
    .map((e) => e.getAttribute('src') ?? e.getAttribute('href')!);
  for (const url of own) await keep(here(url));
  const page = await (await fetch(here('./'), { cache: 'no-cache' })).text();
  if (own.every((url) => page.includes(url))) {
    await (await caches.open('odx-page')).put(here('./'), new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
  }
  for (const file of await (await fetch(here('./offline.json'), { cache: 'no-cache' })).json() as string[]) await keep(here(`./${file}`));
}
