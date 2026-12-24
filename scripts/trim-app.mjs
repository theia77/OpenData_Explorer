// Takes out of dist/ what the Windows and Android apps never use: the engine for browsers without WebAssembly
// exceptions (41 MB), and the parts that keep a website offline. Run by `npm run build:app`.
import { readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const unused = readdirSync(`${dist}assets`).filter((f) => /^duckdb-(browser-)?mvp/.test(f)).map((f) => `assets/${f}`);
if (unused.length !== 2) throw new Error(`Expected two files of the older engine, found: ${unused.join(', ') || 'none'}`);
for (const f of [...unused, 'sw.js', 'offline.json']) rmSync(`${dist}${f}`);
console.log(`Left out of the app: ${unused.join(', ')}, sw.js, offline.json`);
