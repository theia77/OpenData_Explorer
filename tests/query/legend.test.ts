import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createNodeEngine } from '../helpers/nodeEngine';
import { SqlEvaluator, type QueryResult } from '../../src/dax/evaluator';
import type { Unsupported } from '../../src/dax/context';
import type { Model } from '../../src/model/types';
import type { FieldRef, Literal, Page, Projection, Report, Visual } from '../../src/report/types';
import { buildVisualQuery, type InteractionState, type VisualSpec } from '../../src/query/visualQuery';
import { MAX_SERIES, pivotLookup, pivotSeries } from '../../src/query/series';

const T = 's';
const col = (name: string, dataType: 'string' | 'int64') => ({
  table: T, name, dataType, summarizeBy: dataType === 'int64' ? 'sum' : 'none', isHidden: false,
});
const model: Model = {
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'independent',
  tables: [{
    name: T,
    columns: [col('region', 'string'), col('product', 'string'), col('amount', 'int64'), col('qty', 'int64'), col('n', 'int64')],
    measures: [{ table: T, name: 'Rows', expression: 'COUNTROWS(s)' }],
    partitions: [],
  }],
  relationships: [], unsupported: [], docs: [],
};
const column = (name: string): FieldRef => ({ kind: 'column', table: T, name });
const sum = (name: string): FieldRef => ({ kind: 'aggregation', table: T, name, fn: 'sum' });
const proj = (field: FieldRef): Projection => ({ field, queryRef: `${field.kind}.${field.name}` });
const mk = (type: string, roles: Record<string, FieldRef[]>, extra: Partial<Visual> = {}): Visual => ({
  name: 'v', type, x: 0, y: 0, z: 0, width: 100, height: 100,
  roles: Object.fromEntries(Object.entries(roles).map(([r, fs]) => [r, fs.map(proj)])),
  sort: [], filters: [], objects: {}, vcObjects: {}, raw: {}, ...extra,
});
const noState = (): InteractionState => ({ slicers: new Map(), filterOverrides: new Map() });
const page = (visuals: Visual[]): Page => ({ name: 'p', displayName: 'p', width: 100, height: 100, visuals, filters: [] });
const report = (p: Page): Report => ({ pages: [p], filters: [], theme: { dataColors: [], background: '', foreground: '', textClasses: {}, raw: {} } });
const build = (v: Visual, s = noState(), extra: Visual[] = [], opts?: { ignoreHighlight?: boolean }) => {
  const p = page([v, ...extra]);
  return buildVisualQuery(report(p), p, v, model, s, opts);
};
const spec = (x: VisualSpec | Unsupported | null): VisualSpec => {
  if (x === null || 'unsupported' in x) throw new Error(`expected a spec, got ${JSON.stringify(x)}`);
  return x;
};
const reason = (x: VisualSpec | Unsupported | null) => (x && 'unsupported' in x ? x.reason : undefined);

let engine: Awaited<ReturnType<typeof createNodeEngine>>;
let ev: SqlEvaluator;
beforeAll(async () => {
  engine = await createNodeEngine();
  await engine.exec('CREATE TABLE s (region VARCHAR, product VARCHAR, amount BIGINT, qty BIGINT, n BIGINT)');
  await engine.exec(`INSERT INTO s VALUES
    ('North', 'A', 10, 1, 1), ('North', 'B', 5, 2, 2), ('NORTH', 'b', 7, 1, 3), ('South', 'A', 3, 1, 4),
    (NULL, 'A', 4, 1, 5), ('South', NULL, 6, 2, 6), ('East', 'C', NULL, 1, 7), (NULL, NULL, 2, 1, 8),
    ('West', 'C', -8, 3, 9)`);
  ev = new SqlEvaluator(engine, model);
});
afterAll(async () => engine.close());

const run = async (q: VisualSpec['query']): Promise<QueryResult> => {
  const r = await ev.evaluate(q);
  if ('unsupported' in r) throw new Error(r.reason);
  return r;
};
/** Builds, runs and pivots a legend chart. */
async function pivoted(v: Visual) {
  const s = spec(build(v));
  expect(s.categoryQuery).toBeDefined();
  const p = pivotSeries(s, await run(s.query), await run(s.categoryQuery!));
  if ('unsupported' in p) throw new Error(p.unsupported);
  return { s, p };
}
const key = (v: Literal) => (typeof v === 'string' ? v.toLowerCase() : v);

describe('legend (series) charts', () => {
  const column3 = (extra: Partial<Visual> = {}) =>
    mk('clusteredColumnChart', { Category: [column('region')], Series: [column('product')], Y: [sum('amount')] }, extra);

  test('everyValueLandsInItsCategoryAndSeries', async () => {
    const { p } = await pivoted(column3());
    // Every (category, series) total, straight from DuckDB: text groups ignore case, BLANK sums drop out.
    const expected = await engine.query(`SELECT lower(region) AS c, lower(product) AS s, SUM(amount) AS v FROM s
      GROUP BY 1, 2 HAVING SUM(amount) IS NOT NULL`);
    expect(expected).toHaveLength(7);
    const shown: { c: Literal; s: Literal; v: Literal }[] = [];
    p.series.forEach((ser) => ser.values.forEach((v, i) => { if (v !== null) shown.push({ c: key(p.categories[i]), s: key(ser.value), v }); }));
    const sortRows = (xs: { c: Literal; s: Literal; v: Literal }[]) => [...xs].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    expect(sortRows(shown)).toEqual(sortRows(expected as never));
    // BLANK series and BLANK categories are kept.
    expect(p.series.map((x) => key(x.value))).toEqual([null, 'a', 'b', 'c']);
    expect(p.categories.map(key)).toContain(null);
  });

  test('categoriesSortByTheirTotalAndKeepTheirOwnLabel', async () => {
    const { p } = await pivoted(column3());
    const totals = await engine.query(`SELECT MIN(region) AS c FROM s GROUP BY lower(region)
      HAVING SUM(amount) IS NOT NULL ORDER BY SUM(amount) DESC`);
    expect(p.categories).toEqual(totals.map((r) => r.c));
    expect(p.categories).toEqual(['NORTH', 'South', null, 'West']);
    // A series keeps one label even when its rows differ in case.
    expect(p.series[2].value).toBe('B');
    expect(p.series[2].values).toEqual([12, null, null, null]);
  });

  test('sortByCategoryAndLineDefaults', async () => {
    const byCat = await pivoted(column3({ sort: [{ field: column('region'), dir: 'desc' }] }));
    expect(byCat.p.categories).toEqual(['West', 'South', 'NORTH', null]);
    const line = await pivoted(mk('lineChart', { Category: [column('region')], Series: [column('product')], Y: [sum('amount')] }));
    expect(line.p.categories).toEqual([null, 'NORTH', 'South', 'West']);
    const area = await pivoted(mk('areaChart', { Category: [column('region')], Series: [column('product')], Y: [sum('qty')] }));
    expect(area.p.categories).toEqual([null, 'East', 'NORTH', 'South', 'West']);
    expect(area.p.series.find((x) => x.value === 'C')!.values).toEqual([null, 1, null, null, 3]);
  });

  test('refusedShapes', () => {
    const two = mk('clusteredBarChart', { Category: [column('region')], Series: [column('product')], Y: [sum('amount'), sum('qty')] });
    expect(reason(build(two))).toBe('legend with several Y values');
    expect(reason(build(column3({ sort: [{ field: column('product'), dir: 'asc' }] })))).toBe('sort by the legend field');
    const noCat = mk('lineChart', { Series: [column('product')], Y: [sum('amount')] });
    expect(reason(build(noCat))).toBe('legend without an X axis field');
    const measureFilter = column3({ filters: [{ name: 'f', field: sum('amount'), condition: { op: 'cmp', cmp: '>', value: 1 } }] });
    expect(reason(build(measureFilter))).toBe('visual filter on a measure in a chart with a legend');
  });

  test('aCategorySetMismatchIsUnsupported', () => {
    const s = spec(build(column3()));
    const yKey = s.roles.Y[0].key;
    const rows = [{ g0: 'North', g1: 'A', [yKey]: 1 }];
    expect(pivotSeries(s, { rows }, { rows: [{ g0: 'North', [yKey]: 1 }, { g0: 'South', [yKey]: 2 }] }))
      .toEqual({ unsupported: expect.stringMatching(/categories/) });
    expect(pivotSeries(s, { rows: [...rows, { g0: 'East', g1: 'A', [yKey]: 1 }] }, { rows: [{ g0: 'North', [yKey]: 1 }] }))
      .toEqual({ unsupported: expect.stringMatching(/categories/) });
  });

  test('moreThan20SeriesIsUnsupported', () => {
    const s = spec(build(column3()));
    const yKey = s.roles.Y[0].key;
    const rows = Array.from({ length: MAX_SERIES + 1 }, (_, i) => ({ g0: 'x', g1: `p${String(i).padStart(2, '0')}`, [yKey]: i }));
    expect(MAX_SERIES).toBe(20);
    expect(pivotSeries(s, { rows }, { rows: [{ g0: 'x', [yKey]: 1 }] })).toEqual({ unsupported: 'more than 20 legend values (21)' });
    expect('unsupported' in pivotSeries(s, { rows: rows.slice(1) }, { rows: [{ g0: 'x', [yKey]: 1 }] })).toBe(false);
  });

  test('highlightedValuesLineUpWithTheBase', async () => {
    const v = column3();
    const st = noState();
    st.highlight = { source: 'other', field: column('product'), values: ['a'] };
    const other = mk('clusteredBarChart', { Category: [column('product')], Y: [sum('amount')] }, { name: 'other' });
    const base = spec(build(v, st, [other], { ignoreHighlight: true }));
    const p = pivotSeries(base, await run(base.query), await run(base.categoryQuery!));
    if ('unsupported' in p) throw new Error(p.unsupported);
    const h = spec(build(v, st, [other]));
    const values = pivotLookup(base, p, await run(h.query));
    // Only series A has highlighted values, in the base's category order.
    expect(values.map((xs, i) => [p.series[i].value, xs])).toEqual([
      [null, [null, null, null, null]],
      ['A', [10, 3, 4, null]],
      ['B', [null, null, null, null]],
      ['C', [null, null, null, null]],
    ]);
  });
});

describe('pie, donut, area and scatter queries', () => {
  test('pieSortsByValueAndKeepsBlank', async () => {
    for (const type of ['pieChart', 'donutChart']) {
      const r = await run(spec(build(mk(type, { Category: [column('region')], Y: [sum('amount')] }))).query);
      const expected = await engine.query(`SELECT MIN(region) AS g0, SUM(amount) AS v FROM s GROUP BY lower(region)
        HAVING SUM(amount) IS NOT NULL ORDER BY v DESC`);
      expect(r.rows.map((x) => [x.g0, Object.values(x)[1]])).toEqual(expected.map((x) => [x.g0, x.v]));
    }
    expect(reason(build(mk('pieChart', { Category: [column('region')], Y: [sum('amount'), sum('qty')] })))).toBe('pieChart with several fields');
    expect(reason(build(mk('pieChart', { Category: [column('region')], Series: [column('product')], Y: [sum('amount')] }))))
      .toBe('role Series of pieChart');
  });

  test('areaWithoutLegendSortsByCategory', () => {
    expect(spec(build(mk('areaChart', { Category: [column('region')], Y: [sum('amount')] }))).query.orderBy)
      .toEqual([{ key: 'g0', dir: 'asc', nulls: 'first' }]);
  });

  test('scatterPointsPerDetail', async () => {
    const s = spec(build(mk('scatterChart', { Category: [column('region')], X: [sum('amount')], Y: [sum('qty')] })));
    expect(s.roles.Category[0].key).toBe('g0');
    const [x, y] = [s.roles.X[0].key, s.roles.Y[0].key];
    const r = await run(s.query);
    const expected = await engine.query(`SELECT MIN(region) AS c, SUM(amount) AS x, SUM(qty) AS y FROM s
      GROUP BY lower(region) ORDER BY lower(MIN(region)) NULLS FIRST`);
    expect(r.rows.map((row) => [row.g0, row[x], row[y]])).toEqual(expected.map((e) => [e.c, e.x, e.y]));
    const one = await run(spec(build(mk('scatterChart', { X: [sum('amount')], Y: [sum('qty')] }))).query);
    expect(one.rows).toHaveLength(1);
    expect(reason(build(mk('scatterChart', { X: [sum('amount')], Y: [sum('qty')], Size: [sum('n')] })))).toBe('role Size of scatterChart');
  });
});
