import type { Backend, Device, ReportRow, ReportVersion, Share } from '../../src/sync/reports';

/** The account's table and bucket in memory, with the same "only if the version still matches" rule. */
export function memoryBackend() {
  const rows = new Map<string, ReportRow>();
  const files = new Map<string, Uint8Array>();
  let shares: Share[] = [];
  const versions = new Map<string, ReportVersion>();
  const devices = new Map<string, Device>();
  const backend: Backend = {
    versions: async (id) => [...versions.values()].filter((v) => v.report_id === id),
    keepVersion: async (id, path) => {
      const row = rows.get(id);
      if (row?.path !== path) throw new Error('only the current file of a report can be kept');
      if (!versions.has(path)) versions.set(path, { report_id: id, path, size: row.size, saved_at: row.updated_at, saved_by: 'ann@example.com' });
    },
    removeVersion: async (path) => { versions.delete(path); },
    shares: async (reportId) => shares.filter((s) => s.report_id === reportId),
    sharedWith: async (email) => shares.filter((s) => s.email === email),
    addShare: async (share) => { shares = [...shares.filter((s) => s.report_id !== share.report_id || s.email !== share.email), share]; },
    removeShare: async (reportId, email) => { shares = shares.filter((s) => s.report_id !== reportId || s.email !== email); },
    devices: async () => [...devices.values()],
    saveDevice: async (d) => { devices.set(d.id, { ...devices.get(d.id), ...d }); },
    removeDevices: async (ids) => { ids.forEach((id) => devices.delete(id)); },
    list: async () => [...rows.values()],
    get: async (id) => rows.get(id) ?? null,
    insert: async (row) => { rows.set(row.id, { ...row }); },
    update: async (id, version, patch) => {
      const row = rows.get(id);
      if (!row || row.version !== version) return false;
      rows.set(id, { ...row, ...patch });
      return true;
    },
    remove: async (id) => { rows.delete(id); for (const v of versions.values()) if (v.report_id === id) versions.delete(v.path); },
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
  return { backend, rows, files, devices, versions, shares: () => shares, clear: () => { rows.clear(); files.clear(); devices.clear(); versions.clear(); shares = []; } };
}
