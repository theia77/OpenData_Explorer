import { DuckDBInstance } from '@duckdb/node-api';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { nodeRows } from '../../cli/engine';
import { sqlString, type Engine } from '../../src/engine/engine';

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
      return nodeRows(await conn.runAndReadAll(sql));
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
