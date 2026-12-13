import type { Backend, ReportRow } from '../../src/sync/reports';

/** The account's table and bucket in memory, with the same "only if the version still matches" rule. */
export function memoryBackend() {
  const rows = new Map<string, ReportRow>();
  const files = new Map<string, Uint8Array>();
  const backend: Backend = {
    list: async () => [...rows.values()],
    get: async (id) => rows.get(id) ?? null,
    insert: async (row) => { rows.set(row.id, { ...row }); },
    update: async (id, version, patch) => {
      const row = rows.get(id);
      if (!row || row.version !== version) return false;
      rows.set(id, { ...row, ...patch });
      return true;
    },
    remove: async (id) => { rows.delete(id); },
    putFile: async (path, bytes) => {
      if (files.has(path)) throw new Error('exists');
      files.set(path, bytes);
    },
    getFile: async (path) => {
      const bytes = files.get(path);
      if (!bytes) throw new Error('missing');
      return bytes;
    },
    removeFile: async (path) => { files.delete(path); },
  };
  return { backend, rows, files };
}
