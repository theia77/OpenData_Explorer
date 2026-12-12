import { defineConfig } from 'vite';

/** The terminal and MCP program: one Node file, its packages loaded from node_modules. */
export default defineConfig({
  publicDir: false,
  build: {
    ssr: 'cli/main.ts',
    outDir: 'dist-cli',
    target: 'node22',
    rollupOptions: { output: { banner: '#!/usr/bin/env node' } },
  },
});
