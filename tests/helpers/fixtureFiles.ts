import { promises as fs } from 'node:fs';
import path from 'node:path';
import { memoryProjectFiles, type ProjectFiles } from '../../src/project/files';

async function walk(root: string, rel: string, out: Record<string, Uint8Array>): Promise<void> {
  const entries = await fs.readdir(path.join(root, rel), { withFileTypes: true });
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) await walk(root, r, out);
    else out[r] = new Uint8Array(await fs.readFile(path.join(root, r)));
  }
}

/** Tests only: load a directory from disk as ProjectFiles (paths relative to dir, `/`-separated). */
export async function fixtureFiles(dir: string): Promise<ProjectFiles> {
  const out: Record<string, Uint8Array> = {};
  await walk(path.resolve(dir), '', out);
  return memoryProjectFiles(out);
}
