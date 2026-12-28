import { messageOf } from '../app/loadProject';
import { tableFormula } from '../dax/tableFormula';
import { sqlIdent } from '../engine/engine';
import { addDerivedTable, datasetModel, type Dataset, type TableResult } from './dataset';
import type { ColumnRef } from './relationships';

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Adds the table a DAX formula gives: its rows as they are now, like every table made from others. */
export async function addFormulaTable(ds: Dataset, name: string, formula: string): Promise<TableResult> {
  const f = tableFormula(datasetModel(ds), formula);
  if ('reason' in f) return { ok: false, reason: f.reason };
  return addDerivedTable(ds, name, `Formula: ${formula.trim()}`, f.select);
}

/** Why a column can't be the date of a date table, or undefined when each day from its first to its last is there once. */
export async function dateMarkProblem(ds: Dataset, { table, column }: ColumnRef, from = table): Promise<string | undefined> {
  const c = ds.tables.find((t) => eq(t.name, table))?.columns.find((x) => eq(x.name, column));
  if (!c) return `There is no column ${column} in ${table}`;
  if (c.type !== 'dateTime') return `${column} is not a Date/time column`;
  const x = sqlIdent(column);
  const [r] = await ds.engine.query(
    `SELECT COUNT(*) AS n, COUNT(${x}) AS filled, COUNT(DISTINCT ${x}) AS days, COUNT(*) FILTER (WHERE ${x} <> date_trunc('day', ${x})) AS timed, `
    + `date_diff('day', MIN(${x}), MAX(${x})) + 1 AS span FROM ${sqlIdent(from)}`,
  );
  const [n, filled, days, timed, span] = [r.n, r.filled, r.days, r.timed, r.span].map(Number);
  if (n === 0) return `${table} has no rows`;
  if (filled < n) return `${column} has blanks (${n - filled} of ${n} rows)`;
  if (timed > 0) return `${column} has times of day; a date table has whole days`;
  if (days < n) return `${column} has the same day more than once`;
  if (span !== days) return `${column} leaves out ${span - days} day${span - days === 1 ? '' : 's'} between its first and its last`;
  return undefined;
}

/** Marks a table as a date table by its date column. */
export async function markDateTable(ds: Dataset, ref: ColumnRef): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const problem = await dateMarkProblem(ds, ref);
    if (problem) return { ok: false, reason: `${ref.table} can't be marked: ${problem}.` };
  } catch (e) {
    return { ok: false, reason: messageOf(e) };
  }
  ds.dateMarks = [...unmarked(ds, ref.table), ref];
  return { ok: true };
}

const unmarked = (ds: Dataset, table: string) => (ds.dateMarks ?? []).filter((m) => !eq(m.table, table));
export function unmarkDateTable(ds: Dataset, table: string): void {
  ds.dateMarks = unmarked(ds, table);
}
