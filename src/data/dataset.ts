import type { Engine, Row } from '../engine/engine';
import { defaultAggregation } from './aggregation';
import { sqlIdent, sqlString } from '../engine/engine';
import { registerEngineFile } from '../engine/sandbox';
import { MODEL_TYPE_MAP } from '../m/toSql';
import type { Measure, Model, Relationship, Table } from '../model/types';
import type { Literal, Report } from '../report/types';
import { newBuiltReport, renameColumns } from '../builder/report';
import { messageOf, OUT_OF_MEMORY_MESSAGE } from '../app/loadProject';
import { oneSideProblem, type ColumnRef } from './relationships';
import { dateMarkProblem } from './newTable';
import { formulaColumns } from '../dax/rowFormula';
import { planSteps, replaceSql, duckToModelType, DATE_PART_FORMATS, TYPE_LABELS, type DataColumn, type Step } from './steps';
import { skippedLinesNote } from './csvTop';
import { normaliseLineEnds, toUtf8 } from './text';
import { normaliseQueryTable } from './queryTypes';
import { daxReferences } from '../dax/parse';
import { freeName, numbered } from './order';
import { columnFormat } from './formats';

export interface ColumnProblem { column: string; reason: string }
export interface ImportedTable {
  name: string; // model/DuckDB table name, unique in the dataset (case-insensitive)
  source: string; // e.g. "sales.csv" or "Budget.xlsx, sheet Q1"
  rawTable: string; // DuckDB name of the unshaped table
  raw: DataColumn[];
  steps: Step[];
  columns: DataColumn[]; // after steps
  problems: ColumnProblem[]; // keyed by RAW column name
  notes: string[]; // non-blocking import notes, e.g. why a column loaded as Text
  /** How many times its rows were updated from a file (src/data/updateTable.ts). Saved, so an update counts as a change. */
  revision?: number;
}
/**
 * An imported dataset: its tables, the measures added to it (validated by src/data/measures.ts) and the report built
 * on it. Like `tables`, `report` and `measures` are replaced in place as the user edits (the report itself is
 * immutable: see src/builder/report.ts); shaping keeps the report in step with renamed columns.
 */
export interface Dataset {
  engine: Engine;
  tables: ImportedTable[];
  measures: Measure[];
  report: Report;
  /** Many-to-one relationships between the tables (src/data/relationships.ts), each active, filtering one way. */
  relationships: Relationship[];
  /** Tables marked as date tables, each by the column with its days (src/data/newTable.ts). */
  dateMarks?: ColumnRef[];
}
/** `notice`: something the change also did that the user should be told (a relationship it removed). */
export type StepResult = { ok: true; notice?: string } | { ok: false; reason: string };

export function createDataset(engine: Engine): Dataset {
  return { engine, tables: [], measures: [], report: newBuiltReport(), relationships: [] };
}

const counters = new WeakMap<Dataset, number>();
export function nextId(ds: Dataset): number {
  const n = (counters.get(ds) ?? 0) + 1;
  counters.set(ds, n);
  return n;
}

export function uniqueTableName(ds: Dataset, base: string): string {
  const taken = new Set(ds.tables.map((t) => t.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

const fail = (e: unknown): never => {
  throw new Error(messageOf(e));
};

/** Builds (or rebuilds) the shaped table from the raw table; returns the plan's columns. */
export async function buildShaped(ds: Dataset, name: string, rawTable: string, raw: DataColumn[], steps: Step[]) {
  const plan = planSteps(raw, steps);
  if (!plan.ok) return plan;
  if (plan.columns.length === 0) return { ok: false as const, step: steps.length, reason: 'A table needs at least one column' };
  // Steps that change the rows carry their order themselves. Without one, a single-table SELECT keeps the raw table's stored order (see ./order.ts).
  await ds.engine.exec(`CREATE OR REPLACE TABLE ${sqlIdent(name)} AS SELECT ${plan.select} FROM ${(plan.from ?? String)(sqlIdent(rawTable))}`);
  return plan;
}

// comment='': left to guess, the reader drops every line starting with a '#'.
const CSV_OPTIONS = 'header=true, auto_detect=true, sample_size=-1, comment=\'\'';

/** 'kept': the caller asked for the column's text (a code such as 007 in a column that is Text already). */
type TextReason = 'digits' | 'dates' | 'years' | 'fractions' | 'kept';
const TEXT_NOTES: Record<Exclude<TextReason, 'kept'>, (column: string) => string> = {
  digits: (c) => `${c} loaded as Text: some values have more digits than a number column can hold.`,
  dates: (c) => `${c} loaded as Text: day and month order is ambiguous.`,
  years: (c) => `${c} loaded as Text: two-digit years don't say which century.`,
  fractions: (c) => `${c} loaded as Text: some times have fractions of a second, which a Date/time column would not show.`,
};
const DATE_TYPES = new Set(['DATE', 'TIMESTAMP', 'TIMESTAMP WITH TIME ZONE']);

/** SQL for text `v` without leading or trailing whitespace. `trim` alone keeps tabs. */
const strip = (v: string) => `regexp_replace(${v}, '^\\s+|\\s+$', '', 'g')`;

/** SQL counting values of text column `v` that look like numbers with more than 15 significant digits (padding and exponents allowed). */
const longDigits = (v: string) =>
  `COUNT(*) FILTER (WHERE regexp_matches(${strip(v)}, '^[+-]?[0-9]*[.]?[0-9]*([eE][+-]?[0-9]+)?$') AND ` +
  `length(ltrim(regexp_replace(regexp_extract(${strip(v)}, '^[+-]?([0-9]*[.]?[0-9]*)', 1), '[^0-9]', '', 'g'), '0')) > 15)`;

/** SQL for the largest first or second part of numeric dates like 01/02/2024 in text column `v`. */
const datePart = (v: string, part: 1 | 2) =>
  `max(TRY_CAST(regexp_extract(${strip(v)}, '^([0-9]{1,2})[-/.]([0-9]{1,2})[-/.]', ${part}) AS INTEGER))`;

/**
 * Casts every raw column to the type the model holds exactly. Zone-aware timestamps become UTC wall-clock via
 * epoch microseconds (core functions only, independent of the session zone). A column is re-read as text, with a
 * note, when a sniffed number holds a value with more than 15 significant digits (no digits are lost), or when a
 * sniffed date's day/month order isn't proven by any value (no date is guessed), or when it is one of `keepText`.
 */
async function normaliseRaw(
  engine: Engine,
  rawTable: string,
  file?: string,
  n = 0,
  keepText: ReadonlySet<string> = new Set(),
): Promise<{ columns: DataColumn[]; notes: string[] }> {
  const described = await engine.query(`DESCRIBE ${sqlIdent(rawTable)}`);
  const cols = described.map((r) => {
    const duck = String(r.column_type).toUpperCase();
    return { name: String(r.column_name), duck, type: duckToModelType(duck), asText: undefined as TextReason | undefined };
  });
  const kept = file ? cols.filter((c) => c.duck !== 'VARCHAR' && keepText.has(c.name)) : [];
  for (const c of kept) c.asText = 'kept';
  const txt = `__txt_${n}`;
  try {
    const numbers = cols.filter((c) => !c.asText && (c.duck === 'DOUBLE' || c.duck === 'BIGINT'));
    const dates = cols.filter((c) => !c.asText && DATE_TYPES.has(c.duck));
    if (file && numbers.length + dates.length + kept.length > 0) {
      await engine.exec(`CREATE OR REPLACE TABLE ${sqlIdent(txt)} AS SELECT * FROM read_csv(${sqlString(file)}, ${CSV_OPTIONS}, all_varchar=true)`);
      for (const c of numbers) {
        const rows = await engine.query(`SELECT ${longDigits(sqlIdent(c.name))} AS n FROM ${sqlIdent(txt)}`);
        if (Number(rows[0].n) > 0) c.asText = 'digits';
      }
      let formats: Row | undefined;
      for (const c of dates) {
        const v = sqlIdent(c.name);
        if (c.duck !== 'DATE') {
          // Date/time values are shown to the second; any fraction would be hidden, so the column keeps its text.
          const [f] = await engine.query(`SELECT COUNT(*) FILTER (WHERE epoch_us(${v}) % 1000000 <> 0) AS n FROM ${sqlIdent(rawTable)}`);
          if (Number(f.n) > 0) {
            c.asText = 'fractions';
            continue;
          }
        }
        const [p] = await engine.query(
          `SELECT COUNT(*) FILTER (WHERE regexp_matches(${strip(v)}, '^[0-9]{1,2}[-/.][0-9]{1,2}[-/.]')) AS n, ${datePart(v, 1)} AS p1, ${datePart(v, 2)} AS p2 FROM ${sqlIdent(txt)}`,
        );
        if (Number(p.n) === 0) continue; // year-first (ISO) dates: no day/month order to guess
        formats ??= (await engine.query(`SELECT DateFormat, TimestampFormat FROM sniff_csv(${sqlString(file)}, ${CSV_OPTIONS})`))[0];
        const format = String((c.duck === 'DATE' ? formats.DateFormat : formats.TimestampFormat) ?? '');
        const proven = format.startsWith('%d') ? Number(p.p1) > 12 : format.startsWith('%m') ? Number(p.p2) > 12 : false;
        if (!proven) c.asText = 'dates';
        else if (format.includes('%y')) c.asText = 'years'; // DuckDB would pick the century itself
      }
      for (const c of cols) if (c.asText) c.type = 'string';
    }
    const usesText = cols.some((c) => c.asText);
    if (usesText) {
      // The join below pairs typed and text rows by position; it is only sound when both reads saw the same rows.
      const [counts] = await engine.query(`SELECT (SELECT COUNT(*) FROM ${sqlIdent(rawTable)}) AS a, (SELECT COUNT(*) FROM ${sqlIdent(txt)}) AS b`);
      if (Number(counts.a) !== Number(counts.b)) {
        throw new Error(`This file gave ${Number(counts.a)} rows when read as values but ${Number(counts.b)} when read as text, so it wasn't imported.`);
      }
    }
    const exprs = cols.map((c) => {
      const id = sqlIdent(c.name);
      if (c.asText) return `${strip(`t.${id}`)} AS ${id}`;
      if (c.duck === 'TIMESTAMP WITH TIME ZONE') return `make_timestamp(epoch_us(r.${id})) AS ${id}`;
      return `CAST(r.${id} AS ${MODEL_TYPE_MAP[c.type]}) AS ${id}`;
    });
    const changed = usesText || cols.some((c) => c.duck !== MODEL_TYPE_MAP[c.type] || c.duck === 'TIMESTAMP WITH TIME ZONE');
    if (changed) {
      // Typed and text rows pair up by their position in the file (never by `rowid`, which a column may hide).
      const ord = freeName('__odx_row', cols.map((c) => c.name));
      const sql = usesText
        ? `SELECT ${exprs.join(', ')} FROM ${numbered(rawTable, ord)} r JOIN ${numbered(txt, ord)} t ON r.${sqlIdent(ord)} = t.${sqlIdent(ord)} ORDER BY r.${sqlIdent(ord)}`
        : `SELECT ${exprs.join(', ')} FROM ${sqlIdent(rawTable)} r`;
      await engine.exec(`CREATE OR REPLACE TABLE ${sqlIdent(rawTable)} AS ${sql}`);
    }
    return {
      columns: cols.map((c) => ({ name: c.name, type: c.type })),
      notes: cols.flatMap((c) => (c.asText && c.asText !== 'kept' ? [TEXT_NOTES[c.asText](c.name)] : [])),
    };
  } finally {
    await dropQuietly(engine, txt);
  }
}

async function register(
  ds: Dataset,
  base: string,
  source: string,
  rawTable: string,
  raw: DataColumn[],
  problems: ColumnProblem[],
  notes: string[] = [],
) {
  const name = uniqueTableName(ds, base);
  const plan = await buildShaped(ds, name, rawTable, raw, []);
  if (!plan.ok) throw new Error(plan.reason);
  const table: ImportedTable = { name, source, rawTable, raw, steps: [], columns: plan.columns, problems, notes };
  ds.tables.push(table);
  return table;
}

export async function dropQuietly(engine: Engine, ...tables: string[]) {
  for (const t of tables) await engine.exec(`DROP TABLE IF EXISTS ${sqlIdent(t)}`).catch(() => {});
}

const queues = new WeakMap<Dataset, Promise<unknown>>();
/** Runs imports of one dataset one after another, so names and raw tables never collide. */
export function serialised<T>(ds: Dataset, job: () => Promise<T>): Promise<T> {
  const run = (queues.get(ds) ?? Promise.resolve()).catch(() => {}).then(job);
  queues.set(ds, run);
  return run;
}

export function importCsv(ds: Dataset, fileName: string, bytes: Uint8Array): Promise<ImportedTable> {
  return serialised(ds, () => importCsvNow(ds, fileName, bytes));
}

/** Registers a CSV file's text; returns its path and a note on lines above the headings that are left out. */
export async function registerCsv(engine: Engine, name: string, bytes: Uint8Array): Promise<{ file: string; leftOut: string[] }> {
  const text = normaliseLineEnds(toUtf8(bytes));
  const file = await registerEngineFile(engine, name, text.slice()); // registering may take the buffer away
  const [sniffed] = await engine.query(`SELECT SkipRows AS skip, Delimiter AS d FROM sniff_csv(${sqlString(file)}, ${CSV_OPTIONS})`);
  const leftOut = skippedLinesNote(text, Number(sniffed.skip), String(sniffed.d));
  return { file, leftOut: leftOut ? [leftOut] : [] };
}

/** Reads a registered CSV file into a raw table, with the text of the columns named in `keepText`. */
export async function readCsvInto(engine: Engine, rawTable: string, file: string, n: number, keepText?: ReadonlySet<string>) {
  await engine.exec(`CREATE OR REPLACE TABLE ${sqlIdent(rawTable)} AS SELECT * FROM read_csv(${sqlString(file)}, ${CSV_OPTIONS})`);
  return normaliseRaw(engine, rawTable, file, n, keepText);
}

async function importCsvNow(ds: Dataset, fileName: string, bytes: Uint8Array): Promise<ImportedTable> {
  const n = nextId(ds);
  const rawTable = `__raw_${n}`;
  const base = fileName.replace(/\.[^.]*$/, '') || fileName;
  const name = uniqueTableName(ds, base);
  try {
    const { file, leftOut } = await registerCsv(ds.engine, `import_${n}_${fileName.replace(/[\\/]/g, '_')}`, bytes);
    const { columns, notes } = await readCsvInto(ds.engine, rawTable, file, n);
    return await register(ds, base, fileName, rawTable, columns, [], [...leftOut, ...notes]);
  } catch (e) {
    await dropQuietly(ds.engine, rawTable, name);
    return fail(e);
  }
}

const csvCell = (v: Literal): string => {
  if (v === null) return '';
  if (typeof v === 'string') return `"${v.replace(/"/g, '""')}"`;
  return String(v);
};

/** Imports typed rows (e.g. read from a workbook). A null stays NULL and an empty string stays ''. */
export function importRows(
  ds: Dataset,
  base: string,
  source: string,
  columns: DataColumn[],
  rows: Literal[][],
  problems: ColumnProblem[],
): Promise<ImportedTable> {
  return serialised(ds, () => importRowsNow(ds, base, source, columns, rows, problems));
}

async function importRowsNow(
  ds: Dataset,
  base: string,
  source: string,
  columns: DataColumn[],
  rows: Literal[][],
  problems: ColumnProblem[],
): Promise<ImportedTable> {
  const n = nextId(ds);
  const rawTable = `__raw_${n}`;
  const name = uniqueTableName(ds, base);
  try {
    await fillRows(ds.engine, rawTable, n, columns, rows);
    return await register(ds, base, source, rawTable, columns, problems);
  } catch (e) {
    await dropQuietly(ds.engine, rawTable, name);
    return fail(e);
  }
}

/** Makes a raw table of typed rows. */
export async function fillRows(engine: Engine, rawTable: string, n: number, columns: DataColumn[], rows: Literal[][]): Promise<void> {
  if (rows.length === 0) {
    const defs = columns.map((c) => `${sqlIdent(c.name)} ${MODEL_TYPE_MAP[c.type]}`).join(', ');
    await engine.exec(`CREATE OR REPLACE TABLE ${sqlIdent(rawTable)} (${defs})`);
  } else {
    // The heading row is a placeholder (the names are given below; DuckDB can't read a heading with a line break).
    // It must stay: without it, an empty first line of a one-column table is skipped.
    const text = [columns.map((_, i) => `c${i}`).join(','), ...rows.map((r) => columns.map((_, i) => csvCell(r[i] ?? null)).join(','))].join('\r\n') + '\r\n';
    const file = await registerEngineFile(engine, `import_${n}_rows.csv`, new TextEncoder().encode(text));
    const types = columns.map((c) => `${sqlString(c.name)}: ${sqlString(MODEL_TYPE_MAP[c.type])}`).join(', ');
    await engine.exec(
      `CREATE OR REPLACE TABLE ${sqlIdent(rawTable)} AS SELECT * FROM read_csv(${sqlString(file)}, columns={${types}}, header=true, allow_quoted_nulls=false, delim=',', quote='"', escape='"')`,
    );
  }
}

export type TableResult = { ok: true; table: ImportedTable } | { ok: false; reason: string };

/** Why `name` can't name a new table of the dataset, or undefined when it can. */
export function checkNewTableName(ds: Dataset, name: string): string | undefined {
  const n = name.trim();
  if (n === '') return 'The table needs a name.';
  if (n.startsWith('__')) return 'A table name can\'t start with "__": those names are kept for the app\'s own tables.';
  if (ds.tables.some((t) => t.name.toLowerCase() === n.toLowerCase())) return `A table named ${n} already exists.`;
  return undefined;
}

export const SNAPSHOT_NOTE =
  'This table is a copy of the result when it was made: it does not change when the tables it was made from change.';

/**
 * Adds a table made by a SELECT over the dataset's own tables. `select` is SQL the app built (Merge, Append) or a
 * user query already checked by src/data/sql.ts. With `columns`, the SELECT already yields those model types;
 * without, its result is normalised like any query result (src/data/queryTypes.ts). Nothing is left behind when it
 * fails; the failure's reason is DuckDB's message (or `describeError`'s version of it).
 */
export function addDerivedTable(
  ds: Dataset,
  name: string,
  source: string,
  select: string,
  opts: { columns?: DataColumn[]; notes?: string[]; describeError?: (e: unknown) => string } = {},
): Promise<TableResult> {
  return serialised(ds, async (): Promise<TableResult> => {
    const bad = checkNewTableName(ds, name);
    if (bad) return { ok: false, reason: bad };
    const n = nextId(ds);
    const rawTable = `__raw_${n}`;
    const title = name.trim();
    try {
      await ds.engine.exec(`CREATE OR REPLACE TABLE ${sqlIdent(rawTable)} AS ${select}`);
      const shaped = opts.columns
        ? { columns: opts.columns, notes: [] as string[] }
        : await normaliseQueryTable(ds.engine, rawTable);
      const notes = [...(opts.notes ?? []), ...shaped.notes, SNAPSHOT_NOTE];
      return { ok: true, table: await register(ds, title, source, rawTable, shaped.columns, [], notes) };
    } catch (e) {
      await dropQuietly(ds.engine, rawTable, title);
      return { ok: false, reason: opts.describeError ? opts.describeError(e) : messageOf(e) };
    }
  });
}

function findTable(ds: Dataset, name: string): ImportedTable {
  const t = ds.tables.find((x) => x.name === name);
  if (!t) throw new Error(`Table ${name} not found`);
  return t;
}

/** A table as a saved report holds it, without its rows. */
export interface SavedTable {
  name: string;
  source: string;
  raw: DataColumn[];
  steps: Step[];
  problems: ColumnProblem[];
  notes: string[];
  /** (lower-case name, raw column) of every column a step removed: see `removedColumns`. */
  removed: [string, string][];
  revision?: number;
}

export const removedColumnsOf = (t: ImportedTable): [string, string][] => [...(removedColumns.get(t) ?? [])];

/** Adds a saved table: `fill` creates its raw table under the given name, then the saved steps are applied to it. */
export function adoptTable(ds: Dataset, spec: SavedTable, fill: (rawTable: string) => Promise<void>): Promise<ImportedTable> {
  return serialised(ds, async () => {
    let rawTable = `__raw_${nextId(ds)}`;
    while (rawTable.toLowerCase() === spec.name.toLowerCase()) rawTable = `__raw_${nextId(ds)}`;
    await fill(rawTable);
    const plan = await buildShaped(ds, spec.name, rawTable, spec.raw, spec.steps);
    if (!plan.ok) throw new Error(plan.reason);
    const { name, source, raw, steps, problems, notes, removed, revision } = spec;
    const table: ImportedTable = { name, source, rawTable, raw, steps, columns: plan.columns, problems, notes, ...(revision ? { revision } : {}) };
    removedColumns.set(table, new Map(removed));
    ds.tables.push(table);
    return table;
  });
}

/** Marks the key of a column a date step added (no raw column name holds this character). */
const ADDED = '\u0000';
/**
 * Raw column name → its name after the steps, for the raw columns the steps keep; a column a date step added is
 * keyed by the name it was added with (and how many earlier date steps used that name), so a rename of it is followed
 * like any other and removing an unrelated step leaves it alone.
 */
export function shapedNames(raw: DataColumn[], steps: Step[]): Map<string, string> {
  let cols = raw.map((c) => ({ name: c.name, raw: c.name }));
  const added = new Map<string, number>();
  const add = (to: string) => {
    const name = to.trim();
    const n = added.get(name.toLowerCase()) ?? 0;
    added.set(name.toLowerCase(), n + 1);
    cols.push({ name, raw: `${ADDED}${name.toLowerCase()}#${n}` });
  };
  for (const s of steps) {
    if (s.kind === 'remove') cols = cols.filter((c) => c.name !== s.column);
    else if (s.kind === 'rename') cols = cols.map((c) => (c.name === s.column ? { ...c, name: s.to.trim() } : c));
    else if (s.kind === 'datePart' || s.kind === 'formula') add(s.to);
    else if (s.kind === 'split') s.to.forEach(add);
    else if (s.kind === 'unpivot') {
      cols = cols.filter((c) => !s.columns.includes(c.name));
      add(s.name);
      add(s.value);
    } else if (s.kind === 'groupBy') {
      cols = [...new Set(s.by)].flatMap((n) => cols.filter((c) => c.name === n));
      s.values.forEach((v) => add(v.to));
    }
  }
  return new Map(cols.map((c) => [c.raw, c.name]));
}

/**
 * The raw column each removed column of a table came from, by its (lower-case) name when it was removed: a measure
 * that still refers to that name may only come back to life on that same raw column (the Remove step deleted).
 */
const removedColumns = new WeakMap<ImportedTable, Map<string, string>>();

/**
 * The measures with their references to table `t` following its columns from `before` to `after` (raw name →
 * shaped name), or why the change is refused: it would make a measure use a different column than the one it was
 * written for (another column taking the name of a removed one).
 */
export function followColumns(
  ds: Dataset,
  t: ImportedTable,
  before: Map<string, string>,
  after: Map<string, string>,
): { measures: Measure[] } | { reason: string } {
  const low = (x: string) => x.toLowerCase();
  const rawOf = (names: Map<string, string>, name: string) => [...names].find(([, n]) => low(n) === low(name))?.[0];
  const lost = removedColumns.get(t);
  const refused: { measure: string; column: string }[] = [];
  const measures = ds.measures.map((m) => {
    let refs;
    try {
      refs = daxReferences(m.expression).columns;
    } catch {
      return m; // can't be in the dataset: measures are checked when saved
    }
    let text = m.expression;
    for (const ref of [...refs].reverse()) {
      if (low(ref.table) !== low(t.name)) continue;
      const was = rawOf(before, ref.column);
      const name = was !== undefined && after.has(was) ? after.get(was)! : ref.column;
      const now = rawOf(after, name);
      // A reference that resolved before must stay on its column; one that didn't only revives on the column it lost.
      const switches = now !== undefined && (was !== undefined ? now !== was : lost?.get(low(name)) !== now);
      if (switches) refused.push({ measure: m.name, column: `${t.name}[${ref.column}]` });
      if (name !== ref.column) text = `${text.slice(0, ref.start)}[${name.replace(/]/g, ']]')}]${text.slice(ref.end)}`;
    }
    return text === m.expression ? m : { ...m, expression: text };
  });
  if (refused.length > 0) {
    const names = [...new Set(refused.map((r) => r.measure))];
    const cols = [...new Set(refused.map((r) => r.column))];
    return {
      reason: `${names.length === 1 ? `Measure ${names[0]} refers` : `Measures ${names.join(', ')} refer`} to ${cols.join(', ')}, `
        + `a column that was removed. This change would make ${names.length === 1 ? 'it' : 'them'} use a different column, so it was not made. `
        + `Edit or delete ${names.length === 1 ? 'the measure' : 'those measures'} first, or choose another name.`,
    };
  }
  return { measures };
}

/**
 * Rebuilds the shaped table for `steps`; commits steps and columns to `t` only when that works. Columns whose name
 * changes (a rename added, or removed) are renamed in the dataset's report and in measure formulas too. A change that
 * would make a measure use another column than its own is refused before anything is rebuilt.
 */
async function commit(ds: Dataset, t: ImportedTable, steps: Step[], engineErrorPrefix = ''): Promise<StepResult> {
  try {
    const planned = planSteps(t.raw, steps);
    if (!planned.ok) return { ok: false, reason: planned.reason };
    const before = shapedNames(t.raw, t.steps);
    const after = shapedNames(t.raw, steps);
    const followed = followColumns(ds, t, before, after);
    if ('reason' in followed) return { ok: false, reason: followed.reason };
    const plan = await buildShaped(ds, t.name, t.rawTable, t.raw, steps);
    if (!plan.ok) return { ok: false, reason: plan.reason };
    const renames = new Map<string, string>();
    const lost = removedColumns.get(t) ?? new Map<string, string>();
    for (const [raw, name] of before) {
      const next = after.get(raw);
      if (next === undefined) lost.set(name.toLowerCase(), raw);
      else if (next !== name) renames.set(name, next);
    }
    removedColumns.set(t, lost);
    t.steps = steps;
    t.columns = plan.columns;
    ds.measures = followed.measures;
    ds.report = renameColumns(ds.report, t.name, renames);
    const notice = [pruneRelationships(ds, t, renames), await pruneOneSides(ds, t), await pruneDateMark(ds, t, renames)].filter(Boolean).join(' ');
    return notice ? { ok: true, notice } : { ok: true };
  } catch (e) {
    return { ok: false, reason: engineErrorPrefix + messageOf(e) };
  }
}

const relText = (r: Relationship) => `${r.fromTable}[${r.fromColumn}] to ${r.toTable}[${r.toColumn}]`;

/**
 * Drops the relationships of table `t` that its new columns break: a key column renamed (`renames`, old → new name)
 * or removed, or a key whose type no longer matches the other side. Returns what it removed, for the user.
 */
export function pruneRelationships(ds: Dataset, t: ImportedTable, renames: Map<string, string>): string | undefined {
  const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const columnOf = (table: string, column: string) =>
    ds.tables.find((x) => eq(x.name, table))?.columns.find((c) => eq(c.name, column));
  const said: string[] = [];
  ds.relationships = ds.relationships.filter((r) => {
    const ends = [{ table: r.fromTable, column: r.fromColumn }, { table: r.toTable, column: r.toColumn }];
    if (!ends.some((e) => eq(e.table, t.name))) return true;
    let why: string | undefined;
    for (const end of ends) {
      if (!eq(end.table, t.name)) continue;
      const to = [...renames].find(([from]) => eq(from, end.column))?.[1];
      if (to === undefined && columnOf(end.table, end.column)) continue; // even a change of case ends it
      why = `${end.table}[${end.column}] was ${to === undefined ? 'removed' : `renamed to ${to}`}`;
      break;
    }
    if (!why) {
      const [a, b] = ends.map((e) => columnOf(e.table, e.column)!);
      if (a.type !== b.type) {
        const [mine, other] = eq(r.fromTable, t.name) ? [ends[0], ends[1]] : [ends[1], ends[0]];
        const [mt, ot] = eq(r.fromTable, t.name) ? [a.type, b.type] : [b.type, a.type];
        why = `${mine.table}[${mine.column}] is now ${TYPE_LABELS[mt]} and ${other.table}[${other.column}] is ${TYPE_LABELS[ot]}`;
      }
    }
    if (why) said.push(`The relationship ${relText(r)} was removed because ${why}.`);
    return !why;
  });
  return said.length ? said.join(' ') : undefined;
}

/** Drops the relationships to a key of `t` whose values the steps left repeated or blank, and says so. `from`: where its rows are, when not in the table itself. */
export async function pruneOneSides(ds: Dataset, t: ImportedTable, from?: string): Promise<string> {
  const said: string[] = [];
  for (const r of ds.relationships.filter((x) => x.toTable.toLowerCase() === t.name.toLowerCase())) {
    const c = t.columns.find((x) => x.name.toLowerCase() === r.toColumn.toLowerCase());
    if (!c) continue;
    const problem = await oneSideProblem(ds, { table: t, column: c.name, type: c.type }, from);
    if (!problem) continue;
    ds.relationships = ds.relationships.filter((x) => x !== r);
    said.push(`The relationship ${relText(r)} was removed: ${problem}`);
  }
  return said.join(' ');
}

/** Keeps the mark of a date table on its column, or takes it away when the steps left the days incomplete, and says so. */
export async function pruneDateMark(ds: Dataset, t: ImportedTable, renames: Map<string, string>, from?: string): Promise<string | undefined> {
  const mark = ds.dateMarks?.find((m) => m.table.toLowerCase() === t.name.toLowerCase());
  if (!mark) return undefined;
  const now = { table: t.name, column: renames.get(mark.column) ?? mark.column };
  const problem = await dateMarkProblem(ds, now, from);
  ds.dateMarks = ds.dateMarks!.flatMap((m) => (m !== mark ? [m] : problem ? [] : [now]));
  return problem && `${t.name} is no longer marked as a date table: ${problem}.`;
}

/** What a cleaning step will do to the rows as they are now, for the user; a step that would do nothing is refused. */
async function effectOf(ds: Dataset, t: ImportedTable, step: Step): Promise<StepResult> {
  const from = sqlIdent(t.name);
  const count = async (sql: string) => Number((await ds.engine.query(sql))[0].n);
  const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  if (step.kind === 'removeDuplicates') {
    const by = (step.columns.length ? step.columns : t.columns.map((c) => c.name)).map(sqlIdent).join(', ');
    const n = await count(`SELECT (SELECT COUNT(*) FROM ${from}) - (SELECT COUNT(*) FROM (SELECT DISTINCT ${by} FROM ${from})) AS n`);
    return n > 0 ? { ok: true, notice: `${many(n, 'row')} removed.` } : { ok: false, reason: 'There are no duplicates to remove.' };
  }
  if (step.kind !== 'replace' && step.kind !== 'fillDown') return { ok: true };
  const type = t.columns.find((c) => c.name === step.column)!.type;
  const x = sqlIdent(step.column);
  if (step.kind === 'fillDown') {
    const n = await count(`SELECT COUNT(*) AS n FROM ${from} WHERE ${type === 'string' ? `NULLIF(${x}, '')` : x} IS NULL`);
    return n > 0 ? { ok: true } : { ok: false, reason: `${step.column} has no blanks to fill.` };
  }
  const r = replaceSql(x, type, step);
  if ('reason' in r) return { ok: false, reason: r.reason };
  const n = await count(`SELECT COUNT(*) AS n FROM ${from} WHERE ${x} IS DISTINCT FROM ${r.sql}`);
  if (n > 0) return { ok: true, notice: `${many(n, 'value')} replaced.` };
  if (step.find === '') return { ok: false, reason: `${step.column} has no blanks to replace.` };
  const text = type === 'string';
  return {
    ok: false,
    reason: `Nothing to replace: no value of ${step.column} ${step.whole || !text ? 'is' : 'contains'} "${step.find}".${text ? ' Capital and small letters count as different.' : ''}`,
  };
}

/** How many values of a column a type change can't convert exactly; `from` is the table's SQL. */
export async function unconvertible(engine: Engine, from: string, step: Extract<Step, { kind: 'changeType' }>): Promise<number> {
  const col = sqlIdent(step.column);
  const cast = `TRY_CAST(${col} AS ${MODEL_TYPE_MAP[step.to]})`;
  // A Fixed decimal number with more than 15 significant digits can't be shown exactly, so it counts as not converted.
  const tooBig =
    step.to === 'decimal'
      ? ` OR length(ltrim(regexp_replace(rtrim(CAST(${cast} AS VARCHAR), '0'), '[^0-9]', '', 'g'), '0')) > 15`
      : step.to === 'int64'
        ? // Beyond 2^53 the grid can't hold a whole number exactly.
          ` OR ${cast} > ${Number.MAX_SAFE_INTEGER} OR ${cast} < -${Number.MAX_SAFE_INTEGER}`
        : '';
  const rows = await engine.query(`SELECT COUNT(*) FILTER (WHERE ${col} IS NOT NULL AND (${cast} IS NULL${tooBig})) AS n FROM ${from}`);
  return Number(rows[0].n);
}

export async function applyStep(ds: Dataset, table: string, step: Step): Promise<StepResult> {
  const t = findTable(ds, table);
  const steps = [...t.steps, step];
  const plan = planSteps(t.raw, steps);
  if (!plan.ok) return { ok: false, reason: plan.reason };
  if (step.kind === 'changeType') {
    try {
      const bad = await unconvertible(ds.engine, sqlIdent(t.name), step);
      if (bad > 0) {
        return {
          ok: false,
          reason: `${bad} value(s) in column ${step.column} can't be converted to ${TYPE_LABELS[step.to]}. The type was not changed.`,
        };
      }
    } catch (e) {
      const msg = messageOf(e);
      if (msg === OUT_OF_MEMORY_MESSAGE) return { ok: false, reason: msg };
      return { ok: false, reason: `Column ${step.column} can't be converted to ${TYPE_LABELS[step.to]}. The type was not changed.` };
    }
  }
  let effect: StepResult;
  try {
    effect = await effectOf(ds, t, step);
  } catch (e) {
    return { ok: false, reason: messageOf(e) };
  }
  if (!effect.ok) return effect;
  const done = await commit(ds, t, steps);
  const notice = [effect.notice, done.ok ? done.notice : ''].filter(Boolean).join(' ');
  return done.ok && notice ? { ok: true, notice } : done;
}

/** Puts another step in the place of one (an edited formula). */
export async function replaceStep(ds: Dataset, table: string, index: number, step: Step): Promise<StepResult> {
  const t = findTable(ds, table);
  return commit(ds, t, t.steps.map((s, i) => (i === index ? step : s)));
}

export async function removeStep(ds: Dataset, table: string, index: number): Promise<StepResult> {
  const t = findTable(ds, table);
  return commit(ds, t, t.steps.filter((_, i) => i !== index), 'Removing this step would break a later step: ');
}

/** Names of the raw columns that still feed a shaped column after `steps`, on their own or through a column made from them. */
export function liveRawColumns(t: ImportedTable): Set<string> {
  const live = new Set(shapedNames(t.raw, t.steps).keys());
  t.steps.forEach((s, i) => {
    const used = s.kind === 'datePart' || s.kind === 'split' ? [s.column] : s.kind === 'unpivot' ? s.columns
      : s.kind === 'formula' ? formulaColumns(s.formula) : s.kind === 'groupBy' ? s.values.flatMap((v) => v.column ?? []) : [];
    if (used.length) for (const [raw, name] of shapedNames(t.raw, t.steps.slice(0, i))) if (used.some((u) => u.toLowerCase() === name.toLowerCase())) live.add(raw);
  });
  return new Set([...live].filter((k) => !k.startsWith(ADDED)));
}

const summarizeByFor = (name: string) => {
  const d = defaultAggregation(name);
  return d === 'avg' ? 'average' : d;
};

const markOf = (ds: Dataset, table: string) => {
  const mark = ds.dateMarks?.find((m) => m.table.toLowerCase() === table.toLowerCase());
  return mark ? { dateColumn: mark.column } : {};
};

const formatOf = (ds: Dataset, table: string, c: DataColumn): { formatString?: string } => {
  const formatString = c.derived ? DATE_PART_FORMATS[c.derived.part] : columnFormat(ds.report.formats, table, c.name, c.type);
  return formatString === undefined ? {} : { formatString };
};

export function datasetModel(ds: Dataset): Model {
  const tables: Table[] = ds.tables.map((t) => ({
    name: t.name,
    columns: t.columns.map((c) => ({
      table: t.name,
      name: c.name,
      dataType: c.type,
      sourceColumn: c.name,
      summarizeBy: c.type === 'int64' || c.type === 'double' || c.type === 'decimal' ? summarizeByFor(c.name) : 'none',
      ...formatOf(ds, t.name, c),
      isHidden: false,
    })),
    measures: ds.measures.filter((m) => m.table.toLowerCase() === t.name.toLowerCase()),
    partitions: [{ kind: 'other', raw: 'imported' }],
    ...markOf(ds, t.name),
  }));
  const unsupported = ds.tables.flatMap((t) => {
    const live = liveRawColumns(t);
    return t.problems.filter((p) => live.has(p.column)).map((p) => ({ where: `table ${t.name}`, reason: p.reason }));
  });
  return {
    culture: 'en-US',
    sourceQueryCulture: 'en-US',
    valueFilterBehavior: 'automatic',
    tables,
    relationships: ds.relationships.map((r) => ({ ...r })),
    unsupported,
    docs: [],
    ...(ds.report.formats?.digits ? { groupTotals: true } : {}),
  };
}
