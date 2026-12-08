import { DuckDBInstance } from '@duckdb/node-api';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import {
  bigintToNumber,
  decimalToNumber,
  msToIsoDate,
  msToIsoTimestamp,
  sqlString,
  type Engine,
  type Row,
} from '../../src/engine/engine';

type NodeValue = unknown;

function convert(v: NodeValue): Row[string] {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') return bigintToNumber(v);
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.scale === 'number' && typeof o.value === 'bigint') {
      return decimalToNumber(o.value, o.scale);
    }
    if (typeof o.days === 'number') return msToIsoDate(o.days * 86_400_000);
    if (typeof o.micros === 'bigint') return msToIsoTimestamp(Number(o.micros / 1000n));
    if (typeof o.millis === 'bigint') return msToIsoTimestamp(Number(o.millis));
  }
  return String(v);
}

export async function createNodeEngine(): Promise<Engine & { close(): Promise<void> }> {
  const instance = await DuckDBInstance.create(':memory:');
  const conn = await instance.connect();
  const dir = await mkdtemp(join(tmpdir(), 'ode-engine-'));
  await conn.run(`set file_search_path=${sqlString(dir.split(sep).join('/'))}`);

  return {
    async exec(sql) {
      await conn.run(sql);
    },
    async query(sql) {
      const result = await conn.runAndReadAll(sql);
      return result
        .getRowObjects()
        .map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, convert(v)])));
    },
    async registerFile(name, bytes) {
      const path = join(dir, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
    },
    async close() {
      conn.closeSync();
      instance.closeSync();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
