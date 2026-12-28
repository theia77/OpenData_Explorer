import { createStore, promisifyRequest, type UseStore } from 'idb-keyval';
import type { CloudRef } from '../sync/reports';
import { packOdx, type OdxParts } from '../data/odx';

/** How long a copy nobody asked for stays on the device. */
export const KEEP_DAYS = 7;

/** Unsaved work kept on this device. Its rows are stored apart, so a small change does not write them again. */
export interface RecoveryCopy {
  id: string;
  name: string;
  at: number;
  cloud?: CloudRef;
  manifest: string;
  /** Where the rows of each table are, in the manifest's order. */
  rows: string[];
}

/** Where the copies are: the browser's database, or a stand-in for tests. */
export interface Shelf {
  copies(): Promise<RecoveryCopy[]>;
  rows(keys: string[]): Promise<(Uint8Array | undefined)[]>;
  /** All or nothing: puts the copy and its new rows, and takes away older rows of that copy it no longer uses. */
  put(copy: RecoveryCopy, rows: [string, Uint8Array][]): Promise<void>;
  drop(id: string): Promise<void>;
}

const copyKey = (id: string) => `copy|${id}`;
const rowsOf = (id: string) => IDBKeyRange.bound(`rows|${id}|`, `rows|${id}|\uffff`);

function deviceShelf(): Shelf {
  let store: UseStore | undefined;
  const use: UseStore = (mode, fn) => (store ??= createStore('odx-recovery', 'copies'))(mode, fn);
  const done = (s: IDBObjectStore) => promisifyRequest(s.transaction);
  return {
    copies: () => use('readonly', (s) => promisifyRequest<RecoveryCopy[]>(s.getAll(IDBKeyRange.bound('copy|', 'copy|\uffff')))),
    rows: (keys) => use('readonly', (s) => Promise.all(keys.map((k) => promisifyRequest<Uint8Array | undefined>(s.get(k))))),
    put: (copy, rows) => use('readwrite', (s) => {
      for (const [key, bytes] of rows) s.put(bytes, key);
      s.put(copy, copyKey(copy.id));
      const old = s.getAllKeys(rowsOf(copy.id));
      old.onsuccess = () => { for (const key of old.result) if (!copy.rows.includes(String(key))) s.delete(key); };
      return done(s);
    }),
    drop: (id) => use('readwrite', (s) => {
      s.delete(copyKey(id));
      s.delete(rowsOf(id));
      return done(s);
    }),
  };
}

let shelf: Shelf | undefined;
/** Undefined where the browser has no database. */
const theShelf = () => (shelf ??= typeof indexedDB === 'undefined' ? undefined : deviceShelf());
/** For tests. */
export function useShelf(next: Shelf | undefined): void { shelf = next; }
export const canKeep = () => theShelf() !== undefined;

const lockName = (id: string) => `odx-recovery-${id}`;

/** Marks a report as open in this tab, so that another tab does not offer it. The mark goes with the tab, however it ends. */
export function holdOpen(id: string): () => void {
  if (!navigator.locks) return () => {};
  let release = () => {};
  const take = () => {
    let stopped = false;
    let end: (() => void) | undefined;
    release = () => { stopped = true; end?.(); };
    navigator.locks.request(lockName(id), () => (stopped ? undefined : new Promise<void>((r) => { end = r; }))).catch(() => {});
  };
  // A page that holds a lock is not kept whole for the Back button.
  const hide = () => release();
  const show = (e: PageTransitionEvent) => { if (e.persisted) take(); };
  take();
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', show);
  return () => {
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', show);
    release();
  };
}

async function openElsewhere(): Promise<Set<string>> {
  const { held = [] } = (await navigator.locks?.query()) ?? {};
  return new Set(held.map((l) => l.name ?? ''));
}

/** The copies to offer, newest first: not of reports open in another tab. Those past their time are removed. */
export async function listCopies(now = Date.now()): Promise<RecoveryCopy[]> {
  const s = theShelf();
  if (!s) return [];
  const [all, open] = await Promise.all([s.copies(), openElsewhere()]);
  const closed = all.filter((c) => !open.has(lockName(c.id)));
  const old = (c: RecoveryCopy) => now - c.at > KEEP_DAYS * 86_400_000;
  await Promise.all(closed.filter(old).map((c) => s.drop(c.id)));
  return closed.filter((c) => !old(c)).sort((a, b) => b.at - a.at);
}

/** The copy as a report file. */
export async function readCopy(copy: RecoveryCopy): Promise<Uint8Array> {
  const rows = (await theShelf()?.rows(copy.rows)) ?? [];
  if (rows.length !== copy.rows.length || rows.some((r) => !r)) throw new Error('The recovery copy is incomplete.');
  return packOdx(copy.manifest, rows as Uint8Array[]);
}

/** `session` tells apart the rows of two openings of the same report, whose keys can be alike. */
export async function keepCopy(id: string, session: string, name: string, cloud: CloudRef | undefined, parts: OdxParts): Promise<void> {
  const key = (k: string) => `rows|${id}|${session}|${k}`;
  await theShelf()?.put(
    { id, name, at: Date.now(), ...(cloud ? { cloud } : {}), manifest: parts.manifest, rows: parts.keys.map(key) },
    [...parts.rows].map(([k, bytes]) => [key(k), bytes]),
  );
}

export async function dropCopy(id: string): Promise<void> { await theShelf()?.drop(id); }
