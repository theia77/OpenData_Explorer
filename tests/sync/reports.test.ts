import { expect, test } from 'vitest';
import { ConflictError, deleteReport, MAX_BYTES, openReport, saveReport } from '../../src/sync/reports';
import { memoryBackend } from '../helpers/memoryBackend';

const bytes = (n: number) => new Uint8Array([n]);

test('aNewReportIsUploadedIntoTheOwnersFolder', async () => {
  const { backend, rows, files } = memoryBackend();
  const row = await saveReport(backend, 'user-a', { name: 'sales', bytes: bytes(1) });
  expect([row.name, row.version, row.size]).toEqual(['sales', 1, 1]);
  expect(row.path.startsWith(`user-a/${row.id}/`)).toBe(true);
  expect(rows.get(row.id)).toEqual(row);
  expect(await openReport(backend, row)).toEqual(bytes(1));
  expect(files.size).toBe(1);
});

test('savingAgainReplacesTheFileAndCountsTheVersionUp', async () => {
  const { backend, files } = memoryBackend();
  const first = await saveReport(backend, 'u', { name: 'sales', bytes: bytes(1) });
  const second = await saveReport(backend, 'u', { name: 'sales', bytes: bytes(2), ref: first });
  expect([second.id, second.version]).toEqual([first.id, 2]);
  const third = await saveReport(backend, 'u', { name: 'sales', bytes: bytes(3), ref: second });
  expect([...files.keys()]).toEqual([first.path, third.path]); // the first is an earlier version; a quick save in between is not
});

test('anOlderCopyIsRefusedAndNothingIsOverwritten', async () => {
  const { backend, files } = memoryBackend();
  const first = await saveReport(backend, 'u', { name: 'sales', bytes: bytes(1) });
  const newer = await saveReport(backend, 'u', { name: 'sales', bytes: bytes(2), ref: first });
  await expect(saveReport(backend, 'u', { name: 'sales', bytes: bytes(3), ref: first })).rejects.toBeInstanceOf(ConflictError);
  expect([...files.entries()]).toEqual([[first.path, bytes(1)], [newer.path, bytes(2)]]);
});

test('aChangeThatLandsDuringTheUploadIsRefusedAndTheUploadRemoved', async () => {
  const { backend, rows, files } = memoryBackend();
  const first = await saveReport(backend, 'u', { name: 'sales', bytes: bytes(1) });
  const put = backend.putFile;
  backend.putFile = async (path, b) => { await put(path, b); rows.set(first.id, { ...first, version: 9 }); };
  await expect(saveReport(backend, 'u', { name: 'sales', bytes: bytes(2), ref: first })).rejects.toBeInstanceOf(ConflictError);
  expect([...files.keys()]).toEqual([first.path]);
});

test('aReportDeletedElsewhereIsAConflictNotASilentNewOne', async () => {
  const { backend, rows } = memoryBackend();
  const first = await saveReport(backend, 'u', { name: 'sales', bytes: bytes(1) });
  await deleteReport(backend, first);
  await expect(saveReport(backend, 'u', { name: 'sales', bytes: bytes(2), ref: first })).rejects.toBeInstanceOf(ConflictError);
  expect(rows.size).toBe(0);
});

test('aFailedRowLeavesNoFileBehind', async () => {
  const { backend, files } = memoryBackend();
  backend.insert = async () => { throw new Error('refused'); };
  await expect(saveReport(backend, 'u', { name: 'sales', bytes: bytes(1) })).rejects.toThrow('refused');
  expect(files.size).toBe(0);
});

test('aReportOverTheCapIsNotUploaded', async () => {
  const { backend, files } = memoryBackend();
  const big = { byteLength: MAX_BYTES + 1 } as Uint8Array;
  await expect(saveReport(backend, 'u', { name: 'sales', bytes: big })).rejects.toThrow('50 MB');
  expect(files.size).toBe(0);
});

test('deletingRemovesTheRowAndTheNewestFile', async () => {
  const { backend, rows, files } = memoryBackend();
  const first = await saveReport(backend, 'u', { name: 'sales', bytes: bytes(1) });
  await saveReport(backend, 'u', { name: 'sales', bytes: bytes(2), ref: first });
  await deleteReport(backend, first); // an older listing of it
  expect([rows.size, files.size]).toEqual([0, 0]);
});
