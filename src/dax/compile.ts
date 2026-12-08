import { sqlIdent, sqlString } from '../engine/engine';
import { findColumn, findMeasure, findTable } from '../model/load';
import type { Column, DataType, Model } from '../model/types';
import type { DaxExpr } from './ast';
import {
  colId, FRAME_ALIAS, isTextColumn, propagatingPredicates, removeWhere, sameCol, sameTable, tablesConnected,
  UnsupportedError,
  type ColFilter, type ColKey, type FilterContext, type Grouping, type Unsupported,
} from './context';
import { DaxSyntaxError, parseDax } from './parse';

export interface VisualQuery {
  groupBy: ColKey[];
  measures: { key: string; expr: DaxExpr }[];
  filters: ColFilter[];
  measureFilters: { key: string; cond: (v: string) => string }[];
  orderBy: { key: string; dir: 'asc' | 'desc' }[];
  /** A display row cap applied after sorting; not a TopN filter (totals with a limit are Unsupported). */
  limit?: number;
  totals?: boolean;
}

export interface CompiledQuery { sql: string; totalsSql?: string }

/** Static type of a compiled expression. 'blank' is the BLANK() literal. */
type Ty = 'num' | 'str' | 'bool' | 'date' | 'blank';
interface Sql { sql: string; ty: Ty }

const COLUMN_TY: Record<DataType, Ty> = {
  int64: 'num', double: 'num', decimal: 'num', string: 'str', boolean: 'bool', dateTime: 'date',
};
const AGGREGATES = new Set(['COUNTROWS', 'SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'DISTINCTCOUNT']);
const COMPARISONS = new Set(['=', '==', '<>', '<', '<=', '>', '>=']);
const fail = (reason: string): never => { throw new UnsupportedError(reason); };

/** Compiles DAX expressions to SQL scalar expressions evaluated against the grouping frame `g`. */
export class SqlCompiler {
  private aliasCount = 0;
  private measureStack: string[] = [];

  constructor(private model: Model) {}

  newAlias(): string {
    return `t${++this.aliasCount}`;
  }

  resolveTable(name: string): string {
    return findTable(this.model, name)?.name ?? fail(`unknown table '${name}'`);
  }

  resolveColumn(table: string, name: string): { key: ColKey; column: Column } {
    const t = this.resolveTable(table);
    const column = findColumn(this.model, t, name) ?? fail(`unknown column ${t}[${name}]`);
    if (column.expression !== undefined) fail(`calculated column ${t}[${column.name}]`);
    return { key: { table: t, column: column.name }, column };
  }

  expr(e: DaxExpr, ctx: FilterContext): Sql {
    switch (e.k) {
      case 'num':
        return { sql: Number.isSafeInteger(e.v) ? `CAST(${e.v} AS BIGINT)` : `CAST(${e.v} AS DOUBLE)`, ty: 'num' };
      case 'str':
        return { sql: sqlString(e.v), ty: 'str' };
      case 'bool':
        return { sql: e.v ? 'TRUE' : 'FALSE', ty: 'bool' };
      case 'blank':
        return { sql: 'NULL', ty: 'blank' };
      case 'col': {
        const { key, column } = this.resolveColumn(e.table, e.name);
        const bound = ctx.rowVars.get(colId(key));
        if (bound === undefined) fail(`column ${key.table}[${key.column}] outside a row context`);
        return { sql: bound!, ty: COLUMN_TY[column.dataType] };
      }
      case 'bracket':
        return this.measureRef(e.name, ctx);
      case 'call':
        return this.call(e.fn, e.args, ctx);
      case 'bin':
        return this.binary(e.op, e.l, e.r, ctx);
      case 'neg': {
        const a = this.expr(e.e, ctx);
        this.requireTypes('unary -', [a], ['num', 'blank']);
        return { sql: `(-(${a.sql}))`, ty: 'num' };
      }
      case 'not': {
        const a = this.expr(e.e, ctx);
        this.requireTypes('NOT', [a], ['bool', 'blank']);
        return { sql: `(NOT COALESCE(${a.sql}, FALSE))`, ty: 'bool' };
      }
      case 'tableRef':
        return fail(`table '${e.name}' used as a value`);
      case 'kw':
        return fail(`keyword ${e.v} used as a value`);
      case 'list':
        return fail('table constructor {…}');
    }
  }

  private requireTypes(what: string, xs: Sql[], allowed: Ty[]): void {
    for (const x of xs) if (!allowed.includes(x.ty)) fail(`${what} on a ${x.ty} value`);
  }

  private measureRef(name: string, ctx: FilterContext): Sql {
    const m = findMeasure(this.model, name) ?? fail(`unknown measure [${name}]`);
    const id = `${m.table}[${m.name}]`.toLowerCase();
    if (this.measureStack.includes(id)) fail(`circular measure [${m.name}]`);
    let parsed: DaxExpr;
    try {
      parsed = parseDax(m.expression);
    } catch (err) {
      if (err instanceof DaxSyntaxError) fail(`DAX syntax: ${err.message} in [${m.name}]`);
      throw err;
    }
    this.measureStack.push(id);
    try {
      const r = this.expr(parsed!, ctx);
      return { sql: `(${r.sql})`, ty: r.ty };
    } finally {
      this.measureStack.pop();
    }
  }

  private call(fn: string, args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    if (AGGREGATES.has(fn)) return this.aggregate(fn, args, ctx);
    if (fn === 'CALCULATE') return this.calculate(args, ctx);
    if (fn === 'DIVIDE') return this.divide(args, ctx);
    return fail(`function ${fn}`);
  }

  private aggregate(fn: string, args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    if (args.length !== 1 || !args[0]) fail(`${fn} expects one argument`);
    const arg = args[0]!;
    const alias = this.newAlias();
    let table: string;
    let inner: string;
    let ty: Ty = 'num';
    if (fn === 'COUNTROWS') {
      if (arg.k !== 'tableRef') return fail(`COUNTROWS over a ${arg.k} expression`);
      table = this.resolveTable(arg.name);
      inner = 'COUNT(*)';
    } else {
      if (arg.k !== 'col') return fail(`${fn} over a ${arg.k} expression`);
      const { key, column } = this.resolveColumn(arg.table, arg.name);
      table = key.table;
      const c = `${alias}.${sqlIdent(key.column)}`;
      const cty = COLUMN_TY[column.dataType];
      const need = (ok: Ty[]) => { if (!ok.includes(cty)) fail(`${fn} over a ${column.dataType} column`); };
      switch (fn) {
        case 'SUM': need(['num']); inner = `SUM(${c})`; break;
        case 'AVERAGE': need(['num']); inner = `AVG(${c})`; break;
        case 'MIN': need(['num', 'date']); inner = `MIN(${c})`; ty = cty; break;
        case 'MAX': need(['num', 'date']); inner = `MAX(${c})`; ty = cty; break;
        case 'COUNT': need(['num', 'str', 'date']); inner = `COUNT(${c})`; break;
        // DAX DISTINCTCOUNT counts BLANK as one more value; text is compared case-insensitively.
        default: inner = `COUNT(DISTINCT ${cty === 'str' ? `lower(${c})` : c}) + CAST(COUNT(*) > COUNT(${c}) AS BIGINT)`;
      }
    }
    const preds = propagatingPredicates(this.model, ctx, table, alias);
    const where = preds.length ? ` WHERE ${preds.join(' AND ')}` : '';
    const sub = `(SELECT ${inner} FROM ${sqlIdent(table)} AS ${alias}${where})`;
    const isCount = fn === 'COUNTROWS' || fn === 'COUNT' || fn === 'DISTINCTCOUNT';
    return { sql: isCount ? `NULLIF(${sub}, 0)` : sub, ty };
  }

  private calculate(args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    const body = args[0] ?? fail('CALCULATE without an expression');
    const removals: ((k: ColKey) => boolean)[] = [];
    const additions: ColFilter[] = [];
    for (const arg of args.slice(1)) {
      if (!arg) fail('CALCULATE filter argument is empty');
      const a = arg!;
      if (a.k === 'call' && (a.fn === 'ALL' || a.fn === 'REMOVEFILTERS')) {
        removals.push(this.allTarget(a.fn, a.args));
      } else if (a.k === 'call' && a.fn === 'ALLEXCEPT') {
        removals.push(this.allExceptTarget(a.args));
      } else if (a.k === 'call' && a.fn === 'KEEPFILTERS') {
        if (a.args.length !== 1 || !a.args[0]) fail('CALCULATE filter KEEPFILTERS expects one argument');
        additions.push(this.booleanFilter(a.args[0]!));
      } else {
        const f = this.booleanFilter(a);
        removals.push((k) => sameCol(k, f.col));
        additions.push(f);
      }
    }
    const inner = removeWhere(ctx, (k) => removals.some((r) => r(k)));
    inner.filters = [...inner.filters, ...additions];
    return this.expr(body, inner);
  }

  private allTarget(fn: string, args: (DaxExpr | null)[]): (k: ColKey) => boolean {
    if (args.length === 1 && args[0]?.k === 'tableRef') {
      const t = this.resolveTable(args[0].name);
      return (k) => sameTable(k.table, t);
    }
    if (args.length > 0 && args.every((x) => x?.k === 'col')) {
      const cols = args.map((x) => {
        const c = x as Extract<DaxExpr, { k: 'col' }>;
        return this.resolveColumn(c.table, c.name).key;
      });
      if (cols.some((c) => !sameTable(c.table, cols[0].table))) fail(`CALCULATE filter ${fn} over columns of several tables`);
      return (k) => cols.some((c) => sameCol(c, k));
    }
    return fail(`CALCULATE filter ${fn} with these arguments`);
  }

  private allExceptTarget(args: (DaxExpr | null)[]): (k: ColKey) => boolean {
    const [first, ...rest] = args;
    if (first?.k !== 'tableRef' || rest.length === 0) return fail('CALCULATE filter ALLEXCEPT with these arguments');
    const t = this.resolveTable(first.name);
    const keep = rest.map((x) => {
      if (x?.k !== 'col') return fail('CALCULATE filter ALLEXCEPT with a non-column argument');
      const key = this.resolveColumn(x.table, x.name).key;
      if (!sameTable(key.table, t)) fail(`CALCULATE filter ALLEXCEPT keeping a column of another table`);
      return key;
    });
    return (k) => sameTable(k.table, t) && !keep.some((c) => sameCol(c, k));
  }

  /** A boolean filter argument that references exactly one column and nothing else of the model. */
  private booleanFilter(e: DaxExpr): ColFilter {
    const cols: ColKey[] = [];
    const visit = (x: DaxExpr): void => {
      switch (x.k) {
        case 'col': {
          const key = this.resolveColumn(x.table, x.name).key;
          if (!cols.some((c) => sameCol(c, key))) cols.push(key);
          return;
        }
        case 'bin': visit(x.l); visit(x.r); return;
        case 'neg': case 'not': visit(x.e); return;
        case 'num': case 'str': case 'bool': case 'blank': return;
        case 'call': return fail(`CALCULATE filter using ${x.fn}`);
        case 'bracket': return fail(`CALCULATE filter using [${x.name}]`);
        default: return fail(`CALCULATE filter using a ${x.k} expression`);
      }
    };
    visit(e);
    if (cols.length !== 1) fail(`CALCULATE filter referencing ${cols.length} columns`);
    const col = cols[0];
    const compile = (colSql: string) =>
      this.expr(e, { filters: [], groups: [], rowVars: new Map([[colId(col), colSql]]) });
    const probe = compile(sqlIdent(col.column));
    if (probe.ty !== 'bool') fail('CALCULATE filter that is not a boolean condition');
    return { col, sql: (colSql) => compile(colSql).sql };
  }

  private divide(args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    if (args.length < 2 || args.length > 3 || !args[0] || !args[1]) fail('DIVIDE expects 2 or 3 arguments');
    const xs = args.map((x) => (x ? this.expr(x, ctx) : { sql: 'NULL', ty: 'blank' as Ty }));
    this.requireTypes('DIVIDE', xs, ['num', 'blank']);
    const [a, b, alt] = xs;
    return {
      sql: `(CASE WHEN ${b.sql} IS NULL OR ${b.sql} = 0 THEN ${alt?.sql ?? 'NULL'} `
        + `WHEN ${a.sql} IS NULL THEN NULL ELSE CAST(${a.sql} AS DOUBLE) / ${b.sql} END)`,
      ty: 'num',
    };
  }

  private binary(op: string, l: DaxExpr, r: DaxExpr, ctx: FilterContext): Sql {
    if (op === 'IN') fail('IN operator');
    if (op === '^') fail('operator ^');
    const a = this.expr(l, ctx);
    const b = this.expr(r, ctx);
    switch (op) {
      case '+': case '-':
        this.requireTypes(`operator ${op}`, [a, b], ['num', 'blank']);
        return {
          sql: `(CASE WHEN ${a.sql} IS NULL AND ${b.sql} IS NULL THEN NULL `
            + `ELSE COALESCE(${a.sql}, 0) ${op} COALESCE(${b.sql}, 0) END)`,
          ty: 'num',
        };
      case '*':
        this.requireTypes('operator *', [a, b], ['num', 'blank']);
        return { sql: `(${a.sql} * ${b.sql})`, ty: 'num' };
      case '/':
        this.requireTypes('operator /', [a, b], ['num', 'blank']);
        return {
          sql: `(CASE WHEN ${a.sql} IS NULL AND ${b.sql} IS NULL THEN NULL `
            + `ELSE CAST(COALESCE(${a.sql}, 0) AS DOUBLE) / COALESCE(${b.sql}, 0) END)`,
          ty: 'num',
        };
      case '&':
        this.requireTypes('operator &', [a, b], ['str', 'blank']);
        return { sql: `(COALESCE(${a.sql}, '') || COALESCE(${b.sql}, ''))`, ty: 'str' };
      case '&&': case '||':
        this.requireTypes(`operator ${op}`, [a, b], ['bool', 'blank']);
        return {
          sql: `(COALESCE(${a.sql}, FALSE) ${op === '&&' ? 'AND' : 'OR'} COALESCE(${b.sql}, FALSE))`,
          ty: 'bool',
        };
    }
    if (!COMPARISONS.has(op)) fail(`operator ${op}`);
    return this.compare(op, a, b);
  }

  private compare(op: string, a: Sql, b: Sql): Sql {
    const tys = new Set([a.ty, b.ty].filter((t) => t !== 'blank'));
    if (tys.size > 1) fail(`comparison of ${a.ty} with ${b.ty}`);
    const ty = [...tys][0] ?? 'num';
    if (ty === 'date') fail('comparison of dates');
    // DAX text comparison is case-insensitive; text ordering follows a collation we do not model.
    if (ty === 'str' && op !== '=' && op !== '==' && op !== '<>') fail(`text comparison ${op}`);
    const wrap = (s: string) => (ty === 'str' ? `lower(${s})` : s);
    if (op === '==') return { sql: `(${wrap(a.sql)} IS NOT DISTINCT FROM ${wrap(b.sql)})`, ty: 'bool' };
    const dflt = ty === 'str' ? "''" : ty === 'bool' ? 'FALSE' : '0';
    return {
      sql: `(${wrap(`COALESCE(${a.sql}, ${dflt})`)} ${op} ${wrap(`COALESCE(${b.sql}, ${dflt})`)})`,
      ty: 'bool',
    };
  }

  /**
   * The distinct grouping values per table under that table's filters, cross-joined.
   * Text columns group case-insensitively, shown by a representative value (MIN).
   */
  private frame(groups: Grouping[], filters: ColFilter[]): string {
    if (groups.length === 0) return '(SELECT 1 AS "one")';
    const tables: string[] = [];
    for (const g of groups) if (!tables.some((t) => sameTable(t, g.col.table))) tables.push(g.col.table);
    const ctx: FilterContext = { filters, groups: [], rowVars: new Map() };
    const parts = tables.map((t) => {
      const alias = this.newAlias();
      const mine = groups.filter((g) => sameTable(g.col.table, t));
      const cols: string[] = [];
      const keys: string[] = [];
      for (const g of mine) {
        const c = `${alias}.${sqlIdent(g.col.column)}`;
        const text = isTextColumn(this.model, g.col);
        cols.push(`${text ? `MIN(${c})` : c} AS ${sqlIdent(g.frameAlias)}`);
        keys.push(text ? `lower(${c})` : c);
      }
      const preds = propagatingPredicates(this.model, ctx, t, alias);
      const where = preds.length ? ` WHERE ${preds.join(' AND ')}` : '';
      return `(SELECT ${cols.join(', ')} FROM ${sqlIdent(t)} AS ${alias}${where} GROUP BY ${keys.join(', ')})`;
    });
    return parts.length === 1 ? parts[0] : `(SELECT * FROM ${parts.map((p, i) => `${p} AS fr${i}`).join(' CROSS JOIN ')})`;
  }

  private measureList(q: VisualQuery, ctx: FilterContext): string[] {
    return q.measures.map((m) => `${this.expr(m.expr, ctx).sql} AS ${sqlIdent(m.key)}`);
  }

  query(q: VisualQuery): CompiledQuery {
    if (q.groupBy.length === 0 && q.measures.length === 0) fail('query without columns or measures');
    const keys = q.measures.map((m) => m.key);
    // SQL column names are case-insensitive, so keys must differ in more than case.
    for (const k of keys) {
      if (/^g\d+$/i.test(k)) fail(`measure key '${k}' clashes with a grouping key`);
      if (keys.filter((x) => x.toLowerCase() === k.toLowerCase()).length > 1) fail(`duplicate measure key '${k}'`);
    }
    const groups: Grouping[] = q.groupBy.map((c, i) => ({
      col: this.resolveColumn(c.table, c.column).key,
      frameAlias: `g${i}`,
    }));
    const filters: ColFilter[] = q.filters.map((f) => ({
      col: this.resolveColumn(f.col.table, f.col.column).key,
      sql: f.sql,
    }));
    const groupTables = [...new Set(groups.map((g) => g.col.table))];
    for (const a of groupTables) {
      for (const b of groupTables) {
        // Until relationship propagation exists, related grouping tables cannot be cross-joined.
        if (a !== b && tablesConnected(this.model, a, b)) fail(`relationship filter propagation between ${a} and ${b}`);
      }
    }
    // Power BI refuses a visual that combines columns of unrelated tables without a measure.
    if (groupTables.length > 1 && keys.length === 0) fail('columns from unrelated tables');
    const ctx: FilterContext = { filters, groups, rowVars: new Map() };

    const select = [
      ...groups.map((g) => `${FRAME_ALIAS}.${sqlIdent(g.frameAlias)} AS ${sqlIdent(g.frameAlias)}`),
      ...this.measureList(q, ctx),
    ];
    const inner = `SELECT ${select.join(', ')} FROM ${this.frame(groups, filters)} AS ${FRAME_ALIAS}`;
    const ref = (k: string) => `r.${sqlIdent(k)}`;
    const where: string[] = [];
    if (keys.length) where.push(`NOT (${keys.map((k) => `${ref(k)} IS NULL`).join(' AND ')})`);
    for (const mf of q.measureFilters) {
      if (!keys.includes(mf.key)) fail(`filter on unknown measure key '${mf.key}'`);
      where.push(`(${mf.cond(ref(mf.key))})`);
    }
    const sortable = [...groups.map((g) => g.frameAlias), ...keys];
    const order = q.orderBy.map((o) => {
      if (!sortable.includes(o.key)) fail(`sort on unknown key '${o.key}'`);
      return `${ref(o.key)} ${o.dir === 'desc' ? 'DESC' : 'ASC'}`;
    });
    // Deterministic order: break ties by the grouping keys.
    if (order.length) {
      for (const g of groups) if (!q.orderBy.some((o) => o.key === g.frameAlias)) order.push(`${ref(g.frameAlias)} ASC`);
    }
    if (q.limit !== undefined && !(Number.isSafeInteger(q.limit) && q.limit >= 0)) fail(`limit ${q.limit}`);
    let sql = `SELECT * FROM (${inner}) AS r`;
    if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
    if (order.length) sql += ` ORDER BY ${order.join(', ')}`;
    if (q.limit !== undefined) sql += ` LIMIT ${q.limit}`;

    if (!q.totals || keys.length === 0) return { sql };
    // A total under visual filters on measures covers only the surviving groups; not modelled yet.
    if (q.measureFilters.length && groups.length) fail('totals with visual filters on measures');
    if (q.limit !== undefined && groups.length) fail('totals with a row limit');
    const totalsCtx: FilterContext = { filters, groups: [], rowVars: new Map() };
    const totalsSql = `SELECT ${this.measureList(q, totalsCtx).join(', ')} FROM ${this.frame([], filters)} AS ${FRAME_ALIAS}`;
    return { sql, totalsSql };
  }
}

/** Compiles a visual query to one SQL statement (plus one for totals). Never throws for unsupported DAX. */
export function compileQuery(model: Model, q: VisualQuery): CompiledQuery | Unsupported {
  try {
    return new SqlCompiler(model).query(q);
  } catch (err) {
    if (err instanceof UnsupportedError) return { unsupported: true, reason: err.reason };
    throw err;
  }
}
