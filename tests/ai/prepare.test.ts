import { afterAll, beforeEach, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { applyPlan } from '../../src/ai/plan';
import { preparePlan } from '../../src/ai/prepare';
import { newBuiltReport, removeFieldRefs } from '../../src/builder/report';
import { applyStep, createDataset, datasetModel, importCsv, type Dataset } from '../../src/data/dataset';
import { SqlEvaluator } from '../../src/dax/evaluator';
import { buildVisualQuery } from '../../src/query/visualQuery';
import { missingWells } from '../../src/ui/builder/canvasParts';
import { createWasmEngine } from '../helpers/wasmEngine';

const CSV = `region,product,amount,sold_on
North,Tea,10,2025-01-03 09:00:00
North,Milk,20,2025-01-31 18:30:00
South,Tea,5,2025-02-10 10:00:00
South,Jam,40,2025-12-31 23:00:00
East,Salt,7,2026-01-01 00:00:00
East,Tea,100,2026-03-15 12:00:00
,Milk,,
`;
const engines: Engine[] = [];
let ds: Dataset;
beforeEach(async () => {
  const e = await createWasmEngine();
  engines.push(e);
  ds = createDataset(e);
  await importCsv(ds, 'sales.csv', new TextEncoder().encode(CSV));
  ds.report = newBuiltReport();
});
afterAll(async () => { for (const e of engines) await e.close().catch(() => {}); });

const sum = [{ column: 'amount', agg: 'sum', measure: null }];
const bar = (over: object) => ({ type: 'column', table: 'sales', category: 'region', legend: null, values: sum, by: null, top: null, filters: [], ...over });
/** Asks for visuals and returns the first one's rows as the page would show them. */
async function draw(...visuals: object[]) {
  const ready = await preparePlan(ds, { visuals, notDone: '' });
  const model = datasetModel(ds);
  const out = applyPlan(ds.report, ds.report.pages[0].name, model, ready.plan);
  ds.report = out.report;
  const page = out.report.pages[0];
  const skipped = [...ready.skipped, ...out.skipped];
  if (out.visuals.length === 0) return { rows: [], skipped, out };
  const v = page.visuals.find((x) => x.name === out.visuals[0])!;
  const spec = buildVisualQuery(out.report, page, v, model, { slicers: new Map(), filterOverrides: new Map() });
  if (spec === null || 'unsupported' in spec) throw new Error(JSON.stringify(spec));
  const r = await new SqlEvaluator(ds.engine, model).evaluate(spec.query);
  if ('unsupported' in r) throw new Error(r.reason);
  const keys = Object.values(spec.roles).flat().map((x) => x.key);
  return { rows: r.rows.map((row) => keys.map((k) => row[k])), skipped, out };
}

test('theTopAndBottomFewComeInOrder', async () => {
  expect((await draw(bar({ category: 'product', top: { n: 2, dir: 'top' } }))).rows).toEqual([['Tea', 115], ['Jam', 40]]);
  expect((await draw(bar({ category: 'product', top: { n: 2, dir: 'bottom' } }))).rows).toEqual([['Salt', 7], ['Milk', 20]]);
  expect((await draw(bar({ type: 'table', category: 'product', top: { n: 2, dir: 'top' } }))).rows).toEqual([['Tea', 115], ['Jam', 40]]);
});

test('datesAreGroupedByMonthOrYearInDateOrder', async () => {
  const month = await draw(bar({ category: 'sold_on', by: 'month', filters: [{ column: 'sold_on', op: '>=', values: ['2025-01-01'] }] }));
  expect(month.skipped).toEqual([]);
  expect(month.rows).toEqual([
    ['2025-01-01T00:00:00', 30], ['2025-02-01T00:00:00', 5], ['2025-12-01T00:00:00', 40], ['2026-01-01T00:00:00', 7], ['2026-03-01T00:00:00', 100],
  ]);
  await draw(bar({ type: 'line', category: 'sold_on', by: 'month' }));
  expect(ds.tables[0].columns.map((c) => c.name)).toEqual(['region', 'product', 'amount', 'sold_on', 'sold_on (Month)']);
  expect((await draw(bar({ category: 'sold_on', by: 'year', top: { n: 1, dir: 'top' } }))).rows).toEqual([['2026-01-01T00:00:00', 107]]);
});

test('byMonthWithoutAColumnMeansTheOnlyDateColumn', async () => {
  const r = await draw(bar({ category: null, by: 'year', filters: [{ column: 'sold_on', op: '>=', values: ['2025-01-01'] }] }));
  expect(r.rows).toEqual([['2025-01-01T00:00:00', 75], ['2026-01-01T00:00:00', 107]]);
  // Now there are two date columns (the year one was added), so it is not guessed.
  expect((await draw(bar({ category: null, by: 'month' }))).skipped).toHaveLength(1);
});

test('aYearKeepsItsLastEveningAndNotTheNextMidnight', async () => {
  const year = [{ column: 'sold_on', op: '>=', values: ['2025-01-01'] }, { column: 'sold_on', op: '<', values: ['2026-01-01'] }];
  expect((await draw(bar({ type: 'card', category: null, filters: year }))).rows).toEqual([[75]]);
  const upTo = [{ column: 'sold_on', op: '<=', values: ['2025-12-31'] }];
  expect((await draw(bar({ type: 'card', category: null, filters: upTo }))).rows).toEqual([[75]]);
  expect((await draw(bar({ type: 'card', category: null, filters: [{ column: 'sold_on', op: '>', values: ['2025-12-31'] }] }))).rows).toEqual([[107]]);
  expect((await draw(bar({ type: 'card', category: null, filters: [{ column: 'sold_on', op: 'is', values: ['2025-01-31'] }] }))).rows).toEqual([[20]]);
});

test('rowsAreKeptByTextAndNumbers', async () => {
  expect((await draw(bar({ filters: [{ column: 'Region', op: 'is', values: ['north', 'EAST'] }] }))).rows).toEqual([['East', 107], ['North', 30]]);
  const count = [{ column: 'product', agg: 'count', measure: null }];
  // The row without an amount is not "under 10".
  expect((await draw(bar({ type: 'card', category: null, values: count, filters: [{ column: 'amount', op: '<', values: ['10'] }] }))).rows).toEqual([[2]]);
  const both = bar({ top: { n: 1, dir: 'top' }, filters: [{ column: 'region', op: 'is_not', values: ['East'] }] });
  expect((await draw(both)).rows).toEqual([['South', 45]]);
});

test('aFilterThatMatchesNothingIsSaidAndNotDrawn', async () => {
  const typo = await draw(bar({ filters: [{ column: 'region', op: 'is', values: ['North', 'West'] }] }));
  expect(typo.skipped).toEqual(['region has no value “West”']);
  expect(typo.out.visuals).toEqual([]);
  expect((await draw(bar({ category: 'sold_on', by: 'month', filters: [{ column: 'sold_on', op: '>=', values: ['2030-01-01'] }] }))).skipped)
    .toEqual(['No rows match the filter on sold_on']);
  expect(ds.tables[0].steps).toEqual([]); // no month column is left behind
  const together = [{ column: 'region', op: 'is', values: ['North'] }, { column: 'product', op: 'is', values: ['Jam'] }];
  expect((await draw(bar({ filters: together }))).skipped).toEqual(['No rows match the filter on region and product']);
});

test('whatIsNotUnderstoodIsLeftOutNeverIgnored', async () => {
  const bad: object[] = [
    { by: 'month' }, { by: 'week', category: 'sold_on' }, { top: { n: 0, dir: 'top' } }, { top: 5 }, { type: 'card', category: null, top: { n: 5, dir: 'top' } },
    { filters: 'all' }, { filters: [{ column: 'nope', op: 'is', values: ['x'] }] }, { filters: [{ column: 'region', op: 'like', values: ['N'] }] },
    { filters: [{ column: 'region', op: '<', values: ['N'] }] }, { filters: [{ column: 'amount', op: '>', values: ['lots'] }] },
    { filters: [{ column: 'sold_on', op: '<', values: ['2025-02-30'] }] }, { filters: [{ column: 'region', op: 'is', values: [] }] },
  ];
  for (const over of bad) {
    const r = await draw(bar(over));
    expect(r.out.visuals, JSON.stringify(over)).toEqual([]);
    expect(r.skipped, JSON.stringify(over)).toHaveLength(1);
  }
  // Without the step that makes the month column, the chart is not drawn by day instead.
  const raw = applyPlan(ds.report, ds.report.pages[0].name, datasetModel(ds), { visuals: [bar({ category: 'sold_on', by: 'month' })] });
  expect(raw.visuals).toEqual([]);
  expect(raw.skipped).toHaveLength(1);
});

test('aTopFewFollowsARenamedColumn', async () => {
  await draw(bar({ category: 'product', top: { n: 1, dir: 'top' } }));
  expect((await applyStep(ds, 'sales', { kind: 'rename', column: 'amount', to: 'revenue' })).ok).toBe(true);
  expect(ds.report.pages[0].visuals[0].filters[0].condition).toMatchObject({ op: 'topn', by: { name: 'revenue' } });
  // Nothing left to rank by: the filter goes with it.
  expect(removeFieldRefs(ds.report, (f) => f.name === 'revenue').pages[0].visuals[0].filters).toEqual([]);
});

const two = [...sum, { column: 'product', agg: 'count', measure: null }];
test.each<[string, object, string, Record<string, string[]>]>([
  ...(['stacked_bar', 'stacked_column', 'stacked_area', 'bar_100', 'column_100', 'area_100', 'ribbon'] as const).map((type, i): [string, object, string, Record<string, string[]>] => [
    type, { legend: 'product' },
    ['barChart', 'columnChart', 'stackedAreaChart', 'hundredPercentStackedBarChart', 'hundredPercentStackedColumnChart', 'hundredPercentStackedAreaChart', 'ribbonChart'][i],
    { Category: ['region'], Y: ['amount'], Series: ['product'] },
  ]),
  ['column_line', { values: two }, 'lineClusteredColumnComboChart', { Category: ['region'], Y: ['amount'], Y2: ['product'] }],
  ['column_line', { values: two, legend: 'product' }, 'lineClusteredColumnComboChart', { Category: ['region'], Y: ['amount'], Y2: ['product'], Series: ['product'] }],
  ['waterfall', {}, 'waterfallChart', { Category: ['region'], Y: ['amount'] }],
  ['funnel', {}, 'funnel', { Category: ['region'], Y: ['amount'] }],
  ['narrative', {}, 'aiNarratives', { Category: ['region'], Y: ['amount'] }],
  ['treemap', { legend: 'product' }, 'treemap', { Group: ['region'], Details: ['product'], Values: ['amount'] }],
  ['matrix', { legend: 'product', values: two }, 'pivotTable', { Rows: ['region'], Columns: ['product'], Values: ['amount', 'product'] }],
  ['gauge', { category: null, values: two }, 'gauge', { Y: ['amount'], TargetValue: ['product'] }],
  ['kpi', { category: 'sold_on', values: two }, 'kpi', { Indicator: ['amount'], Goal: ['product'], TrendLine: ['sold_on'] }],
  ['cards', { category: null, values: two }, 'cardVisual', { Data: ['amount', 'product'] }],
  ['multi_row_card', {}, 'multiRowCard', { Values: ['region', 'amount'] }],
  ['button_slicer', { values: [] }, 'advancedSlicerVisual', { Values: ['region'] }],
  ['list_slicer', { values: [] }, 'listSlicer', { Values: ['region'] }],
  ['text_slicer', { values: [] }, 'textSlicer', { Values: ['region'] }],
  ['key_influencers', { category: 'amount', values: [], explain: ['region', 'amount', 'product'] }, 'keyDriversVisual', { Target: ['amount'], ExplainBy: ['region', 'product'] }],
  ['decomposition_tree', { category: null, explain: ['region', 'product'] }, 'decompositionTreeVisual', { Analyze: ['amount'], ExplainBy: ['region', 'product'] }],
])('theNewerVisual %s isFilledAndCanBeDrawn', async (type, over, expected, wells) => {
  const r = await draw(bar({ type, explain: [], ...over }));
  expect(r.skipped).toEqual([]);
  const v = ds.report.pages[0].visuals[0];
  expect(v.type).toBe(expected);
  expect(Object.fromEntries(Object.entries(v.roles).filter(([, ps]) => ps.length).map(([k, ps]) => [k, ps.map((p) => p.field.name)]))).toEqual(wells);
  expect(missingWells(v)).toBeUndefined();
  expect(r.rows.length).toBeGreaterThan(0);
});

test('newerVisualsKeepTheTopFewAndDatesInOrder', async () => {
  for (const type of ['stacked_column', 'funnel', 'treemap', 'multi_row_card', 'matrix']) {
    ds.report = newBuiltReport();
    const r = await draw(bar({ type, category: 'product', top: { n: 2, dir: 'top' } }));
    expect(r.skipped, type).toEqual([]);
    expect(r.rows.filter((x) => x[0] !== null).slice(0, 2), type).toEqual([['Tea', 115], ['Jam', 40]]);
  }
  ds.report = newBuiltReport();
  const kpi = await draw(bar({ type: 'kpi', category: 'sold_on', by: 'year', filters: [{ column: 'sold_on', op: '>=', values: ['2025-01-01'] }] }));
  expect(kpi.rows).toEqual([['2025-01-01T00:00:00', 75], ['2026-01-01T00:00:00', 107]]);
});

test('aNewerVisualThatWouldMisleadIsLeftOutWithTheReason', async () => {
  const avg = [{ column: 'amount', agg: 'avg', measure: null }];
  const bad: [object, string][] = [
    [{ type: 'waterfall', values: avg }, 'adds up'], [{ type: 'treemap', values: avg }, 'adds up'], [{ type: 'stacked_column', legend: 'product', values: avg }, 'adds up'],
    [{ type: 'column_100' }, 'split'], [{ type: 'column_line' }, 'two values'], [{ type: 'stacked_bar', legend: 'product', values: two }, 'one value'],
    [{ type: 'kpi' }, 'date column'], [{ type: 'gauge' }, 'split by region'], [{ type: 'text_slicer', category: 'amount', values: [] }, 'not text'],
    [{ type: 'gauge', category: null, values: [{ column: 'sold_on', agg: 'max', measure: null }] }, 'needs numbers'],
    [{ type: 'waterfall', top: { n: 2, dir: 'top' } }, 'top 2'], [{ type: 'matrix', legend: 'region' }, 'twice'], [{ explain: ['product'] }, 'explain'],
    [{ type: 'key_influencers', values: [], explain: ['region'] }, 'other columns'], [{ type: 'key_influencers', values: [], explain: ['nope'] }, 'nope'],
    [{ type: 'decomposition_tree', category: null, explain: [] }, 'columns to split by'],
  ];
  for (const [over, why] of bad) {
    const r = await draw(bar(over));
    expect(r.out.visuals, JSON.stringify(over)).toEqual([]);
    expect(r.skipped.join(), JSON.stringify(over)).toContain(why);
  }
});

test('headlinesShareTheRowAtTheTop', async () => {
  await draw(
    bar({ type: 'kpi', category: null }), bar({ type: 'cards', category: null, values: two }), bar({ type: 'button_slicer', values: [] }), bar({ type: 'treemap' }), bar({ type: 'gauge', category: null }),
  );
  const at = ds.report.pages[0].visuals;
  expect(at.map((v) => v.type)).toEqual(['kpi', 'cardVisual', 'advancedSlicerVisual', 'treemap', 'gauge']);
  expect(at.map((v) => v.y)).toEqual([16, 16, 16, 208, 208]);
  for (const a of at) {
    expect(a.x + a.width).toBeLessThanOrEqual(1280);
    expect(a.y + a.height).toBeLessThanOrEqual(720);
    for (const b of at) if (a !== b) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
  }
});
