import { afterEach, expect, test } from 'vitest';
import { createNodeEngine } from '../helpers/nodeEngine';
import { applyStep, createDataset, importCsv, replaceStep, type Dataset } from '../../src/data/dataset';
import { addFormulaTable, markDateTable } from '../../src/data/newTable';
import { addMeasure } from '../../src/data/measures';
import { datasetModel } from '../../src/data/dataset';

const engines: { close(): Promise<void> }[] = [];
afterEach(async () => { while (engines.length) await engines.pop()!.close(); });
async function data(csv: string, name = 'Sales.csv'): Promise<Dataset> {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, name, new TextEncoder().encode(csv));
  return ds;
}
const SALES = 'City,Price,Qty,Day\nPune, 1.5,2,2024-12-31\nDelhi,4,3,2025-01-05\nPune,10,1,2025-03-01\n';
const T = 'Sales';
const add = (ds: Dataset, to: string, formula: string) => applyStep(ds, T, { kind: 'formula', table: T, to, formula });
const column = async (ds: Dataset, name: string, table = T) => (await ds.engine.query(`SELECT "${name}" AS v FROM "${table}"`)).map((r) => (typeof r.v === 'bigint' ? Number(r.v) : r.v));
const typeOf = (ds: Dataset, name: string, table = T) => ds.tables.find((t) => t.name === table)!.columns.find((c) => c.name === name)?.type;

test('aColumnIsWorkedOutRowByRow', async () => {
  const ds = await data(SALES);
  const cases: [string, unknown[], string][] = [
    ['[Price] * Sales[Qty]', [3, 12, 10], 'double'],
    ['[Qty] + 1', [3, 4, 2], 'int64'],
    ['IF([Price] > 3, "High", "Low")', ['Low', 'High', 'High'], 'string'],
    ['YEAR([Day])', [2024, 2025, 2025], 'int64'],
    ['DATEDIFF([Day], DATE(2025, 1, 5), MONTH)', [1, 0, -2], 'int64'],
    ['DATEDIFF([Day], DATE(2025, 1, 5), YEAR)', [1, 0, 0], 'int64'],
    ['QUARTER([Day])', [4, 1, 1], 'int64'],
    // 31 Dec 2024 was a Tuesday, 5 Jan 2025 a Sunday, 1 March 2025 a Saturday.
    ['WEEKDAY([Day])', [3, 1, 7], 'int64'],
    ['WEEKDAY([Day], 2)', [2, 7, 6], 'int64'],
    ['DATEDIFF([Day], DATE(2025, 1, 5), DAY)', [5, 0, -55], 'int64'],
    // Weeks begin on Sunday: Tuesday to Sunday crosses one start.
    ['DATEDIFF([Day], DATE(2025, 1, 5), WEEK)', [1, 0, -7], 'int64'],
    ['[Day] >= DATE(2025, 1, 1)', [false, true, true], 'boolean'],
    ['LEFT([City], 2) & "-" & UPPER(RIGHT([City]))', ['Pu-E', 'De-I', 'Pu-E'], 'string'],
    ['MID([City], 2, 2)', ['un', 'el', 'un'], 'string'],
    ['LEN([City])', [4, 5, 4], 'int64'],
    ['TRIM("  a   b ")', ['a b', 'a b', 'a b'], 'string'],
    ['CONTAINSSTRING([City], "PU")', [true, false, true], 'boolean'],
  ];
  for (const [i, [f, want, type]] of cases.entries()) {
    expect(await add(ds, `c${i}`, f), f).toMatchObject({ ok: true });
    expect(await column(ds, `c${i}`), f).toEqual(want);
    expect(typeOf(ds, `c${i}`), f).toBe(type);
  }
});

test('aFormulaReadsAnEarlierFormulaAndFollowsAnEdit', async () => {
  const ds = await data(SALES);
  await add(ds, 'Total', '[Price] * [Qty]');
  await add(ds, 'Double', '[Total] * 2');
  expect(await column(ds, 'Double')).toEqual([6, 24, 20]);
  expect(await replaceStep(ds, T, 0, { kind: 'formula', table: T, to: 'Total', formula: '[Qty]' })).toMatchObject({ ok: true });
  expect(await column(ds, 'Double')).toEqual([4, 6, 2]);
  // Taking away what a later formula reads is refused, and nothing changes.
  expect(await replaceStep(ds, T, 0, { kind: 'formula', table: T, to: 'Other', formula: '[Qty]' })).toMatchObject({ ok: false });
  expect(await column(ds, 'Double')).toEqual([4, 6, 2]);
});

test('aBlankGivesABlank', async () => {
  const ds = await data('City,Day,N\nPune,2025-01-05,1\n,,\n');
  await add(ds, 'Y', 'YEAR([Day])');
  await add(ds, 'L', 'LEN([City])');
  expect(await column(ds, 'Y')).toEqual([2025, null]);
  expect(await column(ds, 'L')).toEqual([4, null]);
});

test('whatIsNotOfOneRowIsRefused', async () => {
  const ds = await data(SALES);
  const why = async (f: string) => { const r = await add(ds, 'x', f); return r.ok ? 'made' : r.reason; };
  expect(await why('SUM(Sales[Price])')).toMatch(/row by row/);
  expect(await why('Other[Price]')).toMatch(/its own table/);
  expect(await why('[Nope]')).toMatch(/no column/i);
  expect(await why('')).toMatch(/Write a formula/);
  expect(await why('IF(')).toMatch(/Syntax/);
  expect(await add(ds, 'City', '1')).toMatchObject({ ok: false });
  expect(typeOf(ds, 'x')).toBeUndefined();
});

test('tablesFromFormulas', async () => {
  const ds = await data(SALES);
  await addMeasure(ds, { table: T, name: 'Units', expression: 'SUM(Sales[Qty])' });
  const make = async (name: string, f: string) => {
    const r = await addFormulaTable(ds, name, f);
    if (!r.ok) throw new Error(`${f}: ${r.reason}`);
    return (await ds.engine.query(`SELECT * FROM "${name}"`)).map((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v])));
  };
  expect(await make('Sum', 'SUMMARIZECOLUMNS(Sales[City], "Units", [Units], "Top", MAX(Sales[Price]))')).toEqual([{ City: 'Delhi', Units: 3, Top: 4 }, { City: 'Pune', Units: 3, Top: 10 }]);
  expect((await make('Few', 'FILTER(Sales, Sales[Price] > 3)')).map((r) => r.City)).toEqual(['Delhi', 'Pune']);
  expect((await make('Cities', 'VALUES(Sales[City])')).map((r) => r.City).sort()).toEqual(['Delhi', 'Pune']);
  expect((await make('Copy', 'Sales')).length).toBe(3);
  expect(await make('Typed', '{ ("A", 1), ("B", 2) }')).toEqual([{ Value1: 'A', Value2: 1 }, { Value1: 'B', Value2: 2 }]);
  expect(await make('Sums', '{ (1), (2) }')).toEqual([{ Value: 1 }, { Value: 2 }]);
  // 2024 is a leap year.
  expect((await make('Days', 'CALENDAR(DATE(2024, 1, 1), DATE(2024, 12, 31))')).length).toBe(366);
  expect(typeOf(ds, 'Date', 'Days')).toBe('dateTime');
  expect(await addFormulaTable(ds, 'No', 'SUM(Sales[Qty])')).toMatchObject({ ok: false });
  expect(ds.tables.some((t) => t.name === 'No')).toBe(false);
});

test('onlyACompleteCalendarCanBeMarked', async () => {
  const ds = await data(SALES);
  const why = async (table: string, col: string) => { const r = await markDateTable(ds, { table, column: col }); return r.ok ? 'marked' : r.reason; };
  expect(await why(T, 'Day')).toMatch(/leaves out/);
  expect(await why(T, 'City')).toMatch(/not a Date/);
  await addFormulaTable(ds, 'Days', 'CALENDAR(DATE(2025, 1, 1), DATE(2025, 1, 10))');
  expect(await why('Days', 'Date')).toBe('marked');
  expect(datasetModel(ds).tables.find((t) => t.name === 'Days')?.dateColumn).toBe('Date');
  await applyStep(ds, 'Days', { kind: 'rename', column: 'Date', to: 'When' });
  expect(ds.dateMarks).toEqual([{ table: 'Days', column: 'When' }]);
  const r = await applyStep(ds, 'Days', { kind: 'remove', column: 'When' });
  if (r.ok) { expect(r.notice).toMatch(/no longer marked/); expect(ds.dateMarks).toEqual([]); }
});
