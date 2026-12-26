import { afterEach, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { applyStep, createDataset, datasetModel, importCsv, removeStep, type Dataset } from '../../src/data/dataset';
import { addRelationship } from '../../src/data/relationships';
import { openOdx, saveOdx, savedSignature } from '../../src/data/odx';
import { stepLabel, type Step } from '../../src/data/steps';
import { createWasmEngine } from '../helpers/wasmEngine';

const engines: Engine[] = [];
const createEngine = async () => { const e = await createWasmEngine(); engines.push(e); return e; };
afterEach(async () => { for (const e of engines.splice(0)) await e.close().catch(() => {}); });

async function dataset(files: Record<string, string>): Promise<Dataset> {
  const ds = createDataset(await createEngine());
  for (const [name, csv] of Object.entries(files)) await importCsv(ds, `${name}.csv`, new TextEncoder().encode(csv));
  return ds;
}
/** The table as the grid reads it: header, then the rows in stored order. */
async function grid(ds: Dataset, table = 't') {
  const t = ds.tables.find((x) => x.name === table)!;
  const rows = await ds.engine.query(`SELECT * FROM "${table}"`);
  return [t.columns.map((c) => c.name), ...rows.map((r) => t.columns.map((c) => r[c.name] ?? null))];
}
const ok = async (ds: Dataset, step: Step, table = 't') => {
  const r = await applyStep(ds, table, step);
  if (!r.ok) throw new Error(r.reason);
  return r.notice;
};
const refused = async (ds: Dataset, step: Step) => { const r = await applyStep(ds, 't', step); return r.ok ? 'not refused' : r.reason; };

test('removeDuplicatesKeepsTheFirstRowAndTheOrder', async () => {
  const ds = await dataset({ t: 'k,v\nb,1\na,2\nb,3\nb,1\nB,4\n' });
  expect(await ok(ds, { kind: 'removeDuplicates', columns: [] })).toBe('1 row removed.');
  expect(await grid(ds)).toEqual([['k', 'v'], ['b', 1], ['a', 2], ['b', 3], ['B', 4]]);
  expect(await ok(ds, { kind: 'removeDuplicates', columns: ['k'] })).toBe('1 row removed.');
  expect(await grid(ds)).toEqual([['k', 'v'], ['b', 1], ['a', 2], ['B', 4]]);
  expect(await refused(ds, { kind: 'removeDuplicates', columns: ['k'] })).toMatch(/no duplicates/);
  expect((await removeStep(ds, 't', 0)).ok).toBe(true);
  expect(await grid(ds)).toHaveLength(4);
});

test('splitAtTheFirstOrLast', async () => {
  const ds = await dataset({ t: 'p\n"Pune, MH, IN"\nGoa\n\n", x"\n' });
  await ok(ds, { kind: 'split', column: 'p', by: ',', at: 'first', to: ['City', 'Rest'] });
  await ok(ds, { kind: 'split', column: 'p', by: ',', at: 'last', to: ['Start', 'End'] });
  const rows = (await grid(ds)).filter((r) => r[0] !== null);
  expect(rows).toEqual([['p', 'City', 'Rest', 'Start', 'End'],
    ['Pune, MH, IN', 'Pune', 'MH, IN', 'Pune, MH', 'IN'], ['Goa', 'Goa', null, 'Goa', null], [', x', null, 'x', null, 'x']]);
  expect(await refused(ds, { kind: 'split', column: 'p', by: ',', at: 'first', to: ['city', 'z'] })).toMatch(/already exists/);
  expect(await refused(ds, { kind: 'split', column: 'p', by: '', at: 'first', to: ['a', 'b'] })).toMatch(/what to split at/);
});

test('replaceInTextNumbersAndBlanks', async () => {
  const ds = await dataset({ t: "s,n,d\nN/A,1,2025-01-01\nit's N/A,,2025-02-01\nok,1,2025-01-01\n" });
  const r = (column: string, find: string, put: string, whole = true): Step => ({ kind: 'replace', column, find, with: put, whole });
  expect(await ok(ds, r('s', 'N/A', "a 'b'", false))).toBe('2 values replaced.');
  expect(await ok(ds, r('s', 'ok', ''))).toBe('1 value replaced.');
  expect(await ok(ds, r('n', '', '0'))).toBe('1 value replaced.');
  expect(await ok(ds, r('n', '1', '-5'))).toBe('2 values replaced.');
  expect(await ok(ds, r('d', '2025-01-01', '2024-12-31'))).toBe('2 values replaced.');
  expect((await grid(ds)).slice(1).map((x) => x.slice(0, 2))).toEqual([["a 'b'", -5], ["it's a 'b'", 0], [null, -5]]);
  const [d] = await ds.engine.query('SELECT CAST(MIN("d") AS VARCHAR) AS d FROM "t"');
  expect(d.d).toBe('2024-12-31 00:00:00');
  expect(await refused(ds, r('n', 'x', '1'))).toMatch(/write a whole number, not x/);
  expect(await refused(ds, r('d', '2025-02-30', '2025-01-01'))).toMatch(/date like/);
  expect(await refused(ds, r('n', '77', '1'))).toMatch(/Nothing to replace/);
});

test('fillDownTakesTheNearestValueAbove', async () => {
  const ds = await dataset({ t: 'r,n\n,1\nNorth,2\n,3\n,4\nSouth,5\n,6\n' });
  await ok(ds, { kind: 'fillDown', column: 'r' });
  expect((await grid(ds)).slice(1)).toEqual([[null, 1], ['North', 2], ['North', 3], ['North', 4], ['South', 5], ['South', 6]]);
});

test('unpivotThenGroupGivesTheTotals', async () => {
  const ds = await dataset({ t: 'shop,Jan,Feb,Mar\nA,1,2.5,\nB,3,4,5\nA,10,0,1\n' });
  await ok(ds, { kind: 'unpivot', columns: ['Jan', 'Feb', 'Mar'], name: 'Month', value: 'Sales' });
  expect(await grid(ds)).toEqual([['shop', 'Month', 'Sales'], ['A', 'Jan', 1], ['A', 'Feb', 2.5],
    ['B', 'Jan', 3], ['B', 'Feb', 4], ['B', 'Mar', 5], ['A', 'Jan', 10], ['A', 'Feb', 0], ['A', 'Mar', 1]]);
  await ok(ds, { kind: 'rename', column: 'shop', to: 'Shop' });
  await ok(ds, { kind: 'groupBy', by: ['Shop'], values: [
    { fn: 'count', to: 'Rows' }, { fn: 'sum', column: 'Sales', to: 'Total' }, { fn: 'avg', column: 'Sales', to: 'Mean' },
    { fn: 'max', column: 'Month', to: 'Last' }, { fn: 'distinctcount', column: 'Month', to: 'Months' }] });
  expect(await grid(ds)).toEqual([['Shop', 'Rows', 'Total', 'Mean', 'Last', 'Months'], ['A', 5, 14.5, 2.9, 'Mar', 3], ['B', 3, 12, 4, 'Mar', 3]]);
  expect(await refused(ds, { kind: 'groupBy', by: ['Rows'], values: [{ fn: 'sum', column: 'Shop', to: 'x' }] })).toMatch(/needs a number/);

  const view = { slicers: [], filters: [] };
  expect((JSON.parse(savedSignature(ds, view)) as { version: number }).version).toBe(5);
  const back = await openOdx(await saveOdx(ds, view), createEngine);
  expect(await grid(back.ds)).toEqual(await grid(ds));
  // Undoing the rows' step under a later one says why not.
  expect(await removeStep(ds, 't', 0)).toMatchObject({ ok: false, reason: expect.stringContaining('Sales no longer exists') });
});

test('mixedTypesUnpivotAsText', async () => {
  const ds = await dataset({ t: 'id,a,b\n1,x,2.50\n2,,3\n' });
  await ok(ds, { kind: 'unpivot', columns: ['a', 'b'], name: 'k', value: 'v' });
  expect((await grid(ds)).slice(1)).toEqual([[1, 'a', 'x'], [1, 'b', '2.5'], [2, 'b', '3']]);
});

test('aColumnNamedLikeTheAppsOwnIsNoTrouble', async () => {
  const ds = await dataset({ t: 'rowid,__odx_row,c0\n9,z,1\n8,y,1\n9,z,1\n' });
  await ok(ds, { kind: 'removeDuplicates', columns: [] });
  await ok(ds, { kind: 'removeDuplicates', columns: ['c0'] });
  expect(await grid(ds)).toEqual([['rowid', '__odx_row', 'c0'], [9, 'z', 1]]);
});

test('aRelationshipWhoseKeyIsNoLongerUniqueGoes', async () => {
  const ds = await dataset({ sales: 'shop,n\nA,1\nB,2\n', t: 'shop,Jan,Feb\nA,1,2\nB,3,4\n' });
  expect((await addRelationship(ds, { table: 'sales', column: 'shop' }, { table: 't', column: 'shop' })).ok).toBe(true);
  const notice = await ok(ds, { kind: 'unpivot', columns: ['Jan', 'Feb'], name: 'm', value: 'v' });
  expect(notice).toMatch(/^The relationship sales\[shop\] to t\[shop\] was removed: .*not unique/);
  expect(ds.relationships).toEqual([]);
});

test('aMonthColumnKeepsItsLookOnlyWhileItIsOne', async () => {
  const ds = await dataset({ t: 'd,n\n2025-01-05,1\n2025-01-09,2\n' });
  await ok(ds, { kind: 'datePart', column: 'd', part: 'month', to: 'Month' });
  await ok(ds, { kind: 'groupBy', by: ['Month'], values: [{ fn: 'sum', column: 'n', to: 'n' }] });
  expect(ds.tables[0].columns).toEqual([{ name: 'Month', type: 'dateTime', derived: { part: 'month' } }, { name: 'n', type: 'int64' }]);
  expect(datasetModel(ds).tables[0].columns[0].formatString).toBe('mmm yyyy');
  await ok(ds, { kind: 'replace', column: 'Month', find: '2025-01-01', with: '2025-01-15', whole: true });
  expect(ds.tables[0].columns[0].derived).toBeUndefined();
});

test('stepsSayWhatTheyDid', () => {
  expect(([
    { kind: 'removeDuplicates', columns: [] }, { kind: 'split', column: 'a', by: ',', at: 'first', to: ['b', 'c'] },
    { kind: 'replace', column: 'a', find: '', with: '0', whole: true }, { kind: 'unpivot', columns: ['x', 'y'], name: 'n', value: 'v' },
  ] as Step[]).map(stepLabel)).toEqual(['Removed duplicate rows', 'Split a into b and c', 'Replaced blanks with "0" in a', 'Turned 2 columns into rows']);
});
