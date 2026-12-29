import type { QueryResult } from '../dax/evaluator';
import { SMALL_MULTIPLES } from '../builder/roles';
import type { Row } from '../engine/engine';
import type { Literal, Visual } from '../report/types';
import { groupKey } from './series';
import type { VisualSpec } from './visualQuery';

/** The most small charts one visual draws. */
export const MAX_PANELS = 12;

/** The chart is split into one small chart per value of a field. */
export const isSplit = (v: Visual): boolean => SMALL_MULTIPLES.has(v.type) && (v.roles.Rows?.length ?? 0) > 0;

/** `categories`: with a legend, this small chart's own category level, which its lines are drawn from. */
export interface Panel { value: Literal; result: QueryResult; highlighted?: QueryResult; categories?: QueryResult }

/** Ascending as the queries sort: BLANK first, text ignoring case. */
function ascending(a: Literal, b: Literal): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? -1 : 1;
  const [x, y] = [a, b].map((v) => (typeof v === 'string' ? v.toLowerCase() : v));
  return x < y ? -1 : x > y ? 1 : 0;
}

/** The distinct values of a column, ascending, each as its first row writes it. */
function valuesOf(rows: Row[], key: string): Literal[] {
  const seen = new Map<string, Literal>();
  for (const r of rows) {
    const v = r[key] ?? null;
    const k = groupKey(v);
    if (!seen.has(k)) seen.set(k, v);
  }
  return [...seen.values()].sort(ascending);
}

/**
 * A split chart's rows as one result per small chart, the first `limit` of `total`. All have the same categories (in
 * the order of `categories`) and the same series, with a BLANK value where the data has no row, so that they can be
 * compared by eye. A category in one result but not the other makes the chart unsupported, as for a legend. `lines` is
 * the result of spec.lineQuery, when there is one.
 */
export function splitPanels(
  spec: VisualSpec, result: QueryResult, categories: QueryResult, highlighted: QueryResult | undefined, limit: number, lines?: QueryResult,
): { panels: Panel[]; total: number } | { unsupported: string } {
  const cat = spec.roles.Category?.[0]?.key;
  const by = spec.roles.Rows?.[0]?.key;
  const ser = spec.roles.Series?.[0]?.key;
  if (cat === undefined || by === undefined) throw new Error('not a split chart spec');
  const cats = categories.rows.map((r) => r[cat] ?? null);
  const known = new Set(cats.map(groupKey));
  const seen = new Set<string>();
  const cells = new Map<string, Row>();
  const cell = (p: Literal, s: Literal, c: Literal) => [p, s, c].map(groupKey).join('\u0000');
  for (const r of result.rows) {
    const c = r[cat] ?? null;
    if (!known.has(groupKey(c))) return { unsupported: 'the categories of the small charts differ from the categories of the totals' };
    seen.add(groupKey(c));
    const k = cell(r[by] ?? null, ser === undefined ? null : r[ser] ?? null, c);
    if (cells.has(k)) return { unsupported: 'two values for one category of a small chart' };
    cells.set(k, r);
  }
  const lineCells = new Map<string, Row>();
  for (const r of lines?.rows ?? []) {
    const c = r[cat] ?? null;
    if (!known.has(groupKey(c))) return { unsupported: 'the categories of the lines differ from the categories of the totals' };
    seen.add(groupKey(c));
    lineCells.set(cell(r[by] ?? null, null, c), r);
  }
  if (seen.size !== known.size) return { unsupported: 'the categories of the totals differ from the categories of the small charts' };
  // A legend value that only the line has a value for makes no column, in any of the small charts.
  const y = spec.roles.Y?.[0]?.key;
  const withColumn = lines && y !== undefined ? result.rows.filter((r) => (r[y] ?? null) !== null) : result.rows;
  const series = ser === undefined ? [null] : valuesOf(withColumn, ser);
  const values = valuesOf([...result.rows, ...(lines?.rows ?? [])], by);
  const panels = values.slice(0, limit).map((value): Panel => ({
    value,
    result: {
      ...result,
      rows: series.flatMap((s) => cats.map((c) => ({
        ...cells.get(cell(value, s, c)), [by]: value, [cat]: c, ...(ser === undefined ? {} : { [ser]: s }),
      }))),
    },
    ...(lines ? { categories: { ...lines, rows: cats.map((c) => ({ ...lineCells.get(cell(value, null, c)), [by]: value, [cat]: c })) } } : {}),
    ...(highlighted ? { highlighted: { ...highlighted, rows: highlighted.rows.filter((r) => groupKey(r[by] ?? null) === groupKey(value)) } } : {}),
  }));
  return { panels, total: values.length };
}

/** Round axis ends and steps that take in both values and zero, the same for every small chart. */
export function niceScale(min: number, max: number, steps = 3): { min: number; max: number; interval: number } {
  const lo = Math.min(0, min);
  const hi = Math.max(0, max);
  if (!(hi > lo) || !Number.isFinite(hi - lo)) return { min: 0, max: 1, interval: 1 };
  const raw = (hi - lo) / steps;
  const size = 10 ** Math.floor(Math.log10(raw));
  const interval = ([1, 2, 2.5, 5].find((k) => k * size >= raw * 0.999) ?? 10) * size;
  const at = (n: number) => Number((n * interval).toPrecision(12));
  return { min: at(Math.floor(lo / interval)), max: at(Math.ceil(hi / interval)), interval };
}

const NARROWEST = 110;
export const LOWEST = 78;
const SHAPE = 1.5;

/**
 * How many small charts fit in the space, and in how many columns: `columns` when chosen, else what comes nearest to
 * a good shape. Fewer columns are used, and then fewer charts drawn, before one gets lower than `lowest` or too
 * narrow to read.
 */
export function gridOf(count: number, width: number, height: number, columns?: number, lowest = LOWEST): { columns: number; shown: number } {
  const want = Math.min(count, MAX_PANELS);
  const widest = Math.max(1, Math.floor(width / NARROWEST));
  const rows = Math.max(1, Math.floor(height / lowest));
  let cols = Math.min(widest, want);
  if (columns) cols = Math.min(columns, cols);
  else {
    let best = Infinity;
    for (let c = 1; c <= Math.min(widest, want); c++) {
      const r = Math.ceil(want / c);
      const off = Math.abs(Math.log((width / c) / (height / r) / SHAPE));
      if (r <= rows && off < best) { best = off; cols = c; }
    }
  }
  return { columns: cols, shown: Math.min(want, cols * rows) };
}
