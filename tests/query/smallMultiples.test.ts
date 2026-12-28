import { afterAll, beforeAll, expect, test } from 'vitest';
import { createNodeEngine } from '../helpers/nodeEngine';
import { SqlEvaluator, type QueryResult } from '../../src/dax/evaluator';
import type { Model } from '../../src/model/types';
import type { FieldRef, Page, Report, Visual } from '../../src/report/types';
import { gridOf, MAX_PANELS, niceScale, splitPanels } from '../../src/query/smallMultiples';
import { pivotSeries } from '../../src/query/series';
import { buildVisualQuery, type VisualSpec } from '../../src/query/visualQuery';

const col = (name: string, dataType: 'string' | 'int64') => ({ table: 's', name, dataType, summarizeBy: dataType === 'int64' ? 'sum' : 'none', isHidden: false });
const model: Model = {
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'independent',
  tables: [{ name: 's', columns: [col('month', 'int64'), col('region', 'string'), col('product', 'string'), col('sold', 'int64')], measures: [], partitions: [] }],
  relationships: [], unsupported: [], docs: [],
};
const column = (name: string): FieldRef => ({ kind: 'column', table: 's', name });
const sum = (name: string): FieldRef => ({ kind: 'aggregation', table: 's', name, fn: 'sum' });
const build = (type: string, roles: Record<string, FieldRef[]>, extra: Partial<Visual> = {}) => {
  const v: Visual = {
    name: 'v', type, x: 0, y: 0, z: 0, width: 600, height: 400, sort: [], filters: [], objects: {}, vcObjects: {}, raw: {},
    roles: Object.fromEntries(Object.entries(roles).map(([r, fs]) => [r, fs.map((field) => ({ field, queryRef: `${field.kind}.${field.name}` }))])), ...extra,
  };
  const page: Page = { name: 'p', displayName: 'p', width: 1280, height: 720, visuals: [v], filters: [] };
  const report: Report = { pages: [page], filters: [], theme: { dataColors: [], background: '', foreground: '', textClasses: {}, raw: {} } };
  const x = buildVisualQuery(report, page, v, model, { slicers: new Map(), filterOverrides: new Map() });
  if (x === null) throw new Error('no query');
  return x;
};
const spec = (x: ReturnType<typeof build>): VisualSpec => { if ('unsupported' in x) throw new Error(x.reason); return x; };

let engine: Awaited<ReturnType<typeof createNodeEngine>>;
const run = async (q: VisualSpec['query']): Promise<QueryResult> => {
  const r = await new SqlEvaluator(engine, model).evaluate(q);
  if ('unsupported' in r) throw new Error(r.reason);
  return r;
};
beforeAll(async () => {
  engine = await createNodeEngine();
  await engine.exec('CREATE TABLE s (month BIGINT, region VARCHAR, product VARCHAR, sold BIGINT)');
  await engine.exec(`INSERT INTO s VALUES (1,'North','A',10),(1,'north','B',5),(2,'North','A',7),(3,'South','B',4),(1,'South','A',-2),(2,NULL,'A',9)`);
});
afterAll(async () => engine.close());

const split = async (s: VisualSpec, limit = MAX_PANELS) => {
  const out = splitPanels(s, await run(s.query), await run(s.categoryQuery!), undefined, limit);
  if ('unsupported' in out) throw new Error(out.unsupported);
  const y = s.roles.Y[0].key;
  return { total: out.total, panels: out.panels.map((p) => [p.value, p.result.rows.map((r) => r[y] ?? null)]), rows: out.panels[0].result.rows };
};

test('everySmallChartHasEveryCategoryInTheSameOrderAndTheRightNumbers', async () => {
  const s = spec(build('lineChart', { Category: [column('month')], Y: [sum('sold')], Rows: [column('region')] }));
  // Blank first; North and north are one region, as everywhere else; a month without sales is blank, not left out.
  expect(await split(s)).toMatchObject({ total: 3, panels: [[null, [null, 9, null]], ['North', [15, 7, null]], ['South', [-2, null, 4]]] });
  expect(await split(s, 2)).toMatchObject({ total: 3, panels: [[null, expect.anything()], ['North', expect.anything()]] });
  // Columns are in the order of the whole chart's totals: month 2 (16), month 1 (13), month 3 (4).
  const c = spec(build('clusteredColumnChart', { Category: [column('month')], Y: [sum('sold')], Rows: [column('region')] }));
  expect((await split(c)).panels).toEqual([[null, [9, null, null]], ['North', [7, 15, null]], ['South', [null, -2, 4]]]);
  // What is exported starts with the field the chart is split by.
  expect(Object.keys(c.roles)[0]).toBe('Rows');
});

test('withALegendEverySmallChartHasEverySeries', async () => {
  const s = spec(build('columnChart', { Category: [column('month')], Y: [sum('sold')], Series: [column('product')], Rows: [column('region')] }));
  const { panels, rows } = await split(s);
  expect(rows.map((r) => r[s.roles.Series[0].key])).toEqual(['A', 'A', 'A', 'B', 'B', 'B']);
  expect(panels).toEqual([[null, [9, null, null, null, null, null]], ['North', [7, 10, null, null, 5, null]], ['South', [null, -2, null, null, null, 4]]]);
});

test('aLineIsNeverSplitByTheLegendNorAddedUpFromItsParts', async () => {
  const avg = (name: string): FieldRef => ({ kind: 'aggregation', table: 's', name, fn: 'avg' });
  const s = spec(build('lineStackedColumnComboChart', { Category: [column('month')], Y: [sum('sold')], Y2: [avg('sold')], Series: [column('product')], Rows: [column('region')] }));
  const out = splitPanels(s, await run(s.query), await run(s.categoryQuery!), undefined, MAX_PANELS, await run(s.lineQuery!));
  if ('unsupported' in out) throw new Error(out.unsupported);
  // Months in the order of their totals: 2, 1, 3. North in month 1 is A 10 and B 5: the line is their average, 7.5.
  expect(out.panels.map((p) => [p.value, p.categories!.rows.map((r) => [r[s.roles.Category[0].key], r[s.roles.Y2[0].key] ?? null])])).toEqual([
    [null, [[2, 9], [1, null], [3, null]]], ['North', [[2, 7], [1, 7.5], [3, null]]], ['South', [[2, null], [1, -2], [3, 4]]],
  ]);
  // Every small chart keeps every legend value, so that each has one colour throughout.
  for (const p of out.panels) {
    const pivot = pivotSeries(s, p.result, p.categories!);
    if ('unsupported' in pivot) throw new Error(pivot.unsupported);
    expect(pivot.series.map((x) => x.value)).toEqual(['A', 'B']);
  }
  // Without a legend the line's values come with the columns'.
  expect(spec(build('lineClusteredColumnComboChart', { Category: [column('month')], Y: [sum('sold')], Y2: [avg('sold')], Rows: [column('region')] })).lineQuery).toBeUndefined();
});

test('whatCannotBeDrawnRightIsRefused', () => {
  const y = [sum('sold')];
  const why = (x: ReturnType<typeof build>) => ('unsupported' in x ? x.reason : undefined);
  expect(why(build('lineChart', { Y: y, Rows: [column('region')] }))).toMatch(/without an X axis/);
  expect(why(build('lineChart', { Category: [column('region')], Y: y, Rows: [column('region')] }))).toMatch(/already shows/);
  expect(why(build('pieChart', { Category: [column('month')], Y: y, Rows: [column('region')] }))).toMatch(/role Rows/);
  expect(why(build('lineChart', { Category: [column('month')], Y: y, Rows: [column('region')] }, { sort: [{ field: column('region'), dir: 'asc' }] }))).toMatch(/sort by the small multiples/);
});

test('theScaleIsRoundAndTakesInZeroAndEveryValue', () => {
  expect(niceScale(0, 95)).toEqual({ min: 0, max: 100, interval: 50 });
  expect(niceScale(-2, 15)).toEqual({ min: -10, max: 20, interval: 10 });
  expect(niceScale(0, 0)).toEqual({ min: 0, max: 1, interval: 1 });
  expect(niceScale(-0.03, -0.01).max).toBe(0);
  for (const [lo, hi] of [[0, 1], [3, 7.3], [-1234, 98765], [0, 0.0007], [-5, 0], [0, 3e9]]) {
    const s = niceScale(lo, hi);
    expect(s.min).toBeLessThanOrEqual(Math.min(0, lo));
    expect(s.max).toBeGreaterThanOrEqual(hi);
    expect((s.max - s.min) / s.interval).toBeLessThanOrEqual(5.001);
  }
});

test('noMoreAreDrawnThanCanBeRead', () => {
  expect(gridOf(6, 536, 264)).toEqual({ columns: 3, shown: 6 });
  expect(gridOf(6, 536, 264, 2)).toEqual({ columns: 2, shown: 6 });
  expect(gridOf(40, 1200, 660)).toMatchObject({ shown: MAX_PANELS });
  expect(gridOf(12, 536, 100)).toEqual({ columns: 4, shown: 4 });
  expect(gridOf(6, 320, 210, 6)).toMatchObject({ columns: 2, shown: 4 }); // a phone: fewer columns than asked for
  expect(gridOf(12, 536, 264, undefined, 130)).toEqual({ columns: 4, shown: 8 }); // taller ones, so fewer
  expect(gridOf(1, 40, 40)).toEqual({ columns: 1, shown: 1 });
});
