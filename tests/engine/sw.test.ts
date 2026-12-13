import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

/** Runs public/sw.js against a stand-in cache and network. */
function worker() {
  const store = new Map<string, string>();
  const fetched: string[] = [];
  let onFetch!: (e: unknown) => void;
  const cache = {
    match: async (r: { url: string }) => store.get(r.url),
    put: async (r: { url: string }, body: string) => { store.set(r.url, body); },
    keys: async () => [...store.keys()].map((url) => ({ url })),
    delete: async (r: { url: string }) => store.delete(r.url),
  };
  const self = {
    location: { origin: 'https://x.test' },
    addEventListener: (type: string, fn: (e: unknown) => void) => { if (type === 'fetch') onFetch = fn; },
    skipWaiting: () => {}, clients: { claim: () => {} }, registration: { scope: 'https://x.test/app/' },
  };
  const net = async (r: { url: string }) => { fetched.push(r.url); return { ok: true, clone: () => r.url }; };
  new Function('self', 'caches', 'fetch', readFileSync('public/sw.js', 'utf8'))(self, { open: async () => cache }, net);
  const get = async (url: string, method = 'GET') => {
    let answered: Promise<unknown> | undefined;
    onFetch({ request: { url, method }, respondWith: (p: Promise<unknown>) => { answered = p; }, waitUntil: () => {} });
    await answered;
    return answered !== undefined;
  };
  return { get, store, fetched };
}

test('keepsHashedAssetsAndFetchesThemOnce', async () => {
  const w = worker();
  const url = 'https://x.test/app/assets/duckdb-eh-CfdE9-rk.wasm';
  await w.get(url);
  await w.get(url);
  expect(w.fetched).toEqual([url]);
});

test('aNewBuildReplacesTheOldCopy', async () => {
  const w = worker();
  await w.get('https://x.test/app/assets/duckdb-eh-AAAAAAAA.wasm');
  await w.get('https://x.test/app/assets/duckdb-mvp-BBBBBBBB.wasm');
  await w.get('https://x.test/app/assets/duckdb-eh-CC-CC_CC.wasm');
  expect([...w.store.keys()].map((u) => u.split('/').pop())).toEqual(['duckdb-mvp-BBBBBBBB.wasm', 'duckdb-eh-CC-CC_CC.wasm']);
});

test('leavesOtherPagesOtherSitesAndWritesAlone', async () => {
  const w = worker();
  expect(await w.get('https://x.test/app/welcome.html')).toBe(false);
  expect(await w.get('https://other.test/assets/a-AAAAAAAA.js')).toBe(false);
  expect(await w.get('https://x.test/app/assets/a-AAAAAAAA.js', 'POST')).toBe(false);
});

/** Runs the worker with real-enough named caches, for pages and shared files. */
function appWorker(online: boolean) {
  const stores = new Map<string, Map<string, Response>>();
  const caches = {
    open: async (name: string) => {
      const store = stores.get(name) ?? stores.set(name, new Map()).get(name)!;
      return {
        match: async (k: string) => store.get(k),
        put: async (k: string, v: Response) => { store.set(k, v); },
        keys: async () => [...store.keys()].map((url) => ({ url })),
        delete: async (k: { url: string }) => store.delete(k.url),
      };
    },
  };
  let onFetch!: (e: unknown) => void;
  const self = {
    location: { origin: 'https://x.test' }, registration: { scope: 'https://x.test/app/' },
    addEventListener: (type: string, fn: (e: unknown) => void) => { if (type === 'fetch') onFetch = fn; },
    skipWaiting: () => {}, clients: { claim: () => {} },
  };
  const net = async () => { if (!online) throw new TypeError('offline'); return new Response('from the network'); };
  new Function('self', 'caches', 'fetch', readFileSync('public/sw.js', 'utf8'))(self, caches, net);
  const send = (request: object) => {
    let answered: Promise<Response> | undefined;
    onFetch({ request, respondWith: (p: Promise<Response>) => { answered = p; }, waitUntil: () => {} });
    return answered;
  };
  return { send, stores, caches };
}

test('theAppPageComesFromTheNetworkAndWithoutOneFromTheKeptCopy', async () => {
  const page = { url: 'https://x.test/app/?signin=window', method: 'GET', mode: 'navigate' };
  expect(await (await appWorker(true).send(page))!.text()).toBe('from the network');
  const offline = appWorker(false);
  await (await offline.caches.open('odx-page')).put('https://x.test/app/', new Response('kept'));
  expect(await (await offline.send(page))!.text()).toBe('kept');
  // Nothing kept yet: the browser's own offline page, not a blank one.
  await expect(appWorker(false).send(page)).rejects.toThrow('offline');
});

test('filesSharedToTheAppAreKeptForItAndTheAppIsOpened', async () => {
  const w = appWorker(true);
  const form = new FormData();
  form.append('files', new File(['a,b\n1,2'], 'm\u00e4rz sales.csv', { type: 'text/csv' }));
  const answer = await w.send({ url: 'https://x.test/app/share', method: 'POST', mode: 'navigate', formData: async () => form });
  expect(answer!.status).toBe(303);
  expect(answer!.headers.get('location')).toBe('https://x.test/app/?shared=1');
  const [kept] = [...w.stores.get('odx-shared')!.values()];
  expect(decodeURIComponent(kept.headers.get('x-name')!)).toBe('m\u00e4rz sales.csv');
  expect(await kept.text()).toBe('a,b\n1,2');
});
