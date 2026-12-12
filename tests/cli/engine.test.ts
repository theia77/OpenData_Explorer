import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createCliEngine } from '../../cli/engine';
import { sqlString, type Engine } from '../../src/engine/engine';
import { registerEngineFile } from '../../src/engine/sandbox';

let engine: Engine;
let elsewhere: string;
beforeAll(async () => {
  engine = await createCliEngine();
  elsewhere = await mkdtemp(join(tmpdir(), 'odx-outside-'));
  await writeFile(join(elsewhere, 'secret.csv'), 'n\n1\n');
});
afterAll(async () => {
  await engine.close();
  await rm(elsewhere, { recursive: true, force: true });
});

test('readsOnlyItsOwnFiles', async () => {
  const outside = join(elsewhere, 'secret.csv').split(sep).join('/');
  await expect(engine.query(`SELECT * FROM read_csv(${sqlString(outside)})`)).rejects.toThrow(/Permission/);
  await expect(engine.query(`SELECT * FROM read_csv('https://example.com/a.csv')`)).rejects.toThrow(/Permission/);
});

test('settingsCannotBeUndone', async () => {
  await expect(engine.exec('SET enable_external_access = true')).rejects.toThrow();
});

test('registeredFileIsReadableAndExportable', async () => {
  const path = await registerEngineFile(engine, 'a.csv', new TextEncoder().encode('n\n1\n2\n'));
  expect(await engine.query(`SELECT COUNT(*) AS c FROM read_csv(${sqlString(path)})`)).toEqual([{ c: 2 }]);
  const bytes = await engine.exportFile!('out.csv', (p) => `COPY (SELECT * FROM read_csv(${sqlString(path)})) TO ${sqlString(p)} (FORMAT CSV, HEADER false, USE_TMP_FILE false)`);
  expect(new TextDecoder().decode(bytes)).toBe('1\n2\n');
});
