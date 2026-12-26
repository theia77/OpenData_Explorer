import { afterEach, describe, expect, test } from 'vitest';
import { createNodeEngine } from '../helpers/nodeEngine';
import { createDataset, datasetModel, importCsv, type Dataset } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import { addField, addFilter, addVisual, findVisual, setAggregation, setSort, type BuilderVisualType } from '../../src/builder/report';
import { SqlEvaluator, type QueryResult } from '../../src/dax/evaluator';
import { matrixModel, type MatrixModel, type MatrixNode } from '../../src/query/matrix';
import { pivotSeries } from '../../src/query/series';
import { buildVisualQuery, type VisualSpec } from '../../src/query/visualQuery';
import type { AggFn, FieldRef, Report } from '../../src/report/types';

const engines: { close(): Promise<void> }[] = [];
afterEach(async () => { while (engines.length) await engines.pop()!.close(); });

const CSV = `region,city,product,amount,cost
North,Oslo,Tea,10,1
north,Oslo,Coffee,20,2
North,Bergen,Tea,60,3
South,Rome,Tea,5,4
South,Rome,Coffee,7,5
South,Bari,Coffee,,6
,Nowhere,Tea,3,7
`;
async function shop(): Promise<Dataset> {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'sales.csv', new TextEncoder().encode(CSV));
  return ds;
}
const col = (name: string): FieldRef => ({ kind: 'column', table: 'sales', name });
const agg = (name: string, fn: AggFn): FieldRef => ({ kind: 'aggregation', table: 'sales', name, fn });

type Edit = (r: Report, visual: string, ds: Dataset) => Report;
function specOf(ds: Dataset, type: BuilderVisualType, fields: [string, FieldRef][], edit: Edit = (r) => r) {
  const a = addVisual(ds.report, 'page1', type);
  const report = edit(fields.reduce((r, [role, f]) => addField(r, a.visual, role, f, datasetModel(ds)), a.report), a.visual, ds);
  const { page, visual } = findVisual(report, a.visual)!;
  const spec = buildVisualQuery(report, page, visual, datasetProject(ds, 'x').model, { slicers: new Map(), filterOverrides: new Map() });
  if (spec === null) throw new Error('no query');
  return spec;
}
async function run(ds: Dataset, spec: ReturnType<typeof specOf>) {
  if ('unsupported' in spec) throw new Error(spec.reason);
  const ev = new SqlEvaluator(ds.engine, datasetProject(ds, 'x').model);
  const ask = async (q: VisualSpec['query']): Promise<QueryResult> => {
    const r = await ev.evaluate(q);
    if ('unsupported' in r) throw new Error(r.reason);
    return r;
  };
  const levels: QueryResult[] = [];
  for (const l of spec.matrix?.levels ?? []) levels.push(await ask(l.query));
  return { spec, result: await ask(spec.query), levels, categories: spec.categoryQuery && await ask(spec.categoryQuery) };
}
async function matrix(ds: Dataset, fields: [string, FieldRef][], edit?: Edit): Promise<MatrixModel> {
  const r = await run(ds, specOf(ds, 'pivotTable', fields, edit));
  return matrixModel(r.spec, r.result, r.levels);
}
const names = (n: MatrixNode) => n.children.map((c) => c.value);
const child = (n: MatrixNode, v: string | null) => n.children.find((c) => (c.value === null ? v === null : String(c.value).toLowerCase() === v?.toLowerCase()))!;

describe('matrix', () => {
  const wells: [string, FieldRef][] = [['Rows', col('region')], ['Rows', col('city')], ['Columns', col('product')], ['Values', agg('amount', 'avg')]];

  test('everySubtotalOfAnAverageEqualsHandWrittenSql', async () => {
    const ds = await shop();
    const m = await matrix(ds, wells);
    const avg = async (where = 'TRUE') => (await ds.engine.query(`SELECT AVG(amount) AS v FROM sales WHERE ${where}`))[0].v;
    const at = (n: MatrixNode, product?: string) => n.cells.get(product ? m.columns.indexOf(product) : 'total')?.[0] ?? null;
    expect(m.columns).toEqual(['Coffee', 'Tea']);
    expect(at(m.root)).toBe(await avg());
    expect(at(m.root, 'Tea')).toBe(await avg("product = 'Tea'"));
    const north = child(m.root, 'North');
    expect(at(north)).toBe(await avg("lower(region) = 'north'"));
    expect(at(north)).toBe(30); // not 37.5, the average of its two cities
    expect(at(north, 'Coffee')).toBe(await avg("lower(region) = 'north' AND product = 'Coffee'"));
    expect(at(child(north, 'Oslo'))).toBe(await avg("lower(region) = 'north' AND city = 'Oslo'"));
    expect(at(child(north, 'Bergen'), 'Coffee')).toBeNull();
  });

  test('headersAreSortedWithBlankFirstAndACityWithNoAmountIsLeftOut', async () => {
    const m = await matrix(await shop(), wells);
    expect(names(m.root).map((v) => (v === null ? null : String(v).toLowerCase()))).toEqual([null, 'north', 'south']);
    expect(names(child(m.root, 'North'))).toEqual(['Bergen', 'Oslo']);
    expect(names(child(m.root, 'South'))).toEqual(['Rome']);
  });

  test('sortingByAValueOrdersEachLevelByItsOwnSubtotal', async () => {
    const m = await matrix(await shop(), [['Rows', col('region')], ['Rows', col('city')], ['Values', agg('amount', 'sum')]],
      (r, v) => setSort(r, v, { field: agg('amount', 'sum'), dir: 'desc' }));
    expect(names(m.root).map((v) => v && String(v).toLowerCase())).toEqual(['north', 'south', null]);
    expect(names(child(m.root, 'North'))).toEqual(['Bergen', 'Oslo']);
    const small = await matrix(await shop(), [['Rows', col('region')], ['Rows', col('city')], ['Values', agg('amount', 'sum')]],
      (r, v) => setSort(r, v, { field: agg('amount', 'sum'), dir: 'asc' }));
    expect(names(child(small.root, 'North'))).toEqual(['Oslo', 'Bergen']);
    const asc = await matrix(await shop(), [['Rows', col('region')], ['Rows', col('city')], ['Values', agg('amount', 'sum')]],
      (r, v) => setSort(r, v, { field: col('city'), dir: 'desc' }));
    expect(names(child(asc.root, 'North'))).toEqual(['Oslo', 'Bergen']);
  });

  test('severalValuesWithoutColumnsAndAFilterThatEveryLevelObeys', async () => {
    const m = await matrix(await shop(), [['Rows', col('region')], ['Values', agg('amount', 'sum')], ['Values', agg('cost', 'max')]],
      (r, v, ds) => addFilter(r, { visual: v }, col('product'), datasetModel(ds), { op: 'in', values: ['Tea'] }).report);
    expect(m.columns).toEqual([]);
    expect(m.root.cells.get('total')).toEqual([78, 7]);
    expect(child(m.root, 'North').cells.get('total')).toEqual([70, 3]);
  });

  test('theExportedRowsAreTheInnermostLevel', async () => {
    const { result, spec } = await run(await shop(), specOf(await shop(), 'pivotTable', wells));
    expect(result.rows).toHaveLength(6);
    expect(spec.roles.Columns[0].key).toBe('g2');
  });

  test('aMatrixWithoutValuesSaysSo', async () => {
    expect(specOf(await shop(), 'pivotTable', [['Rows', col('region')]])).toMatchObject({ unsupported: true, reason: 'matrix without values' });
  });
});

describe('line and column charts', () => {
  test('theLegendSplitsTheColumnsButNotTheLine', async () => {
    const ds = await shop();
    const r = await run(ds, specOf(ds, 'lineStackedColumnComboChart', [
      ['Category', col('region')], ['Y', agg('amount', 'sum')], ['Y2', agg('cost', 'avg')], ['Series', col('product')],
    ]));
    const p = pivotSeries(r.spec, r.result, r.categories!);
    if ('unsupported' in p) throw new Error(p.unsupported);
    expect(p.series.map((s) => s.value)).toEqual(['Coffee', 'Tea']);
    expect(p.series.map((s) => s.values)).toEqual([[20, 7, null], [70, 5, 3]]);
    expect(r.categories!.rows.map((x) => x[r.spec.roles.Y2[0].key])).toEqual([2, 5, 7]);
  });
});

describe('kpi', () => {
  test('rowsRunAlongTheTrendInOrder', async () => {
    const ds = await shop();
    const r = await run(ds, specOf(ds, 'kpi', [['TrendLine', col('cost')], ['Indicator', agg('amount', 'sum')], ['Goal', agg('amount', 'max')]],
      (x, v) => setAggregation(x, v, 'Goal', 0, 'avg', datasetModel(ds))));
    expect(r.result.rows.map((x) => x[r.spec.roles.Indicator[0].key])).toEqual([10, 20, 60, 5, 7, 3]);
  });
});
