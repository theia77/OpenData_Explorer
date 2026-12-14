// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { receiveFiles } from '../../src/app/incoming';
import { keepOffline } from '../../src/app/offline';

afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); document.head.innerHTML = ''; });

function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  return {
    stores,
    open: async (name: string) => {
      const store = stores.get(name) ?? stores.set(name, new Map()).get(name)!;
      const key = (k: string | { url: string }) => (typeof k === 'string' ? k : k.url);
      return {
        match: async (k: string | { url: string }) => store.get(key(k)),
        put: async (k: string, v: Response) => { store.set(k, v); },
        keys: async () => [...store.keys()].map((url) => ({ url })),
        delete: async (k: { url: string }) => store.delete(key(k)),
      };
    },
  };
}

test('theManifestNamesPicturesThatExistAndTheFilesTheAppOpens', () => {
  const m = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
  expect(m.display).toBe('standalone');
  for (const i of [...m.icons, ...m.screenshots]) {
    const png = readFileSync(`public/${i.src}`);
    expect(existsSync(`public/${i.src}`)).toBe(true);
    if (i.type === 'image/png') expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, i.src).toBe(i.sizes);
  }
  const sizes = m.icons.map((i: { sizes: string; purpose?: string }) => `${i.sizes} ${i.purpose ?? 'any'}`);
  expect(sizes).toEqual(expect.arrayContaining(['192x192 any', '512x512 any', '512x512 maskable']));
  expect(m.file_handlers.flatMap((f: { accept: Record<string, string[]> }) => Object.values(f.accept).flat()).sort()).toEqual(['.csv', '.odx', '.xlsx']);
  expect(readFileSync('index.html', 'utf8')).toContain('href="./manifest.webmanifest"');
});

test('filesOpenedWithTheAppAreReceived', async () => {
  let consume!: (p: unknown) => void;
  vi.stubGlobal('launchQueue', { setConsumer: (fn: (p: unknown) => void) => { consume = fn; } });
  const got = vi.fn();
  receiveFiles(got);
  consume({ files: [] }); // started from its icon
  const file = new File(['x'], 'a.csv');
  consume({ files: [{ getFile: async () => file }] });
  await vi.waitFor(() => expect(got).toHaveBeenCalledTimes(1));
  expect(got).toHaveBeenCalledWith([file]);
});

test('sharedFilesAreReceivedOnceAndThenForgotten', async () => {
  const caches = fakeCaches();
  vi.stubGlobal('caches', caches);
  await (await caches.open('odx-shared')).put('https://x.test/shared/0', new Response('a\n1', { headers: { 'x-name': encodeURIComponent('märz.csv') } }));
  window.history.replaceState(null, '', '/?shared=1');
  const got = vi.fn();
  receiveFiles(got);
  await vi.waitFor(() => expect(got).toHaveBeenCalledTimes(1));
  expect(got.mock.calls[0][0][0].name).toBe('märz.csv');
  expect(caches.stores.get('odx-shared')!.size).toBe(0);
  expect(window.location.search).toBe(''); // a refresh does not import it again
});

test('keepingTheAppOfflineFetchesWhatIsMissingAndKeepsThePageOfThisVersion', async () => {
  document.head.innerHTML = '<script src="./assets/index-AAAAAAAA.js"></script>';
  const caches = fakeCaches();
  vi.stubGlobal('caches', caches);
  const at = (p: string) => new URL(p, window.location.href).href;
  await (await caches.open('odx-assets')).put(at('./assets/engine-BBBBBBBB.wasm'), new Response(''));
  vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve(), controller: {} } });
  let page = '<script src="./assets/index-AAAAAAAA.js">';
  const net = vi.fn(async (url: string) => new Response(url.endsWith('offline.json')
    ? '["assets/index-AAAAAAAA.js","assets/engine-BBBBBBBB.wasm","assets/pdf-CCCCCCCC.js"]' : url === at('./') ? page : ''));
  vi.stubGlobal('fetch', net);
  await keepOffline();
  const asked = net.mock.calls.map(([u]) => u);
  expect(asked).toContain(at('./assets/pdf-CCCCCCCC.js'));
  expect(asked).not.toContain(at('./assets/engine-BBBBBBBB.wasm'));
  expect(caches.stores.get('odx-page')!.has(at('./'))).toBe(true);
  // A newer version went out meanwhile: its page is not kept beside this version's files.
  caches.stores.get('odx-page')!.clear();
  page = '<script src="./assets/index-ZZZZZZZZ.js">';
  await keepOffline();
  expect(caches.stores.get('odx-page')!.size).toBe(0);
});

test('aPartThatArrivesEmptyStopsThePageBeingKept', async () => {
  document.head.innerHTML = '<script src="./assets/index-AAAAAAAA.js"></script>';
  const caches = fakeCaches();
  vi.stubGlobal('caches', caches);
  vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve(), controller: {} } });
  vi.stubGlobal('fetch', async (url: string) => (url.endsWith('.js')
    ? new Response('', { headers: { 'content-length': '0' } }) : new Response('<script src="./assets/index-AAAAAAAA.js">')));
  await expect(keepOffline()).rejects.toThrow('empty');
  expect(caches.stores.get('odx-page')).toBeUndefined();
});
