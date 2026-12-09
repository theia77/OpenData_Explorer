import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    // Several files load DuckDB (and, locally, an 80 MB CSV) in parallel; CI runners are slower than a dev machine.
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
