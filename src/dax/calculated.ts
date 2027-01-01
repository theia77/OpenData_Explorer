import { sqlIdent, sqlString, type Engine } from '../engine/engine';
import { MODEL_TYPE_MAP } from '../m/toSql';
import { findColumn } from '../model/load';
import type { Column, DataType, Model, Table, UnsupportedItem } from '../model/types';
import type { DaxExpr } from './ast';
import { compileRowExpression, SqlCompiler, unavailableWhere, type Ty } from './compile';
import { emptyContext, UnsupportedError } from './context';
import { DaxSyntaxError, parseDax } from './parse';

const DATATABLE_TYPES: Record<string, DataType> = {
  STRING: 'string', INTEGER: 'int64', DOUBLE: 'double', CURRENCY: 'decimal', BOOLEAN: 'boolean', DATETIME: 'dateTime',
};
const TY_OF: Record<DataType, Ty> = {
  int64: 'num', double: 'num', decimal: 'num', string: 'str', boolean: 'bool', dateTime: 'date',
};
const fail = (reason: string): never => { throw new UnsupportedError(reason); };

function parse(text: string): DaxExpr {
  try {
    return parseDax(text);
  } catch (err) {
    if (err instanceof DaxSyntaxError) return fail(`DAX syntax: ${err.message}`);
    throw err;
  }
}

/** A literal cell of a DATATABLE or table constructor as a SQL value of the given type. */
function literal(cell: DaxExpr, type: DataType): string {
  const sqlType = MODEL_TYPE_MAP[type];
  if (cell.k === 'blank') return `CAST(NULL AS ${sqlType})`;
  const num = cell.k === 'num' ? cell.v : cell.k === 'neg' && cell.e.k === 'num' ? -cell.e.v : undefined;
  if (num !== undefined && (type === 'double' || type === 'decimal' || (type === 'int64' && Number.isSafeInteger(num)))) {
    return `CAST(${num} AS ${sqlType})`;
  }
  if (cell.k === 'str' && (type === 'string' || type === 'dateTime')) return `CAST(${sqlString(cell.v)} AS ${sqlType})`;
  if (cell.k === 'bool' && type === 'boolean') return cell.v ? 'TRUE' : 'FALSE';
  return fail(`value of type ${cell.k} in a ${type} column`);
}

/** The type of a table-constructor column, inferred from its cells. */
function inferType(cells: DaxExpr[]): DataType {
  const kinds = new Set(cells.filter((c) => c.k !== 'blank').map((c) => (c.k === 'neg' ? c.e.k : c.k)));
  if (kinds.size > 1) fail('table constructor column mixing value types');
  const [kind] = [...kinds];
  if (kind === 'num') {
    const ints = cells.every((c) => c.k === 'blank' || Number.isSafeInteger(c.k === 'neg' && c.e.k === 'num' ? c.e.v : (c as { v: number }).v));
    return ints ? 'int64' : 'double';
  }
  if (kind === 'str' || kind === undefined) return 'string';
  if (kind === 'bool') return 'boolean';
  return fail(`table constructor value ${kind}`);
}

/** The rows DATATABLE(name, TYPE, …, {{…}}) or a table constructor {…} writes out; undefined for any other formula. */
function constantRows(e: DaxExpr): { names: string[]; types: DataType[]; rows: DaxExpr[][] } | undefined {
  let names: string[];
  let types: DataType[];
  let rows: DaxExpr[][];
  if (e.k === 'call' && e.fn === 'DATATABLE') {
    const args = e.args;
    const last = args[args.length - 1];
    if (args.length < 3 || args.length % 2 === 0 || last?.k !== 'list') return fail('DATATABLE with these arguments');
    names = [];
    types = [];
    for (let i = 0; i + 1 < args.length; i += 2) {
      const [n, t] = [args[i], args[i + 1]];
      if (n?.k !== 'str' || t?.k !== 'kw' || !DATATABLE_TYPES[t.v]) return fail('DATATABLE column declaration');
      names.push(n.v);
      types.push(DATATABLE_TYPES[t.v]);
    }
    rows = last.items;
  } else if (e.k === 'list') {
    const width = e.items[0]?.length ?? 1;
    names = width === 1 ? ['Value'] : Array.from({ length: width }, (_, i) => `Value${i + 1}`);
    rows = e.items;
    if (rows.some((r) => r.length !== width)) fail('table constructor rows of different lengths');
    types = names.map((_, i) => inferType(rows.map((r) => r[i])));
  } else return undefined;
  if (rows.some((r) => r.length !== names.length)) fail('calculated table row with the wrong number of values');
  return { names, types, rows };
}

/** Such a formula as a SELECT of its rows. */
export function constantTable(e: DaxExpr): { names: string[]; select: string } | undefined {
  const t = constantRows(e);
  if (!t) return undefined;
  const cast = t.names.map((n, i) => `CAST(NULL AS ${MODEL_TYPE_MAP[t.types[i]]}) AS ${sqlIdent(n)}`).join(', ');
  if (t.rows.length === 0) return { names: t.names, select: `SELECT ${cast} WHERE FALSE` };
  const values = t.rows.map((r) => `(${r.map((cell, i) => literal(cell, t.types[i])).join(', ')})`).join(', ');
  return { names: t.names, select: `SELECT * FROM (VALUES ${values}) AS v(${t.names.map(sqlIdent).join(', ')})` };
}

/** CALENDAR(first, last) as a SELECT of its days. */
export function calendarSelect(model: Model, args: (DaxExpr | null)[]): string {
  if (args.length !== 2) return fail('CALENDAR takes a first and a last date');
  const c = new SqlCompiler(model, true);
  const [a, b] = args.map((x) => {
    const v = c.expr(x!, emptyContext());
    return v.ty === 'date' ? `CAST(${v.sql} AS TIMESTAMP)` : fail('CALENDAR takes two dates, such as DATE(2025, 1, 1)');
  });
  return `SELECT CAST(d AS TIMESTAMP) AS "Date" FROM generate_series(${a}, ${b}, INTERVAL 1 DAY) AS s(d)`;
}

/** A calculated table's SQL (see constantRows, calendarSelect). Updates the column types. */
function calculatedTableSql(model: Model, table: Table, expression: string): string {
  const e = parse(expression);
  if (e.k === 'call' && e.fn === 'CALENDAR') {
    const days = table.columns.filter((c) => c.expression === undefined);
    for (const c of days) {
      if ((c.sourceColumn ?? c.name).replace(/^\[(.*)\]$/, '$1').toLowerCase() !== 'date') fail(`column ${c.name} is not in the calculated table`);
      c.dataType = 'dateTime';
    }
    return `CREATE OR REPLACE TABLE ${sqlIdent(table.name)} AS SELECT ${days.map((c) => `"Date" AS ${sqlIdent(c.name)}`).join(', ')} FROM (${calendarSelect(model, e.args)}) AS c`;
  }
  const { names, types, rows } = constantRows(e) ?? fail(`calculated table expression ${e.k === 'call' ? e.fn : e.k}`);

  const picks = table.columns.filter((c) => c.expression === undefined).map((c) => {
    const source = (c.sourceColumn ?? c.name).replace(/^\[(.*)\]$/, '$1');
    const i = names.findIndex((n) => n.toLowerCase() === source.toLowerCase());
    if (i < 0) fail(`column ${c.name} is not in the calculated table`);
    return { column: c, i };
  });
  // The declared (or inferred) types are the columns' types, whatever the TMDL default said.
  for (const p of picks) p.column.dataType = types[p.i];
  const target = sqlIdent(table.name);
  const defs = picks.map((p) => `${sqlIdent(p.column.name)} ${MODEL_TYPE_MAP[types[p.i]]}`);
  if (rows.length === 0) return `CREATE OR REPLACE TABLE ${target} (${defs.join(', ')})`;
  const values = rows.map((r) => `(${r.map((cell, i) => literal(cell, types[i])).join(', ')})`).join(', ');
  const vcols = names.map((_, i) => `v${i}`);
  const select = picks.map((p) => `v${p.i} AS ${sqlIdent(p.column.name)}`);
  return `CREATE OR REPLACE TABLE ${target} AS SELECT ${select.join(', ')} FROM (VALUES ${values}) AS v(${vcols.join(', ')})`;
}

/** The calculated columns that an expression references (any table); `[name]` is one of its own table, `own`. */
function calculatedRefs(model: Model, own: string, e: DaxExpr, out: Column[] = []): Column[] {
  switch (e.k) {
    case 'col': case 'bracket': {
      const c = findColumn(model, e.k === 'col' ? e.table : own, e.name);
      if (c?.expression !== undefined && !out.includes(c)) out.push(c);
      break;
    }
    case 'call': for (const a of e.args) if (a) calculatedRefs(model, own, a, out); break;
    case 'bin': calculatedRefs(model, own, e.l, out); calculatedRefs(model, own, e.r, out); break;
    case 'neg': case 'not': calculatedRefs(model, own, e.e, out); break;
    case 'var': calculatedRefs(model, own, e.value, out); calculatedRefs(model, own, e.body, out); break;
    case 'list': for (const r of e.items) for (const x of r) calculatedRefs(model, own, x, out); break;
  }
  return out;
}

/** The model.unsupported items that materializeCalculated recorded. */
const OWN_ITEMS = new WeakSet<UnsupportedItem>();

const errorMessage = (err: unknown) => (err instanceof UnsupportedError ? err.reason : err instanceof Error ? err.message : String(err));

/**
 * Creates calculated tables (DATATABLE, {…}) and calculated columns (ALTER TABLE ADD COLUMN + UPDATE, with `T[c]` as
 * the current row) in the engine. Run it after the M partitions are loaded. Uses only SQL, so it runs in the browser
 * engine too. A calculated column that cannot be computed is left NULL; every failure is returned and also recorded
 * in model.unsupported (replacing the previous run's), so queries refuse the column instead of showing its NULLs.
 */
export async function materializeCalculated(engine: Engine, model: Model): Promise<UnsupportedItem[]> {
  // A re-run replaces the items of the previous run: no duplicates, and an item that now succeeds is gone.
  const kept = model.unsupported.filter((u) => !OWN_ITEMS.has(u));
  model.unsupported.splice(0, model.unsupported.length, ...kept);
  const items: UnsupportedItem[] = [];
  const report = (where: string, reason: string) => {
    const item = { where, reason };
    OWN_ITEMS.add(item);
    items.push(item);
    model.unsupported.push(item);
  };

  const missing = new Set<string>();
  for (const t of model.tables) {
    const p = t.partitions[0];
    if (p?.kind !== 'calculated') continue;
    try {
      await engine.exec(calculatedTableSql(model, t, p.expression));
    } catch (err) {
      report(`table ${t.name}`, errorMessage(err));
      missing.add(t.name);
    }
  }

  // Calculated columns, each after the calculated columns it references.
  const done = new Set<Column>();
  const exprs = new Map<Column, DaxExpr | Error>();
  let pending = model.tables.filter((t) => !missing.has(t.name)).flatMap((t) => t.columns.filter((c) => c.expression !== undefined));
  for (const c of pending) {
    try {
      exprs.set(c, parse(c.expression!));
    } catch (err) {
      if (!(err instanceof UnsupportedError)) throw err;
      exprs.set(c, err);
    }
  }
  while (pending.length) {
    const ready = pending.filter((c) => {
      const e = exprs.get(c)!;
      return e instanceof Error || calculatedRefs(model, c.table, e).every((r) => r === c || done.has(r));
    });
    if (ready.length === 0) {
      for (const c of pending) report(`column ${c.table}[${c.name}]`, 'circular calculated column reference');
      break;
    }
    for (const c of ready) {
      await materializeColumn(engine, model, c, exprs.get(c)!, done, report);
      done.add(c);
    }
    pending = pending.filter((c) => !ready.includes(c));
  }
  return items;
}

async function materializeColumn(
  engine: Engine, model: Model, c: Column, e: DaxExpr | Error, done: Set<Column>,
  report: (where: string, reason: string) => void,
): Promise<void> {
  const where = `column ${c.table}[${c.name}]`;
  const target = sqlIdent(c.table);
  const sqlType = MODEL_TYPE_MAP[c.dataType];
  try {
    await engine.exec(`ALTER TABLE ${target} ADD COLUMN IF NOT EXISTS ${sqlIdent(c.name)} ${sqlType}`);
  } catch (err) {
    report(where, errorMessage(err));
    return;
  }
  try {
    if (e instanceof Error) throw e;
    const table = model.tables.find((t) => t.name === c.table)!;
    const unavailable = new Set(model.unsupported.map((u) => u.where.toLowerCase()));
    const columns = table.columns
      .filter((x) => x !== c && (x.expression === undefined || done.has(x)))
      .filter((x) => !unavailable.has(unavailableWhere(x.table, x.name)))
      .map((x) => x.name);
    const r = compileRowExpression(model, c.table, columns, e);
    if (r.ty !== 'blank' && r.ty !== TY_OF[c.dataType]) fail(`${r.ty} expression for a ${c.dataType} column`);
    await engine.exec(`UPDATE ${target} SET ${sqlIdent(c.name)} = CAST(${r.sql} AS ${sqlType})`);
  } catch (err) {
    // An expression that cannot be compiled, or fails when evaluated, leaves the column NULL.
    report(where, errorMessage(err));
  }
}
