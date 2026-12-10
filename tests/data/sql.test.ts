import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { createDataset, datasetModel, importCsv, type Dataset } from '../../src/data/dataset';
import { addQueryTable, checkQuery, PREVIEW_ROWS, runQuery } from '../../src/data/sql';
import { appendTables, mergeTables } from '../../src/data/combine';
import { createWasmEngine } from '../helpers/wasmEngine';

// On the DuckDB-WASM build the browser runs, with its sandbox and its Arrow conversion.
let engine: Engine;
let ds: Dataset;
const enc = (s: string) => new TextEncoder().encode(s);
beforeAll(async () => {
  engine = await createWasmEngine();
  ds = createDataset(engine);
  await importCsv(ds, 'sales.csv', enc('region,product,amount\nNorth,Tea,100.5\nSouth,Tea,200\nNorth,Coffee,300.25\n'));
});
afterAll(async () => { await engine.close(); });

const ok = async (sql: string) => {
  const r = await runQuery(engine, sql);
  if (!r.ok) throw new Error(r.reason);
  return r;
};
const refused = async (sql: string) => {
  const r = await runQuery(engine, sql);
  if (r.ok) throw new Error(`ran: ${sql}`);
  return r.reason;
};
const tableCount = async () => Number((await engine.query('SELECT COUNT(*) AS n FROM duckdb_tables()'))[0].n);

test('runsASelectAndShowsDuckDbsOwnTextForEachValue', async () => {
  const r = await ok('SELECT region, SUM(amount) AS total, COUNT(*) AS n FROM sales GROUP BY region ORDER BY region');
  expect(r.columns).toEqual([
    { name: 'region', type: 'VARCHAR' }, { name: 'total', type: 'DOUBLE' }, { name: 'n', type: 'BIGINT' },
  ]);
  expect(r.rows).toEqual([['North', '400.75', '2'], ['South', '200.0', '1']]);
  expect(r.more).toBe(false);
});

test('acceptsWithQueriesCommentsFromFirstAndATrailingSemicolon', async () => {
  expect((await ok('WITH t AS (SELECT * FROM sales) SELECT COUNT(*) AS n FROM t')).rows).toEqual([['3']]);
  expect((await ok('-- totals\nSELECT COUNT(*) AS n FROM sales; ')).rows).toEqual([['3']]);
  expect((await ok('/* x */ FROM sales SELECT product WHERE region = \'South\'')).rows).toEqual([['Tea']]);
  expect((await ok("SELECT 'it''s' AS s")).rows).toEqual([["it's"]]);
});

test('showsAtMostTheFirst1000RowsAndSaysThereAreMore', async () => {
  const r = await ok('SELECT range AS i FROM range(1500)');
  expect(PREVIEW_ROWS).toBe(1000);
  expect(r.rows).toHaveLength(1000);
  expect(r.rows[999]).toEqual(['999']);
  expect(r.more).toBe(true);
  const exact = await ok('SELECT range AS i FROM range(1000)');
  expect(exact.rows).toHaveLength(1000);
  expect(exact.more).toBe(false);
});

test('valuesTheGridCantHoldAsNumbersAreShownExactly', async () => {
  const r = await ok(`SELECT 170141183460469231731687303715884105727::HUGEINT AS h, 18446744073709551615::UBIGINT AS ub,
    9007199254740993::BIGINT AS big, 123.4567890123::DECIMAL(38,10) AS d, '2024-01-02 03:04:05.123456789'::TIMESTAMP_NS AS ns,
    [1, 2] AS l, {'a': 1} AS s, INTERVAL 1 DAY AS i, 'infinity'::TIMESTAMP AS inf, 0.1::FLOAT AS f, NULL AS n`);
  expect(r.rows).toEqual([[
    '170141183460469231731687303715884105727', '18446744073709551615', '9007199254740993', '123.4567890123',
    '2024-01-02 03:04:05.123456789', '[1, 2]', "{'a': 1}", '1 day', 'infinity', '0.1', null,
  ]]);
  expect(r.columns.map((c) => c.type)).toEqual([
    'HUGEINT', 'UBIGINT', 'BIGINT', 'DECIMAL(38,10)', 'TIMESTAMP_NS', 'INTEGER[]', 'STRUCT(a INTEGER)', 'INTERVAL', 'TIMESTAMP', 'FLOAT', 'INTEGER',
  ]);
});

test('duplicateColumnNamesAreKeptApart', async () => {
  const r = await ok('SELECT 1 AS x, 2 AS x');
  expect(r.columns.map((c) => c.name)).toEqual(['x', 'x_1']);
  expect(r.rows).toEqual([['1', '2']]);
});

test('refusesAnythingButOneSelectAndChangesNothing', async () => {
  const before = await tableCount();
  for (const sql of [
    'DROP TABLE sales',
    "INSERT INTO sales VALUES ('East', 'Tea', 1)",
    'CREATE TABLE z AS SELECT 1',
    'SELECT 1; DROP TABLE sales',
    'SELECT 1); DROP TABLE sales; SELECT (1',
    "UPDATE sales SET amount = 0",
    'DELETE FROM sales',
    "COPY sales TO 'odx/out.csv'",
    'SET threads = 1',
    'PRAGMA version',
    'ATTACH \'x.db\'',
    'EXPLAIN SELECT 1',
  ]) expect(await refused(sql)).toMatch(/only a single SELECT|syntax error/i);
  expect(await tableCount()).toBe(before);
  expect((await ok('SELECT COUNT(*) AS n FROM sales')).rows).toEqual([['3']]);
});

test('refusesQueriesThatNameAWebAddressBeforeRunningThem', async () => {
  for (const sql of [
    "SELECT * FROM read_csv('https://example.com/x.csv')",
    "SELECT * FROM 'http://example.com/x.csv'",
    "SELECT * FROM read_parquet('s3://bucket/x.parquet')",
    "SELECT * FROM read_csv('HTTPS://EXAMPLE.COM/x.csv')",
  ]) {
    expect(checkQuery(sql)).toMatch(/web address/);
    expect(await refused(sql)).toMatch(/web address/);
  }
  expect(checkQuery('   ')).toMatch(/Write a query/);
  expect(checkQuery('SELECT 1')).toBeUndefined();
});

test('aWebAddressBuiltInsideTheQueryIsStillBlockedByTheEngine', async () => {
  const sql = "SELECT * FROM read_csv('http' || chr(58) || '//127.0.0.1:9/x.csv')";
  expect(checkQuery(sql)).toBeUndefined();
  expect(await refused(sql)).toMatch(/Permission Error/);
});

test('errorsAreDuckDbsOwnWordsWithoutTheWrapper', async () => {
  const reason = await refused('SELECT * FROM nope');
  expect(reason).toMatch(/^Catalog Error: Table with name nope does not exist!/);
  expect(reason).not.toMatch(/query\(|LINE 1/);
  expect(await refused('SELEC 1')).toMatch(/^Parser Error: syntax error at or near "SELEC"/);
});

// ---------------------------------------------------------------------------------------------------------------
// Save result as table

const rowsOf = (table: string, order = 'rowid') => engine.query(`SELECT * FROM "${table}" ORDER BY ${order}`);
const typesOf = (table: string) => Object.fromEntries(ds.tables.find((t) => t.name === table)!.columns.map((c) => [c.name, c.type]));
const notesOf = (table: string) => ds.tables.find((t) => t.name === table)!.notes;
const save = async (name: string, sql: string) => {
  const r = await addQueryTable(ds, name, sql);
  if (!r.ok) throw new Error(r.reason);
  return r.table;
};

test('savesAResultAsADatasetTableInTheModel', async () => {
  const t = await save('By region', 'SELECT region, SUM(amount) AS total, COUNT(*) AS n FROM sales GROUP BY region ORDER BY region');
  expect(t.name).toBe('By region');
  expect(t.source).toBe('SQL query');
  expect(typesOf('By region')).toEqual({ region: 'string', total: 'double', n: 'int64' });
  expect(await rowsOf('By region')).toEqual([{ region: 'North', total: 400.75, n: 2 }, { region: 'South', total: 200, n: 1 }]);
  expect(datasetModel(ds).tables.map((x) => x.name)).toContain('By region');
  expect(t.notes.join(' ')).toMatch(/copy of the result/);
});

test('wholeNumbersBeyond2To53BecomeTextWithANote', async () => {
  await save('Ints', `SELECT * FROM (VALUES (1::TINYINT, 2::UINTEGER, 3::BIGINT, 9007199254740993::BIGINT, 42::HUGEINT,
    18446744073709551615::UBIGINT, -9007199254740991::BIGINT, 5::BIGNUM, 123456789012345678901234567890::BIGNUM))
    AS v(a, b, c, big, h, ub, minsafe, vi, huge)`);
  expect(typesOf('Ints')).toEqual({
    a: 'int64', b: 'int64', c: 'int64', big: 'string', h: 'int64', ub: 'string', minsafe: 'int64', vi: 'int64', huge: 'string',
  });
  expect(await rowsOf('Ints')).toEqual([{
    a: 1, b: 2, c: 3, big: '9007199254740993', h: 42, ub: '18446744073709551615', minsafe: -9007199254740991, vi: 5,
    huge: '123456789012345678901234567890',
  }]);
  const notes = notesOf('Ints').join(' ');
  for (const c of ['big', 'ub', 'huge']) expect(notes).toContain(`${c} loaded as Text`);
  expect(notes).not.toContain('minsafe loaded');
});

test('decimalsStayExactOrBecomeText', async () => {
  await save('Decs', `SELECT (SELECT SUM(v) FROM (VALUES (10.25::DECIMAL(19,4)), (0.5::DECIMAL(19,4))) AS t(v)) AS total,
    1.23456789::DECIMAL(18,8) AS fine, 123456789012.3456789012::DECIMAL(38,10) AS long, 1000000000000000000::DECIMAL(19,0) AS round,
    12.5::DECIMAL(18,6) AS padded, 999999999999999.999::DECIMAL(18,3) AS wide`);
  expect(typesOf('Decs')).toEqual({ total: 'decimal', fine: 'double', long: 'string', round: 'double', padded: 'decimal', wide: 'string' });
  expect(await rowsOf('Decs')).toEqual([{
    total: 10.75, fine: 1.23456789, long: '123456789012.3456789012', round: 1e18, padded: 12.5, wide: '999999999999999.999',
  }]);
  expect(notesOf('Decs').join(' ')).toContain('long loaded as Text');
});

test('floatsKeepTheValueDuckDbShows', async () => {
  await save('Floats', 'SELECT 0.1::FLOAT AS f, 0.1::DOUBLE AS d');
  expect(typesOf('Floats')).toEqual({ f: 'double', d: 'double' });
  expect(await rowsOf('Floats')).toEqual([{ f: 0.1, d: 0.1 }]);
});

test('datesAndTimesBecomeDateTimeOnlyWhenTheyFitExactly', async () => {
  await save('Times', `SELECT '2024-01-02'::DATE AS d, '2024-01-02 03:04:05'::TIMESTAMP_NS AS ns, '2024-01-02 03:04:05+02'::TIMESTAMPTZ AS tz,
    '2024-01-02 03:04:05.5'::TIMESTAMP AS frac, 'infinity'::TIMESTAMP AS inf, '0044-03-15 (BC)'::DATE AS bc, '12:30:00'::TIME AS t`);
  expect(typesOf('Times')).toEqual({ d: 'dateTime', ns: 'dateTime', tz: 'dateTime', frac: 'string', inf: 'string', bc: 'string', t: 'string' });
  expect(await rowsOf('Times')).toEqual([{
    d: '2024-01-02T00:00:00', ns: '2024-01-02T03:04:05', tz: '2024-01-02T01:04:05', frac: '2024-01-02 03:04:05.5',
    inf: 'infinity', bc: '0044-03-15 (BC)', t: '12:30:00',
  }]);
  const notes = notesOf('Times').join(' ');
  for (const c of ['frac', 'inf', 'bc', 't']) expect(notes).toContain(`${c} loaded as Text`);
});

test('nestedAndOtherTypesBecomeText', async () => {
  await save('Nested', "SELECT [1, 2] AS l, {'a': 1} AS s, INTERVAL 1 DAY AS i, true AS b, 'x'::ENUM('x', 'y') AS e, NULL AS n");
  expect(typesOf('Nested')).toEqual({ l: 'string', s: 'string', i: 'string', b: 'boolean', e: 'string', n: 'int64' });
  expect(await rowsOf('Nested')).toEqual([{ l: '[1, 2]', s: "{'a': 1}", i: '1 day', b: true, e: 'x', n: null }]);
  expect(notesOf('Nested').join(' ')).not.toContain('e loaded as Text');
});

test('keepsTheQuerysRowOrder', async () => {
  await save('Ordered', 'SELECT * FROM sales ORDER BY amount DESC');
  expect((await rowsOf('Ordered')).map((r) => r.amount)).toEqual([300.25, 200, 100.5]);
});

test('mergeAndAppendRunTheSameOnDuckDbWasm', async () => {
  await importCsv(ds, 'managers.csv', enc('region,manager\nNorth,Ann\nWest,Wu\n'));
  const m = await mergeTables(ds, { left: 'sales', leftKeys: ['region'], right: 'managers', rightKeys: ['region'], kind: 'fullOuter', name: 'Merged' });
  if (!m.ok) throw new Error(m.reason);
  expect((await rowsOf('Merged')).map((r) => [r.product, r.manager])).toEqual([['Tea', 'Ann'], ['Tea', null], ['Coffee', 'Ann'], [null, 'Wu']]);
  const a = await appendTables(ds, { tables: ['sales', 'managers'], name: 'Stacked' });
  if (!a.ok) throw new Error(a.reason);
  expect(typesOf('Stacked')).toEqual({ region: 'string', product: 'string', amount: 'double', manager: 'string' });
  expect((await rowsOf('Stacked')).map((r) => r.amount)).toEqual([100.5, 200, 300.25, null, null]);
});

test('refusesBadNamesAndBadQueriesAndLeavesNothingBehind', async () => {
  const before = await tableCount();
  const tables = ds.tables.length;
  const reason = async (name: string, sql: string) => {
    const r = await addQueryTable(ds, name, sql);
    if (r.ok) throw new Error('saved');
    return r.reason;
  };
  expect(await reason('  ', 'SELECT 1')).toMatch(/name/i);
  expect(await reason('SALES', 'SELECT 1')).toMatch(/already/);
  expect(await reason('__raw_9', 'SELECT 1')).toMatch(/__/);
  expect(await reason('New', 'DROP TABLE sales')).toMatch(/only a single SELECT/i);
  expect(await reason('New', 'SELECT * FROM nope')).toMatch(/^Catalog Error/);
  expect(await reason('New', "SELECT * FROM read_csv('https://example.com/a.csv')")).toMatch(/web address/);
  expect(await reason('New', 'SELECT 1 / 0 AS x, error(\'boom\') AS y')).toMatch(/boom/);
  expect(ds.tables.length).toBe(tables);
  expect(await tableCount()).toBe(before);
});
