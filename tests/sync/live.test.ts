import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { autoGapMs, autoLoads, LINGER_MS, othersIn, roomJoiner, supabaseRooms, type Person, type RoomEvents } from '../../src/sync/live';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const me: Person = { id: 'ann', name: 'Ann', role: 'owner' };
const events = () => ({ people: vi.fn(), changed: vi.fn() });

test('othersAreOnePerPersonWithoutMeOrAnythingMalformed', () => {
  expect(othersIn({
    ann: [{ name: 'Ann', role: 'owner' }],
    cy: [{ name: 'Cy', role: 'viewer' }, { name: 'Cy', role: 'viewer' }],
    bob: [{ name: ' Bob ', role: 'editor' }],
    x: [{ name: 'X', role: 'admin' }], y: [{ role: 'viewer' }], z: [],
  }, 'ann')).toEqual([{ id: 'bob', name: 'Bob', role: 'editor' }, { id: 'cy', name: 'Cy', role: 'viewer' }]);
});

test('aQuickLeaveAndRejoinKeepsTheRoomAndALongOneClosesIt', () => {
  const rooms: { events: RoomEvents; close: ReturnType<typeof vi.fn>; saved: ReturnType<typeof vi.fn> }[] = [];
  const join = roomJoiner((_id, _me, e) => { const r = { events: e, close: vi.fn(async () => {}), saved: vi.fn() }; rooms.push(r); return r; });
  const bob: Person = { id: 'bob', name: 'Bob', role: 'viewer' };
  const first = events();
  const a = join('r1', me, first);
  rooms[0].events.people([bob]);
  a.leave();
  vi.advanceTimersByTime(LINGER_MS - 1);
  const second = events();
  const b = join('r1', me, second);
  expect(second.people).toHaveBeenCalledWith([bob]);
  expect(second.changed).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(LINGER_MS * 2);
  expect([rooms.length, rooms[0].close.mock.calls.length]).toEqual([1, 0]);
  b.saved();
  expect(rooms[0].saved).toHaveBeenCalledTimes(1);
  b.leave();
  vi.advanceTimersByTime(LINGER_MS);
  expect(rooms[0].close).toHaveBeenCalledTimes(1);
  const c = join('r1', me, events());
  join('r2', me, events()); // another report: the first room closes at once
  expect([rooms.length, rooms[1].close.mock.calls.length]).toEqual([3, 1]);
  c.saved();
  expect(rooms[1].saved).not.toHaveBeenCalled();
});

/** A stand-in for the Supabase client: one channel at a time, driven by hand. */
function fakeClient() {
  const made: any[] = [];
  const client = {
    realtime: { setAuth: vi.fn(async () => {}) },
    removeChannel: vi.fn(async () => 'ok'),
    channel: vi.fn((topic: string, options: unknown) => {
      const on: Record<string, () => void> = {};
      const c: any = {
        topic, options, state: {}, track: vi.fn(async () => 'ok'), send: vi.fn(async () => 'ok'), presenceState: () => c.state,
        on: (type: string, _f: unknown, cb: () => void) => { on[type] = cb; return c; },
        subscribe: (cb: (s: string) => void) => { c.status = cb; return c; }, fire: (type: string) => on[type](),
      };
      made.push(c);
      return c;
    }),
  };
  return { client, made };
}

test('theSupabaseRoomIsPrivateTracksMeAndPassesWordOfSaves', async () => {
  const { client, made } = fakeClient();
  const e = events();
  const room = supabaseRooms(client as never)('r1', me, e);
  await vi.advanceTimersByTimeAsync(0);
  const [c] = made;
  expect(c.topic).toBe('report:r1');
  expect(c.options.config).toMatchObject({ private: true, broadcast: { self: false }, presence: { key: 'ann' } });
  room.saved();
  expect(c.send).not.toHaveBeenCalled(); // not connected yet
  c.status('SUBSCRIBED');
  expect(c.track).toHaveBeenCalledWith({ name: 'Ann', role: 'owner' });
  expect(e.changed).toHaveBeenCalledTimes(1);
  c.state = { bob: [{ name: 'Bob', role: 'viewer' }] };
  c.fire('presence');
  expect(e.people).toHaveBeenLastCalledWith([{ id: 'bob', name: 'Bob', role: 'viewer' }]);
  c.fire('broadcast');
  expect(e.changed).toHaveBeenCalledTimes(2);
  room.saved();
  expect(c.send).toHaveBeenCalledWith({ type: 'broadcast', event: 'saved', payload: {} });
  c.status('CHANNEL_ERROR');
  expect(e.people).toHaveBeenLastCalledWith([]);
});

test('wordOfACommentTravelsWithWhoIsHereSoViewersCanGiveIt', async () => {
  const { client, made } = fakeClient();
  const e = { ...events(), commented: vi.fn() };
  const room = supabaseRooms(client as never)('r1', { ...me, role: 'viewer' }, e);
  await vi.advanceTimersByTimeAsync(0);
  const [c] = made;
  room.commented(); // before the connection: said on arrival
  expect(c.track).not.toHaveBeenCalled();
  c.status('SUBSCRIBED');
  expect(c.track).toHaveBeenLastCalledWith({ name: 'Ann', role: 'viewer', commented: Date.now() });
  c.state = { bob: [{ name: 'Bob', role: 'viewer' }] };
  c.fire('presence');
  expect(e.commented).not.toHaveBeenCalled();
  c.state = { bob: [{ name: 'Bob', role: 'viewer', commented: 5 }, { commented: 'x' }] };
  c.fire('presence');
  c.fire('presence');
  expect(e.commented).toHaveBeenCalledTimes(1);
  expect(c.send).not.toHaveBeenCalled();
});

test('aRoomThatIsRefusedRestsInsteadOfTryingForever', async () => {
  const { client, made } = fakeClient();
  supabaseRooms(client as never)('r1', me, events());
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 5; i++) made[0].status('CHANNEL_ERROR');
  expect(client.removeChannel).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(made.length).toBe(1);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(made.length).toBe(2);
});

test('biggerReportsUpdateLessOftenAndTheBiggestOnlyWhenAsked', () => {
  const mb = 1024 * 1024;
  expect([autoGapMs(1000), autoGapMs(mb), autoGapMs(4 * mb)]).toEqual([30_000, 60_000, 240_000]);
  expect([autoLoads(10 * mb), autoLoads(10 * mb + 1)]).toEqual([true, false]);
});
