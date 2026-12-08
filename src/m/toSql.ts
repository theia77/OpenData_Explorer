import { sqlIdent, sqlString } from '../engine/engine';
import type { Column, DataType, Table } from '../model/types';
import { MSyntaxError, parseM, type MExpr } from './parse';

export interface FileNeed { originalPath: string; fileName: string; encoding: number }

export type LoadPlan =
  | { ok: true; needs: FileNeed[]; sql(registered: Map<string, string>): string[] }
  | { ok: false; reason: string };

class PlanError extends Error {}

/** M type names (as `Int64.Type` or `type number`) to DuckDB types. DOUBLE parsing assumes '.' as decimal separator (en-US / en-IN). */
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

const MODEL_TYPE_MAP: Record<DataType, string> = {
  int64: 'BIGINT',
  double: 'DOUBLE',
  decimal: 'DECIMAL(19,4)',
  string: 'VARCHAR',
  boolean: 'BOOLEAN',
  dateTime: 'TIMESTAMP',
};

type Registered = Map<string, string>;
interface Rel { kind: 'rel'; sql(reg: Registered): string; cols: string[] | null }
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
      else if (f.name === 'Encoding' && f.value.k === 'num') encoding = f.value.value;
      else if (f.name === 'QuoteStyle' && f.value.k === 'id') quote = f.value.name === 'QuoteStyle.None' ? '' : '"';
    }
    if (!this.needs.some((n) => n.originalPath === src.path)) {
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
      sql: (reg) => {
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
    const casts: Array<[string, string]> = [];
    for (const item of list.items) {
      if (item.k !== 'list' || item.items.length !== 2) throw new PlanError('M function Table.TransformColumnTypes (bad type pair)');
      const name = strOf(item.items[0], 'column name');
      if (src.cols && !src.cols.includes(name)) throw new PlanError(`column ${name} not found in source`);
      casts.push([name, typeOf(item.items[1])]);
    }
    if (casts.length === 0) return src;
    const repl = casts.map(([n, t]) => `TRY_CAST(${sqlIdent(n)} AS ${t}) AS ${sqlIdent(n)}`).join(', ');
    return { kind: 'rel', cols: src.cols, sql: (reg) => `SELECT * REPLACE (${repl}) FROM (${src.sql(reg)})` };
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
    return { kind: 'rel', cols: cols.map((c) => c.name), sql: () => sql };
  }
}

function loadedColumns(table: Table): Column[] {
  return table.columns.filter((c) => c.expression === undefined);
}

/**
 * Turns a table's M partition into DuckDB statements. Plan time knows no file contents, so a column
 * that is missing from a CSV header (or a type step naming one) surfaces as a DuckDB binder error
 * when the SQL runs, never as a silent NULL column. Inline `#table` sources are checked here.
 */
export function planPartition(table: Table): LoadPlan {
  const p = table.partitions[0];
  if (!p) return { ok: false, reason: `table ${table.name} has no partition` };
  if (p.kind !== 'm') return { ok: false, reason: `partition kind ${p.kind}` };
  try {
    const planner = new Planner();
    const val = planner.eval(parseM(p.expression));
    if (val.kind !== 'rel' && val.kind !== 'csv') throw new PlanError('M result is not a table');
    const rel = planner.toRel(val);
    const cols = loadedColumns(table);
    const picked = cols.map((c) => c.sourceColumn ?? c.name);
    if (rel.cols) {
      for (const s of picked) if (!rel.cols.includes(s)) throw new PlanError(`column ${s} not found in source`);
    }
    const select = cols.map((c, i) => `${sqlIdent(picked[i])} AS ${sqlIdent(c.name)}`).join(', ');
    return {
      ok: true,
      needs: planner.needs,
      sql: (reg) => [`CREATE OR REPLACE TABLE ${sqlIdent(table.name)} AS SELECT ${select} FROM (${rel.sql(reg)})`],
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
