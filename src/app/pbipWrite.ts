import type { FileChange } from '../project/pbipSave';

/** The parts of a File System Access directory handle used here (the API is not in TypeScript's DOM types). */
export interface DirHandle {
  requestPermission?(d: { mode: 'readwrite' }): Promise<string>;
  getDirectoryHandle(name: string, o?: { create: boolean }): Promise<DirHandle>;
  getFileHandle(name: string, o?: { create: boolean }): Promise<{
    getFile(): Promise<Blob>;
    createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
  }>;
  removeEntry(name: string): Promise<void>;
}

export const BACKUP_DIR = '.opendata-backup';
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

async function folderOf(root: DirHandle, path: string, create: boolean): Promise<{ dir: DirHandle; name: string }> {
  const parts = path.split('/');
  const name = parts.pop()!;
  let dir = root;
  for (const p of parts) dir = await dir.getDirectoryHandle(p, create ? { create } : undefined);
  return { dir, name };
}

/** The file's text, or null when there is no such file. */
async function current(root: DirHandle, path: string): Promise<string | null> {
  try {
    const { dir, name } = await folderOf(root, path, false);
    return decoder.decode(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer());
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotFoundError') return null;
    throw e;
  }
}

async function put(root: DirHandle, path: string, text: string): Promise<void> {
  const { dir, name } = await folderOf(root, path, true);
  const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await out.write(text);
  await out.close();
}

/**
 * Writes the changes into the project folder. Nothing is touched unless the folder may be written and every file still
 * holds what it did when read; originals are copied under `.opendata-backup/<stamp>/` first.
 */
export async function writeChanges(root: DirHandle, changes: FileChange[], stamp: string): Promise<void> {
  if (((await root.requestPermission?.({ mode: 'readwrite' })) ?? 'granted') !== 'granted') {
    throw new Error('Permission to write into the project folder was not given. Nothing was changed.');
  }
  for (const c of changes) {
    if ((await current(root, c.path)) !== c.before) {
      throw new Error(`${c.path} changed on disk since it was opened, so nothing was saved. Open the project again.`);
    }
  }
  for (const c of changes) if (c.before !== null) await put(root, `${BACKUP_DIR}/${stamp}/${c.path}`, c.before);
  for (const c of changes) {
    if (c.after !== null) await put(root, c.path, c.after);
    else (await folderOf(root, c.path, false).then(({ dir, name }) => dir.removeEntry(name)));
  }
  // A visual's folder left empty would be a visual without a definition.
  const emptied = new Set(changes.filter((c) => c.after === null).map((c) => c.path.slice(0, c.path.lastIndexOf('/'))));
  for (const path of emptied) {
    const { dir, name } = await folderOf(root, path, false);
    await dir.removeEntry(name).catch(() => {}); // not empty: it stays
  }
}
