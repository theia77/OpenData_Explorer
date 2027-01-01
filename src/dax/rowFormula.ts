import type { Column, DataType, Model } from '../model/types';
import type { DaxExpr } from './ast';
import { ROW_FUNCTIONS, SqlCompiler, type Ty } from './compile';
import { colId, UnsupportedError } from './context';
import { DaxSyntaxError, parseDax } from './parse';

// The formula of a new column: DAX worked out for each row from the other columns of the same row.

export interface RowColumn { name: string; type: DataType; /** SQL for its value in the current row */ sql: string }

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const fail = (reason: string): never => { throw new UnsupportedError(reason); };

export function parseFormula(text: string): DaxExpr {
  try {
    return parseDax(text);
  } catch (e) {
    if (e instanceof DaxSyntaxError) return fail(`Syntax error: ${e.message}`);
    throw e;
  }
}

/** The formula with `[Column]` written out as the table's column, once it is known to read nothing but this row. */
function ownRow(e: DaxExpr | null, table: string, names: string[]): DaxExpr | null {
  if (e === null) return null;
  const own = (name: string): DaxExpr => ({ k: 'col', table, name: names.find((n) => eq(n, name)) ?? fail(`${table} has no column ${name}`) });
  const go = (x: DaxExpr) => ownRow(x, table, names)!;
  switch (e.k) {
    case 'col': return eq(e.table, table) ? own(e.name) : fail(`A new column reads the columns of its own table: ${e.table}[${e.name}] is in another one. Merge the tables first`);
    case 'bracket': return own(e.name);
    case 'call':
      if (!ROW_FUNCTIONS.has(e.fn)) fail(`${e.fn} can't be used in a new column, which is worked out row by row. Make a measure for totals`);
      return { ...e, args: e.args.map((a) => ownRow(a, table, names)) };
    case 'bin': return { ...e, l: go(e.l), r: go(e.r) };
    case 'neg': case 'not': return { ...e, e: go(e.e) };
    case 'var': return { ...e, value: go(e.value), body: go(e.body) };
    default: return e;
  }
}

const WHOLE = new Set(['INT', 'YEAR', 'MONTH', 'DAY', 'QUARTER', 'WEEKDAY', 'LEN', 'DATEDIFF']);
/** Whether a number formula can only give whole numbers. */
function isWhole(e: DaxExpr | null, typeOf: (name: string) => DataType | undefined): boolean {
  const all = (xs: (DaxExpr | null)[]) => xs.every((x) => isWhole(x, typeOf));
  switch (e?.k) {
    case 'num': return Number.isSafeInteger(e.v);
    case 'blank': return true;
    case 'col': return typeOf(e.name) === 'int64';
    case 'neg': return isWhole(e.e, typeOf);
    case 'bin': return ['+', '-', '*'].includes(e.op) && all([e.l, e.r]);
    case 'call':
      if (WHOLE.has(e.fn)) return true;
      if (e.fn === 'ABS' || e.fn === 'COALESCE') return all(e.args);
      if (e.fn === 'IF') return all(e.args.slice(1));
      if (e.fn === 'SWITCH') return all(e.args.filter((_, i) => i > 0 && (i % 2 === 0 || i === e.args.length - 1)));
      return false;
    default: return false;
  }
}

/** The names of the columns a formula reads (none when it can't be read). */
export function formulaColumns(text: string): string[] {
  const out: string[] = [];
  const visit = (e: DaxExpr | null): void => {
    if (e?.k === 'col' || e?.k === 'bracket') out.push(e.name);
    else if (e?.k === 'call') e.args.forEach(visit);
    else if (e?.k === 'bin') { visit(e.l); visit(e.r); } else if (e?.k === 'neg' || e?.k === 'not') visit(e.e);
    else if (e?.k === 'var') { visit(e.value); visit(e.body); }
  };
  try { visit(parseDax(text)); } catch { /* refused when it is used */ }
  return out;
}

/** The formula as SQL over the current row, and the type of its results; or why it can't be worked out. */
export function rowFormula(table: string, columns: RowColumn[], text: string): { sql: string; type: DataType } | { reason: string } {
  try {
    if (text.trim() === '') fail('Write a formula');
    const e = ownRow(parseFormula(text), table, columns.map((c) => c.name))!;
    const model: Model = {
      culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic', relationships: [], unsupported: [], docs: [],
      tables: [{ name: table, measures: [], partitions: [], columns: columns.map((c): Column => ({ table, name: c.name, dataType: c.type, summarizeBy: 'none', isHidden: false })) }],
    };
    const rowVars = new Map(columns.map((c) => [colId({ table, column: c.name }), c.sql]));
    const { sql, ty } = new SqlCompiler(model, true).expr(e, { filters: [], groups: [], rowVars });
    const types: Record<Ty, DataType | undefined> = {
      num: isWhole(e, (n) => columns.find((c) => eq(c.name, n))?.type) ? 'int64' : 'double', str: 'string', bool: 'boolean', date: 'dateTime', blank: undefined,
    };
    return { sql, type: types[ty] ?? fail('This formula is always blank') };
  } catch (e) {
    if (e instanceof UnsupportedError) return { reason: e.reason };
    throw e;
  }
}
