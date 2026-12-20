import { afterEach, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { applyStep, createDataset, datasetModel, importCsv, removeStep, type Dataset } from '../../src/data/dataset';
import { columnForGrain, dateGrainOf } from '../../src/data/dateParts';
import { addMeasure } from '../../src/data/measures';
import { openOdx, saveOdx } from '../../src/data/odx';
import { planSteps, stepLabel } from '../../src/data/steps';
import { compileQuery } from '../../src/dax/compile';
import { createWasmEngine } from '../helpers/wasmEngine';
import JSZip from 'jszip';

const engines: Engine[] = [];
const createEngine = async () => {
  const e = await createWasmEngine();
  engines.push(e);
  return e;
};
afterEach(async () => {
  for (const e of engines.splice(0)) await e.close().catch(() => {});
});
const enc = (s: string) => new TextEncoder().encode(s);

const CSV = [
  'Order date,Revenue',
  '2025-01-03,10', '2025-01-31,5', '2025-02-01,7', '2025-02-28,1', '2026-03-15,100',
].join('\n') + '\n';

async function sales(): Promise<Dataset> {
  const ds = createDataset(await createEngine());
  await importCsv(ds, 'sales.csv', enc(CSV));
  return ds;
}

/** Revenue summed by one column of sales, as the report engine computes it. */
async function totalsBy(ds: Dataset, column: string) {
  const c = compileQuery(datasetModel(ds), {
    groupBy: [{ table: 'sales', column }],
    measures: [{ key: 'v', expr: { k: 'call', fn: 'SUM', args: [{ k: 'col', table: 'sales', name: 'Revenue' }] } }],
    filters: [], measureFilters: [], orderBy: [{ key: 'g0', dir: 'asc' }],
  });
  if ('unsupported' in c) throw new Error(c.reason);
  return (await ds.engine.query(c.sql)).map((r) => [r.g0, r.v]);
}

test('aMonthColumnHoldsTheFirstDayOfEachMonthAndTotalsAddUp', async () => {
  const ds = await sales();
  const r = await columnForGrain(ds, 'sales', 'Order date', 'month');
  expect(r).toEqual({ ok: true, column: 'Order date (Month)' });
  expect(await totalsBy(ds, 'Order date (Month)')).toEqual([
    ['2025-01-01T00:00:00', 15], ['2025-02-01T00:00:00', 8], ['2026-03-01T00:00:00', 100],
  ]);
  expect(await totalsBy(ds, 'Order date (Month)').then((rows) => rows.reduce((s, [, v]) => s + Number(v), 0))).toBe(123);
  const col = datasetModel(ds).tables[0].columns.find((c) => c.name === 'Order date (Month)')!;
  expect([col.dataType, col.formatString]).toEqual(['dateTime', 'mmm yyyy']);
  expect(stepLabel(ds.tables[0].steps[0])).toBe('Added Order date (Month): Order date by month');
});

test('yearsAndTheWayBackToDates', async () => {
  const ds = await sales();
  const y = await columnForGrain(ds, 'sales', 'Order date', 'year');
  expect(y).toEqual({ ok: true, column: 'Order date (Year)' });
  expect(await totalsBy(ds, 'Order date (Year)')).toEqual([['2025-01-01T00:00:00', 23], ['2026-01-01T00:00:00', 100]]);
  expect(dateGrainOf(ds, 'sales', 'Order date (Year)')).toEqual({ base: 'Order date', grain: 'year' });
  // From the year column: back to the dates, and on to months, which adds that column once.
  expect(await columnForGrain(ds, 'sales', 'Order date (Year)', 'day')).toEqual({ ok: true, column: 'Order date' });
  expect(await columnForGrain(ds, 'sales', 'Order date (Year)', 'month')).toEqual({ ok: true, column: 'Order date (Month)' });
  expect(await columnForGrain(ds, 'sales', 'Order date', 'month')).toEqual({ ok: true, column: 'Order date (Month)' });
  expect(ds.tables[0].steps.map((s) => s.kind)).toEqual(['datePart', 'datePart']);
});

test('onlyDatesCanBeGroupedAndNamesStayUnique', async () => {
  const ds = await sales();
  expect(await columnForGrain(ds, 'sales', 'Revenue', 'month')).toEqual({ ok: false, reason: expect.stringMatching(/isn't a date column/) });
  await applyStep(ds, 'sales', { kind: 'rename', column: 'Revenue', to: 'Order date (Month)' });
  expect(await columnForGrain(ds, 'sales', 'Order date', 'month')).toEqual({ ok: true, column: 'Order date (Month) 2' });
  expect(planSteps([{ name: 'n', type: 'int64' }], [{ kind: 'datePart', column: 'n', part: 'month', to: 'x' }]))
    .toEqual({ ok: false, step: 0, reason: "Column n isn't a date" });
});

test('aRenamedMonthColumnIsFollowedByMeasuresAndUnrelatedStepsCanGo', async () => {
  const ds = await sales();
  await applyStep(ds, 'sales', { kind: 'rename', column: 'Revenue', to: 'Amount' });
  await columnForGrain(ds, 'sales', 'Order date', 'month');
  expect((await addMeasure(ds, { table: 'sales', name: 'Months', expression: "DISTINCTCOUNT(sales[Order date (Month)])" })).ok).toBe(true);
  expect((await applyStep(ds, 'sales', { kind: 'rename', column: 'Order date (Month)', to: 'Month' })).ok).toBe(true);
  expect(ds.measures[0].expression).toBe('DISTINCTCOUNT(sales[Month])');
  // Removing the earlier rename leaves the month column (and the measure on it) alone.
  expect(await removeStep(ds, 'sales', 0)).toEqual({ ok: true });
  expect(ds.measures[0].expression).toBe('DISTINCTCOUNT(sales[Month])');
  expect(dateGrainOf(ds, 'sales', 'Month')).toEqual({ base: 'Order date', grain: 'month' });
});

test('aSavedReportKeepsItsMonthColumnAndOlderFilesStayVersion1', async () => {
  const ds = await sales();
  const version = async (d: Dataset) => JSON.parse(await (await JSZip.loadAsync(await saveOdx(d, { slicers: [], filters: [] }))).file('manifest.json')!.async('string')).version;
  expect(await version(ds)).toBe(1);
  await columnForGrain(ds, 'sales', 'Order date', 'month');
  expect(await version(ds)).toBe(2);
  const back = await openOdx(await saveOdx(ds, { slicers: [], filters: [] }), createEngine);
  expect(back.ds.tables[0].columns.map((c) => c.name)).toEqual(['Order date', 'Revenue', 'Order date (Month)']);
  expect(await totalsBy(back.ds, 'Order date (Month)')).toEqual(await totalsBy(ds, 'Order date (Month)'));
});
