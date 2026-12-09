import { sqlIdent, sqlString } from '../engine/engine';
import type { Column, DataType, Table } from '../model/types';
import { MSyntaxError, parseM, type MExpr } from './parse';

export interface FileNeed { originalPath: string; fileName: string; encoding: number }

export type LoadPlan =
  | {
      ok: true;
      needs: FileNeed[];
      sql(registered: Map<string, string>): string[];
      /**
       * Present when the partition casts column types. One SELECT returning a row (`column`, `failed`)
       * per typed column whose source text was non-empty but became NULL under TRY_CAST. Run after sql(),
       * before cleanupSql().
       */
      castCheckSql?(registered: Map<string, string>): string;
      /** Statements dropping the staging table that castCheckSql reads. */
      cleanupSql?(): string[];
    }
  | { ok: false; reason: string };

class PlanError extends Error {}

/** M type names (as `Int64.Type` or `type number`) to DuckDB types. See cultureProblem for the parsing they assume. */
const TYPE_MAP: Record<string, string> = {
  'Int64.Type': 'BIGINT',
  number: 'DOUBLE',
  'Number.Type': 'DOUBLE',
  'Currency.Type': 'DECIMAL(19,4)',
  decimal: 'DECIMAL(19,4)',
  text: 'VARCHAR',
  logical: 'BOOLEAN',
  date: 'DATE',
  datetime: 'TIMESTAMP',
};

export const MODEL_TYPE_MAP: Record<DataType, string> = {
  int64: 'BIGINT',
  double: 'DOUBLE',
  decimal: 'DECIMAL(19,4)',
  string: 'VARCHAR',
  boolean: 'BOOLEAN',
  dateTime: 'TIMESTAMP',
};

const NUMERIC_TYPES = new Set(['BIGINT', 'DOUBLE', 'DECIMAL(19,4)']);
const DATE_TYPES = new Set(['DATE', 'TIMESTAMP']);

/**
 * Why text cannot be cast to `duckType` the way Power BI parses it in `culture`, if it cannot. DuckDB parses numbers
 * with '.' as the decimal separator and dates year first (ISO); Power BI uses the culture's.
 */
function cultureProblem(duckType: string, culture: string): string | undefined {
  if (!NUMERIC_TYPES.has(duckType) && !DATE_TYPES.has(duckType)) return undefined;
  try {
    if (NUMERIC_TYPES.has(duckType)) {
      const sep = new Intl.NumberFormat(culture).formatToParts(1.5).find((p) => p.type === 'decimal')?.value;
      return sep === '.' ? undefined : `numbers in source culture ${culture} (decimal separator '${sep ?? '?'}')`;
    }
    const order = new Intl.DateTimeFormat(culture).formatToParts(new Date(2001, 10, 22))
      .filter((p) => p.type === 'year' || p.type === 'month' || p.type === 'day').map((p) => p.type).join('-');
    return order === 'year-month-day' ? undefined : `dates in source culture ${culture} (${order} order)`;
  } catch {
    return `source culture ${culture}`;
  }
}

type Registered = Map<string, string>;
/** `base` yields the relation before type casts; `casts` (column, DuckDB type) are applied on top of it. */
interface Rel { kind: 'rel'; base(reg: Registered): string; casts: Array<[string, string]>; cols: string[] | null }
interface Csv { kind: 'csv'; path: string; delim: string; quote: string; header: boolean }
type Val = { kind: 'file'; path: string } | Csv | Rel;

function duckType(m: string): string {
  const t = TYPE_MAP[m];
  if (!t) throw new PlanError(`M type ${m}`);
  return t;
}

function typeOf(e: MExpr): string {
  if (e.k === 'type') return duckType(e.name);
  if (e.k === 'id') return duckType(e.name);
  throw new PlanError('M type expression');
}

function strOf(e: MExpr, what: string): string {
  if (e.k !== 'str') throw new PlanError(`M ${what} must be a text literal`);
  return e.value;
}

class Planner {
  needs: FileNeed[] = [];
  private env = new Map<string, Val>();

  constructor(private culture: string) {}

  eval(e: MExpr): Val {
    switch (e.k) {
      case 'let': {
        for (const b of e.bindings) this.env.set(b.name, this.eval(b.value));
        return this.eval(e.body);
      }
      case 'id': {
        const v = this.env.get(e.name);
        if (!v) throw new PlanError(`M identifier ${e.name}`);
        return v;
      }
      case 'call':
        return this.call(e);
      default:
        throw new PlanError(`M expression ${e.k}`);
    }
  }

  private call(e: Extract<MExpr, { k: 'call' }>): Val {
    if (e.fn.k !== 'id') throw new PlanError('M call target');
    const fn = e.fn.name;
    const a = e.args;
    switch (fn) {
      case 'File.Contents':
        return { kind: 'file', path: strOf(a[0], 'File.Contents path') };
      case 'Csv.Document':
        return this.csv(a);
      case 'Table.PromoteHeaders': {
        const src = this.eval(a[0]);
        if (src.kind !== 'csv') throw new PlanError('M function Table.PromoteHeaders (only directly after Csv.Document)');
        return { ...src, header: true };
      }
      case 'Table.TransformColumnTypes':
        return this.transformTypes(a);
      case '#table':
        return this.inlineTable(a);
      default:
        throw new PlanError(`M function ${fn}`);
    }
  }

  private csv(a: MExpr[]): Csv {
    const src = this.eval(a[0]);
    if (src.kind !== 'file') throw new PlanError('M function Csv.Document (source is not File.Contents)');
    const opts = a[1];
    if (!opts || opts.k !== 'record') throw new PlanError('M function Csv.Document (options record required)');
    let delim = ',';
    let encoding = 65001;
    let quote = '"';
    for (const f of opts.fields) {
      if (f.name === 'Delimiter') delim = strOf(f.value, 'Delimiter');
      else if (f.name === 'Columns') {
        // Not enforced: columns are selected by header name, so a width mismatch fails loudly at run time.
        if (f.value.k !== 'num') throw new PlanError('M Csv.Document option Columns must be a number');
      } else if (f.name === 'Encoding') {
        if (f.value.k === 'num') encoding = f.value.value;
        else if (f.value.k === 'id' && f.value.name === 'TextEncoding.Utf8') encoding = 65001;
        else if (f.value.k === 'id' && f.value.name === 'TextEncoding.Windows') encoding = 1252;
        else throw new PlanError('M Csv.Document option Encoding');
      } else if (f.name === 'QuoteStyle') {
        if (f.value.k === 'id' && f.value.name === 'QuoteStyle.None') quote = '';
        else if (f.value.k === 'id' && f.value.name === 'QuoteStyle.Csv') quote = '"';
        else throw new PlanError('M Csv.Document option QuoteStyle');
      } else throw new PlanError(`M Csv.Document option ${f.name}`);
    }
    const known = this.needs.find((n) => n.originalPath === src.path);
    if (known && known.encoding !== encoding) throw new PlanError(`file ${src.path} is read with two different encodings`);
    if (!known) {
      this.needs.push({ originalPath: src.path, fileName: src.path.split(/[\\/]/).pop() ?? src.path, encoding });
    }
    return { kind: 'csv', path: src.path, delim, quote, header: false };
  }

  toRel(v: Val): Rel {
    if (v.kind === 'rel') return v;
    if (v.kind === 'file') throw new PlanError('M value File.Contents is not a table');
    return {
      kind: 'rel',
      cols: null,
      casts: [],
      base: (reg) => {
        const name = reg.get(v.path);
        if (name === undefined) throw new Error(`File not registered: ${v.path}`);
        // null_padding keeps short rows (Power BI pads them with null) instead of failing.
        return `SELECT * FROM read_csv(${sqlString(name)}, header=${v.header}, all_varchar=true, delim=${sqlString(v.delim)}, quote=${sqlString(v.quote)}, null_padding=true)`;
      },
    };
  }

  private transformTypes(a: MExpr[]): Rel {
    const src = this.toRel(this.eval(a[0]));
    const list = a[1];
    if (!list || list.k !== 'list') throw new PlanError('M function Table.TransformColumnTypes (type list required)');
    const cultureArg = a[2];
    if (cultureArg && cultureArg.k !== 'str') throw new PlanError('M function Table.TransformColumnTypes (culture must be a text literal)');
    const culture = cultureArg ? cultureArg.value : this.culture;
    const casts: Array<[string, string]> = [];
    for (const item of list.items) {
      if (item.k !== 'list' || item.items.length !== 2) throw new PlanError('M function Table.TransformColumnTypes (bad type pair)');
      const name = strOf(item.items[0], 'column name');
      if (src.cols && !src.cols.includes(name)) throw new PlanError(`column ${name} not found in source`);
      const t = typeOf(item.items[1]);
      const problem = cultureProblem(t, culture);
      if (problem) throw new PlanError(problem);
      casts.push([name, t]);
    }
    const merged = new Map(src.casts);
    for (const [n, t] of casts) merged.set(n, t);
    return { ...src, casts: [...merged] };
  }

  private inlineTable(a: MExpr[]): Rel {
    const [type, rows] = a;
    if (!type || type.k !== 'tableType' || !rows || rows.k !== 'list') throw new PlanError('M function #table (type table [...] and row list required)');
    const cols = type.columns.map((c) => ({ name: c.name, type: duckType(c.type) }));
    const literal = (c: MExpr): string => {
      if (c.k === 'str') return sqlString(c.value);
      if (c.k === 'num') return c.text;
      if (c.k === 'bool') return c.value ? 'TRUE' : 'FALSE';
      if (c.k === 'null') return 'NULL';
      throw new PlanError('M #table cell must be a literal');
    };
    const tuples = rows.items.map((r) => {
      if (r.k !== 'list' || r.items.length !== cols.length) throw new PlanError('M #table row does not match the column count');
      return `(${r.items.map(literal).join(', ')})`;
    });
    const select = cols.map((c, i) => `TRY_CAST(c${i} AS ${c.type}) AS ${sqlIdent(c.name)}`).join(', ');
    const empty = cols.map((c) => `CAST(NULL AS ${c.type}) AS ${sqlIdent(c.name)}`).join(', ');
    const sql = tuples.length
      ? `SELECT ${select} FROM (VALUES ${tuples.join(', ')}) AS v(${cols.map((_, i) => `c${i}`).join(', ')})`
      : `SELECT ${empty} WHERE FALSE`;
    return { kind: 'rel', cols: cols.map((c) => c.name), casts: [], base: () => sql };
  }
}

function loadedColumns(table: Table): Column[] {
  return table.columns.filter((c) => c.expression === undefined);
}

/**
 * Turns a table's M partition into DuckDB statements. Plan time knows no file contents, and model
 * columns are selected by header name (not position; `Columns=N` is not enforced). A column missing
 * from a CSV header, or a type step naming one, therefore fails loudly as a DuckDB binder error when
 * the SQL runs, never as a silent NULL column. Inline `#table` sources are checked here. `culture` is the model's
 * sourceQueryCulture: type steps that parse text the way DuckDB would not in that culture are Unsupported.
 */
export function planPartition(table: Table, culture = 'en-US'): LoadPlan {
  const p = table.partitions[0];
  if (!p) return { ok: false, reason: `table ${table.name} has no partition` };
  if (p.kind !== 'm') return { ok: false, reason: `partition kind ${p.kind}` };
  try {
    const planner = new Planner(culture);
    const val = planner.eval(parseM(p.expression));
    if (val.kind !== 'rel' && val.kind !== 'csv') throw new PlanError('M result is not a table');
    const rel = planner.toRel(val);
    const cols = loadedColumns(table);
    const picked = cols.map((c) => c.sourceColumn ?? c.name);
    if (rel.cols) {
      for (const s of picked) if (!rel.cols.includes(s)) throw new PlanError(`column ${s} not found in source`);
    }
    const select = cols.map((c, i) => `${sqlIdent(picked[i])} AS ${sqlIdent(c.name)}`).join(', ');
    const create = (from: string) => `CREATE OR REPLACE TABLE ${sqlIdent(table.name)} AS SELECT ${select} FROM (${from})`;
    if (rel.casts.length === 0) {
      return { ok: true, needs: planner.needs, sql: (reg) => [create(rel.base(reg))] };
    }
    // Stage the uncast text so castCheckSql can compare it with the TRY_CAST result.
    const stage = sqlIdent(`__stage_${table.name}`);
    const repl = rel.casts.map(([n, t]) => `TRY_CAST(${sqlIdent(n)} AS ${t}) AS ${sqlIdent(n)}`).join(', ');
    const checks = rel.casts
      .filter(([, t]) => t !== 'VARCHAR')
      .map(
        ([n, t]) =>
          `SELECT ${sqlString(n)} AS "column", COUNT(*) FILTER (WHERE trim(CAST(${sqlIdent(n)} AS VARCHAR)) <> '' AND TRY_CAST(${sqlIdent(n)} AS ${t}) IS NULL) AS failed FROM ${stage}`,
      );
    return {
      ok: true,
      needs: planner.needs,
      sql: (reg) => [
        `CREATE OR REPLACE TABLE ${stage} AS ${rel.base(reg)}`,
        create(`SELECT * REPLACE (${repl}) FROM ${stage}`),
      ],
      ...(checks.length
        ? { castCheckSql: () => `SELECT * FROM (${checks.join(' UNION ALL ')}) WHERE failed > 0` }
        : {}),
      cleanupSql: () => [`DROP TABLE IF EXISTS ${stage}`],
    };
  } catch (e) {
    if (e instanceof PlanError) return { ok: false, reason: e.message };
    if (e instanceof MSyntaxError) return { ok: false, reason: e.message };
    throw e;
  }
}

/** The declared (non-calculated) columns with no rows, for tables whose data could not be loaded. */
export function emptyTableSql(table: Table): string {
  const cols = loadedColumns(table).map((c) => `${sqlIdent(c.name)} ${MODEL_TYPE_MAP[c.dataType]}`);
  return `CREATE OR REPLACE TABLE ${sqlIdent(table.name)} (${cols.join(', ')})`;
}

/** Re-encodes file bytes to UTF-8 for DuckDB. Supports code page 1252 and 65001 (UTF-8, BOM stripped); throws otherwise. */
export function decodeForDuckDb(bytes: Uint8Array, encoding: number): Uint8Array {
  if (encoding === 1252) return new TextEncoder().encode(new TextDecoder('windows-1252').decode(bytes));
  if (encoding === 65001) {
    return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  }
  throw new Error(`Unsupported file encoding ${encoding}`);
}
