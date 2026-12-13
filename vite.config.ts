import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Lists the built files for src/app/offline.ts. The `mvp` engine is for browsers too old to install the app. */
const offlineList: Plugin = {
  name: 'offline-list',
  generateBundle(_options, bundle) {
    const files = Object.keys(bundle).filter((f) => f.startsWith('assets/') && !f.includes('duckdb-mvp') && !f.includes('browser-mvp'));
    this.emitFile({ type: 'asset', fileName: 'offline.json', source: JSON.stringify(files) });
  },
};

export default defineConfig({
  base: './',
  plugins: [react(), offlineList],
});
