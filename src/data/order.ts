import { sqlIdent } from '../engine/engine';

// Row order. DuckDB's `rowid` pseudo-column is hidden by a user column of that name (any case), so the app never
// orders by it. DuckDB keeps a table's stored order through a single-table scan, projections, WHERE, LIMIT/OFFSET,
// UNION ALL and window functions with an empty OVER clause, which is what these helpers rely on.

/** `base`, or `base_2`, `base_3`, ... : the first that none of `taken` uses, ignoring case. */
export function freeName(base: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((t) => t.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}_${n}`.toLowerCase())) return `${base}_${n}`;
}

/** The table's rows with their stored position (1, 2, ...) in column `ord`: `(SELECT *, ... FROM table)`. */
export function numbered(table: string, ord: string): string {
  return `(SELECT *, row_number() OVER () AS ${sqlIdent(ord)} FROM ${sqlIdent(table)})`;
}
