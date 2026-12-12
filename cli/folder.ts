import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export interface Folder {
  /** The real path of an existing file inside the folder. */
  input(path: string): Promise<string>;
  /** The real path to write a report to, inside the folder. */
  output(path: string, overwrite: boolean): Promise<string>;
}

const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';

/** The one folder the program may read and write. Links are followed before the check, so none leads out of it. */
export function openFolder(root: string): Folder {
  const inside = async (path: string) => {
    const base = await realpath(resolve(root));
    const rel = relative(base, path);
    if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return false;
    return true;
  };
  const refuse = (path: string) => new Error(`${path} is outside the folder this program may use (${resolve(root)}).`);
  /** The path as written, checked before the disk is touched: merely looking up a network path contacts its server. */
  const asked = async (path: string) => {
    // A network path, however the system reads it.
    if (/^[\\/]{2}/.test(path)) throw refuse(path);
    const wanted = resolve(root, path);
    const bases = [resolve(root), await realpath(resolve(root))];
    const rel = bases.map((base) => relative(base, wanted))
      .find((r) => r !== '' && r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r));
    if (rel === undefined) throw refuse(path);
    // A colon names a hidden stream inside another file.
    if (rel.includes(':')) throw new Error(`${path} is not a file name.`);
    return wanted;
  };
  return {
    async input(path) {
      const wanted = await asked(path);
      let real: string;
      try {
        real = await realpath(wanted);
      } catch (e) {
        if (!missing(e)) throw e;
        throw new Error(`No file at ${path}.`);
      }
      if (!(await inside(real))) throw refuse(path);
      return real;
    },
    async output(path, overwrite) {
      const wanted = await asked(path);
      if (!wanted.toLowerCase().endsWith('.odx')) throw new Error('The report name must end in .odx.');
      let parent: string;
      try {
        parent = await realpath(dirname(wanted));
      } catch (e) {
        if (!missing(e)) throw e;
        throw new Error(`No folder for ${path}.`);
      }
      const target = join(parent, basename(wanted));
      if (!(await inside(target))) throw refuse(path);
      const there = await realpath(target).catch((e) => { if (missing(e)) return undefined; throw e; });
      if (there !== undefined) {
        if (!(await inside(there)) || !(await stat(there)).isFile()) throw refuse(path);
        if (!overwrite) throw new Error(`${path} already exists. Ask to overwrite it, or give another name.`);
      }
      return there ?? target;
    },
  };
}
