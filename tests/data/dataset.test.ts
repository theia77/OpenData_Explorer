import { afterEach, expect, test } from 'vitest';
import { createNodeEngine } from '../helpers/nodeEngine';
import { toUtf8 } from '../../src/data/text';
import {
  applyStep,
  createDataset,
  datasetModel,
  importCsv,
  importRows,
  removeStep,
  uniqueTableName,
} from '../../src/data/dataset';

const engines: { close(): Promise<void> }[] = [];
afterEach(async () => {
  while (engines.length) await engines.pop()!.close();
});
async function newDataset() {
  const e = await createNodeEngine();
  engines.push(e);
  return createDataset(e);
}
const enc = (s: string) => new TextEncoder().encode(s);

test('csvImport', async () => {
  const ds = await newDataset();
  const t = await importCsv(ds, 'shop.csv', enc('id,name,price\n1,Tea,2.5\n2,Café,3\n'));
  expect(t.name).toBe('shop');
  expect(t.source).toBe('shop.csv');
  expect(t.columns).toEqual([
    { name: 'id', type: 'int64' },
    { name: 'name', type: 'string' },
    { name: 'price', type: 'double' },
  ]);
  expect(await ds.engine.query('SELECT * FROM "shop" ORDER BY id')).toEqual([
    { id: 1, name: 'Tea', price: 2.5 },
    { id: 2, name: 'Café', price: 3 },
  ]);
});

test('csvLateTypeChange', async () => {
  const ds = await newDataset();
  const lines = ['n'];
  for (let i = 1; i <= 60000; i++) lines.push(i === 50000 ? 'x' : String(i));
  const t = await importCsv(ds, 'late.csv', enc(lines.join('\n') + '\n'));
  expect(t.columns).toEqual([{ name: 'n', type: 'string' }]);
  expect(Number((await ds.engine.query('SELECT COUNT(*) AS c FROM "late"'))[0].c)).toBe(60000);
});

test('csvWindows1252', async () => {
  const ds = await newDataset();
  const bytes = new Uint8Array([...enc('name\nCaf'), 0xe9, 0x0a]);
  await importCsv(ds, 'old.csv', bytes);
  expect(await ds.engine.query('SELECT name FROM "old"')).toEqual([{ name: 'Café' }]);
  expect(new TextDecoder().decode(toUtf8(new Uint8Array([0xef, 0xbb, 0xbf, ...enc('a,b')])))).toBe('a,b');
});

test('uniqueNames', async () => {
  const ds = await newDataset();
  const a = await importCsv(ds, 'shop.csv', enc('a\n1\n'));
  const b = await importCsv(ds, 'shop.csv', enc('a\n2\n'));
  expect([a.name, b.name]).toEqual(['shop', 'shop (2)']);
  expect(uniqueTableName(ds, 'SHOP')).toBe('SHOP (3)');
});

test('importRowsTyped', async () => {
  const ds = await newDataset();
  const t = await importRows(
    ds,
    'T',
    'Book.xlsx, sheet S',
    [
      { name: 'd', type: 'dateTime' },
      { name: 'b', type: 'boolean' },
      { name: 's', type: 'string' },
    ],
    [
      ['2024-03-01T10:30:00', true, ''],
      [null, null, null],
    ],
    [],
  );
  expect(t.source).toBe('Book.xlsx, sheet S');
  expect(await ds.engine.query('SELECT d, b, s FROM "T" ORDER BY d NULLS LAST')).toEqual([
    { d: '2024-03-01T10:30:00', b: true, s: '' },
    { d: null, b: null, s: null },
  ]);
});

test('changeTypeRefusedWithCount', async () => {
  const ds = await newDataset();
  await importRows(ds, 'T', 's', [{ name: 'n', type: 'string' }], [['1'], ['2'], ['12a'], ['x']], []);
  const r = await applyStep(ds, 'T', { kind: 'changeType', column: 'n', to: 'int64' });
  expect(r).toEqual({
    ok: false,
    reason: "2 value(s) in column n can't be converted to Whole number. The type was not changed.",
  });
  expect(ds.tables[0].steps).toEqual([]);
});

test('changeTypeApplied', async () => {
  const ds = await newDataset();
  await importRows(ds, 'T', 's', [{ name: 'n', type: 'string' }], [['1'], ['2']], []);
  expect(await applyStep(ds, 'T', { kind: 'changeType', column: 'n', to: 'int64' })).toEqual({ ok: true });
  const d = await ds.engine.query('DESCRIBE "T"');
  expect(d[0].column_type).toBe('BIGINT');
  expect(ds.tables[0].steps.length).toBe(1);
});

test('renameAndRemoveRebuild', async () => {
  const ds = await newDataset();
  const t = await importCsv(ds, 'shop.csv', enc('id,name,price\n1,Tea,2.5\n'));
  expect(await applyStep(ds, 'shop', { kind: 'rename', column: 'name', to: 'Item' })).toEqual({ ok: true });
  expect(await applyStep(ds, 'shop', { kind: 'remove', column: 'price' })).toEqual({ ok: true });
  const d = await ds.engine.query('DESCRIBE "shop"');
  expect(d.map((r) => r.column_name)).toEqual(t.columns.map((c) => c.name));
  expect(t.columns.map((c) => c.name)).toEqual(['id', 'Item']);
  const raw = await ds.engine.query(`DESCRIBE "${t.rawTable}"`);
  expect(raw.map((r) => r.column_name)).toEqual(['id', 'name', 'price']);
});

test('removeStepReplays', async () => {
  const ds = await newDataset();
  const t = await importCsv(ds, 'shop.csv', enc('id\n1\n'));
  await applyStep(ds, 'shop', { kind: 'rename', column: 'id', to: 'Id' });
  await applyStep(ds, 'shop', { kind: 'changeType', column: 'Id', to: 'string' });
  expect(await removeStep(ds, 'shop', 0)).toEqual({ ok: false, reason: 'Column Id no longer exists' });
  expect(t.steps.length).toBe(2);
  expect(await removeStep(ds, 'shop', 1)).toEqual({ ok: true });
  expect(t.steps.length).toBe(1);
  expect(t.columns).toEqual([{ name: 'Id', type: 'int64' }]);
});

test('problemClearsWhenColumnRemoved', async () => {
  const ds = await newDataset();
  await importRows(
    ds,
    'T',
    's',
    [
      { name: 'v', type: 'string' },
      { name: 'w', type: 'string' },
    ],
    [['a', 'b']],
    [{ column: 'v', reason: 'R' }],
  );
  expect(datasetModel(ds).unsupported).toContainEqual({ where: 'table T', reason: 'R' });
  await applyStep(ds, 'T', { kind: 'remove', column: 'v' });
  expect(datasetModel(ds).unsupported).toEqual([]);
});

test('datasetModelShape', async () => {
  const ds = await newDataset();
  await importCsv(ds, 'shop.csv', enc('id,name,price\n1,Tea,2.5\n'));
  const m = datasetModel(ds);
  expect(m.culture).toBe('en-US');
  expect(m.sourceQueryCulture).toBe('en-US');
  expect(m.valueFilterBehavior).toBe('automatic');
  expect(m.relationships).toEqual([]);
  expect(m.tables).toHaveLength(1);
  const t = m.tables[0];
  expect(t.name).toBe('shop');
  expect(t.measures).toEqual([]);
  expect(t.partitions).toEqual([{ kind: 'other', raw: 'imported' }]);
  expect(t.columns.map((c) => [c.table, c.name, c.sourceColumn, c.dataType, c.summarizeBy, c.isHidden])).toEqual([
    ['shop', 'id', 'id', 'int64', 'sum', false],
    ['shop', 'name', 'name', 'string', 'none', false],
    ['shop', 'price', 'price', 'double', 'sum', false],
  ]);
});

test('csvTimestampWithZoneIsUtcRegardlessOfSessionZone', async () => {
  const ds = await newDataset();
  await ds.engine.exec(`SET TimeZone='America/New_York'`);
  const t = await importCsv(ds, 'tz.csv', enc('ts\n2024-03-01 10:30:00+02\n'));
  expect(t.columns).toEqual([{ name: 'ts', type: 'dateTime' }]);
  expect(await ds.engine.query('SELECT ts FROM "tz"')).toEqual([{ ts: '2024-03-01T08:30:00' }]);
});

test('chainedTypeChangesApplyStepByStep', async () => {
  const ds = await newDataset();
  await importRows(ds, 'T', 's', [{ name: 'a', type: 'double' }], [[2.7]], []);
  expect(await applyStep(ds, 'T', { kind: 'changeType', column: 'a', to: 'int64' })).toEqual({ ok: true });
  expect(await applyStep(ds, 'T', { kind: 'changeType', column: 'a', to: 'double' })).toEqual({ ok: true });
  expect(await ds.engine.query('SELECT a FROM "T"')).toEqual([{ a: 3 }]);
});

test('csvLongIntegersAsText', async () => {
  const ds = await newDataset();
  const t = await importCsv(ds, 'big.csv', enc('id,n\n12345678901234567890,1\n2,2.5\n'));
  expect(t.columns).toEqual([
    { name: 'id', type: 'string' },
    { name: 'n', type: 'double' },
  ]);
  expect(await ds.engine.query('SELECT id, n FROM "big" ORDER BY n')).toEqual([
    { id: '12345678901234567890', n: 1 },
    { id: '2', n: 2.5 },
  ]);
  const d = await importCsv(ds, 'dbl.csv', enc('v\n1234567890123456789\n1.5\n'));
  expect(d.columns).toEqual([{ name: 'v', type: 'string' }]);
  expect(await ds.engine.query('SELECT v FROM "dbl" ORDER BY v')).toEqual([{ v: '1.5' }, { v: '1234567890123456789' }]);
});

test('concurrentImportsAreSerialised', async () => {
  const ds = await newDataset();
  const [a, b] = await Promise.all([
    importCsv(ds, 'shop.csv', enc('a\n1\n')),
    importCsv(ds, 'shop.csv', enc('a\n2\n')),
  ]);
  expect([a.name, b.name]).toEqual(['shop', 'shop (2)']);
  expect(await ds.engine.query('SELECT a FROM "shop"')).toEqual([{ a: 1 }]);
  expect(await ds.engine.query('SELECT a FROM "shop (2)"')).toEqual([{ a: 2 }]);
});

test('changeTypeThatCannotBindIsRefused', async () => {
  // DuckDB-WASM rejects TRY_CAST(TIMESTAMP AS BIGINT) at bind time; node returns NULLs, so simulate the error.
  const e = await createNodeEngine();
  engines.push(e);
  const wasmLike = {
    ...e,
    query: async (sql: string) => {
      if (sql.includes('TRY_CAST')) throw new Error('Binder Error: Unimplemented type for cast (TIMESTAMP -> BIGINT)');
      return e.query(sql);
    },
  };
  const ds = createDataset(wasmLike);
  await importRows(ds, 'T', 's', [{ name: 'd', type: 'dateTime' }], [['2024-03-01T10:30:00']], []);
  expect(await applyStep(ds, 'T', { kind: 'changeType', column: 'd', to: 'int64' })).toEqual({
    ok: false,
    reason: "Column d can't be converted to Whole number. The type was not changed.",
  });
  expect(ds.tables[0].steps).toEqual([]);
});

test('removeStepThatBreaksALaterStepChangesNothing', async () => {
  const ds = await newDataset();
  await importRows(ds, 'T', 's', [{ name: 'n', type: 'string' }], [['true']], []);
  await applyStep(ds, 'T', { kind: 'changeType', column: 'n', to: 'boolean' });
  await applyStep(ds, 'T', { kind: 'changeType', column: 'n', to: 'int64' });
  const r = await removeStep(ds, 'T', 0);
  expect(r.ok).toBe(false);
  expect(!r.ok && r.reason).toMatch(/^Removing this step would break a later step: /);
  expect(ds.tables[0].steps.length).toBe(2);
  expect(await ds.engine.query('SELECT n FROM "T"')).toEqual([{ n: 1 }]);
});

test('utf16CsvIsDecoded', async () => {
  const text = 'name\nCafé\n';
  const le = new Uint8Array([0xff, 0xfe, ...[...text].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])]);
  const be = new Uint8Array([0xfe, 0xff, ...[...text].flatMap((c) => [c.charCodeAt(0) >> 8, c.charCodeAt(0) & 0xff])]);
  expect(new TextDecoder().decode(toUtf8(le))).toBe(text);
  expect(new TextDecoder().decode(toUtf8(be))).toBe(text);
});
