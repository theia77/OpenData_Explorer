import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { deleteReport, listVersions, MAX_BYTES, saveReport, versionsToDrop, type ReportRow, type ReportVersion } from '../../src/sync/reports';
import { memoryBackend } from '../helpers/memoryBackend';

const bytes = (n: number) => new Uint8Array([n]);
const at = (time: string) => vi.setSystemTime(new Date(time));
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); });

async function saves(times: string[]) {
  const store = memoryBackend();
  let row: ReportRow | undefined;
  for (const [i, t] of times.entries()) {
    at(t);
    row = await saveReport(store.backend, 'u', { name: 'sales', bytes: bytes(i), ref: row });
  }
  return { ...store, row: row! };
}
const kept = async (s: { backend: Parameters<typeof listVersions>[0]; row: ReportRow }) =>
  (await listVersions(s.backend, s.row.id)).map((v) => new Date(v.saved_at).toTimeString().slice(0, 5));

test('savesCloseTogetherCountAsOne', async () => {
  const s = await saves(['2026-12-01T10:00', '2026-12-01T10:01', '2026-12-01T10:05', '2026-12-01T10:09', '2026-12-01T10:12', '2026-12-01T10:13']);
  expect(await kept(s)).toEqual(['10:12', '10:00']);
  expect(s.files.size).toBe(3); // no file is left over
});

test('whatStoodForAWhileIsKeptHoweverSoonItFollowedAnother', async () => {
  // Yesterday ended at 10:08, eight minutes after the last version.
  const s = await saves(['2026-12-01T10:00', '2026-12-01T10:01', '2026-12-01T10:08', '2026-12-02T09:00']);
  expect(await kept(s)).toEqual(['10:08', '10:00']);
});

test('fiveAreKeptAndTheLastOfEachDayLongest', () => {
  const v = (saved_at: string, size = 1): ReportVersion => ({ report_id: 'r', path: saved_at, size, saved_at });
  const days = ['2026-12-01T17:00', '2026-12-02T17:00', '2026-12-03T09:00', '2026-12-03T17:00', '2026-12-04T09:00', '2026-12-04T10:00'];
  expect(versionsToDrop(days.map((d) => v(d))).map((x) => x.path)).toEqual(['2026-12-03T09:00']);
  const single = ['01', '02', '03', '04', '05', '06'].map((d) => v(`2026-12-${d}T17:00`));
  expect(versionsToDrop(single).map((x) => x.path)).toEqual(['2026-12-01T17:00']);
  expect(versionsToDrop([v('2026-12-01T09:00', MAX_BYTES), v('2026-12-01T10:00', MAX_BYTES)]).map((x) => x.path)).toEqual(['2026-12-01T09:00']);
});

test('droppedVersionsAndDeletedReportsLeaveNoFiles', async () => {
  const s = await saves(['01', '02', '03', '04', '05', '06', '07', '08'].map((d) => `2026-12-${d}T17:00`));
  expect(s.versions.size).toBe(5);
  expect(s.files.size).toBe(6);
  await deleteReport(s.backend, s.row);
  expect(s.versions.size + s.files.size).toBe(0);
});

test('savingGoesOnWhereThereIsNoHistoryButNotWhenItMustBeKept', async () => {
  const s = await saves(['2026-12-01T10:00']);
  s.backend.versions = async () => { throw new Error('no table'); };
  s.backend.keepVersion = async () => { throw new Error('no table'); };
  at('2026-12-02T10:00');
  const next = await saveReport(s.backend, 'u', { name: 'sales', bytes: bytes(9), ref: s.row });
  expect([...s.files.keys()]).toEqual([next.path]);
  await expect(saveReport(s.backend, 'u', { name: 'sales', bytes: bytes(8), ref: next, keep: true })).rejects.toThrow('no table');
  expect([...s.files.keys()]).toEqual([next.path]);
  expect(s.rows.get(next.id)!.version).toBe(2);
});
