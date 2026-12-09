import JSZip from 'jszip';
import { joinPath, type ProjectFiles } from './files';

/** Shown (verbatim, without a "Not supported yet" prefix) wherever a .pbix's missing data is explained. */
export const PBIX_LAYOUT_ONLY_MESSAGE =
  "Data isn't readable from .pbix. Open it in Power BI Desktop → File → Save as → Power BI project (.pbip), then open that folder here.";
export const PBIX_LEGACY_MESSAGE =
  "This .pbix uses Power BI's older report format. Open it in Power BI Desktop and save it as a Power BI project (.pbip).";

const decoder = new TextDecoder('utf-8');
const NOT_PBIX = 'Not a .pbix file';

/** ProjectFiles over a zip. Entries are decompressed only when read (the DataModel entry can be huge). */
function zipProjectFiles(entries: Map<string, JSZip.JSZipObject>): ProjectFiles {
  const entry = (path: string) => {
    const e = entries.get(path);
    if (!e) throw new Error(`File not found: ${path}`);
    return e;
  };
  const read = async (path: string) => entry(path).async('uint8array');
  return {
    list: () => [...entries.keys()],
    read,
    // The uncompressed size is in the zip's central directory; JSZip keeps it on the (private) _data record.
    size: async (path) => (entry(path) as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize
      ?? (await read(path)).byteLength,
    readText: async (path) => {
      const text = decoder.decode(await read(path));
      return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    },
  };
}

/**
 * Opens a `.pbix` from its bytes (read-only, in memory). PBIR reports (`Report/definition/report.json`) give a
 * ProjectFiles whose `Report` folder `loadReport` can read; reports with only the older `Report/Layout` give `{ legacy: true }`.
 * Throws `Not a .pbix file` for anything else, and rejects entries whose paths leave the archive root.
 */
export async function openPbix(bytes: Uint8Array): Promise<{ files: ProjectFiles; reportDir: 'Report' } | { legacy: true }> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error(NOT_PBIX);
  }
  const entries = new Map<string, JSZip.JSZipObject>();
  for (const [name, obj] of Object.entries(zip.files)) {
    if (!obj.dir) entries.set(joinPath('', name), obj); // throws when the path escapes the root
  }
  if (entries.has('Report/definition/report.json')) return { files: zipProjectFiles(entries), reportDir: 'Report' };
  if (entries.has('Report/Layout')) return { legacy: true };
  throw new Error(NOT_PBIX);
}
