import { afterEach, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { createDataset, datasetModel, importCsv, type Dataset } from '../../src/data/dataset';
import { addComparisons, comparableValues, COMPARISONS, dateColumns, dateTables, makeDateTable } from '../../src/data/dateTable';
import { openOdx, saveOdx, savedSignature } from '../../src/data/odx';
import { addField, addVisual } from '../../src/builder/report';
import { SqlEvaluator } from '../../src/dax/evaluator';
import { createWasmEngine } from '../helpers/wasmEngine';

const engines: Engine[] = [];
const createEngine = async () => { const e = await createWasmEngine(); engines.push(e); return e; };
afterEach(async () => { for (const e of engines.splice(0)) await e.close().catch(() => {}); });

const enc = (s: string) => new TextEncoder().encode(s);
async function dataset(files: Record<string, string>): Promise<Dataset> {
  const ds = createDataset(await createEngine());
  for (const [name, csv] of Object.entries(files)) await importCsv(ds, `${name}.csv`, enc(csv));
  return ds;
}
async function byField(ds: Dataset, field: string, names: string[]) {
  const r = await new SqlEvaluator(ds.engine, datasetModel(ds)).evaluate({
    groupBy: [{ table: 'Dates', column: field }], measures: names.map((name) => ({ key: name, expr: { k: 'bracket' as const, name } })),
    filters: [], measureFilters: [], orderBy: [{ key: 'g0', dir: 'asc' }],
  });
  if ('unsupported' in r) throw new Error(r.reason);
  return r.rows;
}
const SALES = 'day,amount\n2024-03-05,100\n2024-04-10,50\n2025-03-07,150\n2025-05-02,30\n';

test('aDateTableCoversWholeYearsAndComparesOverTime', async () => {
  const ds = await dataset({ sales: SALES });
  expect(dateTables(ds)).toEqual([]);
  expect(await makeDateTable(ds, [{ table: 'sales', column: 'day' }])).toEqual({ ok: true, table: 'Dates', notRelated: [] });
  expect(ds.tables[1].columns.map((c) => c.name)).toEqual(['Date', 'Quarter', 'Year', 'Month']);
  const [n] = await ds.engine.query('SELECT COUNT(*) AS n, CAST(MIN("Date") AS VARCHAR) AS a, CAST(MAX("Date") AS VARCHAR) AS b FROM "Dates"');
  expect([Number(n.n), n.a, n.b]).toEqual([731, '2024-01-01 00:00:00', '2025-12-31 00:00:00']);

  const [dates] = dateTables(ds);
  const values = comparableValues(ds, dates);
  expect(values).toEqual([{ kind: 'column', table: 'sales', name: 'amount' }]);
  const made = await addComparisons(ds, values[0], dates, COMPARISONS.map((c) => c.id));
  expect(made.problems).toEqual([]);
  expect(made.added).toHaveLength(COMPARISONS.length);
  const rows = await byField(ds, 'Quarter', ['amount year to date', 'amount last year', 'amount change from last year', 'amount % change from last year']);
  expect(rows.map((r) => Object.values(r))).toEqual([
    ['2024 Q1', 100, null, null, null],
    ['2024 Q2', 150, null, null, null],
    ['2024 Q3', 150, null, null, null],
    ['2024 Q4', 150, null, null, null],
    ['2025 Q1', 150, 100, 50, 0.5],
    ['2025 Q2', 180, 50, -20, -0.4],
    ['2025 Q3', 180, null, null, null],
    ['2025 Q4', 180, null, null, null],
  ]);
  expect(comparableValues(ds, dates)[0]).toEqual(values[0]); // the comparisons themselves come last
  // A second time every name is taken; nothing is made twice.
  const again = await addComparisons(ds, values[0], dates, ['ytd']);
  expect(again).toMatchObject({ added: [], problems: [expect.stringContaining('already a measure')] });

  const versionOf = () => (JSON.parse(savedSignature(ds, { slicers: [], filters: [] })) as { version: number }).version;
  expect(versionOf()).toBe(2);
  // Apps from before drill down would draw both fields at once, so they must refuse the file.
  const v = addVisual(ds.report, ds.report.pages[0].name, 'columnChart');
  ds.report = ['Year', 'Quarter'].reduce((r, name) => addField(r, v.visual, 'Category', { kind: 'column', table: 'Dates', name }, datasetModel(ds)), v.report);
  expect(versionOf()).toBe(4);

  const back = await openOdx(await saveOdx(ds, { slicers: [], filters: [] }), createEngine);
  expect(await byField(back.ds, 'Quarter', ['amount year to date'])).toHaveLength(8);
});

test('datesWithTimesAreRelatedByTheirDay', async () => {
  const ds = await dataset({ log: 'at,n\n2025-01-31 09:30:00,1\n2025-01-31 23:59:59,2\n2025-02-01 00:00:00,4\n' });
  const versionOf = () => (JSON.parse(savedSignature(ds, { slicers: [], filters: [] })) as { version: number }).version;
  expect(versionOf()).toBe(1);
  expect(await makeDateTable(ds, [{ table: 'log', column: 'at' }])).toMatchObject({ ok: true, notRelated: [] });
  expect(ds.relationships[0].fromColumn).toBe('at (Date)');
  expect(versionOf()).toBe(4); // apps from before this step refuse the file
  await addComparisons(ds, { kind: 'column', table: 'log', name: 'n' }, dateTables(ds)[0], ['ytd']);
  const rows = await byField(ds, 'Month', ['n year to date']);
  expect(rows.slice(0, 2).map((r) => r['n year to date'])).toEqual([3, 7]);
  expect(rows).toHaveLength(12); // and no (Blank) month
});

test('whatCannotBeDoneIsSaid', async () => {
  const ds = await dataset({
    a: 'd,n\n2025-01-01,1\n', b: 'd,m\n2025-01-01,1\n', wrong: 'd,n\n1025-01-01,1\n2025-01-01,1\n', plain: 'x\nq\n',
  });
  expect(dateColumns(ds).map((t) => t.table)).toEqual(['a', 'b', 'wrong']);
  expect(await makeDateTable(ds, [])).toMatchObject({ ok: false });
  expect(await makeDateTable(ds, [{ table: 'wrong', column: 'd' }])).toMatchObject({ ok: false, reason: expect.stringContaining('1025 to 2025') });
  expect(ds.tables).toHaveLength(4);
  expect(await makeDateTable(ds, [{ table: 'a', column: 'd' }])).toMatchObject({ ok: true });
  // b is not related: its numbers would be the same on every date.
  expect(comparableValues(ds, dateTables(ds)[0]).map((v) => v.table)).toEqual(['a']);
});
