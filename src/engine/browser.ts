import * as duckdb from '@duckdb/duckdb-wasm';
import mvpWasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvpWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import ehWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import ehWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import { arrowRows, type ArrowTableLike } from './arrowConvert';
import type { Engine } from './engine';
import { SANDBOX_SQL, sandboxedPath } from './sandbox';

export async function createBrowserEngine(): Promise<Engine> {
  const bundle = await duckdb.selectBundle({
    mvp: { mainModule: mvpWasm, mainWorker: mvpWorker },
    eh: { mainModule: ehWasm, mainWorker: ehWorker },
  });
  const worker = new Worker(bundle.mainWorker!);
  // A page being reloaded or closed gives its memory back at once: iPhones and iPads otherwise keep it, and the next page
  // finds none. A page the browser keeps for the Back button (`persisted`) still needs its engine.
  const leave = (e: PageTransitionEvent) => { if (!e.persisted) stop(); };
  const stop = () => { window.removeEventListener('pagehide', leave); worker.terminate(); };
  window.addEventListener('pagehide', leave);
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
  let conn: duckdb.AsyncDuckDBConnection;
  try {
    await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
    conn = await db.connect();
    // No network, no files outside the app's own folder, no extension downloads (see sandbox.ts).
    for (const sql of SANDBOX_SQL) await conn.query(sql);
  } catch (e) {
    stop(); // or what it did get of the memory is never given back
    throw e;
  }

  return {
    async exec(sql) {
      await conn.query(sql);
    },
    async query(sql) {
      return arrowRows((await conn.query(sql)) as unknown as ArrowTableLike);
    },
    async registerFile(name, bytes) {
      await db.registerFileBuffer(sandboxedPath(name), bytes);
    },
    filePath: sandboxedPath,
    async exportFile(name, copySql) {
      const path = sandboxedPath(name);
      await db.registerEmptyFileBuffer(path);
      try {
        await conn.query(copySql(path));
        return await db.copyFileToBuffer(path);
      } finally {
        await db.dropFile(path);
      }
    },
    async dropFile(name) {
      await db.dropFile(sandboxedPath(name));
    },
    async close() {
      try {
        await conn.close();
        await db.terminate();
      } finally {
        stop();
      }
    },
  };
}
