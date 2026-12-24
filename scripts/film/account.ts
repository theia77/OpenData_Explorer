/**
 * Stands in for src/sync/supabase.ts while the video is recorded: made-up people, nothing leaves this computer.
 * The answer to the one question asked is written here; the app checks, draws and calculates it as it does a real one.
 */
import { othersIn, roomJoiner } from '../../src/sync/live';

const user = { id: 'asha', email: 'asha@example.com', name: 'Asha Rao' };
const rows = new Map<string, Record<string, unknown>>();
const files = new Map<string, Uint8Array>();
let shares: { report_id: string; email: string; role: string }[] = [];
const wait = (ms: number) => new Promise((ok) => { setTimeout(ok, ms); });

const backend = {
  list: async () => [...rows.values()],
  get: async (id: string) => rows.get(id) ?? null,
  insert: async (row: Record<string, unknown>) => { rows.set(row.id as string, { updated_at: '2026-12-01T09:00:00Z', owner_email: user.email, ...row }); },
  update: async (id: string, version: number, patch: object) => {
    const row = rows.get(id);
    if (row?.version !== version) return false;
    rows.set(id, { ...row, ...patch });
    return true;
  },
  remove: async (id: string) => { rows.delete(id); },
  putFile: async (path: string, bytes: Uint8Array) => { files.set(path, bytes); },
  getFile: async (path: string) => files.get(path)!,
  removeFile: async (path: string) => { files.delete(path); },
  shares: async (id: string) => shares.filter((s) => s.report_id === id),
  sharedWith: async () => [],
  addShare: async (share: (typeof shares)[number]) => { shares = [...shares, share]; },
  removeShare: async () => {},
  devices: async () => [],
  saveDevice: async () => {},
  removeDevices: async () => {},
};

/** The teammate opens the report when the recorder says so. */
const joinRoom = roomJoiner((_id, me, events) => {
  const arrive = () => events.people(othersIn({ sam: [{ name: 'Sam Lee', role: 'viewer' }] }, me.id));
  window.addEventListener('film-arrive', arrive);
  return { saved: () => {}, close: async () => { window.removeEventListener('film-arrive', arrive); } };
});

async function ask() {
  await wait(900);
  return {
    left: 19,
    plan: { visuals: [
      { type: 'bar', table: 'shop sales', category: 'Product', values: [{ column: 'Sales', agg: 'sum' }], top: { n: 5, dir: 'top' } },
      { type: 'line', table: 'shop sales', category: 'Order date', by: 'month', values: [{ column: 'Sales', agg: 'sum' }] },
    ] },
  };
}

export const connect = async () => ({
  user: async () => user, onChange: () => () => {}, signInUrl: async () => '', finishSignIn: async () => {},
  signOut: async () => {}, signOutOthers: async () => {}, joinRoom, ask, backend,
});
