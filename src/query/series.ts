import type { QueryResult } from '../dax/evaluator';
import type { Literal } from '../report/types';
import type { VisualSpec } from './visualQuery';

/** The most legend values (series) a chart draws; more shows a placeholder. */
export const MAX_SERIES = 20;

/** A legend chart's values as a grid: one series per legend value, one value per category (null where BLANK). */
export interface SeriesPivot {
  /** In display order, each with the label its category-level row carries (BLANK is null). */
  categories: Literal[];
  /** In legend order (ascending, BLANK first), each labelled by its first row in that order. */
  series: { value: Literal; values: Literal[] }[];
}

/** Text groups ignore case, as the queries group them; the JSON form keeps null, numbers and text apart. */
export const groupKey = (v: Literal) => JSON.stringify(typeof v === 'string' ? v.toLowerCase() : v);
const cellKey = (c: Literal, s: Literal) => `${groupKey(c)}\u0000${groupKey(s)}`;

function keysOf(spec: VisualSpec) {
  const cat = spec.roles.Category?.[0]?.key;
  const ser = spec.roles.Series?.[0]?.key;
  const y = spec.roles.Y?.[0]?.key;
  if (cat === undefined || ser === undefined || y === undefined) throw new Error('not a legend chart spec');
  return { cat, ser, y, line: (spec.roles.Y2?.length ?? 0) > 0 };
}

/**
 * Lays out a legend chart's rows (`result`, from spec.query) on its categories (`categories`, from
 * spec.categoryQuery). Every row lands in exactly one cell; a category present in one result but not the other, or
 * more than MAX_SERIES series, makes the chart unsupported rather than drop or misplace a value.
 */
export function pivotSeries(spec: VisualSpec, result: QueryResult, categories: QueryResult): SeriesPivot | { unsupported: string } {
  const { cat, ser, y, line } = keysOf(spec);
  const cats = categories.rows.map((r) => r[cat] ?? null);
  const catIndex = new Map(cats.map((c, i) => [groupKey(c), i]));
  const seen = new Set<string>();
  const series: SeriesPivot['series'] = [];
  const seriesIndex = new Map<string, number>();
  for (const r of result.rows) {
    const c = r[cat] ?? null;
    const s = r[ser] ?? null;
    const ci = catIndex.get(groupKey(c));
    if (ci === undefined) return { unsupported: 'the categories of the legend values differ from the categories of the totals' };
    seen.add(groupKey(c));
    // A row can be there for the line's value alone; it makes no column. (A small chart's rows are already only the series
    // the whole chart has, and all of them, so that each keeps its colour.)
    if (line && !spec.roles.Rows && (r[y] ?? null) === null) continue;
    let si = seriesIndex.get(groupKey(s));
    if (si === undefined) {
      si = series.length;
      seriesIndex.set(groupKey(s), si);
      series.push({ value: s, values: cats.map(() => null) });
    }
    if (series[si].values[ci] !== null) return { unsupported: 'two values for one category and legend value' };
    series[si].values[ci] = r[y] ?? null;
  }
  if (series.length > MAX_SERIES) return { unsupported: `more than ${MAX_SERIES} legend values (${series.length})` };
  if (seen.size !== cats.length) return { unsupported: 'the categories of the totals differ from the categories of the legend values' };
  return { categories: cats, series };
}

/** Another result of the same shape (a highlighted query) laid out on the pivot's cells: one array per series. */
export function pivotLookup(spec: VisualSpec, pivot: SeriesPivot, result: QueryResult): Literal[][] {
  const { cat, ser, y } = keysOf(spec);
  const cells = new Map(result.rows.map((r) => [cellKey(r[cat] ?? null, r[ser] ?? null), r[y] ?? null]));
  return pivot.series.map((s) => pivot.categories.map((c) => cells.get(cellKey(c, s.value)) ?? null));
}
