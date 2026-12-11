import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { arrowRows, type ArrowTableLike } from '../../src/engine/arrowConvert';
import type { Engine } from '../../src/engine/engine';
import { SANDBOX_SQL, sandboxedPath } from '../../src/engine/sandbox';

const require = createRequire(import.meta.url);

interface BlockingConnection { query(sql: string): unknown; close(): void }
interface BlockingDb {
  instantiate(): Promise<void>;
  connect(): BlockingConnection;
  registerFileBuffer(name: string, bytes: Uint8Array): void;
  copyFileToBuffer(name: string): Uint8Array;
  dropFile(name: string): void;
  reset(): void;
}
interface BlockingModule {
  createDuckDB(bundles: unknown, logger: unknown, runtime: unknown): Promise<BlockingDb>;
  VoidLogger: new () => unknown;
  NODE_RUNTIME: unknown;
}

/**
 * The same DuckDB-WASM build the browser runs (its blocking Node bundle), with the browser engine's sandbox and the
 * same Arrow value conversion. Use it where a test must show what the browser does.
 * `sandbox: false` leaves the settings at DuckDB-WASM's defaults (to show what the sandbox changes).
 */
export async function createWasmEngine(opts: { sandbox?: boolean } = {}): Promise<Engine> {
  const duckdb = require('@duckdb/duckdb-wasm/blocking') as BlockingModule;
  const dist = dirname(require.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm'));
  const db = await duckdb.createDuckDB(
    {
      mvp: { mainModule: join(dist, 'duckdb-mvp.wasm'), mainWorker: join(dist, 'duckdb-node-mvp.worker.cjs') },
      eh: { mainModule: join(dist, 'duckdb-eh.wasm'), mainWorker: join(dist, 'duckdb-node-eh.worker.cjs') },
    },
    new duckdb.VoidLogger(),
    duckdb.NODE_RUNTIME,
  );
  await db.instantiate();
  const conn = db.connect();
  const sandbox = opts.sandbox ?? true;
  if (sandbox) for (const sql of SANDBOX_SQL) conn.query(sql);
  const path = sandbox ? sandboxedPath : (n: string) => n;
  return {
    async exec(sql) {
      conn.query(sql);
    },
    async query(sql) {
      return arrowRows(conn.query(sql) as ArrowTableLike);
    },
    async registerFile(name, bytes) {
      db.registerFileBuffer(path(name), bytes);
    },
    filePath: path,
    async exportFile(name, copySql) {
      db.registerFileBuffer(path(name), new Uint8Array(0));
      try {
        conn.query(copySql(path(name)));
        return db.copyFileToBuffer(path(name)).slice();
      } finally {
        db.dropFile(path(name));
      }
    },
    async dropFile(name) {
      db.dropFile(path(name));
    },
    async close() {
      conn.close();
      db.reset();
    },
  };
}
