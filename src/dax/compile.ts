import { sqlIdent, sqlString } from '../engine/engine';
import { findColumn, findMeasure, findTable } from '../model/load';
import type { Column, DataType, Model } from '../model/types';
import type { DaxExpr } from './ast';
import {
  colId, emptyContext, expandedTables, fkSql, FRAME_ALIAS, frameSource, isTextColumn, keySql, manyToOneJoin, manyToOnePaths,
  propagatingFilter, removeWhere, sameCol, sameTable, tablesConnected, UnsupportedError,
  type ColFilter, type ColKey, type FilterContext, type Grouping, type Unsupported,
} from './context';
import { dateSet, DATE_SETS, DATE_TOTALS, type DateSet } from './dates';
import { DaxSyntaxError, parseDax } from './parse';

export interface VisualQuery {
  groupBy: ColKey[];
  /**
   * `hidden` measures (e.g. a visual filter's measure) are computed for measureFilters/orderBy only: they do not keep
   * a row whose shown measures are all BLANK, and a query whose measures are all hidden groups like one without
   * measures.
   */
  measures: { key: string; expr: DaxExpr; hidden?: boolean }[];
  filters: ColFilter[];
  measureFilters: { key: string; cond: (v: string) => string }[];
  /** Set when a group failing a measure filter is to stop the query, with these words, rather than be dropped. */
  leavesOut?: string;
  /** `nulls` places BLANK first or last (SQL's default when omitted). */
  orderBy: { key: string; dir: 'asc' | 'desc'; nulls?: 'first' | 'last' }[];
  /** A display row cap applied after sorting; not a TopN filter (totals with a limit are Unsupported). */
  limit?: number;
  totals?: boolean;
}

export interface CompiledQuery { sql: string; totalsSql?: string }

/** Static type of a compiled expression. 'blank' is the BLANK() literal. */
export type Ty = 'num' | 'str' | 'bool' | 'date' | 'blank';
interface Sql { sql: string; ty: Ty }

const COLUMN_TY: Record<DataType, Ty> = {
  int64: 'num', double: 'num', decimal: 'num', string: 'str', boolean: 'bool', dateTime: 'date',
};
const AGGREGATES = new Set(['COUNTROWS', 'SUM', 'AVERAGE', 'MEDIAN', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'DISTINCTCOUNT']);
/** Functions whose rows can be a filter of CALCULATE. */
const ROW_SETS = new Set(['VALUES', 'FILTER', 'TOPN', 'EXCEPT', 'CALCULATETABLE']);
const COMPARISONS = new Set(['=', '==', '<>', '<', '<=', '>', '>=']);
const ITERATORS = new Set(['SUMX', 'AVERAGEX', 'MINX', 'MAXX', 'COUNTX']);
/** What a formula worked out row by row may call. */
export const ROW_FUNCTIONS = new Set(['IF', 'SWITCH', 'AND', 'OR', 'ISBLANK', 'COALESCE', 'DIVIDE', 'ABS', 'INT', 'ROUND', 'VALUE', 'FORMAT', 'DATE',
  'YEAR', 'MONTH', 'DAY', 'QUARTER', 'WEEKDAY', 'DATEDIFF', 'LEFT', 'RIGHT', 'MID', 'LEN', 'UPPER', 'LOWER', 'TRIM', 'CONCATENATE', 'CONTAINSSTRING']);
const fail = (reason: string): never => { throw new UnsupportedError(reason); };

/** A `VAR`: a value or rows, worked out where it is written. */
interface Variable { value(): Sql; table(what: string): TableSet; isTable: boolean }

/** A table expression: a FROM-able SQL source whose column `names[i]` holds the values of `cols[i]`. */
interface TableSet { cols: ColKey[]; names: string[]; from: string }

/** The `where` of the model.unsupported item that makes a column unavailable to queries. */
export const unavailableWhere = (table: string, column: string) => `column ${table}[${column}]`.toLowerCase();

const sqlList = (xs: string[]) => `[${xs.map(sqlString).join(', ')}]`;
/** DAX's day 0, which a blank date counts as. */
const DAY_ZERO = "TIMESTAMP '1899-12-30'";
const DATE_PARTS = new Set(['YEAR', 'MONTH', 'DAY', 'QUARTER']);
/** A value inside a text, BLANK as nothing. Numbers outside what can be written plainly are refused at run time. */
function asText(x: Sql): string {
  if (x.ty !== 'num') return `COALESCE(${x.sql}, '')`;
  const v = `CAST(${x.sql} AS DOUBLE)`;
  return `(CASE WHEN ${x.sql} IS NULL THEN '' WHEN ${v} = trunc(${v}) AND abs(${v}) < 1e15 THEN CAST(CAST(${v} AS BIGINT) AS VARCHAR) `
    + `WHEN abs(${v}) >= 1e-4 AND abs(${v}) < 1e15 THEN format('{:.15g}', ${v}) ELSE error('Not supported yet: this number inside a text') END)`;
}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];
const padded = (part: string, width: number) => (v: string) => `lpad(CAST(${part}(${v}) AS VARCHAR), ${width}, '0')`;
/** FORMAT date codes, with en-US day and month names. */
const FORMAT_CODES: Record<string, (v: string) => string> = {
  dddd: (v) => `(${sqlList(DAYS)})[dayofweek(${v}) + 1]`,
  ddd: (v) => `(${sqlList(DAYS.map((d) => d.slice(0, 3)))})[dayofweek(${v}) + 1]`,
  dd: padded('day', 2),
  d: (v) => `CAST(day(${v}) AS VARCHAR)`,
  mmmm: (v) => `(${sqlList(MONTHS)})[month(${v})]`,
  mmm: (v) => `(${sqlList(MONTHS.map((d) => d.slice(0, 3)))})[month(${v})]`,
  mm: padded('month', 2),
  m: (v) => `CAST(month(${v}) AS VARCHAR)`,
  yyyy: padded('year', 4),
};

/** Compiles DAX expressions to SQL scalar expressions evaluated against the grouping frame `g`. */
export class SqlCompiler {
  private aliasCount = 0;
  private measureStack: string[] = [];
  /** The variables in scope. Each is worked out once, in the context it is written in, when something uses it. */
  private vars: ReadonlyMap<number, Variable> = new Map();
  /** What ALLSELECTED goes back to: the filters around the visual, without its own rows and columns. */
  private selected: ColFilter[] | string = 'ALLSELECTED outside a visual';

  /**
   * `rows`: for the columns and tables made in this app. A blank argument then gives a blank, dates can be compared, and
   * the functions of rowFunction are there; a measure keeps to what is verified against Power BI.
   */
  constructor(private model: Model, private rows = false) {}

  newAlias(): string {
    return `t${++this.aliasCount}`;
  }

  /** A model table; one listed in model.unsupported (a calculated table that could not be built) is refused. */
  resolveTable(name: string): string {
    const t = findTable(this.model, name)?.name ?? fail(`unknown table '${name}'`);
    const listed = this.model.unsupported.find((u) => u.where.toLowerCase() === `table ${t}`.toLowerCase());
    if (listed) fail(`table ${t} is not available: ${listed.reason}`);
    return t;
  }

  /**
   * A model column. Calculated columns are read from their materialized values (see materializeCalculated);
   * a column listed in model.unsupported (e.g. a calculated column filled with NULL) is refused.
   */
  resolveColumn(table: string, name: string): { key: ColKey; column: Column } {
    const t = this.resolveTable(table);
    const column = findColumn(this.model, t, name) ?? fail(`unknown column ${t}[${name}]`);
    const where = unavailableWhere(t, column.name);
    const listed = this.model.unsupported.find((u) => u.where.toLowerCase() === where);
    if (listed) fail(`column ${t}[${column.name}] is not available: ${listed.reason}`);
    return { key: { table: t, column: column.name }, column };
  }

  /** The model column of a row-variable id (see colId). */
  private keyOfId(id: string): ColKey {
    for (const t of this.model.tables) {
      for (const c of t.columns) if (colId({ table: t.name, column: c.name }) === id) return { table: t.name, column: c.name };
    }
    return fail(`unknown row column ${id}`);
  }

  /**
   * Context transition: every column bound in the row context becomes a filter `column = current value`,
   * replacing the filters and groupings on it, and the row context ends. Text compares case-insensitively;
   * BLANK matches BLANK.
   */
  private transition(ctx: FilterContext): FilterContext {
    if (ctx.rowVars.size === 0) return ctx;
    const bound = [...ctx.rowVars].map(([id, sql]) => ({ key: this.keyOfId(id), sql }));
    const out = removeWhere(ctx, (k) => bound.some((b) => sameCol(b.key, k)));
    out.filters = [
      ...out.filters,
      ...bound.map(({ key, sql }): ColFilter => ({
        col: key,
        fromRow: true,
        sql: isTextColumn(this.model, key)
          ? (c) => `lower(${c}) IS NOT DISTINCT FROM lower(${sql})`
          : (c) => `${c} IS NOT DISTINCT FROM ${sql}`,
      })),
    ];
    out.rowVars = new Map();
    return out;
  }

  /** Runs `body` with these variables in scope. */
  private withVars<T>(vars: ReadonlyMap<number, Variable>, body: () => T): T {
    const outer = this.vars;
    this.vars = vars;
    try {
      return body();
    } finally {
      this.vars = outer;
    }
  }

  private declare(e: Extract<DaxExpr, { k: 'var' }>, ctx: FilterContext): ReadonlyMap<number, Variable> {
    const outer = this.vars;
    let value: Sql | undefined;
    return new Map(outer).set(e.id, {
      value: () => (value ??= this.withVars(outer, () => this.expr(e.value, ctx))),
      table: (what) => this.withVars(outer, () => this.tableExpr(e.value, ctx, what)),
      isTable: this.givesRows(e.value),
    });
  }

  /** Whether a filter of CALCULATE is a set of rows rather than a condition. */
  private givesRows(e: DaxExpr): boolean {
    if (e.k === 'varRef') return this.vars.get(e.id)?.isTable ?? false;
    return e.k === 'call' && (ROW_SETS.has(e.fn) || e.fn === 'ALLSELECTED');
  }

  private selectedFilters(): ColFilter[] {
    return typeof this.selected === 'string' ? fail(this.selected) : this.selected;
  }

  private variable(e: Extract<DaxExpr, { k: 'varRef' }>): Variable {
    return this.vars.get(e.id) ?? fail(`unknown variable ${e.name}`);
  }

  expr(e: DaxExpr, ctx: FilterContext): Sql {
    switch (e.k) {
      case 'var': {
        // Worked out once, in a row of its own that the rest reads: written out at each use, a few variables built on
        // each other make a query many times as long.
        const row = this.newAlias();
        const outer = this.vars;
        let value: Sql | undefined;
        const own: Variable = {
          value: () => {
            value ??= this.withVars(outer, () => this.expr(e.value, ctx));
            return value.ty === 'blank' ? value : { sql: `${row}.v`, ty: value.ty };
          },
          table: (what) => this.withVars(outer, () => this.tableExpr(e.value, ctx, what)),
          isTable: this.givesRows(e.value),
        };
        const body = this.withVars(new Map(outer).set(e.id, own), () => this.expr(e.body, ctx));
        return value && value.ty !== 'blank' ? { sql: `(SELECT ${body.sql} FROM (SELECT ${value.sql} AS v) AS ${row})`, ty: body.ty } : body;
      }
      case 'varRef':
        return this.variable(e).value();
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

  /** `[name]` in a row context, when no measure has that name: the column of the current row. */
  private unqualified(name: string, ctx: FilterContext): Sql | undefined {
    const keys = [...ctx.rowVars.keys()].map((id) => this.keyOfId(id)).filter((k) => k.column.toLowerCase() === name.toLowerCase());
    return keys.length === 1 ? this.expr({ k: 'col', table: keys[0].table, name: keys[0].column }, ctx) : undefined;
  }

  private measureRef(name: string, ctx: FilterContext): Sql {
    const found = findMeasure(this.model, name);
    const column = found ? undefined : this.unqualified(name, ctx);
    if (column) return column;
    const m = found ?? fail(`unknown measure [${name}]`);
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
      const r = this.withVars(new Map(), () => this.expr(parsed!, this.transition(ctx)));
      return { sql: `(${r.sql})`, ty: r.ty };
    } finally {
      this.measureStack.pop();
    }
  }

  private call(fn: string, args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    if ((fn === 'MIN' || fn === 'MAX') && args.length === 2) return this.lesser(fn, args, ctx);
    if (AGGREGATES.has(fn)) return this.aggregate(fn, args, ctx);
    if (ITERATORS.has(fn)) return this.iterate(fn, args, ctx);
    switch (fn) {
      // After the transition the row context is spent: measures inside must not transition again (that would
      // undo CALCULATE's own filters), and bare column references inside are refused.
      case 'CALCULATE': return this.calculate(args, this.transition(ctx));
      case 'TOTALYTD': case 'TOTALQTD': case 'TOTALMTD': {
        const [body, dates] = this.argList(fn, args, 2, 2);
        return this.calculate([body, { k: 'call', fn: DATE_TOTALS[fn], args: [dates] }], this.transition(ctx));
      }
      case 'DIVIDE': return this.divide(args, ctx);
      case 'RANKX': return this.rankx(args, ctx);
      case 'SELECTEDVALUE': return this.selectedValue(args, ctx);
      case 'HASONEVALUE': {
        const [c] = this.argList(fn, args, 1, 1);
        if (c.k !== 'col') return fail(`${fn} over a ${c.k} expression`);
        const { key } = this.resolveColumn(c.table, c.name);
        const alias = this.newAlias();
        return { sql: `(SELECT ${this.distinctCount(key, alias)} = 1 FROM ${this.rowsOf(key.table, ctx, alias, frameSource(this.model, key.table, alias))})`, ty: 'bool' };
      }
      case 'DATEDIFF': return this.rowFunction(fn, args, ctx)!;
      case 'RELATED': return this.related(args, ctx);
      case 'USERELATIONSHIP': case 'CROSSFILTER': return fail(fn);
      case 'SWITCH': return this.switchCase(args, ctx);
      case 'IF': return this.ifThen(args, ctx);
      case 'FORMAT': return this.format(args, ctx);
      case 'DATE': return this.date(args, ctx);
      case 'EDATE': case 'EOMONTH': {
        const [d, n] = this.argList(fn, args, 2, 2).map((a) => this.expr(a, ctx));
        this.requireTypes(fn, [d], ['date', 'blank']);
        this.requireTypes(fn, [n], ['num', 'blank']);
        // The same day of the other month, or its last one.
        const moved = `(${this.dayOf(d)} + to_months(CAST(trunc(COALESCE(${n.sql}, 0)) AS INTEGER)))`;
        return { sql: `CAST(${fn === 'EOMONTH' ? `last_day(${moved})` : moved} AS TIMESTAMP)`, ty: 'date' };
      }
      case 'AND': case 'OR': {
        const [a, b] = this.argList(fn, args, 2, 2);
        return this.binary(fn === 'AND' ? '&&' : '||', a, b, ctx);
      }
      case 'ISBLANK': {
        const x = this.expr(this.argList(fn, args, 1, 1)[0], ctx);
        return { sql: `(${x.sql} IS NULL)`, ty: 'bool' };
      }
      case 'COALESCE': {
        const xs = this.argList(fn, args, 2, Infinity).map((a) => this.expr(a, ctx));
        return { sql: `COALESCE(${xs.map((x) => x.sql).join(', ')})`, ty: this.unify(fn, xs) };
      }
      case 'ABS': case 'INT': case 'ROUND': return this.math(fn, args, ctx);
      case 'VALUE': {
        const x = this.expr(this.argList(fn, args, 1, 1)[0], ctx);
        this.requireTypes(fn, [x], ['str', 'num', 'blank']);
        return { sql: this.blankGuard(fn, [x], x.ty === 'str' ? `CAST(trim(${x.sql}) AS DOUBLE)` : x.sql), ty: 'num' };
      }
    }
    if (this.rows) {
      const r = this.rowFunction(fn, args, ctx);
      if (r) return r;
    } else if (DATE_PARTS.has(fn)) {
      const d = this.expr(this.argList(fn, args, 1, 1)[0], ctx);
      this.requireTypes(fn, [d], ['date', 'blank']);
      return { sql: `CAST(${fn.toLowerCase()}(${this.dayOf(d)}) AS BIGINT)`, ty: 'num' };
    }
    return fail(`function ${fn}`);
  }

  /** MIN or MAX of two values. A blank counts as 0 (a date: day 0) but stays a blank when it is the one picked. */
  private lesser(fn: string, args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    const xs = this.argList(fn, args, 2, 2).map((a) => this.expr(a, ctx));
    this.requireTypes(fn, xs, ['num', 'date', 'blank']);
    const ty = this.unify(fn, xs);
    const [a, b] = xs.map((x) => `COALESCE(${x.sql}, ${ty === 'date' ? DAY_ZERO : '0'})`);
    return {
      sql: `(CASE WHEN ${a} = ${b} THEN COALESCE(${xs[0].sql}, ${xs[1].sql}) WHEN ${a} ${fn === 'MIN' ? '<' : '>'} ${b} THEN ${xs[0].sql} ELSE ${xs[1].sql} END)`,
      ty,
    };
  }

  /** How many values a column has among the rows of `alias`, BLANK being one of them. */
  private distinctCount(key: ColKey, alias: string): string {
    const v = `${alias}.${sqlIdent(key.column)}`;
    return `COUNT(DISTINCT ${isTextColumn(this.model, key) ? `lower(${v})` : v}) + CAST(COUNT(*) > COUNT(${v}) AS BIGINT)`;
  }

  /** A date that is never NULL: a blank one counts as day 0, except in this app's own columns, where it stays blank. */
  private dayOf(d: Sql): string {
    return this.rows ? d.sql : `COALESCE(CAST(${d.sql} AS TIMESTAMP), ${DAY_ZERO})`;
  }

  /** Functions of dates and text; a blank argument gives a blank. */
  private rowFunction(fn: string, args: (DaxExpr | null)[], ctx: FilterContext): Sql | undefined {
    const take = (min: number, max: number, kinds: Ty[]) => {
      const xs = this.argList(fn, args, min, max).map((a) => this.expr(a, ctx));
      xs.forEach((x, i) => this.requireTypes(fn, [x], [kinds[Math.min(i, kinds.length - 1)]]));
      return xs.map((x) => x.sql);
    };
    const whole = (x: string) => `CAST(${x} AS BIGINT)`;
    const atLeast = (x: string, n: number) => `greatest(${whole(x)}, ${n})`;
    switch (fn) {
      case 'YEAR': case 'MONTH': case 'DAY': case 'QUARTER': return { sql: whole(`${fn.toLowerCase()}(${take(1, 1, ['date'])[0]})`), ty: 'num' };
      case 'WEEKDAY': {
        // 1 (the default) counts from Sunday, 2 from Monday, 3 from Monday as 0.
        const [d, kind = '1'] = take(1, 2, ['date', 'num']);
        return { sql: whole(`(CASE ${kind} WHEN 1 THEN dayofweek(${d}) + 1 WHEN 2 THEN isodow(${d}) WHEN 3 THEN isodow(${d}) - 1 ELSE error('WEEKDAY counts by 1, 2 or 3') END)`), ty: 'num' };
      }
      case 'DATEDIFF': {
        const [a, b, unit] = this.argList(fn, args, 3, 3);
        const word = (unit.k === 'kw' ? unit.v : unit.k === 'tableRef' ? unit.name : '').toLowerCase();
        if (!['day', 'week', 'month', 'quarter', 'year'].includes(word)) fail('DATEDIFF counts by DAY, WEEK, MONTH, QUARTER or YEAR');
        const xs = [a, b].map((x) => this.expr(x, ctx));
        this.requireTypes(fn, xs, ['date']);
        // The engine counts weeks from the first date, DAX the Sundays passed: the days between the Sundays, by seven.
        if (word === 'week') {
          const [from, to] = xs.map((x) => `date_trunc('week', ${x.sql} + INTERVAL 1 DAY)`);
          return { sql: `CAST(date_diff('day', ${from}, ${to}) / 7 AS BIGINT)`, ty: 'num' };
        }
        return { sql: `date_diff('${word}', ${xs.map((x) => x.sql).join(', ')})`, ty: 'num' };
      }
      case 'LEFT': case 'RIGHT': {
        const [t, n = '1'] = take(1, 2, ['str', 'num']);
        return { sql: `${fn.toLowerCase()}(${t}, ${atLeast(n, 0)})`, ty: 'str' };
      }
      case 'MID': {
        const [t, from, n] = take(3, 3, ['str', 'num']);
        return { sql: `substr(${t}, ${atLeast(from, 1)}, ${atLeast(n, 0)})`, ty: 'str' };
      }
      case 'LEN': return { sql: `length(${take(1, 1, ['str'])[0]})`, ty: 'num' };
      case 'UPPER': case 'LOWER': return { sql: `${fn.toLowerCase()}(${take(1, 1, ['str'])[0]})`, ty: 'str' };
      // Spaces between words become one, as in Power BI.
      case 'TRIM': return { sql: `regexp_replace(trim(${take(1, 1, ['str'])[0]}, ' '), ' +', ' ', 'g')`, ty: 'str' };
      case 'CONCATENATE': {
        const [a, b] = take(2, 2, ['str']);
        return { sql: `(COALESCE(${a}, '') || COALESCE(${b}, ''))`, ty: 'str' };
      }
      case 'CONTAINSSTRING': {
        const [a, b] = take(2, 2, ['str']);
        return { sql: `contains(lower(COALESCE(${a}, '')), lower(COALESCE(${b}, '')))`, ty: 'bool' };
      }
    }
    return undefined;
  }

  /** A formula that gives rows, over the whole model: its source, and each column's name there and in the model. */
  table(e: DaxExpr): { columns: { name: string; sql: string }[]; from: string } {
    const t = this.tableExpr(e.k === 'call' && e.fn === 'DISTINCT' ? { ...e, fn: 'VALUES' } : e, emptyContext(), 'a table');
    return { columns: t.cols.map((c, i) => ({ name: c.column, sql: t.names[i] })), from: t.from };
  }

  /** The non-empty arguments of a call with between min and max of them. */
  private argList(fn: string, args: (DaxExpr | null)[], min: number, max: number): DaxExpr[] {
    if (args.length < min || args.length > max || args.some((a) => !a)) {
      fail(`${fn} with ${args.length} argument${args.length === 1 ? '' : 's'}`);
    }
    return args as DaxExpr[];
  }

  /** The common type of values that may be returned together (BLANK fits any type). */
  private unify(what: string, xs: Sql[]): Ty {
    const tys = [...new Set(xs.map((x) => x.ty).filter((t) => t !== 'blank'))];
    if (tys.length > 1) fail(`${what} mixing ${tys.join(' and ')} values`);
    return tys[0] ?? 'blank';
  }

  /**
   * How DAX treats a BLANK argument of these functions is not verified yet (controller ruling R13): a static BLANK
   * is Unsupported, and a BLANK at run time raises an engine error, so the visual shows a placeholder.
   */
  private blankGuard(fn: string, xs: Sql[], body: string): string {
    if (xs.some((x) => x.ty === 'blank')) fail(`${fn} of BLANK`);
    const test = xs.map((x) => `${x.sql} IS NULL`).join(' OR ');
    if (this.rows) return `(CASE WHEN ${test} THEN NULL ELSE ${body} END)`;
    return `(CASE WHEN ${test} THEN error(${sqlString(`Not supported yet: ${fn} of BLANK`)}) ELSE ${body} END)`;
  }

  private math(fn: string, args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    const xs = this.argList(fn, args, fn === 'ROUND' ? 2 : 1, fn === 'ROUND' ? 2 : 1).map((a) => this.expr(a, ctx));
    this.requireTypes(fn, xs, ['num', 'blank']);
    const [x, digits] = xs;
    switch (fn) {
      case 'ABS': return { sql: this.blankGuard(fn, xs, `abs(${x.sql})`), ty: 'num' };
      // DAX INT rounds down to the nearest integer.
      case 'INT': return { sql: this.blankGuard(fn, xs, `CAST(floor(${x.sql}) AS BIGINT)`), ty: 'num' };
      // DuckDB round() rounds halves away from zero, as DAX ROUND does.
      default: return { sql: this.blankGuard(fn, xs, `round(${x.sql}, CAST(${digits.sql} AS INTEGER))`), ty: 'num' };
    }
  }

  private ifThen(args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    const [c, a, b] = this.argList('IF', args, 2, 3).map((x) => this.expr(x, ctx));
    const results = b ? [a, b] : [a];
    return {
      sql: `(CASE WHEN ${this.condition('IF', c)} THEN ${a.sql} ELSE ${b?.sql ?? 'NULL'} END)`,
      ty: this.unify('IF', results),
    };
  }

  /** A DAX condition as a SQL boolean that is never NULL (BLANK is FALSE; numbers are true when non-zero). */
  private condition(what: string, c: Sql): string {
    this.requireTypes(`${what} condition`, [c], ['bool', 'num', 'blank']);
    return c.ty === 'num' ? `(COALESCE(${c.sql}, 0) <> 0)` : `COALESCE(${c.sql}, FALSE)`;
  }

  /**
   * SWITCH(e, v1, r1, …, [else]) as a simple CASE on e, compared with `=` semantics:
   * BLANK equals 0 / "" / FALSE and text compares case-insensitively. SWITCH(TRUE(), …) needs no special case.
   */
  private switchCase(args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    const xs = this.argList('SWITCH', args, 3, Infinity).map((x) => this.expr(x, ctx));
    const [e, ...rest] = xs;
    const pairs: [Sql, Sql][] = [];
    for (let i = 0; i + 1 < rest.length; i += 2) pairs.push([rest[i], rest[i + 1]]);
    const otherwise = rest.length % 2 === 1 ? rest[rest.length - 1] : undefined;
    const ty = this.unify('SWITCH values', [e, ...pairs.map(([v]) => v)]);
    if (ty === 'date') fail('SWITCH on dates');
    const norm = (x: Sql) => {
      if (ty === 'str') return `lower(COALESCE(${x.sql}, ''))`;
      return `COALESCE(${x.sql}, ${ty === 'bool' ? 'FALSE' : '0'})`;
    };
    const results = [...pairs.map(([, r]) => r), ...(otherwise ? [otherwise] : [])];
    const whens = pairs.map(([v, r]) => `WHEN ${norm(v)} THEN ${r.sql}`).join(' ');
    return {
      sql: `(CASE ${norm(e)} ${whens} ELSE ${otherwise?.sql ?? 'NULL'} END)`,
      ty: this.unify('SWITCH results', results),
    };
  }

  /**
   * SELECTEDVALUE(T[c][, alt]): the grouped value when c is a grouping column and no column of T is filtered;
   * otherwise the single distinct value of c under the context (BLANK counts as a value), else alt.
   */
  private selectedValue(args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    const [c, altExpr] = this.argList('SELECTEDVALUE', args, 1, 2);
    if (c.k !== 'col') fail(`SELECTEDVALUE over a ${c.k} expression`);
    const { key, column } = this.resolveColumn((c as { table: string }).table, (c as { name: string }).name);
    const ty = COLUMN_TY[column.dataType];
    const alt: Sql = altExpr ? this.expr(altExpr, ctx) : { sql: 'NULL', ty: 'blank' };
    this.unify('SELECTEDVALUE', [{ sql: '', ty }, alt]);
    const g = ctx.groups.find((x) => sameCol(x.col, key));
    // A filter on T, or a filter or grouping on another table that reaches T, could leave the group without rows
    // (then the result is alt).
    const others: FilterContext = {
      filters: ctx.filters, groups: ctx.groups.filter((x) => !sameTable(x.col.table, key.table)), rowVars: new Map(),
    };
    if (g && propagatingFilter(this.model, others, key.table, 'sv').preds.length === 0) {
      return { sql: `${FRAME_ALIAS}.${sqlIdent(g.frameAlias)}`, ty };
    }
    const alias = this.newAlias();
    const v = `${alias}.${sqlIdent(key.column)}`;
    const distinct = this.distinctCount(key, alias);
    return {
      sql: `(SELECT CASE WHEN ${distinct} = 1 THEN MIN(${v}) ELSE ${alt.sql} END FROM ${this.rowsOf(key.table, ctx, alias)})`,
      ty,
    };
  }

  /**
   * RELATED(A[c]) in a row context over B: the value of c on the A row reached from the current B row through the
   * only active many → one path, as nested scalar subqueries on the keys (BLANK when the key is unmatched).
   */
  private related(args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    const [x] = this.argList('RELATED', args, 1, 1);
    if (x.k !== 'col') return fail(`RELATED over a ${x.k} expression`);
    const { key, column } = this.resolveColumn(x.table, x.name);
    const rowTables: string[] = [];
    for (const id of ctx.rowVars.keys()) {
      const t = this.keyOfId(id).table;
      if (!rowTables.some((r) => sameTable(r, t))) rowTables.push(t);
    }
    const candidates = rowTables
      .filter((t) => !sameTable(t, key.table))
      .map((t) => ({ t, paths: manyToOnePaths(this.model, t, key.table) }))
      .filter((c) => c.paths.length > 0);
    const what = `RELATED(${key.table}[${key.column}])`;
    if (candidates.length === 0) fail(`${what} without a many-to-one relationship from the row context`);
    if (candidates.length > 1 || candidates[0].paths.length > 1) fail(`${what} with an ambiguous relationship path`);
    const { t, paths: [path] } = candidates[0];
    let value = ctx.rowVars.get(colId({ table: t, column: path[0].fromColumn }));
    if (value === undefined) return fail(`${what} where the row context lacks ${t}[${path[0].fromColumn}]`);
    path.forEach((r, i) => {
      const alias = this.newAlias();
      const pick = i === path.length - 1 ? key.column : path[i + 1].fromColumn;
      const pk = keySql(this.model, r.toTable, r.toColumn, `${alias}.${sqlIdent(r.toColumn)}`);
      const fk = fkSql(this.model, r, value!);
      value = `(SELECT ${alias}.${sqlIdent(pick)} FROM ${sqlIdent(r.toTable)} AS ${alias} WHERE ${pk} = ${fk})`;
    });
    return { sql: value!, ty: COLUMN_TY[column.dataType] };
  }

  /**
   * A table expression as a FROM-able SQL source whose column names[i] holds cols[i]:
   * `T` (its rows under the context), `ALL(T)`, `ALL(T[c]…)` (distinct values ignoring every filter),
   * `VALUES(T[c])` (distinct values under the context) and `FILTER(table, condition)`.
   */
  private tableExpr(e: DaxExpr | null, ctx: FilterContext, what: string): TableSet {
    if (!e) return fail(`${what} without a table`);
    if (e.k === 'varRef') return this.variable(e).table(what);
    if (e.k === 'var') return this.withVars(this.declare(e, ctx), () => this.tableExpr(e.body, ctx, what));
    if (e.k === 'tableRef') return this.wholeTable(this.resolveTable(e.name), ctx);
    if (e.k !== 'call') return fail(`${what} over a ${e.k} expression`);
    switch (e.fn) {
      case 'ALL': {
        if (e.args.length === 1 && e.args[0]?.k === 'tableRef') {
          return this.wholeTable(this.resolveTable(e.args[0].name), emptyContext(), true);
        }
        const cols = this.argList('ALL', e.args, 1, Infinity).map((x) => {
          if (x.k !== 'col') return fail(`ALL over a ${x.k} expression`);
          return this.resolveColumn(x.table, x.name).key;
        });
        if (cols.some((c) => !sameTable(c.table, cols[0].table))) fail('ALL over columns of several tables');
        // Under valueFilterBehavior Automatic (Coalesced), filters on several columns of one table act as one filter
        // on their combinations; rows of ALL can set a filtered column to values outside it, and how the coalesced
        // filter then constrains the table's other columns is not modelled.
        if (this.model.valueFilterBehavior !== 'independent') {
          const inContext = [...ctx.filters.map((f) => f.col), ...ctx.groups.map((g) => g.col)];
          const own = inContext.find((k) => cols.some((c) => sameCol(c, k)));
          const other = own && inContext.find((k) => sameTable(k.table, own.table) && !cols.some((c) => sameCol(c, k)));
          if (other) {
            fail(`ALL(${own.table}[${own.column}]) while ${other.table}[${other.column}] is filtered, `
              + `under valueFilterBehavior ${this.model.valueFilterBehavior}`);
          }
        }
        return this.distinctValues(cols, null);
      }
      case 'VALUES': {
        const [x] = this.argList('VALUES', e.args, 1, 1);
        if (x.k === 'tableRef') return this.wholeTable(this.resolveTable(x.name), ctx, true);
        if (x.k !== 'col') return fail(`VALUES over a ${x.k} expression`);
        return this.distinctValues([this.resolveColumn(x.table, x.name).key], ctx);
      }
      case 'ALLSELECTED': {
        const [x] = this.argList(e.fn, e.args, 1, 1);
        const selected: FilterContext = { ...emptyContext(), filters: this.selectedFilters() };
        if (x.k === 'tableRef') return this.wholeTable(this.resolveTable(x.name), selected, true);
        if (x.k !== 'col') return fail(`ALLSELECTED over a ${x.k} expression`);
        return this.distinctValues([this.resolveColumn(x.table, x.name).key], selected);
      }
      case 'CALCULATETABLE': {
        const [body, ...filters] = this.argList(e.fn, e.args, 1, Infinity);
        return this.tableExpr(body, this.filtered(filters, this.transition(ctx)), e.fn);
      }
      case 'EXCEPT': {
        const [a, b] = this.argList(e.fn, e.args, 2, 2).map((x) => this.tableExpr(x, ctx, e.fn));
        if (a.cols.length !== 1 || b.cols.length !== 1) return fail('EXCEPT over rows of several columns');
        const [l, r] = [this.newAlias(), this.newAlias()];
        const side = (set: TableSet, alias: string) => {
          const v = `${alias}.${sqlIdent(set.names[0])}`;
          return isTextColumn(this.model, set.cols[0]) ? `lower(${v})` : v;
        };
        return { ...a, from: `(SELECT * FROM ${a.from} AS ${l} WHERE NOT EXISTS (SELECT 1 FROM ${b.from} AS ${r} WHERE ${side(b, r)} IS NOT DISTINCT FROM ${side(a, l)}))` };
      }
      case 'TOPN': {
        const [n, src, by, order] = this.argList(e.fn, e.args, 3, 4);
        if (n.k !== 'num' || !Number.isSafeInteger(n.v)) return fail('TOPN of anything but a whole number');
        if (order && !(order.k === 'kw' && ['ASC', 'DESC'].includes(order.v))) return fail('TOPN by several values');
        const set = this.tableExpr(src, ctx, e.fn);
        const [alias, scored, ranked] = [this.newAlias(), this.newAlias(), this.newAlias()];
        const value = this.expr(by, this.bindRow(ctx, set, alias));
        this.requireTypes(e.fn, [value], ['num', 'blank']);
        const up = order?.k === 'kw' && order.v === 'ASC';
        // Rows that tie for the last place all stay. A blank comes just below 0.
        const rank = `rank() OVER (ORDER BY COALESCE(${scored}.s, 0) ${up ? 'ASC' : 'DESC'}, (${scored}.s IS NULL) ${up ? 'DESC' : 'ASC'})`;
        const names = set.names.map(sqlIdent);
        return { ...set, from: `(SELECT ${names.join(', ')} FROM (SELECT ${scored}.*, ${rank} AS r FROM (SELECT ${names.map((x) => `${alias}.${x}`).join(', ')}, `
          + `${value.sql} AS s FROM ${set.from} AS ${alias}) AS ${scored}) AS ${ranked} WHERE ${ranked}.r <= ${n.v})` };
      }
      case 'FILTER': {
        const [src, cond] = this.argList('FILTER', e.args, 2, 2);
        const inner = this.tableExpr(src, ctx, 'FILTER');
        const alias = this.newAlias();
        const c = this.expr(cond, this.bindRow(ctx, inner, alias));
        return {
          cols: inner.cols,
          names: inner.names,
          from: `(SELECT * FROM ${inner.from} AS ${alias} WHERE ${this.condition('FILTER', c)})`,
        };
      }
    }
    return fail(`table function ${e.fn}`);
  }

  /**
   * The rows of T under ctx; each row binds every column that holds values. Context transition filters on all of
   * them, so an unavailable data column would under-filter: refused. Failed calculated columns are only skipped
   * (they derive from the row's other columns). `withBlank` (ALL(T)) adds T's (Blank) row when many-side keys are
   * unmatched; a plain table reference does not include it, as in DAX.
   */
  private wholeTable(t: string, ctx: FilterContext, withBlank = false): TableSet {
    const table = findTable(this.model, t)!;
    const unavailable = (c: Column) =>
      this.model.unsupported.some((u) => u.where.toLowerCase() === unavailableWhere(t, c.name));
    const missing = table.columns.find((c) => c.expression === undefined && unavailable(c));
    if (missing) fail(`iterating table ${t} whose column ${missing.name} is not available`);
    const cols = table.columns.filter((c) => !unavailable(c)).map((c) => ({ table: t, column: c.name }));
    const alias = this.newAlias();
    const { joins, preds } = propagatingFilter(this.model, ctx, t, alias);
    const source = withBlank ? frameSource(this.model, t, alias) : sqlIdent(t);
    const from = joins || preds.length || withBlank
      ? `(SELECT ${alias}.* FROM ${source} AS ${alias}${joins}${preds.length ? ` WHERE ${preds.join(' AND ')}` : ''})`
      : source;
    return { cols, names: cols.map((c) => c.column), from };
  }

  /**
   * The distinct value combinations of columns of one table, under ctx (or ignoring all filters when null), with the
   * table's (Blank) row when many-side keys are unmatched (DAX VALUES and ALL include it).
   */
  private distinctValues(cols: ColKey[], ctx: FilterContext | null): TableSet {
    const t = cols[0].table;
    const alias = this.newAlias();
    const select: string[] = [];
    const keys: string[] = [];
    cols.forEach((c, i) => {
      const v = `${alias}.${sqlIdent(c.column)}`;
      const text = isTextColumn(this.model, c);
      select.push(`${text ? `MIN(${v})` : v} AS "c${i}"`);
      keys.push(text ? `lower(${v})` : v);
    });
    return {
      cols,
      names: cols.map((_, i) => `c${i}`),
      from: `(SELECT ${select.join(', ')} FROM ${this.rowsOf(t, ctx ?? emptyContext(), alias, frameSource(this.model, t, alias))} GROUP BY ${keys.join(', ')})`,
    };
  }

  /** ctx extended with a row context over `set` aliased as `alias`. */
  private bindRow(ctx: FilterContext, set: TableSet, alias: string): FilterContext {
    const rowVars = new Map(ctx.rowVars);
    set.cols.forEach((c, i) => rowVars.set(colId(c), `${alias}.${sqlIdent(set.names[i])}`));
    return { filters: ctx.filters, groups: ctx.groups, rowVars };
  }

  /** SUMX/AVERAGEX/MINX/MAXX/COUNTX(table, e): an aggregate of e evaluated per row of the table. */
  private iterate(fn: string, args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    const [tbl, body] = this.argList(fn, args, 2, 2);
    const set = this.tableExpr(tbl, ctx, fn);
    const alias = this.newAlias();
    const e = this.expr(body, this.bindRow(ctx, set, alias));
    const allowed: Ty[] = fn === 'COUNTX' ? ['num', 'str', 'date', 'blank']
      : fn === 'MINX' || fn === 'MAXX' ? ['num', 'date', 'blank'] : ['num', 'blank'];
    this.requireTypes(fn, [e], allowed);
    const agg = { SUMX: 'SUM', AVERAGEX: 'AVG', MINX: 'MIN', MAXX: 'MAX', COUNTX: 'COUNT' }[fn];
    const sub = `(SELECT ${agg}(${e.sql}) FROM ${set.from} AS ${alias})`;
    if (fn === 'COUNTX') return { sql: `NULLIF(${sub}, 0)`, ty: 'num' };
    return { sql: sub, ty: (fn === 'MINX' || fn === 'MAXX') && e.ty === 'date' ? 'date' : 'num' };
  }

  /**
   * RANKX(table, e, [value], [order], [ties]). x = value (or e in the outer context), S = e per table row;
   * BLANK ranks as 0. DESC DENSE: 1 + COUNT(DISTINCT s) where s > x; SKIP counts rows; ASC reverses.
   */
  private rankx(args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    if (args.length < 2 || args.length > 5 || !args[0] || !args[1]) fail(`RANKX with ${args.length} arguments`);
    const [tbl, body, value, order, ties] = args;
    const kw = (x: DaxExpr | null | undefined, allowed: string[], dflt: string): string => {
      if (!x) return dflt;
      if (x.k === 'kw' && allowed.includes(x.v)) return x.v;
      return fail(`RANKX ${allowed.join('/')} argument that is not a keyword`);
    };
    const desc = kw(order, ['ASC', 'DESC'], 'DESC') === 'DESC';
    const dense = kw(ties, ['SKIP', 'DENSE'], 'SKIP') === 'DENSE';
    const set = this.tableExpr(tbl, ctx, 'RANKX');
    const alias = this.newAlias();
    const s = this.expr(body!, this.bindRow(ctx, set, alias));
    const x = this.expr(value ?? body!, ctx);
    this.requireTypes('RANKX', [s, x], ['num', 'blank']);
    const sv = this.newAlias();
    const xv = this.newAlias();
    return {
      sql: `(SELECT 1 + ${dense ? `COUNT(DISTINCT ${sv}.s)` : 'COUNT(*)'} `
        + `FROM (SELECT COALESCE(${s.sql}, 0) AS s FROM ${set.from} AS ${alias}) AS ${sv}, `
        + `(SELECT COALESCE(${x.sql}, 0) AS x) AS ${xv} WHERE ${sv}.s ${desc ? '>' : '<'} ${xv}.x)`,
      ty: 'num',
    };
  }

  /**
   * DATE(y, m, d) with DAX overflow rules: months and days roll over; years 0–1899 add 1900.
   * A negative year is an error in DAX: Unsupported when literal, an engine error at run time.
   */
  private date(args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    const raw = this.argList('DATE', args, 3, 3);
    if (raw[0].k === 'neg') fail('DATE with a negative year');
    const xs = raw.map((a) => this.expr(a, ctx));
    this.requireTypes('DATE', xs, ['num', 'blank']);
    const [y, m, d] = xs.map((x) => `CAST(trunc(${x.sql}) AS BIGINT)`);
    const year = `(CASE WHEN ${y} < 0 THEN error('Not supported yet: DATE with a negative year') `
      + `WHEN ${y} < 1900 THEN ${y} + 1900 ELSE ${y} END)`;
    return {
      sql: this.blankGuard('DATE', xs,
        `CAST(make_date(${year}, 1, 1) + to_months(${m} - 1) + to_days(${d} - 1) AS TIMESTAMP)`),
      ty: 'date',
    };
  }

  /** FORMAT(date, "…") for the day/month/year codes in FORMAT_CODES (en-US names); BLANK formats as "". */
  private format(args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    const [v, fmt] = this.argList('FORMAT', args, 2, 2);
    if (fmt.k !== 'str') return fail('FORMAT with a format that is not a text literal');
    // Day and month names (and separators) depend on the model culture; only en-US is implemented.
    const culture = this.model.culture.toLowerCase();
    if (culture !== 'en-us' && culture !== 'en') fail(`FORMAT in culture ${this.model.culture}`);
    const x = this.expr(v, ctx);
    if (x.ty === 'num') return this.formatNumber(x, fmt.v);
    if (x.ty !== 'date' && x.ty !== 'blank') fail(`FORMAT of a ${x.ty} value`);
    if (x.ty === 'blank') return { sql: "''", ty: 'str' };
    const parts: string[] = [];
    const re = /([dmy])\1*|[ ,\-/.]+/gyi;
    let m: RegExpExecArray | null;
    let pos = 0;
    while (pos < fmt.v.length && (re.lastIndex = pos, m = re.exec(fmt.v))) {
      const code = FORMAT_CODES[m[0].toLowerCase()];
      if (m[1] && !code) break;
      parts.push(m[1] ? code(x.sql) : sqlString(m[0]));
      pos = re.lastIndex;
    }
    if (pos < fmt.v.length || parts.length === 0) fail(`FORMAT string "${fmt.v}"`);
    return { sql: `(CASE WHEN ${x.sql} IS NULL THEN '' ELSE ${parts.join(' || ')} END)`, ty: 'str' };
  }

  /** FORMAT(number, "…") for whole numbers and decimals, with thousands separators, a percent sign or a `$` in front. */
  private formatNumber(x: Sql, fmt: string): Sql {
    const m = /^(\\?\$)?(#,##0|#,0|0)(\.0+)?(%)?$/.exec(fmt);
    if (!m) return fail(`FORMAT string "${fmt}"`);
    const digits = m[3] ? m[3].length - 1 : 0;
    const r = `${this.newAlias()}`;
    const text = `format('{:${m[2] === '0' ? '' : ','}.${digits}f}', abs(${r}.v))`;
    return {
      sql: `(SELECT CASE WHEN ${r}.v IS NULL THEN '' ELSE (CASE WHEN ${r}.v < 0 THEN '-' ELSE '' END) || ${sqlString(m[1] ? '$' : '')} || ${text} || ${sqlString(m[4] ?? '')} END `
        + `FROM (SELECT round(CAST(${x.sql} AS DOUBLE)${m[4] ? ' * 100' : ''}, ${digits}) AS v) AS ${r})`,
      ty: 'str',
    };
  }

  private aggregate(fn: string, args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    if (args.length !== 1 || !args[0]) fail(`${fn} expects one argument`);
    const arg = args[0]!;
    const alias = this.newAlias();
    let table: string;
    let inner: string;
    let ty: Ty = 'num';
    if (fn === 'COUNTROWS') {
      if (arg.k !== 'tableRef') return { sql: `NULLIF((SELECT COUNT(*) FROM ${this.tableExpr(arg, ctx, fn).from} AS ${alias}), 0)`, ty: 'num' };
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
        case 'MEDIAN': need(['num']); inner = `MEDIAN(${c})`; break;
        case 'MIN': need(['num', 'date']); inner = `MIN(${c})`; ty = cty; break;
        case 'MAX': need(['num', 'date']); inner = `MAX(${c})`; ty = cty; break;
        case 'COUNT': need(['num', 'str', 'date']); inner = `COUNT(${c})`; break;
        case 'COUNTA': inner = `COUNT(${c})`; break;
        // DAX DISTINCTCOUNT counts BLANK as one more value; text is compared case-insensitively.
        default: inner = `COUNT(DISTINCT ${cty === 'str' ? `lower(${c})` : c}) + CAST(COUNT(*) > COUNT(${c}) AS BIGINT)`;
      }
    }
    const sub = `(SELECT ${inner} FROM ${this.rowsOf(table, ctx, alias)})`;
    const isCount = fn === 'COUNTROWS' || fn === 'COUNT' || fn === 'COUNTA' || fn === 'DISTINCTCOUNT';
    return { sql: isCount ? `NULLIF(${sub}, 0)` : sub, ty };
  }

  private calculate(args: (DaxExpr | null)[], ctx: FilterContext): Sql {
    const body = args[0] ?? fail('CALCULATE without an expression');
    return this.expr(body, this.filtered(args.slice(1), ctx));
  }

  /** ctx as the filter arguments of CALCULATE change it. */
  private filtered(args: (DaxExpr | null)[], ctx: FilterContext): FilterContext {
    const removals: ((k: ColKey) => boolean)[] = [];
    const additions: ColFilter[] = [];
    // The columns each filter argument removes or overrides, for the valueFilterBehavior check below.
    const targets: { what: string; covers: (k: ColKey) => boolean; whole?: boolean }[] = [];
    for (const arg of args) {
      if (!arg) fail('CALCULATE filter argument is empty');
      const a = arg!;
      if (a.k === 'call' && (a.fn === 'ALL' || a.fn === 'REMOVEFILTERS')) {
        const t = this.allTarget(a.fn, a.args);
        removals.push(t.covers);
        targets.push({ what: a.fn, ...t });
      } else if (a.k === 'call' && a.fn === 'ALLEXCEPT') {
        const t = this.allExceptTarget(a.args);
        removals.push(t.covers);
        targets.push({ what: a.fn, ...t });
      } else if (a.k === 'call' && a.fn === 'ALLSELECTED') {
        const t = a.args.length ? this.allTarget(a.fn, a.args) : { covers: () => true, whole: true };
        removals.push(t.covers);
        targets.push({ what: a.fn, ...t });
        additions.push(...this.selectedFilters().filter((f) => t.covers(f.col)));
      } else if (this.givesRows(a)) {
        const set = this.tableExpr(a, ctx, 'CALCULATE filter');
        if (set.cols.length !== 1) fail('CALCULATE filter by rows of several columns');
        const [col] = set.cols;
        removals.push((k) => sameCol(k, col));
        targets.push({ what: 'filter', covers: (k) => sameCol(k, col) });
        const alias = this.newAlias();
        const same = (v: string) => (isTextColumn(this.model, col) ? `lower(${v})` : v);
        const v = same(`${alias}.${sqlIdent(set.names[0])}`);
        // IN is quicker than EXISTS; a blank among the rows keeps the blank ones.
        additions.push({ col, sql: (c) => `(COALESCE(${same(c)} IN (SELECT ${v} FROM ${set.from} AS ${alias}), FALSE) `
          + `OR (${c} IS NULL AND EXISTS (SELECT 1 FROM ${set.from} AS ${alias} WHERE ${v} IS NULL)))` });
      } else if (a.k === 'call' && a.fn === 'KEEPFILTERS') {
        if (a.args.length !== 1 || !a.args[0]) fail('CALCULATE filter KEEPFILTERS expects one argument');
        // KEEPFILTERS only intersects with the context: it removes no filter, so it is not a target.
        additions.push(this.booleanFilter(a.args[0]!));
      } else if (a.k === 'call' && DATE_SETS.has(a.fn)) {
        const { key, sql } = dateSet(a, (c) => this.visibleDays(c, ctx), () => this.newAlias(), (x) => {
          const d = this.expr(x, ctx);
          this.requireTypes(a.fn, [d], ['date']);
          return d.sql;
        });
        // The days replace every filter on the date table, not only those on its date column.
        const covers = (k: ColKey) => sameTable(k.table, key.table);
        removals.push(covers);
        targets.push({ what: a.fn, covers });
        additions.push({ col: key, sql: (c) => `COALESCE(${c} IN ${sql}, FALSE)` });
      } else {
        const f = this.booleanFilter(a);
        removals.push((k) => sameCol(k, f.col));
        additions.push(f);
        targets.push({ what: 'filter', covers: (k) => sameCol(k, f.col) });
      }
    }
    // Under valueFilterBehavior Automatic (Coalesced), filters on several columns of one table can act as one filter
    // on their combinations, so removing or overriding the filter on some of those columns is not modelled: refused
    // when a target column is in context together with another column of its table. A target column may be in
    // context as a context-transition filter (it overrode that column inside a coalesced filter); as the other column,
    // a context-transition filter is not part of a coalesced filter and is not counted.
    if (this.model.valueFilterBehavior !== 'independent') {
      const groups = ctx.groups.map((g) => g.col);
      const inContext = [...ctx.filters.map((f) => f.col), ...groups];
      const partners = [...ctx.filters.filter((f) => !f.fromRow).map((f) => f.col), ...groups];
      for (const t of targets) {
        // Once a whole table is cleared, nothing of a coalesced filter on it is left to take apart.
        for (const k of inContext.filter((x) => t.covers(x) && !targets.some((w) => w.whole && w.covers(x)))) {
          const other = partners.find((x) => sameTable(x.table, k.table) && !t.covers(x));
          if (other) {
            fail(`CALCULATE ${t.what} on ${k.table}[${k.column}] while ${other.table}[${other.column}] is filtered, `
              + `under valueFilterBehavior ${this.model.valueFilterBehavior}`);
          }
        }
      }
    }
    const inner = removeWhere(ctx, (k) => removals.some((r) => r(k)));
    inner.filters = [...inner.filters, ...additions];
    return inner;
  }

  /**
   * The days of a date table that ctx leaves visible. The column has to be the one side of an active relationship, or the
   * date of a table marked as a date table:
   * on any other date column DAX would keep the filters on the rest of the table, and give other numbers.
   */
  private visibleDays(c: Extract<DaxExpr, { k: 'col' }>, ctx: FilterContext): DateSet {
    const { key, column } = this.resolveColumn(c.table, c.name);
    const marked = findTable(this.model, key.table)?.dateColumn?.toLowerCase() === key.column.toLowerCase();
    const isKey = column.dataType === 'dateTime' && (marked || this.model.relationships.some((r) => r.isActive && sameCol({ table: r.toTable, column: r.toColumn }, key)));
    if (!isKey) fail(`a time comparison over ${key.table}[${key.column}], which is not the date of a related date table`);
    const alias = this.newAlias();
    const d = `${alias}.${sqlIdent(key.column)}`;
    const { joins, preds } = propagatingFilter(this.model, ctx, key.table, alias);
    return { key, sql: `(SELECT ${d} AS d FROM ${sqlIdent(key.table)} AS ${alias}${joins} WHERE ${[...preds, `${d} IS NOT NULL`].join(' AND ')})` };
  }

  private allTarget(fn: string, args: (DaxExpr | null)[]): { covers: (k: ColKey) => boolean; whole?: boolean } {
    if (args.length === 1 && args[0]?.k === 'tableRef') {
      // ALL(T) clears T's expanded table: T and the tables on the one side of its many → one relationships.
      const expanded = expandedTables(this.model, this.resolveTable(args[0].name));
      return { covers: (k) => expanded.some((t) => sameTable(k.table, t)), whole: true };
    }
    if (args.length > 0 && args.every((x) => x?.k === 'col')) {
      const cols = args.map((x) => {
        const c = x as Extract<DaxExpr, { k: 'col' }>;
        return this.resolveColumn(c.table, c.name).key;
      });
      if (cols.some((c) => !sameTable(c.table, cols[0].table))) fail(`CALCULATE filter ${fn} over columns of several tables`);
      return { covers: (k) => cols.some((c) => sameCol(c, k)) };
    }
    return fail(`CALCULATE filter ${fn} with these arguments`);
  }

  private allExceptTarget(args: (DaxExpr | null)[]): { covers: (k: ColKey) => boolean } {
    const [first, ...rest] = args;
    if (first?.k !== 'tableRef' || rest.length === 0) return fail('CALCULATE filter ALLEXCEPT with these arguments');
    const expanded = expandedTables(this.model, this.resolveTable(first.name));
    const inExpanded = (k: ColKey) => expanded.some((t) => sameTable(k.table, t));
    const keep = rest.map((x) => {
      if (x?.k !== 'col') return fail('CALCULATE filter ALLEXCEPT with a non-column argument');
      const key = this.resolveColumn(x.table, x.name).key;
      if (!inExpanded(key)) fail(`CALCULATE filter ALLEXCEPT keeping a column of an unrelated table`);
      return key;
    });
    return { covers: (k) => inExpanded(k) && !keep.some((c) => sameCol(c, k)) };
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
        case 'num': case 'str': case 'bool': case 'blank': case 'varRef': return;
        case 'call': return fail(`CALCULATE filter using ${x.fn}`);
        case 'bracket': return fail(`CALCULATE filter using [${x.name}]`);
        default: return fail(`CALCULATE filter using a ${x.k} expression`);
      }
    };
    visit(e);
    if (cols.length !== 1) fail(`CALCULATE filter referencing ${cols.length} columns`);
    const col = cols[0];
    // The filter is written out later, where other variables may be in scope.
    const vars = this.vars;
    const compile = (colSql: string) => this.withVars(vars, () =>
      this.expr(e, { filters: [], groups: [], rowVars: new Map([[colId(col), colSql]]) }));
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
        if (a.ty === 'date' || (b.ty === 'date' && op === '+')) return this.moveDate(op, a, b);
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
        this.requireTypes('operator &', [a, b], ['str', 'num', 'blank']);
        return { sql: `(${asText(a)} || ${asText(b)})`, ty: 'str' };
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

  /** A date and a number of days added to it or taken off. */
  private moveDate(op: string, a: Sql, b: Sql): Sql {
    const [d, n] = a.ty === 'date' ? [a, b] : [b, a];
    this.requireTypes(`operator ${op} on a date and`, [n], ['num', 'blank']);
    const move = `${this.dayOf(d)} ${op} to_microseconds(CAST(round(COALESCE(${n.sql}, 0) * 86400000000) AS BIGINT))`;
    return { sql: `(CASE WHEN ${d.sql} IS NULL AND ${n.sql} IS NULL THEN NULL ELSE CAST(${move} AS TIMESTAMP) END)`, ty: 'date' };
  }

  private compare(op: string, a: Sql, b: Sql): Sql {
    const tys = new Set([a.ty, b.ty].filter((t) => t !== 'blank'));
    if (tys.size > 1) fail(`comparison of ${a.ty} with ${b.ty}`);
    const ty = [...tys][0] ?? 'num';
    // DAX text comparison is case-insensitive; text ordering follows a collation we do not model.
    if (ty === 'str' && op !== '=' && op !== '==' && op !== '<>') fail(`text comparison ${op}`);
    const wrap = (s: string) => (ty === 'str' ? `lower(${s})` : s);
    if (op === '==') return { sql: `(${wrap(a.sql)} IS NOT DISTINCT FROM ${wrap(b.sql)})`, ty: 'bool' };
    // A blank date counts as day 0, 30 December 1899.
    const dflt = ty === 'str' ? "''" : ty === 'bool' ? 'FALSE' : ty === 'date' ? DAY_ZERO : '0';
    return {
      sql: `(${wrap(`COALESCE(${a.sql}, ${dflt})`)} ${op} ${wrap(`COALESCE(${b.sql}, ${dflt})`)})`,
      ty: 'bool',
    };
  }

  /** `source AS alias` with the joins and WHERE that restrict it to the rows of table t under ctx. */
  private rowsOf(t: string, ctx: FilterContext, alias: string, source = sqlIdent(t)): string {
    const { joins, preds } = propagatingFilter(this.model, ctx, t, alias);
    return `${source} AS ${alias}${joins}${preds.length ? ` WHERE ${preds.join(' AND ')}` : ''}`;
  }

  /** SELECT items and GROUP BY keys for grouping columns read from the given alias per table. */
  private frameColumns(groups: Grouping[], aliasOf: (g: Grouping) => string): { cols: string[]; keys: string[] } {
    const cols: string[] = [];
    const keys: string[] = [];
    for (const g of groups) {
      const c = `${aliasOf(g)}.${sqlIdent(g.col.column)}`;
      const text = isTextColumn(this.model, g.col);
      cols.push(`${text ? `MIN(${c})` : c} AS ${sqlIdent(g.frameAlias)}`);
      keys.push(text ? `lower(${c})` : c);
    }
    return { cols, keys };
  }

  /**
   * The grouping frame. With measures: the distinct grouping values per table under the filters that reach that
   * table (plus its (Blank) row for unmatched keys), cross-joined; combinations where every measure is BLANK are
   * dropped later, as SUMMARIZECOLUMNS does. Without measures, columns of several tables: the combinations that
   * exist through the relationships (see existingCombinations). Text columns group case-insensitively, shown by a
   * representative value (MIN).
   */
  private frame(groups: Grouping[], filters: ColFilter[], hasMeasures = true): string {
    if (groups.length === 0) return '(SELECT 1 AS "one")';
    const tables: string[] = [];
    for (const g of groups) if (!tables.some((t) => sameTable(t, g.col.table))) tables.push(g.col.table);
    const ctx: FilterContext = { filters, groups: [], rowVars: new Map() };
    if (tables.length > 1 && !hasMeasures) return this.existingCombinations(tables, groups, ctx);
    const parts = tables.map((t) => {
      const alias = this.newAlias();
      const { cols, keys } = this.frameColumns(groups.filter((g) => sameTable(g.col.table, t)), () => alias);
      return `(SELECT ${cols.join(', ')} FROM ${this.rowsOf(t, ctx, alias, frameSource(this.model, t, alias))} `
        + `GROUP BY ${keys.join(', ')})`;
    });
    return parts.length === 1 ? parts[0] : `(SELECT * FROM ${parts.map((p, i) => `${p} AS fr${i}`).join(' CROSS JOIN ')})`;
  }

  /**
   * The value combinations of grouping columns from several tables that exist through the relationships: rows of
   * the one grouping table from which every other grouping table is reached by a single many → one path, LEFT
   * JOINed along those paths (an unmatched key gives the (Blank) member's NULLs). Other shapes are refused.
   */
  private existingCombinations(tables: string[], groups: Grouping[], ctx: FilterContext): string {
    const base = tables.find((b) => tables.every((t) => sameTable(t, b) || manyToOnePaths(this.model, b, t).length > 0));
    if (base === undefined) return fail('columns from related tables that are not on one many-to-one path');
    const baseAlias = this.newAlias();
    const aliases = new Map<string, string>([[base.toLowerCase(), baseAlias]]);
    const filter = propagatingFilter(this.model, ctx, base, baseAlias);
    let joins = filter.joins;
    const preds = [...filter.preds];
    for (const t of tables) {
      if (sameTable(t, base)) continue;
      const paths = manyToOnePaths(this.model, base, t);
      if (paths.length > 1) fail(`ambiguous relationship path from ${base} to ${t}`);
      let prev = baseAlias;
      for (const r of paths[0]) {
        const alias = this.newAlias();
        const { join, guard } = manyToOneJoin(this.model, r, prev, alias);
        joins += join;
        preds.push(guard);
        prev = alias;
      }
      aliases.set(t.toLowerCase(), prev);
      // Filters that reach t without reaching the base table (through a both-directions relationship). For filters
      // that do reach the base table this repeats joins already implied by the base's predicates: redundant, but
      // correct, and it keeps the both-directions case without a separate check.
      const reaching = propagatingFilter(this.model, ctx, t, prev);
      joins += reaching.joins;
      preds.push(...reaching.preds);
    }
    const { cols, keys } = this.frameColumns(groups, (g) => aliases.get(g.col.table.toLowerCase())!);
    const where = preds.length ? ` WHERE ${preds.join(' AND ')}` : '';
    return `(SELECT ${cols.join(', ')} FROM ${sqlIdent(base)} AS ${baseAlias}${joins}${where} `
      + `GROUP BY ${keys.join(', ')})`;
  }

  private measureList(q: VisualQuery, ctx: FilterContext, types?: Map<string, Ty>): string[] {
    return q.measures.map((m) => {
      const e = this.expr(m.expr, ctx);
      types?.set(m.key, e.ty);
      return `${e.sql} AS ${sqlIdent(m.key)}`;
    });
  }

  query(q: VisualQuery): CompiledQuery {
    if (q.groupBy.length === 0 && q.measures.length === 0) fail('query without columns or measures');
    const keys = q.measures.map((m) => m.key);
    const shown = q.measures.filter((m) => !m.hidden).map((m) => m.key);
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
    // Power BI refuses a visual that combines columns of unrelated tables without a measure.
    if (shown.length === 0 && groupTables.some((t) => !tablesConnected(this.model, groupTables[0], t))) {
      fail('columns from unrelated tables');
    }
    const ctx: FilterContext = { filters, groups, rowVars: new Map() };
    this.selected = q.measureFilters.length ? 'ALLSELECTED in a visual filtered by a measure' : filters;

    const measureTypes = new Map<string, Ty>();
    const select = [
      ...groups.map((g) => `${FRAME_ALIAS}.${sqlIdent(g.frameAlias)} AS ${sqlIdent(g.frameAlias)}`),
      ...this.measureList(q, ctx, measureTypes),
    ];
    // Power BI sorts text case-insensitively; the original value breaks ties so the order stays deterministic.
    const isText = (key: string) => {
      const g = groups.find((x) => x.frameAlias === key);
      return g ? isTextColumn(this.model, g.col) : measureTypes.get(key) === 'str';
    };
    /** What a grouping is sorted by: its column's sort column, which has one value for each of its own. */
    const sortColumn = (key: string): string | undefined => {
      const g = groups.find((x) => x.frameAlias === key);
      const by = g && this.resolveColumn(g.col.table, g.col.column).column.sortByColumn;
      if (!g || !by) return undefined;
      const sorted = this.resolveColumn(g.col.table, by).key;
      const s = this.newAlias();
      const [own, shownAs] = [`${s}.${sqlIdent(g.col.column)}`, ref(key)].map((x) => (isTextColumn(this.model, g.col) ? `lower(${x})` : x));
      const v = `MIN(${s}.${sqlIdent(sorted.column)})`;
      return `(SELECT ${isTextColumn(this.model, sorted) ? `lower(${v})` : v} FROM ${sqlIdent(g.col.table)} AS ${s} WHERE ${own} = ${shownAs})`;
    };
    const sortKey = (key: string, dirNulls: string): string => {
      const by = sortColumn(key);
      return by ? `${by}${dirNulls}, ${plainKey(key, dirNulls)}` : plainKey(key, dirNulls);
    };
    const plainKey = (key: string, dirNulls: string) =>
      (isText(key) ? `lower(${ref(key)})${dirNulls}, ${ref(key)}${dirNulls}` : `${ref(key)}${dirNulls}`);
    const inner = `SELECT ${select.join(', ')} FROM ${this.frame(groups, filters, shown.length > 0)} AS ${FRAME_ALIAS}`;
    const ref = (k: string) => `r.${sqlIdent(k)}`;
    const where: string[] = [];
    const blank = shown.length ? `(${shown.map((k) => `${ref(k)} IS NULL`).join(' AND ')})` : undefined;
    if (blank) where.push(`NOT ${blank}`);
    const passes = q.measureFilters.map((mf) => {
      if (!keys.includes(mf.key)) fail(`filter on unknown measure key '${mf.key}'`);
      return `(${mf.cond(ref(mf.key))})`;
    });
    // One CASE, so that a group without a value never reaches the refusal.
    if (q.leavesOut !== undefined && passes.length) {
      where.splice(0, where.length, `(CASE WHEN ${blank ?? 'FALSE'} THEN FALSE WHEN ${passes.join(' AND ')} THEN TRUE `
        + `ELSE error(${sqlString(`Not supported yet: ${q.leavesOut}`)}) END)`);
    } else where.push(...passes);
    const sortable = [...groups.map((g) => g.frameAlias), ...keys];
    const order = q.orderBy.map((o) => {
      if (!sortable.includes(o.key)) fail(`sort on unknown key '${o.key}'`);
      const nulls = o.nulls === undefined ? '' : o.nulls === 'first' ? ' NULLS FIRST' : ' NULLS LAST';
      return sortKey(o.key, ` ${o.dir === 'desc' ? 'DESC' : 'ASC'}${nulls}`);
    });
    // Deterministic order: break ties by the grouping keys.
    if (order.length) {
      for (const g of groups) if (!q.orderBy.some((o) => o.key === g.frameAlias)) order.push(sortKey(g.frameAlias, ' ASC'));
    }
    if (q.limit !== undefined && !(Number.isSafeInteger(q.limit) && q.limit >= 0)) fail(`limit ${q.limit}`);
    let sql = `SELECT * FROM (${inner}) AS r`;
    if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
    if (order.length) sql += ` ORDER BY ${order.join(', ')}`;
    if (q.limit !== undefined) sql += ` LIMIT ${q.limit}`;

    if (!q.totals || shown.length === 0) return { sql };
    // A total under visual filters on measures covers only the surviving groups; not modelled yet.
    if (q.measureFilters.length && groups.length) fail('totals with visual filters on measures');
    if (q.limit !== undefined && groups.length) fail('totals with a row limit');
    const totalsCtx: FilterContext = { filters, groups: [], rowVars: new Map() };
    const totalsSql = `SELECT ${this.measureList(q, totalsCtx).join(', ')} FROM ${this.frame([], filters)} AS ${FRAME_ALIAS}`;
    return { sql, totalsSql };
  }
}

/**
 * Compiles a calculated column's expression in the row context of `table`, where `T[c]` is the current row's
 * value, read as `"T"."c"` (so the result fits `UPDATE "T" SET …`). `columns` are the columns that hold values.
 * Throws UnsupportedError.
 */
export function compileRowExpression(model: Model, table: string, columns: string[], e: DaxExpr): { sql: string; ty: Ty } {
  const rowVars = new Map(columns.map((c) => [colId({ table, column: c }), `${sqlIdent(table)}.${sqlIdent(c)}`]));
  return new SqlCompiler(model).expr(e, { filters: [], groups: [], rowVars });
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
