import * as duckdb from '@duckdb/duckdb-wasm';
import mvpWasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvpWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import ehWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import ehWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import { columnConverter, type ArrowTypeLike } from './arrowConvert';
import type { Engine, Row } from './engine';

export async function createBrowserEngine(): Promise<Engine> {
  const bundle = await duckdb.selectBundle({
    mvp: { mainModule: mvpWasm, mainWorker: mvpWorker },
    eh: { mainModule: ehWasm, mainWorker: ehWorker },
  });
  const worker = new Worker(bundle.mainWorker!);
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  const conn = await db.connect();

  return {
    async exec(sql) {
      await conn.query(sql);
    },
    async query(sql) {
      const table = await conn.query(sql);
      const fields = table.schema.fields;
      const converters = fields.map((f) => columnConverter(f.type as ArrowTypeLike));
      const columns = fields.map((_, c) => table.getChildAt(c)!);
      const rows: Row[] = [];
      for (let r = 0; r < table.numRows; r++) {
        const row: Row = {};
        fields.forEach((f, c) => {
          row[f.name] = converters[c](columns[c].get(r));
        });
        rows.push(row);
      }
      return rows;
    },
    async registerFile(name, bytes) {
      await db.registerFileBuffer(name, bytes);
    },
    async close() {
      try {
        await conn.close();
        await db.terminate();
      } finally {
        worker.terminate();
      }
    },
  };
}
