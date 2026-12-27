import { expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ downloadBlob: vi.fn(async (_blob: Blob, _name: string) => {}) }));
vi.mock('../../src/export/export', () => ({ downloadBlob: h.downloadBlob }));
import { pickSaveTarget } from '../../src/app/saveFile';

test('aDownloadedReportIsNotCalledAZip', async () => {
  vi.stubGlobal('window', {});
  await (await pickSaveTarget('sales.odx')).write(new Uint8Array([1]));
  const [blob, name] = h.downloadBlob.mock.calls[0];
  expect(name).toBe('sales.odx');
  expect(blob.type).toBe('application/octet-stream'); // "application/zip" becomes sales.odx.zip on an iPhone
});
