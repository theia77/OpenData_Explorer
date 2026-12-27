import { downloadBlob } from '../export/export';
import { isNative, pickNativeTarget } from './native';

/** Where a report will be written. */
export interface SaveTarget { write(bytes: Uint8Array): Promise<void> }

interface Writable { write(data: Blob): Promise<void>; close(): Promise<void> }
type SaveWindow = Window & {
  showSaveFilePicker?: (o: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) =>
    Promise<{ createWritable(): Promise<Writable> }>;
};

/** Not called a zip, though it is one: iPhones would save it as "name.odx.zip", which no longer looks like a report. */
const asBlob = (bytes: Uint8Array) => new Blob([bytes as BlobPart], { type: 'application/octet-stream' });

/**
 * Asks where to save: the browser's save dialog where it has one, otherwise a download. Call it straight from the
 * click, before any slow work, or the browser refuses to show the dialog. Rejects with an AbortError when cancelled.
 */
export async function pickSaveTarget(suggestedName: string): Promise<SaveTarget> {
  if (isNative()) {
    const write = await pickNativeTarget(suggestedName);
    if (!write) throw new DOMException('Save cancelled', 'AbortError');
    return { write };
  }
  const w = window as SaveWindow;
  if (typeof w.showSaveFilePicker !== 'function') {
    return { write: async (bytes) => downloadBlob(asBlob(bytes), suggestedName) };
  }
  const handle = await w.showSaveFilePicker({
    suggestedName,
    types: [{ description: 'OpenData Explorer report', accept: { 'application/zip': ['.odx'] } }],
  });
  return {
    async write(bytes) {
      const out = await handle.createWritable();
      await out.write(asBlob(bytes));
      await out.close(); // the file is replaced only here
    },
  };
}
