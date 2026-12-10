import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { FILE_DIR, registerEngineFile } from '../../src/engine/sandbox';
import { createDataset, importCsv, importRows } from '../../src/data/dataset';
import { createWasmEngine } from '../helpers/wasmEngine';

// These run on the DuckDB-WASM build the browser uses, with the browser engine's settings. Every URL below points at
// a closed local port, so even a failure of the sandbox would send nothing off the machine.
let engine: Engine;
beforeAll(async () => { engine = await createWasmEngine(); });
afterAll(async () => { await engine.close(); });

const enc = (s: string) => new TextEncoder().encode(s);
const fails = async (sql: string) => {
  try {
    await engine.query(sql);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error(`ran: ${sql}`);
};

test('registeredFilesStayReadableUnderTheSandboxFolder', async () => {
  const path = await registerEngineFile(engine, 'probe.csv', enc('a,b\n1,x\n'));
  expect(path).toBe(`${FILE_DIR}probe.csv`);
  expect(await engine.query(`SELECT * FROM read_csv('${path}')`)).toEqual([{ a: 1, b: 'x' }]);
});

test('importsWorkInsideTheSandbox', async () => {
  const ds = createDataset(engine);
  const t = await importCsv(ds, 'sales.csv', enc('region,amount\nNorth,10.5\nSouth,2\n'));
  expect(await engine.query(`SELECT * FROM "${t.name}" ORDER BY region`)).toEqual([
    { region: 'North', amount: 10.5 }, { region: 'South', amount: 2 },
  ]);
  const x = await importRows(ds, 'Sheet', 'Book.xlsx', [{ name: 'n', type: 'int64' }], [[1], [2]], []);
  expect(await engine.query(`SELECT SUM(n) AS s FROM "${x.name}"`)).toEqual([{ s: 3 }]);
});

test('noPathOutsideTheSandboxCanBeRead', async () => {
  for (const sql of [
    "SELECT * FROM read_csv('http://127.0.0.1:9/x.csv')",
    "SELECT * FROM read_csv('https://127.0.0.1:9/x.csv')",
    "SELECT * FROM 'https://127.0.0.1:9/x.csv'",
    "SELECT * FROM read_text('http://127.0.0.1:9/x')",
    "SELECT * FROM read_blob('https://127.0.0.1:9/x')",
    "SELECT * FROM read_csv('s3://bucket/x.csv')",
    "SELECT * FROM read_csv('" + FILE_DIR + "../x.csv')",
    "SELECT * FROM glob('*')",
  ]) expect(await fails(sql)).toMatch(/Permission Error: Cannot access file/);
  expect(await fails("ATTACH 'x.db'")).toMatch(/Permission Error/);
  // Parquet isn't built in, so this name doesn't even resolve to a reader.
  expect(await fails("SELECT * FROM 'https://127.0.0.1:9/x.parquet'")).toMatch(/Permission Error|does not exist/);
});

test('noExtensionIsLoadedAndTheSettingsCannotBeUndone', async () => {
  // json is not built into DuckDB-WASM: with autoload on, this would download it.
  expect(await fails("SELECT json_serialize_sql('SELECT 1') AS j")).toMatch(/json extension/);
  expect(await fails('LOAD json')).toMatch(/Permission Error/);
  expect(await fails('SET enable_external_access = true')).toMatch(/Cannot|locked/);
  expect(await fails('SET autoload_known_extensions = true')).toMatch(/locked/);
  expect(await fails("SET allowed_directories = ['http://']")).toMatch(/Cannot|locked/);
  const settings = await engine.query(
    "SELECT name, value FROM duckdb_settings() WHERE name IN ('autoload_known_extensions', 'autoinstall_known_extensions', 'enable_external_access') ORDER BY name",
  );
  expect(settings).toEqual([
    { name: 'autoinstall_known_extensions', value: 'false' },
    { name: 'autoload_known_extensions', value: 'false' },
    { name: 'enable_external_access', value: 'false' },
  ]);
});

test('withoutTheSandboxDuckDbWasmWouldLoadExtensionsAndOpenAnyPath', async () => {
  const open = await createWasmEngine({ sandbox: false });
  try {
    const rows = await open.query(
      "SELECT name, value FROM duckdb_settings() WHERE name IN ('autoload_known_extensions', 'enable_external_access') ORDER BY name",
    );
    expect(rows).toEqual([
      { name: 'autoload_known_extensions', value: 'true' },
      { name: 'enable_external_access', value: 'true' },
    ]);
  } finally {
    await open.close();
  }
});
