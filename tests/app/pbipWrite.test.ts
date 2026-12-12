import { describe, expect, test } from 'vitest';
import { writeChanges, type DirHandle } from '../../src/app/pbipWrite';

/** An in-memory folder behaving like a File System Access directory handle. */
function folder(files: Record<string, string>, permission: 'granted' | 'denied' = 'granted') {
  const map = new Map(Object.entries(files));
  const log: string[] = [];
  const dir = (prefix: string): DirHandle => ({
    requestPermission: async () => permission,
    getDirectoryHandle: async (name) => dir(`${prefix}${name}/`),
    getFileHandle: async (name, o) => {
      const path = `${prefix}${name}`;
      if (!map.has(path) && !o?.create) throw new DOMException('missing', 'NotFoundError');
      return {
        getFile: async () => new Blob([map.get(path) ?? '']),
        createWritable: async () => ({ write: async (s: string) => { map.set(path, s); log.push(`write ${path}`); }, close: async () => {} }),
      };
    },
    removeEntry: async (name) => {
      const path = `${prefix}${name}`;
      if (map.delete(path)) { log.push(`remove ${path}`); return; }
      if ([...map.keys()].some((k) => k.startsWith(`${path}/`))) throw new DOMException('not empty', 'InvalidModificationError');
    },
  });
  return { handle: dir(''), map, log };
}

describe('writeChanges', () => {
  test('copiesEveryOriginalBeforeWritingAnything', async () => {
    const f = folder({ 'a/x.json': 'old', 'a/v/visual.json': 'gone' });
    await writeChanges(f.handle, [{ path: 'a/x.json', before: 'old', after: 'new' }, { path: 'a/v/visual.json', before: 'gone', after: null }], 'T');
    expect(f.map.get('.opendata-backup/T/a/x.json')).toBe('old');
    expect(f.map.get('.opendata-backup/T/a/v/visual.json')).toBe('gone');
    expect(f.map.get('a/x.json')).toBe('new');
    expect(f.map.has('a/v/visual.json')).toBe(false);
    expect(f.log.slice(0, 2).every((l) => l.startsWith('write .opendata-backup/'))).toBe(true);
  });

  test('writesNothingWhenAFileChangedOnDisk', async () => {
    const f = folder({ 'a.json': 'edited elsewhere', 'b.json': 'old' });
    await expect(writeChanges(f.handle, [{ path: 'b.json', before: 'old', after: 'new' }, { path: 'a.json', before: 'old', after: 'new' }], 'T'))
      .rejects.toThrow(/a\.json changed/);
    expect(f.log).toEqual([]);
  });

  test('writesNothingWithoutPermission', async () => {
    const f = folder({ 'a.json': 'old' }, 'denied');
    await expect(writeChanges(f.handle, [{ path: 'a.json', before: 'old', after: 'new' }], 'T')).rejects.toThrow(/permission/i);
    expect(f.log).toEqual([]);
  });
});
