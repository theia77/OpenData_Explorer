// Builds the app for the recording into the work folder, with the made-up account of account.ts in place of the real one.
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { WORK } from './paths.mjs';

const root = resolve(import.meta.dirname, '..', '..');
await build({
  root,
  logLevel: 'warn',
  build: { outDir: join(WORK, 'app'), emptyOutDir: true },
  plugins: [{ name: 'film-account', enforce: 'pre', resolveId: (id) => (id.endsWith('sync/supabase') ? join(import.meta.dirname, 'account.ts') : undefined) }],
});
