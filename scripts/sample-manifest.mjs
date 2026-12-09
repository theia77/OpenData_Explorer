// Lists the files under public/sample (relative, `/`-separated) into public/sample/manifest.json,
// which the one-click sample report fetches. Runs before every build; the output is committed.
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', 'public', 'sample');

function walk(rel, out) {
  for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue; // dotfiles (.platform) are not needed and some hosts drop them
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(r, out);
    else if (r !== 'manifest.json') out.push(r);
  }
  return out;
}

const files = walk('', []).sort();
writeFileSync(join(root, 'manifest.json'), `${JSON.stringify(files, null, 2)}\n`);
console.log(`sample manifest: ${files.length} files`);
