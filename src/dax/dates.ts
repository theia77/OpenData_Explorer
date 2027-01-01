import { sqlIdent } from '../engine/engine';
import type { DaxExpr } from './ast';
import { UnsupportedError, type ColKey } from './context';

/** The DAX functions whose result is a set of days of a date table, used as filters of CALCULATE. */
export const DATE_SETS = new Set(['DATESYTD', 'DATESQTD', 'DATESMTD', 'SAMEPERIODLASTYEAR', 'DATEADD', 'DATESINPERIOD']);
/** TOTALYTD(e, dates) is CALCULATE(e, DATESYTD(dates)). */
export const DATE_TOTALS: Record<string, string> = { TOTALYTD: 'DATESYTD', TOTALQTD: 'DATESQTD', TOTALMTD: 'DATESMTD' };
const TO_DATE: Record<string, string> = { DATESYTD: 'year', DATESQTD: 'quarter', DATESMTD: 'month' };
const UNITS = ['DAY', 'MONTH', 'QUARTER', 'YEAR'];

const fail = (reason: string): never => { throw new UnsupportedError(reason); };
type Expr = DaxExpr | null;

/** A set of days: the date column they are of, and SQL for them as `(SELECT … AS d)`, never with a blank. */
export interface DateSet { key: ColKey; sql: string }

/**
 * The days a date function picks. `days` gives the days of the date column that the filters around leave visible, and
 * refuses a column that is not the date of a date table. `date` works out a single date.
 */
export function dateSet(e: Expr, days: (col: Extract<DaxExpr, { k: 'col' }>) => DateSet, alias: () => string, date: (e: DaxExpr) => string): DateSet {
  if (e?.k === 'col') return days(e);
  if (e?.k !== 'call' || !DATE_SETS.has(e.fn)) return fail('a time comparison over anything but a date column');
  const args = e.args;
  const want = e.fn === 'DATEADD' ? 3 : e.fn === 'DATESINPERIOD' ? 4 : 1;
  if (args.length !== want) return fail(`${e.fn} with ${args.length} arguments`);
  const of = dateSet(args[0], days, alias, date);
  const { key } = of;
  const c = alias();
  const col = `${c}.${sqlIdent(key.column)}`;
  const pick = (where: string): DateSet => ({ key, sql: `(SELECT ${col} AS d FROM ${sqlIdent(key.table)} AS ${c} WHERE ${where})` });

  if (TO_DATE[e.fn]) {
    // Up to the last visible day, from the start of its period.
    const last = `(SELECT MAX(${c}_l.d) FROM ${of.sql} AS ${c}_l)`;
    return pick(`${col} <= ${last} AND ${col} >= date_trunc('${TO_DATE[e.fn]}', ${last})`);
  }
  if (e.fn === 'DATESINPERIOD') {
    if (args[0]?.k !== 'col' || !args[1]) return fail('DATESINPERIOD over anything but a date column');
    const [count, unit] = [wholeNumber(args[2]), unitOf(args[3])];
    const s = `${c}_s.s`;
    const months = count * (unit === 'YEAR' ? 12 : unit === 'QUARTER' ? 3 : 1);
    // The period ends before this day: from the last day of a month, the last day of the other month.
    const moved = `${s} + to_months(${months})`;
    const end = unit === 'DAY' ? `${s} + to_days(${count})` : `CASE WHEN ${s} = last_day(${s}) THEN last_day(${moved}) ELSE ${moved} END`;
    const blank = `error('Not supported yet: DATESINPERIOD from a blank date')`;
    const start = `(SELECT date_trunc('day', CAST(COALESCE(x.s, ${blank}) AS TIMESTAMP)) AS s FROM (SELECT CAST(${date(args[1])} AS TIMESTAMP) AS s) AS x)`;
    return { key, sql: `(SELECT ${col} AS d FROM ${sqlIdent(key.table)} AS ${c}, ${start} AS ${c}_s WHERE `
      + `${col} ${count < 0 ? '<=' : '>='} ${s} AND ${col} ${count < 0 ? '>' : '<'} (${end}))` };
  }
  const [n, unit] = e.fn === 'DATEADD' ? [wholeNumber(args[1]), unitOf(args[2])] : [-1, 'YEAR'];
  const v = `${c}_v`;
  if (unit === 'DAY') return pick(`${col} IN (SELECT ${v}.d + to_days(${n}) FROM ${of.sql} AS ${v})`);
  const months = n * (unit === 'YEAR' ? 12 : unit === 'QUARTER' ? 3 : 1);
  // Each day moves to the same day of the other month, or its last day; a month that is visible whole moves whole, so
  // that February of an ordinary year is compared with all 29 days of a leap year's.
  const month = `date_trunc('month', ${v}.d)`;
  return pick(`(${col} IN (SELECT ${v}.d + to_months(${months}) FROM ${of.sql} AS ${v}) `
    + `OR date_trunc('month', ${col}) IN (SELECT ${month} + to_months(${months}) FROM ${of.sql} AS ${v} `
    + `GROUP BY ${month} HAVING COUNT(DISTINCT ${v}.d) = day(last_day(${month}))))`);
}

function wholeNumber(e: Expr): number {
  const v = e?.k === 'num' ? e.v : e?.k === 'neg' && e.e.k === 'num' ? -e.e.v : undefined;
  if (v === undefined || !Number.isSafeInteger(v) || Math.abs(v) > 100000) return fail('a period of anything but a whole number');
  return v;
}

/** DAY, MONTH, QUARTER or YEAR: a bare word, which the parser reads as a table name or a keyword. */
function unitOf(e: Expr): string {
  const word = (e?.k === 'kw' ? e.v : e?.k === 'tableRef' ? e.name : '').toUpperCase();
  return UNITS.includes(word) ? word : fail('a period other than DAY, MONTH, QUARTER or YEAR');
}
