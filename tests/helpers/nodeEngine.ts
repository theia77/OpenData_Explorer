import { DuckDBInstance } from '@duckdb/node-api';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import {
  bigintToNumber,
  decimalToNumber,
  microsToTime,
  msToIsoDate,
  msToIsoTimestamp,
  sqlString,
  type Engine,
  type Row,
} from '../../src/engine/engine';

type NodeValue = unknown;

function convert(v: NodeValue, columnType: string): Row[string] {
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
      const types = result.columnTypes().map((t) => t.toString());
      const names = result.columnNames();
      return result
        .getRowObjects()
        .map((row) => Object.fromEntries(names.map((k, i) => [k, convert(row[k], types[i])])));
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
