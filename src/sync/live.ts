/**
 * Who else has an account report open, and word that it was saved. Both travel over a private live channel that the
 * database lets only the report's owner and the people it is shared with join (see supabase/schema.sql). Nothing here is
 * trusted for the report itself: "saved" only makes the app look at the account, which decides what is newer.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CloudRef } from './reports';

export interface Person {
  id: string;
  name: string;
  role: NonNullable<CloudRef['role']>;
}
export interface RoomEvents {
  /** Everyone else with the report open; empty while not connected. */
  people(others: Person[]): void;
  /** The report may have changed: someone saved, or this device was just (re)connected. */
  changed(): void;
  /** Someone wrote, finished or deleted a comment. */
  commented?(): void;
}
export interface Room {
  /** Tells the others this device has saved. */
  saved(): void;
  /** Tells the others about a comment. Viewers may not send messages, so it travels with who is here. */
  commented(): void;
  leave(): void;
}
export type JoinRoom = (reportId: string, me: Person, events: RoomEvents) => Room;

const ROLES = ['owner', 'editor', 'viewer'];

/** The others in the room, one entry per person however many tabs they have, by name. */
export function othersIn(state: Record<string, unknown[]>, myId: string): Person[] {
  const out: Person[] = [];
  for (const [id, tabs] of Object.entries(state)) {
    const { name, role } = (tabs[0] ?? {}) as { name?: unknown; role?: unknown };
    if (id === myId || typeof name !== 'string' || !name.trim() || !ROLES.includes(role as string)) continue;
    out.push({ id, name: name.trim().slice(0, 100), role: role as Person['role'] });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** Changes whenever someone in the room says there is something new in the comments. */
export const commentMarks = (state: Record<string, unknown[]>): string =>
  JSON.stringify(Object.entries(state).flatMap(([id, tabs]) => tabs.map((t) => (t as { commented?: unknown }).commented)
    .filter((c) => typeof c === 'number').map((c) => [id, c])).sort());

/** Failed joins in a row before resting: the database may not have the rules yet, and the 30-second look still works. */
const MAX_FAILS = 5;
const REST_MS = 5 * 60_000;

/** One room on Supabase Realtime. `ready` is when an earlier room on the same client has closed. */
function openRoom(client: SupabaseClient, reportId: string, me: Person, events: RoomEvents, ready: Promise<unknown>) {
  let left = false;
  let joined = false;
  let fails = 0;
  let marks = '[]';
  let commentedAt: number | undefined;
  const hereIAm = () => ({ name: me.name, role: me.role, ...(commentedAt === undefined ? {} : { commented: commentedAt }) });
  let rest: ReturnType<typeof setTimeout> | undefined;
  let channel: ReturnType<SupabaseClient['channel']> | undefined;
  const drop = () => {
    const c = channel;
    channel = undefined;
    joined = false;
    return c ? client.removeChannel(c).catch(() => undefined) : Promise.resolve(undefined);
  };
  const start = async () => {
    await ready;
    await client.realtime.setAuth();
    if (left) return;
    fails = 0;
    const c = client.channel(`report:${reportId}`, { config: { private: true, broadcast: { self: false }, presence: { key: me.id } } });
    channel = c;
    c.on('presence', { event: 'sync' }, () => {
      if (left) return;
      const state = c.presenceState();
      events.people(othersIn(state, me.id));
      const now = commentMarks(state);
      if (now !== marks) events.commented?.();
      marks = now;
    })
      .on('broadcast', { event: 'saved' }, () => { if (!left) events.changed(); })
      .subscribe((status) => {
        if (left || channel !== c) return;
        joined = status === 'SUBSCRIBED';
        if (joined) {
          fails = 0;
          void c.track(hereIAm()).catch(() => {});
          events.changed(); // a save may have been missed while away
          return;
        }
        events.people([]);
        if (++fails < MAX_FAILS) return; // the library tries again by itself
        void drop();
        rest = setTimeout(() => void start().catch(() => {}), REST_MS);
      });
  };
  void start().catch(() => {});
  return {
    saved: () => { if (joined) void channel?.send({ type: 'broadcast', event: 'saved', payload: {} }).catch(() => {}); },
    commented: () => {
      commentedAt = Date.now();
      if (joined) void channel?.track(hereIAm()).catch(() => {});
    },
    close: () => {
      left = true;
      clearTimeout(rest);
      return drop();
    },
  };
}

/** How long a room is kept after being left: loading a newer version reopens the screen, which is not a departure. */
export const LINGER_MS = 3000;

interface OpenRoom { saved(): void; commented?(): void; close(): Promise<unknown> }

/** Joins rooms one at a time (one report is open per tab), keeping the connection over a quick leave and rejoin. */
export function roomJoiner(open: (reportId: string, me: Person, events: RoomEvents, ready: Promise<unknown>) => OpenRoom): JoinRoom {
  let current: { key: string; room: OpenRoom; events?: RoomEvents; others: Person[]; timer?: ReturnType<typeof setTimeout> } | undefined;
  let closed: Promise<unknown> = Promise.resolve();
  const shut = () => {
    if (!current) return;
    clearTimeout(current.timer);
    closed = current.room.close();
    current = undefined;
  };
  return (reportId, me, events) => {
    const key = JSON.stringify([reportId, me.id, me.name, me.role]);
    if (current?.key === key) {
      clearTimeout(current.timer);
      current.events = events;
      events.people(current.others);
      events.changed();
    } else {
      shut();
      const mine: NonNullable<typeof current> = { key, events, others: [], room: undefined as never };
      current = mine;
      mine.room = open(reportId, me, {
        people: (others) => { mine.others = others; mine.events?.people(others); },
        changed: () => mine.events?.changed(),
        commented: () => mine.events?.commented?.(),
      }, closed);
    }
    const mine = current!;
    return {
      saved: () => { if (current === mine) mine.room.saved(); },
      commented: () => { if (current === mine) mine.room.commented?.(); },
      leave: () => {
        if (current !== mine || mine.events !== events) return;
        mine.events = undefined;
        mine.timer = setTimeout(() => { if (current === mine) shut(); }, LINGER_MS);
      },
    };
  };
}

export const supabaseRooms = (client: SupabaseClient): JoinRoom =>
  roomJoiner((reportId, me, events, ready) => openRoom(client, reportId, me, events, ready));

/** Over this, a newer version is offered, not fetched: every open copy downloads the whole report. */
const AUTO_MAX_BYTES = 10 * 1024 * 1024;
/** The least time between two automatic downloads: a minute for each megabyte, and never under half a minute. */
export const autoGapMs = (size: number): number => Math.max(30_000, (size / (1024 * 1024)) * 60_000);
export const autoLoads = (size: number): boolean => size <= AUTO_MAX_BYTES;
