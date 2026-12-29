import { pickerTypes } from './native';
import { del, get, set } from 'idb-keyval';
import type { ProjectFiles } from '../project/files';
import type { FileNeed } from '../m/toSql';
import type { FileResolver, ResolvedFile } from './loadProject';

// File System Access API is not in the TypeScript DOM lib; these are the minimal shapes used here.
interface FsHandle { kind: 'file' | 'directory'; name: string }
interface FsFileHandle extends FsHandle {
  getFile(): Promise<File>;
  queryPermission?(d: { mode: 'read' }): Promise<PermissionState>;
  requestPermission?(d: { mode: 'read' }): Promise<PermissionState>;
}
interface FsDirHandle extends FsHandle { entries(): AsyncIterable<[string, FsHandle]> }
type PickerWindow = Window & {
  showDirectoryPicker?: () => Promise<FsDirHandle>;
  showOpenFilePicker?: (o: { types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FsFileHandle[]>;
};

const SKIPPED_DIRS = new Set(['.git', 'node_modules', '.opendata-backup']);
const decoder = new TextDecoder('utf-8');

interface LazyEntry { size(): Promise<number>; read(): Promise<Uint8Array> }

/** ProjectFiles over lazily-read entries (path relative to the opened root, `/`-separated). */
function lazyProjectFiles(entries: Map<string, LazyEntry>): ProjectFiles {
  const entry = (path: string) => {
    const e = entries.get(path);
    if (!e) throw new Error(`File not found: ${path}`);
    return e;
  };
  const read = async (path: string) => entry(path).read();
  return {
    list: () => [...entries.keys()],
    read,
    size: async (path) => entry(path).size(),
    readText: async (path) => {
      const text = decoder.decode(await read(path));
      return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    },
  };
}

const fileEntry = (getFile: () => Promise<File>): LazyEntry => ({
  size: async () => (await getFile()).size,
  read: async () => new Uint8Array(await (await getFile()).arrayBuffer()),
});

async function walk(dir: FsDirHandle, prefix: string, out: Map<string, LazyEntry>): Promise<void> {
  for await (const [name, h] of dir.entries()) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (h.kind === 'directory') {
      if (!SKIPPED_DIRS.has(name)) await walk(h as FsDirHandle, path, out);
    } else out.set(path, fileEntry(() => (h as FsFileHandle).getFile()));
  }
}

/** Chooses a project folder: showDirectoryPicker where available, otherwise an `<input webkitdirectory>`. */
export async function openFolderWithPicker(): Promise<{ files: ProjectFiles; handle?: FileSystemDirectoryHandle }> {
  const w = window as PickerWindow;
  const entries = new Map<string, LazyEntry>();
  if (typeof w.showDirectoryPicker === 'function') {
    const handle = await w.showDirectoryPicker();
    await walk(handle, '', entries);
    return { files: lazyProjectFiles(entries), handle: handle as unknown as FileSystemDirectoryHandle };
  }
  const picked = await new Promise<File[]>((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.setAttribute('webkitdirectory', '');
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => reject(new DOMException('No folder chosen', 'AbortError'));
    input.click();
  });
  for (const f of picked) {
    const rel = f.webkitRelativePath.split('/').slice(1).join('/'); // drop the chosen folder's own name
    if (rel && !rel.split('/').some((s) => SKIPPED_DIRS.has(s))) entries.set(rel, fileEntry(async () => f));
  }
  return { files: lazyProjectFiles(entries) };
}

/** Chooses a `.pbix`: showOpenFilePicker where available, otherwise an `<input type=file accept=".pbix">`. */
export async function openPbixWithPicker(): Promise<{ name: string; bytes: Uint8Array }> {
  const w = window as PickerWindow;
  let file: File;
  if (typeof w.showOpenFilePicker === 'function') {
    const [handle] = await w.showOpenFilePicker({
      types: [{ description: 'Power BI report', accept: { 'application/octet-stream': ['.pbix'] } }],
    });
    file = await handle.getFile();
  } else {
    file = await new Promise<File>((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = pickerTypes('.pbix') ?? '';
      input.onchange = () => (input.files?.[0] ? resolve(input.files[0]) : reject(new DOMException('No file chosen', 'AbortError')));
      input.oncancel = () => reject(new DOMException('No file chosen', 'AbortError'));
      input.click();
    });
  }
  return { name: file.name.replace(/\.pbix$/i, ''), bytes: new Uint8Array(await file.arrayBuffer()) };
}

export interface LocatedFile { file: File; handle?: FsFileHandle }
type LocateHandler = (need: FileNeed, project: string) => Promise<LocatedFile | null>;

let locateHandler: LocateHandler | undefined;
/** The LocateFileDialog registers itself here; resolvers call it when a file is not found by other means. */
export function setLocateHandler(h: LocateHandler | undefined): void {
  locateHandler = h;
}

const keyFor = (project: string, need: FileNeed) => `${project}|${need.originalPath}`;

async function rememberedFile(key: string): Promise<File | null> {
  try {
    const handle = await get<FsFileHandle>(key);
    if (!handle) return null;
    let perm = (await handle.queryPermission?.({ mode: 'read' })) ?? 'granted';
    if (perm !== 'granted') perm = (await handle.requestPermission?.({ mode: 'read' })) ?? 'denied';
    return perm === 'granted' ? await handle.getFile() : null;
  } catch {
    return null; // IndexedDB unavailable, handle gone, or permission refused: fall through to the dialog
  }
}

const fromFile = (f: File, key: string): ResolvedFile =>
  ({ size: f.size, read: async () => new Uint8Array(await f.arrayBuffer()), forget: () => del(key) });

/** Remembered file handle (IndexedDB) first, then the locate dialog. A file chosen in the dialog is remembered when it has a handle. */
export function rememberedResolver(): FileResolver {
  return async (need, project) => {
    const key = keyFor(project, need);
    const file = await rememberedFile(key);
    if (file) return fromFile(file, key);
    if (!locateHandler) return null;
    const located = await locateHandler(need, project);
    if (!located) return null;
    if (located.handle) {
      try {
        await set(key, located.handle);
      } catch {
        /* remembering is best effort */
      }
    }
    return fromFile(located.file, key);
  };
}
