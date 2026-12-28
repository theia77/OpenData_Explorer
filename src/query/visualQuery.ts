import { isElement, isSlicer, LEGEND_CHARTS, SMALL_MULTIPLES } from '../builder/roles';
import { sqlIdent, sqlString } from '../engine/engine';
import type { DaxExpr } from '../dax/ast';
import { compileQuery, type VisualQuery } from '../dax/compile';
import { UnsupportedError, type ColFilter, type ColKey, type Unsupported } from '../dax/context';
import { findColumn, findMeasure } from '../model/load';
import { objectProp } from '../report/load';
import type { DataType, Model } from '../model/types';
import type { Condition, FieldRef, FilterDef, Literal, Page, Projection, Report, Visual } from '../report/types';
import { drillView, type Drill } from './drill';
import { rangeCondition, relativeDays, slicerCondition, todayIso } from './slicer';

export interface InteractionState {
  /** Selection per slicer visual name; an empty array means "All". */
  slicers: Map<string, Literal[]>;
  /** Replaces a filter's condition by filter name; null clears it. */
  filterOverrides: Map<string, Condition | null>;
  highlight?: { source: string; field: FieldRef; values: Literal[] };
  /** Slicer visual name → every slicer (across pages) whose selection it shares through a sync group. */
  syncPeers?: Map<string, string[]>;
  /** Charts drilled to another axis field, by visual name. */
  drill?: Map<string, Drill>;
  /** Picked in slicers but not applied yet: the page has an Apply button. Slicers show it; nothing is filtered by it. */
  draft?: { slicers: Map<string, Literal[]>; filters: Map<string, Condition | null> };
  /** Today ('YYYY-MM-DD') for relative dates; the device's own date when absent. */
  today?: string;
}

export interface RoleItem { key: string; field: FieldRef; displayName: string }
/**
 * `categoryQuery` (charts with a legend, or split into small multiples): the categories in display order, each with its own label and its value of
 * the Y measure at category level; `query` then gives the value per category and series (see src/query/series.ts and
 * smallMultiples.ts).
 * `lineQuery` (a line and column chart with a legend, split into small multiples): the lines' values per small chart and
 * category. A legend never splits a line, and a total can't be added up from its parts (an average, a distinct count).
 */
export interface VisualSpec {
  query: VisualQuery;
  roles: Record<string, RoleItem[]>;
  categoryQuery?: VisualQuery;
  lineQuery?: VisualQuery;
  /** A matrix: the query of every subtotal level (`query` is the innermost one); see src/query/matrix.ts. */
  matrix?: { levels: MatrixLevel[] };
}
/** Grouped by the first `rows` row fields, and by the column field too when `cols`. */
export interface MatrixLevel { rows: number; cols: boolean; query: VisualQuery }

/** What a value compared by a condition is: a model column's type, or a measure's value. */
export type ValueKind = DataType | 'measure';

const fail = (reason: string): never => { throw new UnsupportedError(reason); };

/** Charts that Power BI highlights (base plus overlay); a line chart takes another visual's selection as a filter. */
const CHARTS = new Set(['clusteredBarChart', 'clusteredColumnChart']);
export type RoleUse = 'group' | 'measure' | 'auto';
const CHART_ROLES: Record<string, RoleUse> = { Category: 'group', Series: 'group', Y: 'measure' };
const SPLIT_ROLES: Record<string, RoleUse> = { ...CHART_ROLES, Rows: 'group' };
const COMBO_ROLES: Record<string, RoleUse> = { Category: 'group', Rows: 'group', Series: 'group', Y: 'measure', Y2: 'measure' };
const PIE_ROLES: Record<string, RoleUse> = { Category: 'group', Y: 'measure' };
/** The roles each visual type accepts, in grouping order; 'auto' puts columns in groups and the rest in measures. */
export const VISUAL_ROLES: Readonly<Record<string, Readonly<Record<string, RoleUse>>>> = {
  card: { Values: 'measure' },
  cardVisual: { Data: 'measure' },
  multiRowCard: { Values: 'auto' },
  slicer: { Values: 'group' },
  advancedSlicerVisual: { Values: 'group' },
  listSlicer: { Values: 'group' },
  textSlicer: { Values: 'group' },
  stackedAreaChart: SPLIT_ROLES,
  hundredPercentStackedAreaChart: SPLIT_ROLES,
  ribbonChart: CHART_ROLES,
  waterfallChart: PIE_ROLES,
  funnel: PIE_ROLES,
  aiNarratives: PIE_ROLES,
  treemap: { Group: 'group', Details: 'group', Values: 'measure' },
  // These two are drawn from several queries, each a visual of its own.
  keyDriversVisual: { Target: 'group', ExplainBy: 'group' },
  decompositionTreeVisual: { Analyze: 'measure', ExplainBy: 'group' },
  gauge: { Y: 'measure', MinValue: 'measure', MaxValue: 'measure', TargetValue: 'measure' },
  clusteredBarChart: SPLIT_ROLES,
  clusteredColumnChart: SPLIT_ROLES,
  barChart: SPLIT_ROLES,
  columnChart: SPLIT_ROLES,
  hundredPercentStackedBarChart: SPLIT_ROLES,
  hundredPercentStackedColumnChart: SPLIT_ROLES,
  lineClusteredColumnComboChart: COMBO_ROLES,
  lineStackedColumnComboChart: COMBO_ROLES,
  lineChart: SPLIT_ROLES,
  areaChart: SPLIT_ROLES,
  pieChart: PIE_ROLES,
  donutChart: PIE_ROLES,
  scatterChart: { Category: 'group', X: 'measure', Y: 'measure' },
  tableEx: { Values: 'auto' },
  pivotTable: { Rows: 'group', Columns: 'group', Values: 'measure' },
  kpi: { TrendLine: 'group', Indicator: 'measure', Goal: 'measure' },
};
/** Types that take at most one field per role. */
const SINGLE_FIELD = new Set([
  'card', 'slicer', 'advancedSlicerVisual', 'listSlicer', 'textSlicer', 'pieChart', 'donutChart', 'scatterChart', 'kpi',
  'waterfallChart', 'funnel', 'aiNarratives', 'treemap', 'gauge',
]);
/** Types sorted by their first measure, descending, by default (Power BI's default for bars, columns and pies). */
const SORT_BY_VALUE = new Set([
  'clusteredBarChart', 'clusteredColumnChart', 'barChart', 'columnChart', 'hundredPercentStackedBarChart',
  'hundredPercentStackedColumnChart', 'lineClusteredColumnComboChart', 'lineStackedColumnComboChart', 'pieChart', 'donutChart',
  'funnel', 'treemap', 'aiNarratives',
]);

const AGG_DAX: Record<string, string> = {
  sum: 'SUM', avg: 'AVERAGE', average: 'AVERAGE', median: 'MEDIAN', count: 'COUNT', min: 'MIN', max: 'MAX', distinctcount: 'DISTINCTCOUNT',
};
const NUMERIC: DataType[] = ['int64', 'double', 'decimal'];
/** BLANK as DAX compares it: 0, "", FALSE, or the zero date. */
const BLANK_AS: Record<DataType, string> = {
  int64: '0', double: '0', decimal: '0', string: "''", boolean: 'FALSE', dateTime: "TIMESTAMP '1899-12-30 00:00:00'",
};
const ISO_DATE = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}:\d{2}(?:\.\d+)?))?$/;

/** A non-BLANK literal as SQL for a value of the given kind; mismatched types are refused. */
function literalSql(v: Exclude<Literal, null>, kind: ValueKind): string {
  if (kind === 'measure' || NUMERIC.includes(kind as DataType)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return fail(`${typeof v} literal compared with a number`);
    return String(v);
  }
  if (kind === 'string') {
    if (typeof v !== 'string') return fail(`${typeof v} literal compared with text`);
    return `lower(${sqlString(v)})`;
  }
  if (kind === 'boolean') {
    if (typeof v !== 'boolean') return fail(`${typeof v} literal compared with a boolean`);
    return v ? 'TRUE' : 'FALSE';
  }
  const m = typeof v === 'string' ? ISO_DATE.exec(v) : null;
  if (!m) return fail(`literal ${String(v)} compared with a date`);
  return `TIMESTAMP ${sqlString(`${m[1]} ${m[2] ?? '00:00:00'}`)}`;
}

/** A predicate that is never NULL, with DAX semantics: `in` matches strictly; comparisons treat BLANK as 0/""/zero date. */
function predicate(c: Condition, kind: ValueKind, x: string): string {
  const value = kind === 'string' ? `lower(${x})` : x;
  switch (c.op) {
    case 'in': {
      const lits = c.values.filter((v): v is Exclude<Literal, null> => v !== null);
      if (kind === 'measure' && lits.length !== c.values.length) fail('BLANK in a filter on a measure');
      const parts: string[] = [];
      if (lits.length) parts.push(`COALESCE(${value} IN (${lits.map((v) => literalSql(v, kind)).join(', ')}), FALSE)`);
      if (lits.length !== c.values.length) parts.push(`${x} IS NULL`);
      return parts.length ? `(${parts.join(' OR ')})` : 'FALSE';
    }
    case 'cmp': {
      if (c.value === null) {
        if (c.cmp !== '=' || kind === 'measure') return fail(`comparison ${c.cmp} with BLANK`);
        return `(${x} IS NULL)`;
      }
      if (kind === 'boolean' && c.cmp !== '=') fail(`comparison ${c.cmp} on a boolean`);
      const lit = literalSql(c.value, kind);
      if (kind === 'measure') return `(${x} ${c.cmp} ${lit})`;
      return `(COALESCE(${value}, ${BLANK_AS[kind]}) ${c.cmp} ${lit})`;
    }
    case 'not':
      return `(NOT ${predicate(c.of, kind, x)})`;
    case 'and':
    case 'or':
      return `(${predicate(c.left, kind, x)} ${c.op === 'and' ? 'AND' : 'OR'} ${predicate(c.right, kind, x)})`;
    case 'topn':
      return fail('TopN filter combined with other conditions');
    case 'contains':
      if (kind !== 'string') return fail('a text search on something other than text');
      return `COALESCE(contains(${value}, lower(${sqlString(c.value)})), FALSE)`;
    case 'relative':
      return fail('relative date outside a slicer');
  }
}

/**
 * A filter condition as a SQL predicate on a value of the given kind. Columns follow Power BI: text compares
 * case-insensitively, `not` keeps BLANK rows ("is not X" includes blanks). A measure value passes only when it is not
 * BLANK (Power BI evaluates visual filters on measures over rows that have a value). Throws UnsupportedError for
 * conditions that cannot be expressed (TopN, mismatched literal types).
 */
export function conditionToSql(c: Condition, kind: ValueKind = 'measure'): (colSql: string) => string {
  predicate(c, kind, 'x'); // validate now, not when the query is compiled
  if (kind === 'measure') return (v) => `(${v} IS NOT NULL AND ${predicate(c, kind, v)})`;
  return (x) => predicate(c, kind, x);
}

const sameField = (a: FieldRef, b: FieldRef) => a.kind === b.kind
  && a.table.toLowerCase() === b.table.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase()
  && (a.kind !== 'aggregation' || (b.kind === 'aggregation' && a.fn === b.fn));

class Builder {
  readonly groupBy: ColKey[] = [];
  readonly measures: VisualQuery['measures'] = [];
  readonly filters: ColFilter[] = [];
  readonly measureFilters: VisualQuery['measureFilters'] = [];
  /** Keys of the visual's own fields, for sorting. */
  readonly fieldKeys: { field: FieldRef; key: string }[] = [];
  private used = new Set<string>();

  constructor(private model: Model) {}

  column(f: FieldRef): { key: ColKey; dataType: DataType; sortByColumn?: string } {
    const c = findColumn(this.model, f.table, f.name) ?? fail(`unknown column ${f.table}[${f.name}]`);
    return { key: { table: c.table, column: c.name }, dataType: c.dataType, sortByColumn: c.sortByColumn };
  }

  /** A DAX expression for a field used as a value: a measure, an aggregation, or a column by its summarizeBy. */
  measureExpr(f: FieldRef): DaxExpr {
    if (f.kind === 'measure') {
      const m = findMeasure(this.model, f.name, f.table) ?? fail(`unknown measure ${f.table}[${f.name}]`);
      return { k: 'bracket', name: m.name };
    }
    const c = findColumn(this.model, f.table, f.name) ?? fail(`unknown column ${f.table}[${f.name}]`);
    let fn: string | undefined;
    // DAX's COUNT takes no true/false column; COUNTA counts the same rows and does.
    if (f.kind === 'aggregation') fn = f.fn === 'count' && c.dataType === 'boolean' ? 'COUNTA' : AGG_DAX[f.fn];
    else {
      const by = c.summarizeBy.toLowerCase();
      // 'none' is the author's "don't summarize"; Power BI's default summarization of a number is SUM.
      if (by === 'none' || (by === 'default' && !NUMERIC.includes(c.dataType))) fail('column not summarized');
      fn = by === 'default' ? 'SUM' : AGG_DAX[by] ?? fail(`summarizeBy ${c.summarizeBy}`);
    }
    return { k: 'call', fn: fn!, args: [{ k: 'col', table: c.table, name: c.name }] };
  }

  /** A measure key unique ignoring case and not of the grouping form g<n>; deterministic for the same visual. */
  key(base: string): string {
    const b = /^g\d+$/i.test(base) || base === '' ? `m:${base}` : base;
    let k = b;
    for (let i = 2; this.used.has(k.toLowerCase()); i++) k = `${b} (${i})`;
    this.used.add(k.toLowerCase());
    return k;
  }

  addGroup(f: FieldRef): string {
    if (f.kind !== 'column') fail(`${f.kind} ${f.table}[${f.name}] used as a grouping`);
    this.groupBy.push(this.column(f).key);
    const key = `g${this.groupBy.length - 1}`;
    this.fieldKeys.push({ field: f, key });
    return key;
  }

  addMeasure(p: Projection): string {
    const key = this.key(p.queryRef || p.field.name);
    this.measures.push({ key, expr: this.measureExpr(p.field) });
    this.fieldKeys.push({ field: p.field, key });
    return key;
  }

  /** A filter on a column field. */
  columnFilter(f: FieldRef, c: Condition): ColFilter {
    const col = this.column(f);
    return { col: col.key, sql: conditionToSql(c, col.dataType) };
  }

  addMeasureFilter(name: string, f: FieldRef, c: Condition): void {
    const key = this.key(`filter:${name}`);
    this.measures.push({ key, expr: this.measureExpr(f), hidden: true });
    this.measureFilters.push({ key, cond: conditionToSql(c, 'measure') });
  }
}

/**
 * The TopN filter as a filter on its column: the column's values among the first n by `by` under the other column
 * filters, as Power BI's TOPN over SUMMARIZECOLUMNS (categories whose value is BLANK drop out; ties break by the
 * category ascending).
 */
function topNFilter(model: Model, b: Builder, f: FieldRef, c: Extract<Condition, { op: 'topn' }>, others: ColFilter[]): ColFilter {
  const col = b.column(f);
  const sub = compileQuery(model, {
    groupBy: [col.key],
    measures: [{ key: 'by', expr: b.measureExpr(c.by) }],
    filters: others,
    measureFilters: [],
    orderBy: [{ key: 'by', dir: c.dir === 'top' ? 'desc' : 'asc' }],
    limit: c.n,
  });
  if ('unsupported' in sub) return fail(`TopN filter: ${sub.reason}`);
  const g0 = sqlIdent('g0');
  const text = col.dataType === 'string';
  // The subquery appears twice (IN for values, EXISTS for the BLANK category); a single IN cannot match NULL, and a
  // correlated form could bind x to the subquery's own aliases. Both copies are uncorrelated (no outer references).
  return {
    col: col.key,
    sql: (x) => `(${text ? `lower(${x})` : x} IN (SELECT ${text ? `lower(${g0})` : g0} FROM (${sub.sql}) AS topn_s `
      + `WHERE ${g0} IS NOT NULL) OR (${x} IS NULL AND EXISTS (SELECT 1 FROM (${sub.sql}) AS topn_s WHERE ${g0} IS NULL)))`,
  };
}

type Sort = { key: string; dir: 'asc' | 'desc'; field: FieldRef };

/** One query per level of a matrix: each row field added to the ones before it, with and without the column field. */
function matrixQueries(
  b: Builder, visual: Visual, roles: Record<string, RoleItem[]>, sort: Sort[], check: (q: VisualQuery) => VisualQuery,
): Pick<VisualSpec, 'query' | 'matrix'> {
  const rows = roles.Rows ?? [];
  const columns = roles.Columns ?? [];
  if (!roles.Values?.length) fail('matrix without values');
  if (columns.length > 1) fail('matrix with several column fields');
  if (b.measureFilters.length) fail('visual filter on a measure in a matrix');
  if (objectProp(visual.objects, 'values', 'valuesOnRow') === true) fail('matrix with its values on rows');
  for (const g of [...rows, ...columns]) {
    const by = b.column(g.field).sortByColumn;
    if (by) fail(`field ${g.field.name}, which is sorted by column ${by}`);
  }
  const byValue = sort.find((x) => !/^g\d+$/.test(x.key));
  const order = (key: string, dir: 'asc' | 'desc') => ({ key, dir, nulls: dir === 'asc' ? 'first' as const : 'last' as const });
  const level = (depth: number, cols: boolean): VisualQuery => {
    // The innermost field of the level sets the order: headers are listed under their parent in this order.
    const last = cols ? columns[0] : rows[depth - 1];
    const own = last && sort.find((x) => x.key === last.key);
    const key = `g${cols ? depth : depth - 1}`;
    return check({
      groupBy: [...b.groupBy.slice(0, depth), ...(cols ? [b.groupBy[rows.length]] : [])],
      measures: b.measures, filters: b.filters, measureFilters: [],
      orderBy: !last ? [] : !cols && byValue ? [order(byValue.key, byValue.dir)] : [order(key, own?.dir ?? 'asc')],
    });
  };
  const hasColumns = columns.length > 0;
  const levels: MatrixLevel[] = [];
  for (let depth = 0; depth <= rows.length; depth++) {
    for (const cols of hasColumns ? [false, true] : [false]) {
      if (depth < rows.length || cols !== hasColumns) levels.push({ rows: depth, cols, query: level(depth, cols) });
    }
  }
  // The innermost level is also what "Export data" writes, so it is listed under its outer headers, in their order.
  const inner = level(rows.length, hasColumns);
  const outer = b.groupBy.slice(0, -1).map((_, i) => order(`g${i}`, sort.find((x) => x.key === `g${i}`)?.dir ?? 'asc'));
  return { query: check({ ...inner, orderBy: [...outer, ...inner.orderBy] }), matrix: { levels } };
}

function build(report: Report, page: Page, whole: Visual, model: Model, s: InteractionState, ignoreHighlight: boolean): VisualSpec | null {
  const visual = drillView(whole, s.drill);
  if (visual.type === 'textbox' || isElement(visual.type)) return null;
  const roleUses = VISUAL_ROLES[visual.type] ?? fail(`visual type ${visual.type}`);
  if (visual.unsupported) fail(visual.unsupported);
  for (const role of Object.keys(visual.roles)) if (!roleUses[role]) fail(`role ${role} of ${visual.type}`);
  const b = new Builder(model);
  const isChart = CHARTS.has(visual.type);

  // Fields, in the fixed role order so that the Category is g0.
  const roles: Record<string, RoleItem[]> = {};
  for (const [role, use] of Object.entries(roleUses)) {
    const ps = visual.roles[role];
    if (!ps) continue;
    if (SINGLE_FIELD.has(visual.type) && ps.length > 1) fail(`${visual.type} with several fields`);
    roles[role] = ps.map((p) => {
      if (p.unsupported) fail(`field ${p.unsupported}`);
      const group = use === 'group' || (use === 'auto' && p.field.kind === 'column');
      const key = group ? b.addGroup(p.field) : b.addMeasure(p);
      return { key, field: p.field, displayName: p.displayName ?? p.field.name };
    });
  }

  const legend = LEGEND_CHARTS.has(visual.type) && roles.Series !== undefined;
  if (legend) {
    if (!roles.Category) fail('legend without an X axis field');
    if ((roles.Y ?? []).length !== 1) fail('legend with several Y values');
    const by = b.column(roles.Series[0].field).sortByColumn;
    if (by) fail(`legend field ${roles.Series[0].field.name}, which is sorted by column ${by}`);
  }

  const split = SMALL_MULTIPLES.has(visual.type) && roles.Rows !== undefined;
  if (split) {
    if (!roles.Category) fail('small multiples without an X axis field');
    if (!roles.Y?.length) fail('small multiples without a value');
    if (roles.Rows.length > 1) fail('small multiples by several fields');
    const f = roles.Rows[0].field;
    if ([...roles.Category, ...(roles.Series ?? [])].some((x) => sameField(x.field, f))) fail(`small multiples by ${f.name}, which the chart already shows`);
    const by = b.column(f).sortByColumn;
    if (by) fail(`small multiples by ${f.name}, which is sorted by column ${by}`);
  }

  // Report, page and visual filters.
  const levels: [FilterDef[], boolean][] = [[report.filters, false], [page.filters, false], [visual.filters, true]];
  let topN: { field: FieldRef; cond: Extract<Condition, { op: 'topn' }> } | undefined;
  for (const [defs, visualLevel] of levels) {
    for (const f of defs) {
      if (f.unsupported) fail(`filter ${f.name}: ${f.unsupported}`);
      const cond = s.filterOverrides.has(f.name) ? s.filterOverrides.get(f.name)! : f.condition;
      if (cond === null) continue;
      if (cond.op === 'topn') {
        if (topN) fail('several TopN filters');
        if (f.field.kind !== 'column') fail(`TopN filter on a ${f.field.kind}`);
        topN = { field: f.field, cond };
      } else if (f.field.kind === 'column') {
        b.filters.push(b.columnFilter(f.field, cond));
      } else {
        if (!visualLevel) fail(`filter ${f.name} on a ${f.field.kind} outside a visual`);
        b.addMeasureFilter(f.name, f.field, cond);
      }
    }
  }

  // Edited interactions (e.g. NoFilter) that target this visual from an active slicer or the highlight source.
  const typeOf = (f: FieldRef | undefined) => f && findColumn(model, f.table, f.name)?.dataType;
  const picked = (v: Visual) => slicerCondition(v, typeOf(v.roles.Values?.[0]?.field), s);
  const active = (src: string) => s.highlight?.source === src
    || page.visuals.some((v) => v.name === src && isSlicer(v.type) && picked(v) !== null);
  if (page.visualInteractions?.some((i) => i.target === visual.name && i.source !== visual.name && active(i.source))) {
    fail('visual interactions');
  }

  // Selections of the other slicers on the page.
  for (const other of page.visuals) {
    if (!isSlicer(other.type) || other.name === visual.name) continue;
    const sel = picked(other);
    if (sel === null) continue;
    const ps = other.roles.Values ?? [];
    if (ps.length !== 1 || ps[0].unsupported || ps[0].field.kind !== 'column') fail(`selection in slicer ${other.name}`);
    b.filters.push(b.columnFilter(ps[0].field, sel.op === 'relative' ? rangeCondition(relativeDays(sel, s.today ?? todayIso()))! : sel));
  }

  // Cross-highlight: a filter for slicers and other non-chart visuals (not the source itself); charts get it unless
  // they ask for the base series.
  const h = s.highlight;
  let highlightFilter: ColFilter | undefined;
  if (h && page.visuals.some((v) => v.name === h.source)) {
    const applies = isChart ? !ignoreHighlight : visual.name !== h.source;
    if (applies) {
      if (h.field.kind !== 'column') fail(`highlight on a ${h.field.kind}`);
      highlightFilter = b.columnFilter(h.field, { op: 'in', values: h.values });
    }
  }

  // TopN, under the other column filters (a chart's highlight does not change which categories it shows).
  if (topN) {
    const others = [...b.filters, ...(highlightFilter && !isChart ? [highlightFilter] : [])];
    b.filters.push(topNFilter(model, b, topN.field, topN.cond, others));
  }
  if (highlightFilter) b.filters.push(highlightFilter);

  // Sort: the visual's, else the default; BLANK first ascending and last descending, as in Power BI.
  let sort: Sort[] = visual.sort.map((x) => {
    const hit = b.fieldKeys.find((k) => sameField(k.field, x.field)) ?? fail(`sort by ${x.field.name}, which is not in the visual`);
    return { key: hit.key, dir: x.dir, field: x.field };
  });
  if (sort.length === 0) {
    const firstGroup = b.fieldKeys.find((k) => /^g\d+$/.test(k.key));
    const firstMeasure = b.fieldKeys.find((k) => !/^g\d+$/.test(k.key));
    if (SORT_BY_VALUE.has(visual.type)) {
      const d = firstMeasure ?? firstGroup;
      if (d) sort = [{ ...d, dir: firstMeasure ? 'desc' : 'asc' }];
    } else if (firstGroup) {
      sort = [{ ...firstGroup, dir: 'asc' }];
    }
  }
  for (const x of sort) {
    if (x.field.kind !== 'column') continue;
    const by = b.column(x.field).sortByColumn;
    if (by) fail(`sort by ${x.field.name}, which is sorted by column ${by}`);
  }

  const orderBy = sort.map((x) => ({ key: x.key, dir: x.dir, nulls: x.dir === 'asc' ? 'first' as const : 'last' as const }));
  const check = (q: VisualQuery) => {
    const compiled = compileQuery(model, q);
    if ('unsupported' in compiled) throw new UnsupportedError(compiled.reason);
    return q;
  };
  if (legend || split) {
    // The categories, sorted as asked, come from the measure at category level (Power BI sorts a legend chart by the
    // category's total); the values per category and series are listed by series, then category.
    if (b.measureFilters.length) fail(`visual filter on a measure in ${split ? 'small multiples' : 'a chart with a legend'}`);
    if (legend && sort.some((x) => x.key === roles.Series[0].key)) fail('sort by the legend field');
    if (split && sort.some((x) => x.key === roles.Rows[0].key)) fail('sort by the small multiples field');
    // The line of a combo chart is not split by the legend, so its values come from the category level too.
    const shown = new Set([...roles.Y, ...(roles.Y2 ?? [])].map((x) => x.key));
    const categoryQuery = check({ groupBy: [b.groupBy[0]], measures: b.measures.filter((m) => shown.has(m.key)), filters: b.filters, measureFilters: [], orderBy });
    const query = check({
      groupBy: b.groupBy, measures: b.measures, filters: b.filters, measureFilters: [],
      orderBy: [...(split ? roles.Rows : []), ...(roles.Series ?? []), ...roles.Category].map((x) => ({ key: x.key, dir: 'asc' as const, nulls: 'first' as const })),
    });
    const lines = split && legend ? roles.Y2 : undefined;
    const lineQuery = lines && check({
      groupBy: b.groupBy.slice(0, 2), // the category and the field it is split by: a line and column chart groups by them first
      measures: b.measures.filter((m) => lines.some((x) => x.key === m.key)), filters: b.filters, measureFilters: [], orderBy: [],
    });
    // "Export data" writes the fields in this order: the one the chart is split by comes first, as its rows do.
    return { query, roles: split ? { Rows: roles.Rows, ...roles } : roles, categoryQuery, ...(lineQuery ? { lineQuery } : {}) };
  }
  if (visual.type === 'pivotTable') return { ...matrixQueries(b, visual, roles, sort, check), roles };
  const query = check({
    groupBy: b.groupBy,
    measures: b.measures,
    filters: b.filters,
    measureFilters: b.measureFilters,
    orderBy,
    ...(visual.type === 'tableEx' || visual.type === 'aiNarratives' ? { totals: true } : {}),
  });
  return { query, roles };
}

/**
 * The query for a visual under the interaction state, or Unsupported for the whole visual when any part of it
 * (type, field, filter, measure, sort) cannot be computed exactly; null for visuals without data (textbox).
 */
export function buildVisualQuery(
  report: Report, page: Page, visual: Visual, model: Model, s: InteractionState, opts?: { ignoreHighlight?: boolean },
): VisualSpec | Unsupported | null {
  try {
    return build(report, page, visual, model, s, opts?.ignoreHighlight ?? false);
  } catch (err) {
    if (err instanceof UnsupportedError) return { unsupported: true, reason: err.reason };
    throw err;
  }
}
