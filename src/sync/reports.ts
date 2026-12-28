/**
 * Reports kept in the signed-in account: one row each, pointing at one `.odx` file. A file is never overwritten:
 * each save uploads a new one, then moves the row to it only if the row is still at the version this device had.
 */

import type { NewComment, ReportComment } from './comments';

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

/** An earlier file of a report, still kept. */
export interface ReportVersion {
  report_id: string;
  path: string;
  size: number;
  saved_at: string;
  saved_by?: string | null;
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
  versions(reportId: string): Promise<ReportVersion[]>;
  /** Keeps the file the report points at now as an earlier version. Harmless when it is one already. */
  keepVersion(reportId: string, path: string): Promise<void>;
  removeVersion(path: string): Promise<void>;
  /** Who one report is shared with (the owner's view). */
  shares(reportId: string): Promise<Share[]>;
  /** What is shared with this address. */
  sharedWith(email: string): Promise<Share[]>;
  addShare(share: Share): Promise<void>;
  removeShare(reportId: string, email: string): Promise<void>;
  devices(): Promise<Device[]>;
  saveDevice(device: Device): Promise<void>;
  removeDevices(ids: string[]): Promise<void>;
  comments(reportId: string): Promise<ReportComment[]>;
  addComment(comment: NewComment): Promise<void>;
  /** Marks a conversation as done, or open again. */
  finishComment(id: string, done: boolean): Promise<void>;
  /** Its replies go with it. */
  removeComment(id: string): Promise<void>;
}

/** The account's copy was changed or deleted since this device opened it. */
export class ConflictError extends Error {
  constructor() {
    super('The copy in your account was changed or deleted on another device.');
  }
}

/** How many earlier versions a report keeps, and how much room they may take together. */
export const MAX_VERSIONS = 5;
const MAX_VERSION_BYTES = MAX_BYTES;
/** Reports save themselves every few seconds: a copy that was replaced sooner than this is not kept. */
export const VERSION_GAP_MS = 10 * 60_000;

const time = (iso: string) => new Date(iso).getTime();

/** Whether what is about to be replaced should be kept: it stood for a while, or the last kept one is a while back. */
export function worthKeeping(current: ReportRow, versions: ReportVersion[], now: number): boolean {
  const at = time(current.updated_at);
  return now - at >= VERSION_GAP_MS || versions.every((v) => at - time(v.saved_at) >= VERSION_GAP_MS);
}

/** The versions there is no room for: first those followed by another on the same day, then the oldest. */
export function versionsToDrop(versions: ReportVersion[]): ReportVersion[] {
  const kept = [...versions].sort((a, b) => time(a.saved_at) - time(b.saved_at));
  const day = (v: ReportVersion) => new Date(v.saved_at).toDateString();
  const dropped: ReportVersion[] = [];
  while (kept.length > MAX_VERSIONS || kept.reduce((sum, v) => sum + v.size, 0) > MAX_VERSION_BYTES) {
    const sameDay = kept.findIndex((v, i) => i + 1 < kept.length && day(v) === day(kept[i + 1]));
    dropped.push(...kept.splice(Math.max(0, sameDay), 1));
  }
  return dropped;
}

/** The earlier versions of a report, newest first. */
export async function listVersions(backend: Backend, id: string): Promise<ReportVersion[]> {
  const [versions, now] = await Promise.all([backend.versions(id), backend.get(id)]);
  return versions.filter((v) => v.path !== now?.path).sort((a, b) => time(b.saved_at) - time(a.saved_at));
}

/** Keeps the report's current file if it is worth it. True when it now is an earlier version. */
async function keepCurrent(backend: Backend, current: ReportRow, must: boolean): Promise<boolean> {
  try {
    if (!must && !worthKeeping(current, await backend.versions(current.id), Date.now())) return false;
    await backend.keepVersion(current.id, current.path);
    return true;
  } catch (e) {
    if (must) throw e;
    return false; // saving goes on without history, such as where the table for it has not been made
  }
}

async function dropVersions(backend: Backend, id: string): Promise<void> {
  for (const v of versionsToDrop(await listVersions(backend, id))) {
    await backend.removeVersion(v.path);
    await tidy(backend, v.path);
  }
}

const tidy = (backend: Backend, path: string) => backend.removeFile(path).catch(() => {});

export async function saveReport(
  backend: Backend, userId: string,
  /** `keep`: what is replaced must stay in the history, or nothing is saved. */
  report: { name: string; bytes: Uint8Array; ref?: { id: string; version: number }; keep?: boolean },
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
  let kept = false;
  try {
    if (before) kept = await keepCurrent(backend, before, report.keep === true);
    if (!ref) await backend.insert(row);
    else if (!(await backend.update(id, ref.version, change))) throw new ConflictError();
  } catch (e) {
    await tidy(backend, row.path);
    throw e;
  }
  if (before && !kept) await tidy(backend, before.path);
  if (kept) await dropVersions(backend, id).catch(() => {});
  return row;
}

export const openReport = (backend: Backend, row: ReportRow): Promise<Uint8Array> => backend.getFile(row.path);

/** The row goes first: a leftover file is harmless, a row without its file is not. */
export async function deleteReport(backend: Backend, listed: ReportRow): Promise<void> {
  const now = (await backend.get(listed.id)) ?? listed;
  const versions = await backend.versions(listed.id).catch(() => []);
  await backend.remove(listed.id);
  for (const path of new Set([now.path, ...versions.map((v) => v.path)])) await tidy(backend, path);
}
