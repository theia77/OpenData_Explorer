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
    skipWaiting: () => {}, clients: { claim: () => {} },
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

test('leavesPagesOtherSitesAndWritesAlone', async () => {
  const w = worker();
  expect(await w.get('https://x.test/app/index.html')).toBe(false);
  expect(await w.get('https://other.test/assets/a-AAAAAAAA.js')).toBe(false);
  expect(await w.get('https://x.test/app/assets/a-AAAAAAAA.js', 'POST')).toBe(false);
});
