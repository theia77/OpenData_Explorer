import { useEffect, useRef } from 'react';
import { canKeep, dropCopy, holdOpen, keepCopy } from '../app/recovery';
import type { Dataset } from '../data/dataset';
import { odxParts, TooManyValues, type SavedView } from '../data/odx';
import type { CloudRef } from '../sync/reports';
import { isPhone } from './shell/narrow';

/** How long a change rests before it is copied, and the longest a copy waits while changes keep coming. */
export const REST_MS = 2500;
const LONGEST_MS = 15000;
/** Writing the rows keeps the engine busy (3 seconds for 4 million values on an 8 GB laptop): more than this are left alone. */
const MAX_VALUES = 4_000_000;
const MAX_VALUES_PHONE = 800_000;

interface Options {
  ds: Dataset | undefined;
  name: string;
  cloud: CloudRef | undefined;
  viewNow: () => SavedView;
  signature: string | undefined;
  unsaved: boolean;
  /** The copy this report was opened from, which it goes on using. */
  from: string | undefined;
  /** Said once, when no copy can be kept. */
  warn: (message: string) => void;
}

interface Own {
  id: string;
  session: string;
  /** Rows already stored, with their counts. */
  known: Map<string, number>;
  /** Copies and drops, one after the other. */
  queue: Promise<void>;
  /** When the oldest change not yet copied was made. */
  since?: number;
  /** What the copy holds. */
  done?: string;
  /** No copy can be kept. */
  off: boolean;
  /** The person left the work behind. */
  left: boolean;
}

/**
 * Keeps a copy of unsaved work on this device, for when the app stops before it is saved. Returns how to drop it, for
 * when the person leaves the work behind on purpose.
 */
export function useRecovery(o: Options): () => Promise<void> {
  const latest = useRef(o);
  latest.current = o;
  const own = useRef<Own>();
  const me: Own = own.current ??= { id: o.from ?? crypto.randomUUID(), session: crypto.randomUUID(), known: new Map(), queue: Promise.resolve(), off: false, left: false };
  const on = o.ds !== undefined && canKeep();
  useEffect(() => {
    if (!on) return undefined;
    const release = holdOpen(me.id);
    return () => { void me.queue.then(release); }; // not before a copy being dropped is gone, or the start page would offer it
  }, [on, me]);

  const copy = useRef(() => {});
  copy.current = () => {
    me.queue = me.queue.then(async () => {
      const { ds, unsaved, signature, name, cloud, viewNow, warn } = latest.current;
      if (!ds || !unsaved || me.off || me.left || me.done === signature) return;
      me.since = undefined;
      const before = new Map(me.known);
      try {
        const parts = await odxParts(ds, viewNow, me.known, isPhone() ? MAX_VALUES_PHONE : MAX_VALUES);
        if (me.left || !latest.current.unsaved) {
          me.known = before; // its rows were not stored
          return;
        }
        await keepCopy(me.id, me.session, name, cloud, parts);
        me.done = signature;
      } catch (e) {
        me.known = before;
        // An engine closed by leaving is no failure to tell of.
        if (me.left || latest.current.ds !== ds) return;
        me.off = true;
        warn(e instanceof TooManyValues
          ? 'This report is too large to keep a recovery copy of. Save it as you go.'
          : 'A recovery copy could not be kept on this device. Save your work as you go.');
      }
    });
  };

  const empty = !o.ds || (o.ds.tables.length === 0 && o.ds.report.pages.every((p) => p.visuals.length === 0));
  const wanted = on && o.unsaved && !empty;
  useEffect(() => {
    if (!wanted) return undefined;
    me.since ??= Date.now();
    const timer = setTimeout(() => copy.current(), Math.min(REST_MS, Math.max(0, me.since + LONGEST_MS - Date.now())));
    return () => clearTimeout(timer);
  }, [wanted, o.signature, me]);
  // A phone may end a page it has put away, without a word.
  useEffect(() => {
    if (!wanted) return undefined;
    const away = () => { if (document.visibilityState === 'hidden') copy.current(); };
    document.addEventListener('visibilitychange', away);
    return () => document.removeEventListener('visibilitychange', away);
  }, [wanted]);

  const drop = useRef(async () => {
    me.queue = me.queue.then(() => {
      me.known = new Map();
      me.done = undefined;
      me.since = undefined;
      return dropCopy(me.id);
    }).catch(() => {});
    await me.queue;
  });
  // Saved, or changed back: there is nothing to recover.
  useEffect(() => { if (on && (!o.unsaved || empty)) void drop.current(); }, [on, o.unsaved, empty]);

  return useRef(async () => {
    me.left = true;
    await drop.current();
  }).current;
}
