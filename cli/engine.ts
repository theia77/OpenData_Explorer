import { DuckDBInstance, type DuckDBResultReader } from '@duckdb/node-api';
import { mkdtempSync, realpathSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, sep } from 'node:path';
import {
  bigintToNumber, decimalToNumber, microsToTime, msToIsoDate, msToIsoTimestamp, sqlString, type Engine, type Row,
} from '../src/engine/engine';
import { SANDBOX_SQL } from '../src/engine/sandbox';

function convert(v: unknown, columnType: string): Row[string] {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') return bigintToNumber(v);
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  const o = v as Record<string, unknown>;
  switch (o.constructor?.name) {
    case 'DuckDBDecimalValue':
      return decimalToNumber(o.value as bigint, o.scale as number);
    case 'DuckDBDateValue':
      return msToIsoDate((o.days as number) * 86_400_000);
    case 'DuckDBTimeValue':
      return microsToTime(o.micros as bigint);
    case 'DuckDBTimestampValue':
    case 'DuckDBTimestampTZValue':
      return msToIsoTimestamp(Number((o.micros as bigint) / 1000n));
    case 'DuckDBTimestampSecondsValue':
      return msToIsoTimestamp(Number(o.seconds as bigint) * 1000);
    case 'DuckDBTimestampMillisecondsValue':
      return msToIsoTimestamp(Number(o.millis as bigint));
    case 'DuckDBTimestampNanosecondsValue':
      return msToIsoTimestamp(Number((o.nanos as bigint) / 1_000_000n));
    default:
      throw new Error(`Unsupported column type: ${columnType}`);
  }
}

/** A native DuckDB result as the app's rows. */
export function nodeRows(result: DuckDBResultReader): Row[] {
  const types = result.columnTypes().map((t) => t.toString());
  const names = result.columnNames();
  return result.getRowObjects().map((row) => Object.fromEntries(names.map((k, i) => [k, convert(row[k], types[i])])));
}

/**
 * A native engine shut off like the browser one: it reads and writes only its own temporary folder, loads no
 * extension, reaches no network, and these settings can't be changed back.
 */
export async function createCliEngine(): Promise<Engine> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'opendata-')));
  const inDir = (name: string) => join(dir, basename(name)).split(sep).join('/');
  const instance = await DuckDBInstance.create(':memory:');
  const conn = await instance.connect();
  await conn.run(`SET temp_directory = ${sqlString(`${dir.split(sep).join('/')}/spill`)}`);
  for (const sql of SANDBOX_SQL) {
    await conn.run(sql.startsWith('SET allowed_directories')
      ? `SET allowed_directories = [${sqlString(`${dir.split(sep).join('/')}/`)}]` : sql);
  }
  return {
    async exec(sql) {
      await conn.run(sql);
    },
    async query(sql) {
      return nodeRows(await conn.runAndReadAll(sql));
    },
    async registerFile(name, bytes) {
      await writeFile(inDir(name), bytes);
    },
    filePath: inDir,
    async exportFile(name, copySql) {
      const path = inDir(name);
      try {
        await conn.run(copySql(path));
        return new Uint8Array(await readFile(path));
      } finally {
        await rm(path, { force: true });
      }
    },
    async dropFile(name) {
      await rm(inDir(name), { force: true });
    },
    async close() {
      conn.closeSync();
      instance.closeSync();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
