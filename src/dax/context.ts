import { sqlIdent, sqlString } from '../engine/engine';
import { findColumn, relationshipWhere } from '../model/load';
import type { Model, Relationship } from '../model/types';

/** A model column in canonical (model) casing. */
export interface ColKey { table: string; column: string }
/**
 * A filter on one column; `sql` builds the predicate from the column's SQL expression.
 * `fromRow` marks a filter made by context transition from a row of the column's table.
 */
export type ColFilter = { col: ColKey; sql: (colSql: string) => string; fromRow?: boolean };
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

/** Why the relationship cannot be used (many-to-many, one-to-one, …), from model.unsupported. */
export function relationshipProblem(model: Model, r: Relationship): string | undefined {
  const where = relationshipWhere(r.name).toLowerCase();
  return model.unsupported.find((u) => u.where.toLowerCase() === where)?.reason;
}

const failRel = (reason: string, r: Relationship): never => {
  throw new UnsupportedError(`${reason} between ${r.fromTable} and ${r.toTable}`);
};

/**
 * Relationship keys as compared: text keys case-insensitively (Power BI matches text keys without regard to case).
 */
export function keySql(model: Model, table: string, column: string, sql: string): string {
  return isTextColumn(model, { table, column }) ? `lower(${sql})` : sql;
}

/** The many side's key of a relationship, as compared with the one side's. */
export function fkSql(model: Model, r: Relationship, sql: string): string {
  return r.datePartOnly ? `date_trunc('day', CAST(${sql} AS TIMESTAMP))` : keySql(model, r.fromTable, r.fromColumn, sql);
}

/** `${alias}.fk` of many-side rows that match no row of the one side (BLANK keys included): the (Blank) member. */
function unmatchedSql(model: Model, r: Relationship, alias: string): string {
  const fk = `${alias}.${sqlIdent(r.fromColumn)}`;
  const u = `${alias}_k`;
  const pk = `${u}.${sqlIdent(r.toColumn)}`;
  return `(${fk} IS NULL OR ${fkSql(model, r, fk)} NOT IN `
    + `(SELECT ${keySql(model, r.toTable, r.toColumn, pk)} FROM ${sqlIdent(r.toTable)} AS ${u} WHERE ${pk} IS NOT NULL))`;
}

/**
 * The relationships whose filters flow into `dest`: one → many always, many → one when cross-filtering is both.
 * Self-relationships are refused.
 */
function edgesInto(model: Model, dest: string): { r: Relationship; src: string; down: boolean }[] {
  const out: { r: Relationship; src: string; down: boolean }[] = [];
  for (const r of model.relationships) {
    if (!r.isActive) continue;
    if (sameTable(r.fromTable, r.toTable)) {
      if (sameTable(r.fromTable, dest)) failRel('self-referencing relationship', r);
      continue;
    }
    if (sameTable(r.fromTable, dest)) out.push({ r, src: r.toTable, down: true });
    else if (sameTable(r.toTable, dest) && r.crossFilter === 'both') out.push({ r, src: r.fromTable, down: false });
  }
  return out;
}

/**
 * TRUE when the one side of r has unique keys (compared as keySql does); otherwise an engine error, so the visual
 * shows a placeholder instead of sums inflated by a LEFT JOIN. Power BI refuses such data on refresh.
 */
function uniqueKeysSql(model: Model, r: Relationship, alias: string): string {
  const pk = `${alias}.${sqlIdent(r.toColumn)}`;
  const msg = `Not supported yet: duplicate keys in ${r.toTable}[${r.toColumn}], the one side of a relationship`;
  return `(SELECT CASE WHEN COUNT(${pk}) = COUNT(DISTINCT ${keySql(model, r.toTable, r.toColumn, pk)}) THEN TRUE `
    + `ELSE error(${sqlString(msg)}) END FROM ${sqlIdent(r.toTable)} AS ${alias})`;
}

/** `LEFT JOIN` of the one side of r (alias `one`) to many-side rows aliased `many`, guarded by uniqueKeysSql. */
export function manyToOneJoin(model: Model, r: Relationship, many: string, one: string): { join: string; guard: string } {
  const fk = fkSql(model, r, `${many}.${sqlIdent(r.fromColumn)}`);
  const pk = keySql(model, r.toTable, r.toColumn, `${one}.${sqlIdent(r.toColumn)}`);
  return {
    join: ` LEFT JOIN ${sqlIdent(r.toTable)} AS ${one} ON ${fk} = ${pk}`,
    guard: uniqueKeysSql(model, r, `${one}_u`),
  };
}
/** The tables in the expanded table of t: t and every table reached from it by active many → one relationships. */
export function expandedTables(model: Model, t: string): string[] {
  const out = [t];
  for (let i = 0; i < out.length; i++) {
    for (const r of model.relationships) {
      if (!r.isActive || relationshipProblem(model, r) || !sameTable(r.fromTable, out[i])) continue;
      if (!out.some((x) => sameTable(x, r.toTable))) out.push(r.toTable);
    }
  }
  return out;
}

/**
 * The active many → one relationship paths from table `from` to table `to` (a path through a relationship that
 * cannot be used is refused).
 */
export function manyToOnePaths(model: Model, from: string, to: string): Relationship[][] {
  const paths: Relationship[][] = [];
  const walk = (t: string, path: Relationship[], seen: string[]) => {
    if (sameTable(t, to) && path.length) {
      paths.push(path);
      return;
    }
    for (const r of model.relationships) {
      if (!r.isActive || !sameTable(r.fromTable, t) || seen.some((x) => sameTable(x, r.toTable))) continue;
      walk(r.toTable, [...path, r], [...seen, r.toTable]);
    }
  };
  walk(from, [], [from]);
  for (const p of paths) for (const r of p) { const why = relationshipProblem(model, r); if (why) failRel(why, r); }
  return paths;
}

/** Upper bound on relationship-graph steps per call: refuse rather than hang on a large, highly connected model. */
const MAX_STEPS = 5000;

/** Rows of a table under a context: `FROM "T" AS alias${joins} WHERE preds`. */
export interface RowFilter { joins: string; preds: string[] }

/**
 * What the context imposes on rows of `target` (aliased as `alias`): filters and groupings on the target's own
 * columns, and those of every table whose filters reach the target through active relationships (one → many, or
 * many → one when cross-filtering is both). Groupings correlate to the frame `g`; text matches case-insensitively.
 * Tables that do not reach the target are ignored.
 *
 * One → many hop: the one side is LEFT JOINed to the target rows and its predicates apply to the joined row. This
 * is the key-membership rule `fk IN (SELECT pk FROM A WHERE <A preds>)` written as a join (DuckDB runs the
 * correlated IN form 15-20x slower), and an unmatched or BLANK key joins a row of NULLs: Power BI's (Blank) row.
 * Many → one hop (both directions): `pk IN (SELECT fk FROM B WHERE <B preds>)`; a BLANK one-side key stands for
 * the (Blank) member, reached by passing unmatched many-side rows.
 *
 * Refused: two paths from a filtered table, relationships that cannot be used, and context-transition filters from a
 * row of a table whose expanded table includes the target.
 */
export function propagatingFilter(model: Model, ctx: FilterContext, target: string, alias: string): RowFilter {
  const own = (t: string, a: string): string[] => {
    const colSql = (k: ColKey) => `${a}.${sqlIdent(k.column)}`;
    const out: string[] = [];
    for (const f of ctx.filters) if (sameTable(f.col.table, t)) out.push(`(${f.sql(colSql(f.col))})`);
    for (const g of ctx.groups) {
      if (!sameTable(g.col.table, t)) continue;
      const frameSql = `${FRAME_ALIAS}.${sqlIdent(g.frameAlias)}`;
      out.push(isTextColumn(model, g.col)
        ? `lower(${colSql(g.col)}) IS NOT DISTINCT FROM lower(${frameSql})`
        : `${colSql(g.col)} IS NOT DISTINCT FROM ${frameSql}`);
    }
    return out;
  };
  const sources = [...ctx.filters.map((f) => f.col.table), ...ctx.groups.map((g) => g.col.table)]
    .filter((t) => !sameTable(t, target));
  if (sources.length === 0) return { joins: '', preds: own(target, alias) };

  const arrivals = new Map<string, number>();
  const reached = new Set<string>();
  let steps = 0;
  const build = (t: string, a: string, path: string[]): RowFilter => {
    const out: RowFilter = { joins: '', preds: own(t, a) };
    if (out.preds.length && path.length > 1) arrivals.set(t.toLowerCase(), (arrivals.get(t.toLowerCase()) ?? 0) + 1);
    edgesInto(model, t).forEach((e, i) => {
      if (path.some((x) => sameTable(x, e.src))) return;
      if (++steps > MAX_STEPS) throw new UnsupportedError('relationship graph too complex');
      const s = `${a}_${i}`;
      const sub = build(e.src, s, [...path, e.src]);
      if (sub.preds.length === 0) return;
      const why = relationshipProblem(model, e.r);
      if (why) failRel(why, e.r);
      reached.add(e.src.toLowerCase());
      if (e.down) {
        const { join, guard } = manyToOneJoin(model, e.r, a, s);
        out.joins += join + sub.joins;
        out.preds.push(guard, ...sub.preds);
        return;
      }
      const r = e.r;
      const p = sub.preds.join(' AND ');
      const pk = `${a}.${sqlIdent(r.toColumn)}`;
      const fk = fkSql(model, r, `${s}.${sqlIdent(r.fromColumn)}`);
      // TODO(perf): this correlated IN is 15-20x slower than a join when the many side carries groupings; a
      // semi-join on pre-aggregated keys would avoid it (rare: both-directions relationships only).
      const rows = `FROM ${sqlIdent(r.fromTable)} AS ${s}${sub.joins} WHERE ${p}`;
      out.preds.push(`(${keySql(model, r.toTable, r.toColumn, pk)} IN (SELECT ${fk} ${rows}) `
        + `OR (${pk} IS NULL AND EXISTS (SELECT 1 ${rows} AND ${unmatchedSql(model, r, s)})))`);
    });
    return out;
  };
  const result = build(target, alias, [target]);
  for (const [t, n] of arrivals) {
    if (n > 1) throw new UnsupportedError(`ambiguous relationship path from ${t} to ${target}`);
  }
  for (const f of ctx.filters) {
    const t = f.col.table;
    if (!f.fromRow || sameTable(t, target) || reached.has(t.toLowerCase())) continue;
    // DAX filters the row's expanded table, whose one-side tables may filter the target (directly, or onward to
    // another fact on the same dimension). Not modelled: refuse whenever such a table is connected to the target.
    const viaExpanded = expandedTables(model, t)
      .some((x) => !sameTable(x, t) && (sameTable(x, target) || tablesConnected(model, x, target)));
    if (viaExpanded) {
      throw new UnsupportedError(`context transition over a row of ${t} reaching related table ${target}`);
    }
  }
  return result;
}

/**
 * The FROM source for table t in a grouping frame: its rows plus, when some many-side row matches no row of t,
 * the (Blank) row of NULLs that Power BI adds for unmatched keys.
 */
export function frameSource(model: Model, t: string, alias: string): string {
  const unmatched = model.relationships
    .filter((r) => r.isActive && !relationshipProblem(model, r) && sameTable(r.toTable, t) && !sameTable(r.fromTable, t))
    .map((r, i) => {
      const x = `${alias}_u${i}`;
      return `EXISTS (SELECT 1 FROM ${sqlIdent(r.fromTable)} AS ${x} WHERE ${unmatchedSql(model, r, x)})`;
    });
  if (unmatched.length === 0) return sqlIdent(t);
  return `(SELECT * FROM ${sqlIdent(t)} UNION ALL SELECT ${alias}_b.* FROM (SELECT 1) AS ${alias}_one `
    + `LEFT JOIN ${sqlIdent(t)} AS ${alias}_b ON FALSE WHERE ${unmatched.join(' OR ')})`;
}
