import { expect, test } from 'vitest';
import { saveReport } from '../../src/sync/reports';
import { deviceLabel } from '../../src/sync/device';
import { memoryBackend } from '../helpers/memoryBackend';

test('anEditorsSaveStaysInTheOwnersFolderAndOwnership', async () => {
  const { backend, rows } = memoryBackend();
  const first = await saveReport(backend, 'ann', { name: 'sales', bytes: new Uint8Array([1]) });
  const second = await saveReport(backend, 'ed', { name: 'sales', bytes: new Uint8Array([2]), ref: first });
  expect(second.path.startsWith(`ann/${first.id}/`)).toBe(true);
  expect([rows.get(first.id)!.user_id, rows.get(first.id)!.version]).toEqual(['ann', 2]);
});

test('devicesAreNamedByBrowserAndSystem', () => {
  expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0 Safari/537.36')).toBe('Chrome on Windows');
  expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1 Version/19.0 Mobile Safari/604.1')).toBe('Safari on iPhone');
  expect(deviceLabel('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/142.0 Mobile Safari/537.36 EdgA/142.0')).toBe('Edge on Android');
  expect(deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15) Gecko/20100101 Firefox/145.0')).toBe('Firefox on Mac');
});
