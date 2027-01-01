import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createNodeEngine } from '../helpers/nodeEngine';
import { SqlEvaluator } from '../../src/dax/evaluator';
import type { Column, DataType, Model } from '../../src/model/types';
import type { FieldRef, FilterDef, Page, Report, Visual } from '../../src/report/types';
import { buildVisualQuery, type VisualSpec } from '../../src/query/visualQuery';
import { loadReport } from '../../src/report/load';
import { memoryProjectFiles } from '../../src/project/files';

const col = (name: string, dataType: DataType, extra: Partial<Column> = {}): Column => ({ table: 's', name, dataType, summarizeBy: 'none', isHidden: false, ...extra });
const model: Model = {
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic', relationships: [], unsupported: [], docs: [],
  tables: [{
    name: 's', partitions: [],
    columns: [col('size', 'string', { sortByColumn: 'n' }), col('n', 'int64'), col('shop', 'string'), col('v', 'int64')],
    measures: [
      { table: 's', name: 'V', expression: 'SUM(s[v])' }, { table: 's', name: 'N', expression: 'COUNTROWS(s)' },
      { table: 's', name: 'Big', expression: 'IF(SUM(s[v]) > 5, 1)' }, { table: 's', name: 'Any', expression: '1' },
    ],
  }],
};
const c = (name: string): FieldRef => ({ kind: 'column', table: 's', name });
const m = (name: string): FieldRef => ({ kind: 'measure', table: 's', name });
const mk = (type: string, roles: Record<string, FieldRef[]>, extra: Partial<Visual> = {}): Visual => ({
  name: 'v', type, x: 0, y: 0, z: 0, width: 100, height: 100, sort: [], filters: [], objects: {}, vcObjects: {}, raw: {},
  roles: Object.fromEntries(Object.entries(roles).map(([r, fs]) => [r, fs.map((field) => ({ field, queryRef: field.name }))])), ...extra,
});
const build = (v: Visual): VisualSpec => {
  const page: Page = { name: 'p', displayName: 'p', width: 100, height: 100, visuals: [v], filters: [] };
  const report: Report = { pages: [page], filters: [], theme: { dataColors: [], background: '', foreground: '', textClasses: {}, raw: {} } };
  const s = buildVisualQuery(report, page, v, model, { slicers: new Map(), filterOverrides: new Map() });
  if (!s || 'unsupported' in s) throw new Error(s ? s.reason : 'no query');
  return s;
};
const isOne = (name: string): FilterDef => ({ name: 'f', field: m(name), condition: { op: 'cmp', cmp: '=', value: 1 } });

describe('what real projects ask of a visual', () => {
  let engine: Awaited<ReturnType<typeof createNodeEngine>>;
  let ev: SqlEvaluator;
  const rows = async (q: VisualSpec['query']) => {
    const r = await ev.evaluate(q);
    if ('unsupported' in r) throw new Error(r.reason);
    return r.rows;
  };
  beforeAll(async () => {
    engine = await createNodeEngine();
    await engine.exec('CREATE TABLE s (size VARCHAR, n BIGINT, shop VARCHAR, v BIGINT)');
    await engine.exec(`INSERT INTO s VALUES ('Small', 1, 'A', 1), ('Medium', 2, 'A', 2), ('Large', 3, 'B', 30), ('Small', 1, 'B', 10), (NULL, NULL, 'A', 9)`);
    ev = new SqlEvaluator(engine, model);
  });
  afterAll(() => engine.close());

  test('a slicer lists its values in the order of their sort column', async () => {
    for (const type of ['slicer', 'advancedSlicerVisual']) {
      expect((await rows(build(mk(type, { Values: [c('size')] })).query)).map((r) => r.g0)).toEqual([null, 'Small', 'Medium', 'Large']);
    }
  });
  test('so do an axis, a legend, small charts and a matrix', async () => {
    const axis = build(mk('lineChart', { Category: [c('size')], Y: [m('V')] }));
    expect((await rows(axis.query)).map((r) => r.g0)).toEqual([null, 'Small', 'Medium', 'Large']);
    const legend = build(mk('columnChart', { Category: [c('shop')], Series: [c('size')], Y: [m('V')] }));
    expect([...new Set((await rows(legend.query)).map((r) => r.g1))]).toEqual([null, 'Small', 'Medium', 'Large']);
    const small = build(mk('columnChart', { Category: [c('shop')], Rows: [c('size')], Y: [m('V')] }));
    expect([...new Set((await rows(small.query)).map((r) => r.g1))]).toEqual([null, 'Small', 'Medium', 'Large']);
    const matrix = build(mk('pivotTable', { Rows: [c('size')], Values: [m('V')] }));
    expect((await rows(matrix.query)).map((r) => r.g0)).toEqual([null, 'Small', 'Medium', 'Large']);
  });

  const withLegend = (filter: string) => build(mk('columnChart', { Category: [c('shop')], Series: [c('size')], Y: [m('V')] }, { filters: [isOne(filter)] }));
  test('a filter by a measure that every part of a legend chart passes leaves it as it is', async () => {
    const s = withLegend('Any');
    expect(await rows(s.query)).toHaveLength(5);
    expect((await rows(s.categoryQuery!)).map((r) => [r.g0, Number(r.V)])).toEqual([['B', 40], ['A', 12]]);
  });
  test('one that leaves parts out is refused, as the totals would be wrong', async () => {
    await expect(rows(withLegend('Big').query)).rejects.toThrow('Not supported yet: a visual filter on a measure that leaves out part of a chart with a legend');
  });

  test('a scatter chart takes a legend and a size', async () => {
    const s = build(mk('scatterChart', { Category: [c('size')], Series: [c('shop')], X: [m('V')], Y: [m('N')], Size: [m('V')] }));
    expect(Object.keys(s.roles)).toEqual(['Category', 'Series', 'X', 'Y', 'Size']);
    expect(await rows(s.query)).toHaveLength(5);
    // Its legend lists the values in their order.
    const sized = build(mk('scatterChart', { Category: [c('shop')], Series: [c('size')], X: [m('V')], Y: [m('N')] }));
    expect([...new Set((await rows(sized.query)).map((r) => r.g1))]).toEqual([null, 'Small', 'Medium', 'Large']);
  });
});

test('a filter that is listed but filters nothing does not stop its visual', async () => {
  const level = { HierarchyLevel: { Expression: { Hierarchy: { Hierarchy: 'Date Hierarchy' } }, Level: 'Year' } };
  const visual = (filter?: object) => JSON.stringify({
    name: 'v', position: { x: 0, y: 0, width: 1, height: 1 }, visual: { visualType: 'tableEx' }, filterConfig: { filters: [{ name: 'a', field: level, ...(filter ? { filter } : {}) }] },
  });
  const load = async (v: string) => (await loadReport(memoryProjectFiles({
    'R/definition/report.json': '{}', 'R/definition/pages/p/page.json': '{"name":"p"}', 'R/definition/pages/p/visuals/v/visual.json': v,
  }), 'R')).pages[0].visuals[0].filters;
  expect(await load(visual())).toEqual([]);
  expect((await load(visual({ Where: [{}] })))[0].unsupported).toBe('HierarchyLevel');
});
