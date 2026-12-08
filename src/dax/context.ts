import { sqlIdent } from '../engine/engine';
import { findColumn } from '../model/load';
import type { Model } from '../model/types';

/** A model column in canonical (model) casing. */
export interface ColKey { table: string; column: string }
/** A filter on one column; `sql` builds the predicate from the column's SQL expression. */
export type ColFilter = { col: ColKey; sql: (colSql: string) => string };
/** A grouping column, bound to g."<frameAlias>" of the grouping frame. */
export interface Grouping { col: ColKey; frameAlias: string }
/** rowVars maps a column id (see colId) to the SQL expression of the current row's value. */
export interface FilterContext { filters: ColFilter[]; groups: Grouping[]; rowVars: Map<string, string> }

export type Unsupported = { unsupported: true; reason: string };

/** Thrown inside the compiler; compileQuery turns it into an Unsupported result. */
export class UnsupportedError extends Error {
  constructor(public reason: string) {
    super(reason);
    this.name = 'UnsupportedError';
  }
}

export const FRAME_ALIAS = 'g';

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const sameTable = (a: string, b: string) => eq(a, b);
export const sameCol = (a: ColKey, b: ColKey) => eq(a.table, b.table) && eq(a.column, b.column);
export const colId = (k: ColKey) => `${k.table.toLowerCase()}[${k.column.toLowerCase()}]`;

/** Text columns compare case-insensitively, as under Power BI's default collation. */
export function isTextColumn(model: Model, k: ColKey): boolean {
  return findColumn(model, k.table, k.column)?.dataType === 'string';
}

export function emptyContext(): FilterContext {
  return { filters: [], groups: [], rowVars: new Map() };
}

/** Removes every filter and grouping for which `drop` holds. */
export function removeWhere(ctx: FilterContext, drop: (c: ColKey) => boolean): FilterContext {
  return {
    filters: ctx.filters.filter((f) => !drop(f.col)),
    groups: ctx.groups.filter((g) => !drop(g.col)),
    rowVars: ctx.rowVars,
  };
}

/** True when an active relationship path joins tables a and b (in any direction). */
export function tablesConnected(model: Model, a: string, b: string): boolean {
  const seen = new Set([a.toLowerCase()]);
  const todo = [a.toLowerCase()];
  while (todo.length) {
    const t = todo.pop()!;
    if (t === b.toLowerCase()) return true;
    for (const r of model.relationships) {
      if (!r.isActive) continue;
      const from = r.fromTable.toLowerCase();
      const to = r.toTable.toLowerCase();
      const next = from === t ? to : to === t ? from : undefined;
      if (next !== undefined && !seen.has(next)) {
        seen.add(next);
        todo.push(next);
      }
    }
  }
  return false;
}

/**
 * The predicates that the context imposes on rows of `target` (aliased as `alias`):
 * filters on the target's columns, and groupings on them correlated to the frame.
 * Text groupings match case-insensitively. Filters and groupings on unrelated tables are ignored. Propagation through
 * relationships is not implemented yet, so a filter on a related table is Unsupported.
 */
export function propagatingPredicates(model: Model, ctx: FilterContext, target: string, alias: string): string[] {
  const colSql = (k: ColKey) => `${alias}.${sqlIdent(k.column)}`;
  const out: string[] = [];
  const check = (k: ColKey) => {
    if (!sameTable(k.table, target) && tablesConnected(model, k.table, target)) {
      throw new UnsupportedError(`relationship filter propagation from ${k.table} to ${target}`);
    }
  };
  for (const f of ctx.filters) {
    check(f.col);
    if (sameTable(f.col.table, target)) out.push(`(${f.sql(colSql(f.col))})`);
  }
  for (const g of ctx.groups) {
    check(g.col);
    if (sameTable(g.col.table, target)) {
      const frameSql = `${FRAME_ALIAS}.${sqlIdent(g.frameAlias)}`;
      out.push(isTextColumn(model, g.col)
        ? `lower(${colSql(g.col)}) IS NOT DISTINCT FROM lower(${frameSql})`
        : `${colSql(g.col)} IS NOT DISTINCT FROM ${frameSql}`);
    }
  }
  return out;
}
