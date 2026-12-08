import * as duckdb from '@duckdb/duckdb-wasm';
import mvpWasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvpWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import ehWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import ehWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import {
  bigintToNumber,
  decimalToNumber,
  msToIsoDate,
  msToIsoTimestamp,
  type Engine,
  type Row,
} from './engine';

// Arrow Type enum ids (apache-arrow): Decimal=7, Date=8, Timestamp=10.
const ARROW_DECIMAL = 7;
const ARROW_DATE = 8;
const ARROW_TIMESTAMP = 10;

/** Four little-endian 32-bit words of a signed 128-bit integer to bigint. */
function int128(words: ArrayLike<number>): bigint {
  let v = 0n;
  for (let i = words.length - 1; i >= 0; i--) v = (v << 32n) | BigInt(words[i] >>> 0);
  return BigInt.asIntN(words.length * 32, v);
}

function convert(v: unknown, typeId: number, scale: number): Row[string] {
  if (v === null || v === undefined) return null;
  if (typeId === ARROW_DECIMAL) {
    const unscaled = typeof v === 'bigint' ? v : int128(v as ArrayLike<number>);
    return decimalToNumber(unscaled, scale);
  }
  if (typeId === ARROW_DATE) return msToIsoDate(Number(v));
  if (typeId === ARROW_TIMESTAMP) return msToIsoTimestamp(Number(v));
  if (typeof v === 'bigint') return bigintToNumber(v);
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  return String(v);
}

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
      const rows: Row[] = [];
      for (let r = 0; r < table.numRows; r++) {
        const row: Row = {};
        fields.forEach((f, c) => {
          const type = f.type as { typeId: number; scale?: number };
          row[f.name] = convert(table.getChildAt(c)!.get(r), type.typeId, type.scale ?? 0);
        });
        rows.push(row);
      }
      return rows;
    },
    async registerFile(name, bytes) {
      await db.registerFileBuffer(name, bytes);
    },
  };
}
