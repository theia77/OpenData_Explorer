import { messageOf } from '../app/loadProject';
import { daxReferences } from '../dax/parse';
import { sqlIdent, sqlString } from '../engine/engine';
import type { Measure } from '../model/types';
import { columnForGrain } from './dateParts';
import { addDerivedTable, applyStep, buildShaped, uniqueTableName, type Dataset, type ImportedTable } from './dataset';
import { addMeasure } from './measures';
import { addRelationship, type ColumnRef } from './relationships';

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const MAX_YEARS = 200;

/** The tables that have dates, each with its date columns (not the month and year columns made from them). */
export function dateColumns(ds: Dataset): { table: string; columns: string[] }[] {
  return ds.tables
    .map((t) => ({ table: t.name, columns: t.columns.filter((c) => c.type === 'dateTime' && !c.derived).map((c) => c.name) }))
    .filter((t) => t.columns.length > 0);
}

/** The date columns of the date tables: those marked, and those the data is related by. */
export function dateTables(ds: Dataset): ColumnRef[] {
  const out: ColumnRef[] = [...(ds.dateMarks ?? [])];
  for (const r of ds.relationships) {
    const c = ds.tables.find((t) => eq(t.name, r.toTable))?.columns.find((x) => eq(x.name, r.toColumn));
    if (c?.type === 'dateTime' && !out.some((o) => eq(o.table, r.toTable) && eq(o.column, r.toColumn))) out.push({ table: r.toTable, column: r.toColumn });
  }
  return out;
}

const DATE_TABLE_SOURCE = 'Date table';
const daysNote = (from: number, to: number) => `Every day from ${from}-01-01 to ${to}-12-31.`;
const daysSql = (from: number, to: number) => {
  const day = (y: number, rest: string) => `TIMESTAMP ${sqlString(`${String(y).padStart(4, '0')}-${rest}`)}`;
  return `SELECT CAST(d AS TIMESTAMP) AS "Date", CAST(year(d) AS VARCHAR) || ' Q' || CAST(quarter(d) AS VARCHAR) AS "Quarter" `
    + `FROM generate_series(${day(from, '01-01')}, ${day(to, '12-31')}, INTERVAL 1 DAY) AS s(d)`;
};

/** A date table the app made, not one of the user's own. */
export const isMadeDateTable = (t: ImportedTable) => t.source === DATE_TABLE_SOURCE;

/**
 * Lets the date tables the app made cover the years of table `t`'s dates after its rows were updated; years they have
 * already stay. Returns what it did, or couldn't do, for the user.
 */
export async function growDateTables(ds: Dataset, t: ImportedTable): Promise<string[]> {
  const said: string[] = [];
  for (const r of ds.relationships.filter((x) => eq(x.fromTable, t.name))) {
    const dates = ds.tables.find((x) => eq(x.name, r.toTable));
    if (!dates || !isMadeDateTable(dates) || dates.columns.find((c) => eq(c.name, r.toColumn))?.type !== 'dateTime') continue;
    const years = (column: string, table: string) => ds.engine.query(
      `SELECT CAST(year(MIN(${sqlIdent(column)})) AS INTEGER) AS a, CAST(year(MAX(${sqlIdent(column)})) AS INTEGER) AS b FROM ${sqlIdent(table)}`);
    const [[data], [had]] = [await years(r.fromColumn, t.name), await years('Date', dates.rawTable)];
    if (data.a == null || had.a == null) continue;
    const [from, to] = [Math.min(Number(data.a), Number(had.a)), Math.max(Number(data.b), Number(had.b))];
    if (from === Number(had.a) && to === Number(had.b)) continue;
    if (to - from >= MAX_YEARS) {
      said.push(`${dates.name} was not extended: the dates now run from ${from} to ${to}, and a date table takes up to ${MAX_YEARS} years.`);
      continue;
    }
    await ds.engine.exec(`CREATE OR REPLACE TABLE ${sqlIdent(dates.rawTable)} AS ${daysSql(from, to)}`);
    const built = await buildShaped(ds, dates.name, dates.rawTable, dates.raw, dates.steps);
    if (!built.ok) throw new Error(built.reason);
    dates.notes = [daysNote(from, to), ...dates.notes.filter((n) => n !== daysNote(Number(had.a), Number(had.b)))];
    dates.revision = (dates.revision ?? 0) + 1;
    said.push(`${dates.name} now covers ${from === to ? from : `${from} to ${to}`}.`);
  }
  return said;
}

export type DateTableResult = { ok: true; table: string; notRelated: string[] } | { ok: false; reason: string };

/**
 * Makes a table with every day of the years the dates cover, with its year, quarter and month, and relates each of
 * the date columns to it. A column with times is related through a column of its dates, or its rows would match no day.
 */
export async function makeDateTable(ds: Dataset, dates: ColumnRef[]): Promise<DateTableResult> {
  if (dates.length === 0) return { ok: false, reason: 'Choose at least one date column.' };
  try {
    const parts = dates.map((d) => {
      const c = `CAST(${sqlIdent(d.column)} AS TIMESTAMP)`;
      return `SELECT MIN(${c}) AS a, MAX(${c}) AS b FROM ${sqlIdent(d.table)}`;
    });
    const [range] = await ds.engine.query(`SELECT CAST(year(MIN(a)) AS INTEGER) AS a, CAST(year(MAX(b)) AS INTEGER) AS b FROM (${parts.join(' UNION ALL ')}) AS x`);
    if (range?.a == null) return { ok: false, reason: 'These columns hold no dates.' };
    const [from, to] = [Number(range.a), Number(range.b)];
    if (to - from >= MAX_YEARS) return { ok: false, reason: `The dates run from ${from} to ${to}. Correct the dates that are wrong first: a date table takes up to ${MAX_YEARS} years.` };
    const made = await addDerivedTable(
      ds, uniqueTableName(ds, 'Dates'), DATE_TABLE_SOURCE, daysSql(from, to),
      { columns: [{ name: 'Date', type: 'dateTime' }, { name: 'Quarter', type: 'string' }], notes: [daysNote(from, to)] },
    );
    if (!made.ok) return made;
    const table = made.table.name;
    for (const [part, name] of [['year', 'Year'], ['month', 'Month']] as const) {
      const step = await applyStep(ds, table, { kind: 'datePart', column: 'Date', part, to: name });
      if (!step.ok) return step;
    }
    const notRelated: string[] = [];
    for (const d of dates) {
      const c = sqlIdent(d.column);
      const [timed] = await ds.engine.query(`SELECT COUNT(*) AS n FROM ${sqlIdent(d.table)} WHERE ${c} <> date_trunc('day', ${c})`);
      const by = Number(timed.n) > 0 ? await columnForGrain(ds, d.table, d.column, 'date') : { ok: true as const, column: d.column };
      const r = by.ok ? await addRelationship(ds, { table: d.table, column: by.column }, { table, column: 'Date' }) : by;
      if (!r.ok) notRelated.push(`${d.table}: ${r.reason}`);
    }
    return { ok: true, table, notRelated };
  } catch (e) {
    return { ok: false, reason: messageOf(e) };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Time comparisons

const col = (r: ColumnRef) => `'${r.table.replace(/'/g, "''")}'[${r.column.replace(/]/g, ']]')}]`;

/** A value to compare over time: a measure, or a number column, which is summed. */
export type BaseValue = { kind: 'measure' | 'column'; table: string; name: string };

export interface Comparison { id: string; label: string; suffix: string; percent?: boolean; formula: (value: string, dates: string) => string }

const change = (moved: string, percent: boolean) => (v: string, d: string) => {
  const before = `CALCULATE(${v}, ${moved.replace('$', d)})`;
  // Without a value on both sides there is no change to speak of: not a fall to nothing.
  return `IF(ISBLANK(${v}) || ISBLANK(${before}), BLANK(), ${percent ? `DIVIDE(${v} - ${before}, ${before})` : `${v} - ${before}`})`;
};
const LAST_YEAR = 'SAMEPERIODLASTYEAR($)';
const LAST_MONTH = 'DATEADD($, -1, MONTH)';
export const COMPARISONS: Comparison[] = [
  { id: 'ytd', label: 'Year to date', suffix: 'year to date', formula: (v, d) => `TOTALYTD(${v}, ${d})` },
  { id: 'qtd', label: 'Quarter to date', suffix: 'quarter to date', formula: (v, d) => `TOTALQTD(${v}, ${d})` },
  { id: 'mtd', label: 'Month to date', suffix: 'month to date', formula: (v, d) => `TOTALMTD(${v}, ${d})` },
  { id: 'ly', label: 'Same period last year', suffix: 'last year', formula: (v, d) => `CALCULATE(${v}, ${LAST_YEAR.replace('$', d)})` },
  { id: 'ly-change', label: 'Change from last year', suffix: 'change from last year', formula: change(LAST_YEAR, false) },
  { id: 'ly-percent', label: '% change from last year', suffix: '% change from last year', percent: true, formula: change(LAST_YEAR, true) },
  { id: 'pm', label: 'One month before', suffix: 'one month before', formula: (v, d) => `CALCULATE(${v}, ${LAST_MONTH.replace('$', d)})` },
  { id: 'pm-percent', label: '% change from one month before', suffix: '% change from one month before', percent: true, formula: change(LAST_MONTH, true) },
];

/** The tables a measure reads, through the measures it uses. */
function tablesOf(ds: Dataset, m: Measure, seen = new Set<Measure>()): string[] {
  if (seen.has(m)) return [];
  seen.add(m);
  const refs = daxReferences(m.expression);
  return [...refs.tables, ...refs.columns.map((c) => c.table), ...refs.measures.flatMap((n) => {
    const used = ds.measures.find((x) => eq(x.name, n));
    return used ? tablesOf(ds, used, seen) : [];
  })];
}

/** Whether a filter on table `one` reaches table `t` through the relationships. */
function reaches(ds: Dataset, one: string, t: string, depth = 0): boolean {
  return ds.relationships.some((r) => eq(r.fromTable, t) && (eq(r.toTable, one) || (depth < 20 && reaches(ds, one, r.toTable, depth + 1))));
}

const OVER_TIME = /\b(TOTAL[YQM]TD|DATES[YQM]TD|SAMEPERIODLASTYEAR|DATEADD)\s*\(/i;

/** The values the date table filters: over any other, every comparison would show the same number. */
export function comparableValues(ds: Dataset, dates: ColumnRef): BaseValue[] {
  const hit = (t: string) => reaches(ds, dates.table, t);
  const compared = (v: BaseValue) => v.kind === 'measure' && OVER_TIME.test(ds.measures.find((m) => eq(m.table, v.table) && eq(m.name, v.name))!.expression);
  const all: BaseValue[] = [
    ...ds.measures.filter((m) => tablesOf(ds, m).some(hit)).map((m) => ({ kind: 'measure' as const, table: m.table, name: m.name })),
    ...ds.tables.filter((t) => hit(t.name)).flatMap((t) => t.columns.filter((c) => ['int64', 'double', 'decimal'].includes(c.type))
      .map((c) => ({ kind: 'column' as const, table: t.name, name: c.name }))),
  ];
  // What is itself a comparison is seldom what to compare: last.
  return [...all.filter((v) => !compared(v)), ...all.filter(compared)];
}

/** Makes the chosen comparisons as measures beside the value; a name already taken is left as it is and reported. */
export async function addComparisons(ds: Dataset, value: BaseValue, dates: ColumnRef, ids: string[]): Promise<{ added: string[]; problems: string[] }> {
  const added: string[] = [];
  const problems: string[] = [];
  const base = value.kind === 'measure' ? ds.measures.find((m) => eq(m.table, value.table) && eq(m.name, value.name)) : undefined;
  const v = value.kind === 'measure' ? `[${value.name.replace(/]/g, ']]')}]` : `SUM(${col({ table: value.table, column: value.name })})`;
  for (const c of COMPARISONS.filter((x) => ids.includes(x.id))) {
    const name = `${value.name} ${c.suffix}`;
    const formatString = c.percent ? '0.0%' : base?.formatString;
    const r = await addMeasure(ds, { table: value.table, name, expression: c.formula(v, col(dates)), ...(formatString ? { formatString } : {}) });
    if (r.ok) added.push(name);
    else problems.push(r.reason);
  }
  return { added, problems };
}
