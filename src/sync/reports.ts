/**
 * Reports kept in the signed-in account: one row each, pointing at one `.odx` file. A file is never overwritten:
 * each save uploads a new one, then moves the row to it only if the row is still at the version this device had.
 */

/** Ties an open report to its copy in one person's account. */
export interface CloudRef {
  id: string;
  version: number;
  userId: string;
  name: string;
  /** Left out for your own report. A viewer can open it but not save into it. */
  role?: 'owner' | Role;
}

/** The free plan's cap on one file. */
export const MAX_BYTES = 50 * 1024 * 1024;

export interface ReportRow {
  id: string;
  name: string;
  path: string;
  size: number;
  version: number;
  updated_at: string;
  /** The owner: someone else for a report shared with you. */
  user_id?: string;
  owner_email?: string | null;
}

export type Role = 'viewer' | 'editor';
export interface Share {
  report_id: string;
  email: string;
  role: Role;
}
/** A browser that has signed in. */
export interface Device {
  id: string;
  label: string;
  last_seen: string;
  created_at?: string;
}

/** What the rest of this module needs from the account: the table and the bucket. */
export interface Backend {
  list(): Promise<ReportRow[]>;
  get(id: string): Promise<ReportRow | null>;
  insert(row: ReportRow): Promise<void>;
  /** False when no row has this id at this version. */
  update(id: string, version: number, patch: Partial<ReportRow>): Promise<boolean>;
  remove(id: string): Promise<void>;
  putFile(path: string, bytes: Uint8Array): Promise<void>;
  getFile(path: string): Promise<Uint8Array>;
  removeFile(path: string): Promise<void>;
  /** Who one report is shared with (the owner's view). */
  shares(reportId: string): Promise<Share[]>;
  /** What is shared with this address. */
  sharedWith(email: string): Promise<Share[]>;
  addShare(share: Share): Promise<void>;
  removeShare(reportId: string, email: string): Promise<void>;
  devices(): Promise<Device[]>;
  saveDevice(device: Device): Promise<void>;
  removeDevices(ids: string[]): Promise<void>;
}

/** The account's copy was changed or deleted since this device opened it. */
export class ConflictError extends Error {
  constructor() {
    super('The copy in your account was changed or deleted on another device.');
  }
}

const tidy = (backend: Backend, path: string) => backend.removeFile(path).catch(() => {});

export async function saveReport(
  backend: Backend, userId: string,
  report: { name: string; bytes: Uint8Array; ref?: { id: string; version: number } },
): Promise<ReportRow> {
  const { name, bytes, ref } = report;
  if (bytes.byteLength > MAX_BYTES) {
    throw new Error('This report is over 50 MB, the most an account can hold. It was not uploaded; save it to your computer instead.');
  }
  const before = ref ? await backend.get(ref.id) : undefined;
  if (ref && before?.version !== ref.version) throw new ConflictError();
  const id = ref?.id ?? crypto.randomUUID();
  // An editor saves into the owner's folder, and the report stays the owner's.
  const owner = before?.user_id ?? userId;
  const change = {
    name: name.slice(0, 200) || 'Untitled',
    path: `${owner}/${id}/${crypto.randomUUID()}.odx`,
    size: bytes.byteLength,
    version: ref ? ref.version + 1 : 1,
    updated_at: new Date().toISOString(),
  };
  const row: ReportRow = { ...before, id, user_id: owner, ...change };
  await backend.putFile(row.path, bytes);
  try {
    if (!ref) await backend.insert(row);
    else if (!(await backend.update(id, ref.version, change))) throw new ConflictError();
  } catch (e) {
    await tidy(backend, row.path);
    throw e;
  }
  if (before) await tidy(backend, before.path);
  return row;
}

export const openReport = (backend: Backend, row: ReportRow): Promise<Uint8Array> => backend.getFile(row.path);

/** The row goes first: a leftover file is harmless, a row without its file is not. */
export async function deleteReport(backend: Backend, listed: ReportRow): Promise<void> {
  const now = (await backend.get(listed.id)) ?? listed;
  await backend.remove(listed.id);
  await tidy(backend, now.path);
}
