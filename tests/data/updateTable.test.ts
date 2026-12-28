import { afterEach, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { applyStep, createDataset, importCsv, type Dataset } from '../../src/data/dataset';
import { addRelationship } from '../../src/data/relationships';
import { addMeasure } from '../../src/data/measures';
import { appendTables } from '../../src/data/combine';
import { makeDateTable } from '../../src/data/dateTable';
import { openOdx, saveOdx, savedSignature } from '../../src/data/odx';
import { canUpdate, discardIncoming, planUpdate, readCsvUpdate, updateTable, type UpdateChoice } from '../../src/data/updateTable';
import type { Step } from '../../src/data/steps';
import { createWasmEngine } from '../helpers/wasmEngine';

const engines: Engine[] = [];
const createEngine = async () => { const e = await createWasmEngine(); engines.push(e); return e; };
afterEach(async () => { for (const e of engines.splice(0)) await e.close().catch(() => {}); });

const enc = (s: string) => new TextEncoder().encode(s);
const VIEW = { slicers: [], filters: [] };
async function dataset(files: Record<string, string>): Promise<Dataset> {
  const ds = createDataset(await createEngine());
  for (const [name, csv] of Object.entries(files)) await importCsv(ds, `${name}.csv`, enc(csv));
  return ds;
}
async function grid(ds: Dataset, table = 't') {
  const t = ds.tables.find((x) => x.name === table)!;
  const rows = await ds.engine.query(`SELECT * FROM "${table}"`);
  return [t.columns.map((c) => c.name), ...rows.map((r) => t.columns.map((c) => r[c.name] ?? null))];
}
const step = async (ds: Dataset, s: Step, table = 't') => { const r = await applyStep(ds, table, s); if (!r.ok) throw new Error(r.reason); };
const REPLACE: UpdateChoice = { mode: 'replace', columns: {} };
const ADD: UpdateChoice = { mode: 'add', columns: {} };
const plan = async (ds: Dataset, csv: string, choice = REPLACE, table = 't') => {
  const f = await readCsvUpdate(ds, 'new.csv', enc(csv));
  const p = await planUpdate(ds, table, f, choice);
  await discardIncoming(ds, f);
  return p;
};
const update = async (ds: Dataset, csv: string, choice = REPLACE, table = 't') => {
  const r = await updateTable(ds, table, await readCsvUpdate(ds, 'new.csv', enc(csv)), choice);
  if (!r.ok) throw new Error(r.reason);
  return r;
};
const leftovers = async (ds: Dataset) => (await ds.engine.query("SELECT table_name AS n FROM information_schema.tables WHERE table_name LIKE '\\_\\_%' ESCAPE '\\' ORDER BY 1")).map((r) => r.n);

test('replacingKeepsStepsMeasuresAndColumnNamesWhateverTheOrderInTheFile', async () => {
  const ds = await dataset({ t: 'Region,Amount\nNorth,10\nSouth,20\n' });
  await step(ds, { kind: 'rename', column: 'Amount', to: 'Sales' });
  await step(ds, { kind: 'formula', table: 't', to: 'Double', formula: '[Sales] * 2' });
  expect((await addMeasure(ds, { table: 't', name: 'Total', expression: 'SUM(t[Sales])' })).ok).toBe(true);
  const report = ds.report;
  const p = await plan(ds, 'amount,Region\n1,East\n2,West\n3,North\n');
  expect(p).toMatchObject({ fileRows: 3, missing: [], plan: { before: 2, after: 3, added: [], leftOut: [], blank: [], warnings: [] } });
  expect(await grid(ds)).toHaveLength(3); // looking changed nothing
  await update(ds, 'amount,Region\n1,East\n2,West\n3,North\n');
  expect(await grid(ds)).toEqual([['Region', 'Sales', 'Double'], ['East', 1, 2], ['West', 2, 4], ['North', 3, 6]]);
  expect(ds.measures[0].expression).toBe('SUM(t[Sales])');
  expect(ds.report).toBe(report);
  expect(ds.tables[0].source).toBe('new.csv');
  expect(await leftovers(ds)).toEqual([ds.tables[0].rawTable]);
});

test('addingPutsTheRowsAfterThoseThereAndWarnsOfRowsAlreadyThere', async () => {
  const ds = await dataset({ t: 'k,v\na,1\nb,2\n' });
  const p = await plan(ds, 'k,v\nb,2\nc,3\n', ADD);
  expect(p.plan).toMatchObject({ before: 2, after: 4 });
  expect(p.plan!.warnings).toEqual(['1 row of the file is already in the table and would be there twice.']);
  expect((await plan(ds, 'k,v\na,1\nb,2\n', ADD)).plan!.warnings[0]).toMatch(/^All 2 rows of the file are already/);
  await update(ds, 'k,v\nc,3\n', ADD);
  expect(await grid(ds)).toEqual([['k', 'v'], ['a', 1], ['b', 2], ['c', 3]]);
  expect(ds.tables[0].source).toBe('t.csv + new.csv');
});

test('anUpdateCountsAsAnUnsavedChangeEvenWithTheSameColumnsAndIsSaved', async () => {
  const ds = await dataset({ t: 'k,v\na,1\n' });
  await update(ds, 'k,v\na,2\n');
  const saved = savedSignature(ds, VIEW);
  await update(ds, 'k,v\na,3\n'); // same file name, same shape
  expect(savedSignature(ds, VIEW)).not.toBe(saved);
  const { ds: back } = await openOdx(await saveOdx(ds, VIEW), createEngine);
  expect(await grid(back)).toEqual([['k', 'v'], ['a', 3]]);
  expect(savedSignature(back, VIEW)).toBe(savedSignature(ds, VIEW));
});

test('aTextColumnKeepsTheFilesTextWhenItLooksLikeNumbersOrDates', async () => {
  const ds = await dataset({ t: 'code,v\nA7,1\n' });
  await update(ds, 'code,v\n007,1\n010,2\n');
  expect(await grid(ds)).toEqual([['code', 'v'], ['007', 1], ['010', 2]]);
  await update(ds, 'code,v\n2025-01-31,1\n');
  expect(await grid(ds)).toEqual([['code', 'v'], ['2025-01-31', 1]]);
  // Also when the column is only matched by hand.
  await update(ds, 'Item,v\n0042,1\n', { mode: 'replace', columns: { code: 'Item' } });
  expect(await grid(ds)).toEqual([['code', 'v'], ['0042', 1]]);
});

test('aMissingColumnNeedsAChoiceUnlessNothingUsesIt', async () => {
  const ds = await dataset({ t: 'Region,Amount,Extra\nNorth,10,x\n' });
  await step(ds, { kind: 'remove', column: 'Extra' });
  const csv = 'Area,Amount\nEast,5\n';
  const p = await plan(ds, csv);
  expect(p).toMatchObject({ missing: ['Region'], unused: ['Area'] });
  expect(p.plan).toBeUndefined();
  const refused = await updateTable(ds, 't', await readCsvUpdate(ds, 'new.csv', enc(csv)), REPLACE);
  expect(refused).toEqual({ ok: false, reason: 'Choose what to use for Region.' });
  await update(ds, csv, { mode: 'replace', columns: { Region: 'Area' } });
  expect(await grid(ds)).toEqual([['Region', 'Amount'], ['East', 5]]);
  await update(ds, csv, { mode: 'replace', columns: { Region: null } });
  expect(await grid(ds)).toEqual([['Region', 'Amount', 'Area'], [null, 5, 'East']]);
  expect(ds.tables[0].notes).toEqual(['Region is blank: the file has no such column.']);
});

test('aColumnThatDuplicatesAreFoundByCountsAsUsed', async () => {
  const ds = await dataset({ t: 'id,v\n1,5\n1,6\n2,7\n' });
  await step(ds, { kind: 'removeDuplicates', columns: ['id'] });
  await step(ds, { kind: 'remove', column: 'id' });
  expect((await plan(ds, 'v\n1\n2\n')).missing).toEqual(['id']);
});

test('theWrongFileIsRefused', async () => {
  const ds = await dataset({ t: 'a,b\n1,2\n' });
  expect((await plan(ds, 'x,y\n1,2\n')).problem).toBe('None of the columns of t are in new.csv. Is it the right file?');
});

test('valuesThatDontFitTheColumnAreRefusedAndNothingChanges', async () => {
  const ds = await dataset({ t: 'd,v\n2025-01-31,1\n' });
  const before = [savedSignature(ds, VIEW), await grid(ds)];
  expect((await plan(ds, 'd,v\n2025-02-01,1\n2025-02-02,n/a\n')).problem)
    .toBe('v is Whole number in this table, but 1 value of the file isn\'t a number, such as "n/a". Correct the file, then choose it again.');
  expect((await plan(ds, 'd,v\n01/02/2025,1\n')).problem)
    .toBe('d is Date/time in this table, but the file has Text: day and month order is ambiguous. Write its dates like 2025-01-31, then choose it again.');
  const r = await updateTable(ds, 't', await readCsvUpdate(ds, 'new.csv', enc('d,v\n01/02/2025,1\n')), REPLACE);
  expect(r.ok).toBe(false);
  expect([savedSignature(ds, VIEW), await grid(ds)]).toEqual(before);
});

test('wholeNumbersThatNowHaveDecimalsAreNotRounded', async () => {
  const ds = await dataset({ t: 'v\n1\n2\n' });
  await update(ds, 'v\n1.5\n', ADD);
  expect(ds.tables[0].columns[0].type).toBe('double');
  expect(await grid(ds)).toEqual([['v'], [1], [2], [1.5]]);
  await update(ds, 'v\n4\n'); // back to whole numbers: the type stays
  expect(ds.tables[0].columns[0].type).toBe('double');
});

test('aTypeChangeInTheStepsIsCheckedAgainstTheNewRows', async () => {
  const ds = await dataset({ t: 'v,w\n1.0,a\n2.0,b\n' });
  await step(ds, { kind: 'changeType', column: 'w', to: 'string' });
  const ds2 = await dataset({ t: 'w\nx1\n12\n' });
  await step(ds2, { kind: 'replace', column: 'w', find: 'x', with: '', whole: false });
  await step(ds2, { kind: 'changeType', column: 'w', to: 'int64' });
  expect((await plan(ds2, 'w\nx5\ny6\n')).problem).toMatch(/^1 value in w can't be converted to Whole number, which one of the applied steps does/);
  await update(ds2, 'w\nx5\n6\n');
  expect(await grid(ds2)).toEqual([['w'], [5], [6]]);
});

test('newColumnsComeLastAndOnesWhoseNameIsInUseAreLeftOut', async () => {
  const ds = await dataset({ t: 'a\n1\n' });
  await step(ds, { kind: 'formula', table: 't', to: 'b', formula: '[a] + 1' });
  const p = await plan(ds, 'b,c,a\n9,8,7\n');
  expect(p.plan).toMatchObject({ added: ['c'], leftOut: ['b'] });
  await update(ds, 'b,c,a\n9,8,7\n');
  expect(await grid(ds)).toEqual([['a', 'c', 'b'], [7, 8, 8]]);
});

test('aRelationshipTheNewRowsBreakIsAnnouncedThenRemovedAndKeysWithoutAMatchAreCounted', async () => {
  const ds = await dataset({ t: 'id,name\n1,A\n2,B\n', sales: 'cust,v\n1,5\n2,6\n' });
  expect((await addRelationship(ds, { table: 'sales', column: 'cust' }, { table: 't', column: 'id' })).ok).toBe(true);
  expect((await plan(ds, 'id,name\n1,A\n')).plan!.warnings).toEqual(["1 row of sales will have a cust that isn't in t, so it counts under (Blank) there."]);
  expect((await plan(ds, 'cust,v\n3,1\n4,1\n1,1\n', REPLACE, 'sales')).plan!.warnings).toEqual(["2 rows of sales will have a cust that isn't in t, so they count under (Blank) there."]);
  const p = await plan(ds, 'id,name\n1,A\n1,B\n');
  expect(p.plan!.warnings[0]).toMatch(/^The relationship sales\[cust\] to t\[id\] will be removed: .*1 appears 2 times/);
  expect(ds.relationships).toHaveLength(1);
  await update(ds, 'id,name\n1,A\n1,B\n');
  expect(ds.relationships).toHaveLength(0);
});

test('aDateTableTheAppMadeGrowsWithTheData', async () => {
  const ds = await dataset({ t: 'd,v\n2025-03-01,1\n' });
  expect(await makeDateTable(ds, [{ table: 't', column: 'd' }])).toMatchObject({ ok: true, table: 'Dates' });
  const r = await update(ds, 'd,v\n2026-01-05,2\n', ADD);
  expect(r.notices).toEqual(['Dates now covers 2025 to 2026.']);
  const [n] = await ds.engine.query('SELECT COUNT(*) AS n, COUNT(DISTINCT "Year") AS y FROM "Dates"');
  expect([Number(n.n), Number(n.y)]).toEqual([730, 2]);
  expect(ds.relationships).toHaveLength(1);
  expect((await update(ds, 'd,v\n2026-01-06,2\n', ADD)).notices).toEqual([]);
});

test('tablesMadeFromOthersAreNamedAndCannotBeUpdatedThemselves', async () => {
  const ds = await dataset({ t: 'a\n1\n', u: 'a\n2\n' });
  expect((await appendTables(ds, { tables: ['t', 'u'], name: 'both' })).ok).toBe(true);
  expect(ds.tables.map(canUpdate)).toEqual([true, true, false]);
  expect((await plan(ds, 'a\n5\n')).plan!.warnings).toEqual(["both was made from t and won't change. Make it again to get the new rows."]);
});
