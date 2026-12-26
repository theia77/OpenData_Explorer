import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { promises as fs } from 'node:fs';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { createNodeEngine } from '../helpers/nodeEngine';
import { loadModel } from '../../src/model/load';
import { loadReport } from '../../src/report/load';
import { decodeForDuckDb, planPartition } from '../../src/m/toSql';
import { materializeCalculated } from '../../src/dax/calculated';
import { SqlEvaluator } from '../../src/dax/evaluator';
import type { Unsupported } from '../../src/dax/context';
import type { Model } from '../../src/model/types';
import type { Condition, FieldRef, FilterDef, Page, Projection, Report, Visual } from '../../src/report/types';
import {
  buildVisualQuery, conditionToSql, type InteractionState, type VisualSpec,
} from '../../src/query/visualQuery';

const files = await fixtureFiles('tests/fixtures/parcel');
const parcelModel = await loadModel(files, 'Parcel_Delay_Report.SemanticModel');
const parcelReport = await loadReport(files, 'Parcel_Delay_Report.Report');
const PARCELS = 'parcels';

const noState = (): InteractionState => ({ slicers: new Map(), filterOverrides: new Map() });
const pageOf = (r: Report, name: string) => r.pages.find((p) => p.name === name)!;
const visualOf = (p: Page, name: string) => p.visuals.find((v) => v.name === name)!;
const spec = (x: VisualSpec | Unsupported | null): VisualSpec => {
  if (x === null || 'unsupported' in x) throw new Error(`expected a spec, got ${JSON.stringify(x)}`);
  return x;
};
const reason = (x: VisualSpec | Unsupported | null): string | undefined => (x && 'unsupported' in x ? x.reason : undefined);
const sqlOf = (s: VisualSpec) => s.query.filters.map((f) => f.sql('c')).join(' AND ');

describe('buildVisualQuery on the reference report', () => {
  const overview = pageOf(parcelReport, 'overview');
  const build = (p: Page, v: string, s = noState(), m: Model = parcelModel) =>
    buildVisualQuery(parcelReport, p, visualOf(p, v), m, s);

  test('cardQuery', () => {
    const s = spec(build(overview, 'overview_kpi_operated'));
    expect(s.query.groupBy).toEqual([]);
    expect(s.query.measures).toEqual([
      { key: `${PARCELS}.Total Delivered Parcels`, expr: { k: 'bracket', name: 'Total Delivered Parcels' } },
    ]);
    expect(s.query.filters).toEqual([]);
    expect(s.roles).toEqual({
      Values: [{
        key: `${PARCELS}.Total Delivered Parcels`,
        field: { kind: 'measure', table: PARCELS, name: 'Total Delivered Parcels' },
        displayName: 'Operated parcels',
      }],
    });
  });

  test('depotsRate', () => {
    const s = spec(build(pageOf(parcelReport, 'carriers_depots'), 'cd_depots_rate'));
    expect(s.query.groupBy).toEqual([{ table: PARCELS, column: 'ORIGIN_DEPOT' }]);
    expect(s.query.measures.map((m) => [m.key, m.expr, m.hidden ?? false])).toEqual([
      [`${PARCELS}.Delay Rate`, { k: 'bracket', name: 'Delay Rate' }, false],
      ['filter:aaMinParcels', { k: 'bracket', name: 'Total Parcels' }, true],
      ['filter:aaRankRate', { k: 'bracket', name: 'Depot Rank' }, true],
    ]);
    expect(s.query.measureFilters.map((f) => [f.key, f.cond('v')])).toEqual([
      ['filter:aaMinParcels', '(v IS NOT NULL AND (v >= 500))'],
      ['filter:aaRankRate', '(v IS NOT NULL AND (v <= 8))'],
    ]);
    expect(s.query.orderBy).toEqual([{ key: `${PARCELS}.Delay Rate`, dir: 'desc', nulls: 'last' }]);
    expect(s.query.totals).toBeUndefined();
    expect(s.roles.Category[0].key).toBe('g0');
  });

  test('slicerSelectionAppliesToPage', () => {
    const st = noState();
    st.slicers.set('overview_slicer_carrier', ['Beacon Couriers']);
    const card = spec(build(overview, 'overview_kpi_operated', st));
    expect(card.query.filters.map((f) => f.col)).toEqual([{ table: PARCELS, column: 'CARRIER_NAME' }]);
    expect(sqlOf(card)).toBe("(COALESCE(lower(c) IN (lower('Beacon Couriers')), FALSE))");
    const own = spec(build(overview, 'overview_slicer_carrier', st));
    expect(own.query.filters).toEqual([]);
    expect(own.query.measures).toEqual([]);
    expect(own.query.groupBy).toEqual([{ table: PARCELS, column: 'CARRIER_NAME' }]);
    // The other slicers of the page do see it.
    const day = spec(build(overview, 'overview_slicer_day', st));
    expect(day.query.filters.map((f) => f.col.column)).toEqual(['CARRIER_NAME']);
    // Slicers of other pages do not apply.
    const other = spec(build(pageOf(parcelReport, 'carriers_depots'), 'cd_carrier_table', st));
    expect(other.query.filters).toEqual([]);
  });

  test('anyUnsupportedMeasureFailsWholeVisual', () => {
    const m: Model = structuredClone(parcelModel);
    m.tables.find((t) => t.name === PARCELS)!.measures.push({ table: PARCELS, name: 'Path Check', expression: 'IF(PATHCONTAINS("a|b", "a"), 1, 0)' });
    const page = pageOf(parcelReport, 'carriers_depots');
    const v = structuredClone(visualOf(page, 'cd_depots_rate'));
    v.roles.Y.push({ field: { kind: 'measure', table: PARCELS, name: 'Path Check' }, queryRef: `${PARCELS}.Path Check` });
    expect(reason(buildVisualQuery(parcelReport, page, v, m, noState()))).toMatch(/PATHCONTAINS/);
  });

  test('unknownVisualTypeUnsupported', () => {
    const v = { ...visualOf(overview, 'overview_kpi_operated'), type: 'azureMap' };
    expect(reason(buildVisualQuery(parcelReport, overview, v, parcelModel, noState()))).toBe('visual type azureMap');
  });

  test('textboxHasNoQuery', () => {
    expect(build(overview, 'overview_header')).toBeNull();
  });
});

describe('every reference visual runs on the sample data', () => {
  let engine: Awaited<ReturnType<typeof createNodeEngine>>;
  beforeAll(async () => {
    engine = await createNodeEngine();
    for (const t of parcelModel.tables) {
      const plan = planPartition(t);
      if (!plan.ok) continue;
      const paths = new Map<string, string>();
      for (const n of plan.needs) {
        const raw = new Uint8Array(await fs.readFile('tests/fixtures/parcel_sample.csv'));
        await engine.registerFile(n.fileName, decodeForDuckDb(raw, n.encoding));
        paths.set(n.originalPath, n.fileName);
      }
      for (const s of plan.sql(paths)) await engine.exec(s);
    }
    await materializeCalculated(engine, parcelModel);
  });
  afterAll(async () => engine.close());

  test('fixtureVisualsRun', async () => {
    const ev = new SqlEvaluator(engine, parcelModel);
    const st = noState();
    st.slicers.set('overview_slicer_carrier', ['beacon couriers']);
    let ran = 0;
    const results = new Map<string, Record<string, unknown>[]>();
    for (const page of parcelReport.pages) {
      for (const v of page.visuals) {
        const s = buildVisualQuery(parcelReport, page, v, parcelModel, st);
        if (s === null) continue;
        const r = await ev.evaluate(spec(s).query);
        if ('unsupported' in r) throw new Error(`${v.name}: ${r.reason}`);
        results.set(v.name, r.rows);
        ran++;
      }
    }
    expect(ran).toBe(27);

    // The card under the Beacon selection equals a direct count (the slicer matches case-insensitively).
    const [{ n }] = await engine.query(`SELECT COUNT(*) AS n FROM "${PARCELS}"
      WHERE lower("CARRIER_NAME") = 'beacon couriers' AND "CANCELLED" = 0 AND "RETURNED" = 0`);
    expect(n).toBeGreaterThan(0);
    expect(results.get('overview_kpi_operated')).toEqual([{ [`${PARCELS}.Total Delivered Parcels`]: n }]);

    // cd_depots_rate: at most 8 depots, each with a Delay Rate, sorted descending.
    const rate = results.get('cd_depots_rate')!;
    const values = rate.map((row) => row[`${PARCELS}.Delay Rate`]);
    expect(rate.length).toBeLessThanOrEqual(8);
    expect(values.every((x) => typeof x === 'number')).toBe(true);
    expect(values).toEqual([...values].sort((a, b) => (b as number) - (a as number)));
  });
});

// A small model for the semantics of filters, sorting and keys.
const T = 't';
const col = (name: string, dataType: 'string' | 'int64' | 'dateTime', summarizeBy = 'none') => ({
  table: T, name, dataType, summarizeBy, isHidden: false,
});
const model: Model = {
  culture: 'en-US',
  sourceQueryCulture: 'en-US',
  valueFilterBehavior: 'independent',
  tables: [{
    name: T,
    columns: [col('name', 'string'), col('cat', 'string'), col('v', 'int64', 'sum'), col('w', 'int64'), col('d', 'dateTime')],
    measures: [
      { table: T, name: 'N', expression: 'COUNTROWS(t)' },
      { table: T, name: 'S', expression: 'SUM(t[v])' },
    ],
    partitions: [],
  }],
  relationships: [],
  unsupported: [],
  docs: [],
};
const colRef = (name: string): FieldRef => ({ kind: 'column', table: T, name });
const measureRef = (name: string): FieldRef => ({ kind: 'measure', table: T, name });
const proj = (field: FieldRef, queryRef = `${T}.${field.name}`): Projection => ({ field, queryRef });
const mkVisual = (name: string, type: string, roles: Record<string, Projection[]>, extra: Partial<Visual> = {}): Visual => ({
  name, type, x: 0, y: 0, z: 0, width: 100, height: 100, roles, sort: [], filters: [], objects: {}, vcObjects: {}, raw: {}, ...extra,
});
const filter = (name: string, field: FieldRef, condition: Condition | null): FilterDef => ({ name, field, condition });

describe('buildVisualQuery semantics', () => {
  let engine: Awaited<ReturnType<typeof createNodeEngine>>;
  let ev: SqlEvaluator;
  beforeAll(async () => {
    engine = await createNodeEngine();
    await engine.exec('CREATE TABLE t (name VARCHAR, cat VARCHAR, v BIGINT, w BIGINT, d TIMESTAMP)');
    await engine.exec(`INSERT INTO t VALUES
      ('Delta', 'A', 1, 10, '2015-12-01'), ('DELTA', 'A', 2, NULL, '2015-12-02'), ('Echo', 'B', 3, 3, '2015-12-03'),
      (NULL, 'B', 4, 4, '2015-12-04'), ('Fox', 'C', 5, 7, '2015-12-05'), ('Golf', 'C', 5, 8, NULL)`);
    ev = new SqlEvaluator(engine, model);
  });
  afterAll(async () => engine.close());

  const page = (visuals: Visual[], filters: FilterDef[] = []): Page => ({
    name: 'p', displayName: 'p', width: 100, height: 100, visuals, filters,
  });
  const report = (p: Page, filters: FilterDef[] = []): Report => ({
    pages: [p], filters, theme: { dataColors: [], background: '', foreground: '', textClasses: {}, raw: {} },
  });
  const buildOne = (v: Visual, s = noState(), opts?: { ignoreHighlight?: boolean }, extra: Visual[] = []) => {
    const p = page([v, ...extra]);
    return buildVisualQuery(report(p), p, v, model, s, opts);
  };
  const rows = async (x: VisualSpec | Unsupported | null) => {
    const r = await ev.evaluate(spec(x).query);
    if ('unsupported' in r) throw new Error(r.reason);
    return r;
  };
  const cardN = (filters: FilterDef[]) => mkVisual('card', 'card', { Values: [proj(measureRef('N'))] }, { filters });
  const countWith = async (c: Condition, field = colRef('name')) => {
    const r = await rows(buildOne(cardN([filter('f', field, c)])));
    return r.rows[0]?.['t.N'] ?? null;
  };

  test('textConditionsCaseInsensitive', async () => {
    expect(await countWith({ op: 'in', values: ['delta'] })).toBe(2);
    expect(await countWith({ op: 'cmp', cmp: '=', value: 'DELTA' })).toBe(2);
  });

  test('notKeepsBlanks', async () => {
    // Power BI: "is not Delta" keeps the (Blank) row; "is not (Blank)" removes it.
    expect(await countWith({ op: 'not', of: { op: 'in', values: ['Delta'] } })).toBe(4);
    expect(await countWith({ op: 'not', of: { op: 'in', values: [null] } })).toBe(5);
    expect(await countWith({ op: 'in', values: [null, 'echo'] })).toBe(2);
  });

  test('comparisonsTreatBlankAsZero', async () => {
    // DAX: BLANK < 5 is TRUE, so the row with w = BLANK passes.
    expect(await countWith({ op: 'cmp', cmp: '<', value: 5 }, colRef('w'))).toBe(3);
    expect(await countWith({ op: 'cmp', cmp: '>=', value: '2015-12-04T00:00:00' }, colRef('d'))).toBe(2);
  });

  test('literalTypeMismatchUnsupported', () => {
    expect(reason(buildOne(cardN([filter('f', colRef('v'), { op: 'in', values: ['abc'] })]))))
      .toBe('string literal compared with a number');
    expect(reason(buildOne(cardN([filter('f', colRef('name'), { op: 'cmp', cmp: '>', value: 3 })]))))
      .toBe('number literal compared with text');
    expect(() => conditionToSql({ op: 'in', values: ['x'] }, 'int64')).toThrow('string literal compared with a number');
  });

  test('unsupportedFilterFailsVisual', () => {
    const f: FilterDef = { ...filter('bad', colRef('name'), null), unsupported: 'Contains' };
    expect(reason(buildOne(cardN([f])))).toBe('filter bad: Contains');
    const p = page([cardN([])], [f]);
    expect(reason(buildVisualQuery(report(p), p, p.visuals[0], model, noState()))).toBe('filter bad: Contains');
  });

  test('filterOverridesReplaceConditions', async () => {
    const v = cardN([filter('f', colRef('name'), { op: 'in', values: ['Echo'] })]);
    const st = noState();
    expect((await rows(buildOne(v, st))).rows).toEqual([{ 't.N': 1 }]);
    st.filterOverrides.set('f', null);
    expect((await rows(buildOne(v, st))).rows).toEqual([{ 't.N': 6 }]);
    st.filterOverrides.set('f', { op: 'in', values: ['Fox', 'Golf'] });
    expect((await rows(buildOne(v, st))).rows).toEqual([{ 't.N': 2 }]);
  });

  const bar = (filters: FilterDef[], extra: Partial<Visual> = {}) =>
    mkVisual('bar', 'clusteredBarChart', { Category: [proj(colRef('cat'))], Y: [proj(measureRef('S'))] }, { filters, ...extra });
  const topN = (n: number, dir: 'top' | 'bottom' = 'top') =>
    filter('top', colRef('cat'), { op: 'topn', n, by: measureRef('S'), dir });

  test('topNFilterKeepsCategories', async () => {
    // S by cat: A 3, B 7, C 10.
    expect((await rows(buildOne(bar([topN(2)])))).rows).toEqual([{ g0: 'C', 't.S': 10 }, { g0: 'B', 't.S': 7 }]);
    expect((await rows(buildOne(bar([topN(1, 'bottom')])))).rows).toEqual([{ g0: 'A', 't.S': 3 }]);
    // Under the other filters, A and B tie at 3; the tie breaks by category ascending.
    const sel = filter('sel', colRef('name'), { op: 'in', values: ['Delta', 'Echo'] });
    expect((await rows(buildOne(bar([sel, topN(1)])))).rows).toEqual([{ g0: 'A', 't.S': 3 }]);
  });

  test('topNIsNotARowLimit', async () => {
    const table = mkVisual('tbl', 'tableEx', { Values: [proj(colRef('cat')), proj(measureRef('S'))] }, { filters: [topN(2)] });
    const s = spec(buildOne(table));
    expect(s.query.limit).toBeUndefined();
    const r = await rows(s);
    expect(r.rows).toEqual([{ g0: 'B', 't.S': 7 }, { g0: 'C', 't.S': 10 }]);
    expect(r.totals).toEqual({ 't.S': 17 });
  });

  test('sortPutsBlankFirstAscendingLastDescending', async () => {
    const tbl = (dir: 'asc' | 'desc') => mkVisual('tbl', 'tableEx', { Values: [proj(colRef('name')), proj(measureRef('N'))] }, {
      sort: [{ field: colRef('name'), dir }],
    });
    expect((await rows(buildOne(tbl('asc')))).rows.map((r) => r.g0)).toEqual([null, 'DELTA', 'Echo', 'Fox', 'Golf']);
    expect((await rows(buildOne(tbl('desc')))).rows.map((r) => r.g0)).toEqual(['Golf', 'Fox', 'Echo', 'DELTA', null]);
    // Defaults: bars by the first measure descending, slicers and lines by the category ascending.
    expect(spec(buildOne(bar([]))).query.orderBy).toEqual([{ key: 't.S', dir: 'desc', nulls: 'last' }]);
    const slicer = mkVisual('sl', 'slicer', { Values: [proj(colRef('name'))] });
    expect(spec(buildOne(slicer)).query.orderBy).toEqual([{ key: 'g0', dir: 'asc', nulls: 'first' }]);
    const line = { ...bar([]), type: 'lineChart' };
    expect(spec(buildOne(line)).query.orderBy).toEqual([{ key: 'g0', dir: 'asc', nulls: 'first' }]);
    // A sort field outside the visual cannot be honoured.
    expect(reason(buildOne(bar([], { sort: [{ field: measureRef('N'), dir: 'asc' }] })))).toBe('sort by N, which is not in the visual');
  });

  test('median is the middle value', async () => {
    const q = mkVisual('c', 'card', { Values: [proj({ kind: 'aggregation', table: T, name: 'v', fn: 'median' }, 'q')] });
    expect((await rows(buildOne(q))).rows).toEqual([{ q: 3.5 }]); // v is 1,2,3,4,5,5
  });

  test('implicitMeasures', async () => {
    const card = (field: FieldRef) => mkVisual('c', 'card', { Values: [proj(field, 'q')] });
    expect((await rows(buildOne(card({ kind: 'aggregation', table: T, name: 'v', fn: 'max' })))).rows).toEqual([{ q: 5 }]);
    expect((await rows(buildOne(card(colRef('v'))))).rows).toEqual([{ q: 20 }]); // summarizeBy sum
    // 'none' is the author's "don't summarize"; only 'default' on a number sums.
    expect(reason(buildOne(card(colRef('w'))))).toBe('column not summarized');
    const m2: Model = structuredClone(model);
    m2.tables[0].columns.find((c) => c.name === 'w')!.summarizeBy = 'default';
    const p = page([card(colRef('w'))]);
    const r = await new SqlEvaluator(engine, m2).evaluate(spec(buildVisualQuery(report(p), p, p.visuals[0], m2, noState())).query);
    expect(r).toEqual({ rows: [{ q: 32 }] });
    expect(spec(buildOne(card({ kind: 'aggregation', table: T, name: 'name', fn: 'distinctcount' }))).query.measures[0].expr)
      .toEqual({ k: 'call', fn: 'DISTINCTCOUNT', args: [{ k: 'col', table: T, name: 'name' }] });
    expect(reason(buildOne(card(colRef('name'))))).toBe('column not summarized');
  });

  test('measureKeysDisambiguated', () => {
    const v = mkVisual('tbl', 'tableEx', {
      Values: [proj(colRef('cat')), proj(measureRef('N'), 'X.m'), proj(measureRef('S'), 'x.M'), proj(measureRef('S'), 'g0')],
    });
    const s = spec(buildOne(v));
    expect(s.roles.Values.map((r) => r.key)).toEqual(['g0', 'X.m', 'x.M (2)', 'm:g0']);
    expect(s.query.totals).toBe(true);
  });

  test('unsupportedProjectionFailsVisual', () => {
    const v = mkVisual('c', 'card', { Values: [{ ...proj(measureRef('N')), unsupported: 'Aggregation.Function=9' }] });
    expect(reason(buildOne(v))).toBe('field Aggregation.Function=9');
    expect(reason(buildOne({ ...cardN([]), unsupported: 'sort field x' }))).toBe('sort field x');
    expect(reason(buildOne(mkVisual('c', 'card', { Tooltips: [proj(measureRef('N'))] })))).toBe('role Tooltips of card');
  });

  test('editedVisualInteractionsUnsupported', () => {
    const slicer = mkVisual('sl', 'slicer', { Values: [proj(colRef('name'))] });
    const card = cardN([]);
    const p: Page = { ...page([slicer, card, bar([])]), visualInteractions: [{ source: 'sl', target: 'card', type: 'NoFilter' }] };
    const st = noState();
    const run = (v: Visual) => buildVisualQuery(report(p), p, v, model, st);
    expect(reason(run(card))).toBeUndefined(); // no selection: the interaction changes nothing
    st.slicers.set('sl', ['Echo']);
    expect(reason(run(card))).toBe('visual interactions');
    expect(reason(run(bar([])))).toBeUndefined(); // not a target
    st.slicers.clear();
    st.highlight = { source: 'sl', field: colRef('name'), values: ['Echo'] };
    expect(reason(run(card))).toBe('visual interactions');
  });

  test('highlight', () => {
    const st = noState();
    st.highlight = { source: 'bar', field: colRef('cat'), values: ['A'] };
    const card = cardN([]);
    const table = mkVisual('tbl', 'tableEx', { Values: [proj(colRef('cat')), proj(measureRef('S'))] });
    const other = mkVisual('bar2', 'lineChart', { Category: [proj(colRef('name'))], Y: [proj(measureRef('N'))] });
    const build = (v: Visual, ignoreHighlight?: boolean) => {
      const p = page([bar([]), card, table, other]);
      return spec(buildVisualQuery(report(p), p, v, model, st, { ignoreHighlight }));
    };
    const highlighted = "(COALESCE(lower(c) IN (lower('A')), FALSE))";
    expect(sqlOf(build(card))).toBe(highlighted);
    expect(sqlOf(build(table))).toBe(highlighted);
    expect(sqlOf(build(other))).toBe(highlighted);
    expect(sqlOf(build(other, true))).toBe(highlighted); // a line chart takes the highlight as a filter
    expect(sqlOf(build(bar([])))).toBe(highlighted); // the source's highlighted series
    expect(build(bar([]), true).query.filters).toEqual([]);
    // A table that is the source keeps all its rows.
    st.highlight = { source: 'tbl', field: colRef('cat'), values: ['A'] };
    expect(build(table).query.filters).toEqual([]);
    expect(sqlOf(build(card))).toBe(highlighted);
    // A line chart that is the source keeps all its points.
    st.highlight = { source: 'bar2', field: colRef('name'), values: ['Echo'] };
    expect(build(other).query.filters).toEqual([]);
  });
});
