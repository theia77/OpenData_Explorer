import type { RecoveryCopy, Shelf } from '../../src/app/recovery';

/** The recovery copies in memory, with a count of the rows written. */
export function memoryShelf() {
  const copies = new Map<string, RecoveryCopy>();
  const rows = new Map<string, Uint8Array>();
  const shelf: Shelf = {
    copies: async () => [...copies.values()],
    rows: async (keys) => keys.map((k) => rows.get(k)),
    put: async (copy, fresh) => {
      out.written.push(fresh.length);
      for (const [k, b] of fresh) rows.set(k, b);
      for (const k of [...rows.keys()]) if (k.startsWith(`rows|${copy.id}|`) && !copy.rows.includes(k)) rows.delete(k);
      copies.set(copy.id, copy);
    },
    drop: async (id) => {
      copies.delete(id);
      for (const k of [...rows.keys()]) if (k.startsWith(`rows|${id}|`)) rows.delete(k);
    },
  };
  const out = { shelf, copies, rows, written: [] as number[] };
  return out;
}
