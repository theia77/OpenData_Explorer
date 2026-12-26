import { sqlIdent } from '../engine/engine';
import type { Model } from '../model/types';
import type { DaxExpr } from './ast';
import { constantTable } from './calculated';
import { SqlCompiler } from './compile';
import { UnsupportedError, type ColKey } from './context';
import { parseFormula } from './rowFormula';

// The formula of a new table: DAX that gives rows, as one SELECT over the model's tables.

const fail = (reason: string): never => { throw new UnsupportedError(reason); };

function named(names: string[]): string[] {
  const seen = new Set<string>();
  for (const n of names) {
    if (n.trim() === '') fail("A column name can't be blank");
    if (seen.has(n.toLowerCase())) fail(`Two columns would be named ${n}`);
    seen.add(n.toLowerCase());
  }
  return names;
}

/** SUMMARIZECOLUMNS(T[c], …, "Name", value, …): a row for each combination of the columns that has a value. */
function summarise(model: Model, args: (DaxExpr | null)[]): string {
  const groups: ColKey[] = [];
  const values: { key: string; expr: DaxExpr }[] = [];
  const names: string[] = [];
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i];
    if (a?.k !== 'col') break;
    groups.push({ table: a.table, column: a.name });
  }
  for (; i < args.length; i += 2) {
    const [name, expr] = [args[i], args[i + 1]];
    if (name?.k !== 'str' || !expr) return fail('SUMMARIZECOLUMNS takes columns, then a name in quotes and a value for each result');
    names.push(name.v);
    values.push({ key: `v${values.length}`, expr });
  }
  const c = new SqlCompiler(model, true);
  const { sql } = c.query({
    groupBy: groups, measures: values, filters: [], measureFilters: [], orderBy: groups.length ? [{ key: 'g0', dir: 'asc', nulls: 'first' }] : [],
  });
  const out = named([...groups.map((g) => c.resolveColumn(g.table, g.column).key.column), ...names]);
  const keys = [...groups.map((_, k) => `g${k}`), ...values.map((v) => v.key)];
  return `SELECT ${keys.map((k, n) => `t.${sqlIdent(k)} AS ${sqlIdent(out[n])}`).join(', ')} FROM (${sql}) AS t`;
}

export function tableFormula(model: Model, text: string): { select: string } | { reason: string } {
  try {
    if (text.trim() === '') fail('Write a formula');
    const e = parseFormula(text);
    const fixed = constantTable(e);
    if (fixed) {
      named(fixed.names);
      return { select: fixed.select };
    }
    if (e.k === 'call' && e.fn === 'SUMMARIZECOLUMNS') return { select: summarise(model, e.args) };
    const c = new SqlCompiler(model, true);
    if (e.k === 'call' && e.fn === 'CALENDAR') {
      if (e.args.length !== 2) return fail('CALENDAR takes a first and a last date');
      const [a, b] = e.args.map((x) => {
        const v = c.expr(x!, { filters: [], groups: [], rowVars: new Map() });
        return v.ty === 'date' ? `CAST(${v.sql} AS TIMESTAMP)` : fail('CALENDAR takes two dates, such as DATE(2025, 1, 1)');
      });
      return { select: `SELECT CAST(d AS TIMESTAMP) AS "Date" FROM generate_series(${a}, ${b}, INTERVAL 1 DAY) AS s(d)` };
    }
    if (e.k !== 'tableRef' && e.k !== 'call') return fail('This formula gives one value, not a table. Make a measure for it');
    const { columns, from } = c.table(e);
    named(columns.map((x) => x.name));
    return { select: `SELECT ${columns.map((x) => `t.${sqlIdent(x.sql)} AS ${sqlIdent(x.name)}`).join(', ')} FROM ${from} AS t` };
  } catch (e) {
    if (e instanceof UnsupportedError) return { reason: e.reason.replace(/^table function (\w+)$/, "$1 doesn't give a table here. Use VALUES, FILTER, SUMMARIZECOLUMNS, CALENDAR, DATATABLE or { … }") };
    throw e;
  }
}
