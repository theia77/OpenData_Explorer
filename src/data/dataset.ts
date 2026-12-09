import type { Engine } from '../engine/engine';
import { sqlIdent, sqlString } from '../engine/engine';
import { MODEL_TYPE_MAP } from '../m/toSql';
import type { Model, Table } from '../model/types';
import type { Literal } from '../report/types';
import { messageOf, OUT_OF_MEMORY_MESSAGE } from '../app/loadProject';
import { planSteps, duckToModelType, TYPE_LABELS, type DataColumn, type Step } from './steps';
import { toUtf8 } from './text';

export interface ColumnProblem { column: string; reason: string }
export interface ImportedTable {
  name: string; // model/DuckDB table name, unique in the dataset (case-insensitive)
  source: string; // e.g. "sales.csv" or "Budget.xlsx, sheet Q1"
  rawTable: string; // DuckDB name of the unshaped table
  raw: DataColumn[];
  steps: Step[];
  columns: DataColumn[]; // after steps
  problems: ColumnProblem[]; // keyed by RAW column name
}
export interface Dataset { engine: Engine; tables: ImportedTable[] }
export type StepResult = { ok: true } | { ok: false; reason: string };

export function createDataset(engine: Engine): Dataset {
  return { engine, tables: [] };
}

const counters = new WeakMap<Dataset, number>();
function nextId(ds: Dataset): number {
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
async function buildShaped(ds: Dataset, name: string, rawTable: string, raw: DataColumn[], steps: Step[]) {
  const plan = planSteps(raw, steps);
  if (!plan.ok) return plan;
  if (plan.columns.length === 0) return { ok: false as const, step: steps.length, reason: 'A table needs at least one column' };
  await ds.engine.exec(
    `CREATE OR REPLACE TABLE ${sqlIdent(name)} AS SELECT ${plan.select} FROM ${sqlIdent(rawTable)} ORDER BY rowid`,
  );
  return plan;
}

const CSV_OPTIONS = 'header=true, auto_detect=true, sample_size=-1';

/**
 * Casts every raw column to the type the model holds exactly. Zone-aware timestamps become UTC wall-clock via
 * epoch microseconds (core functions only, independent of the session zone). A sniffed DOUBLE column holding a
 * value with more than 15 significant digits is re-read as text so no digits are lost.
 */
async function normaliseRaw(engine: Engine, rawTable: string, file?: string, n = 0): Promise<DataColumn[]> {
  const described = await engine.query(`DESCRIBE ${sqlIdent(rawTable)}`);
  const cols = described.map((r) => {
    const duck = String(r.column_type).toUpperCase();
    return { name: String(r.column_name), duck, type: duckToModelType(duck), asText: false };
  });
  const txt = `__txt_${n}`;
  const doubles = cols.filter((c) => c.duck === 'DOUBLE');
  if (file && doubles.length > 0) {
    await engine.exec(`CREATE OR REPLACE TABLE ${sqlIdent(txt)} AS SELECT * FROM read_csv(${sqlString(file)}, ${CSV_OPTIONS}, all_varchar=true)`);
    try {
      for (const c of doubles) {
        const v = sqlIdent(c.name);
        const rows = await engine.query(
          `SELECT COUNT(*) AS n FROM ${sqlIdent(txt)} WHERE regexp_matches(${v}, '^[+-]?[0-9]*[.]?[0-9]*$') AND length(ltrim(regexp_replace(${v}, '[^0-9]', '', 'g'), '0')) > 15`,
        );
        if (Number(rows[0].n) > 0) {
          c.asText = true;
          c.type = 'string';
        }
      }
    } catch (e) {
      await dropQuietly(engine, txt);
      throw e;
    }
  }
  const usesText = cols.some((c) => c.asText);
  const exprs = cols.map((c) => {
    const id = sqlIdent(c.name);
    if (c.asText) return `t.${id} AS ${id}`;
    if (c.duck === 'TIMESTAMP WITH TIME ZONE') return `make_timestamp(epoch_us(r.${id})) AS ${id}`;
    return `CAST(r.${id} AS ${MODEL_TYPE_MAP[c.type]}) AS ${id}`;
  });
  const changed = usesText || cols.some((c) => c.duck !== MODEL_TYPE_MAP[c.type] || c.duck === 'TIMESTAMP WITH TIME ZONE');
  if (changed) {
    const from = usesText
      ? `${sqlIdent(rawTable)} r JOIN ${sqlIdent(txt)} t ON r.rowid = t.rowid`
      : `${sqlIdent(rawTable)} r`;
    await engine.exec(`CREATE OR REPLACE TABLE ${sqlIdent(rawTable)} AS SELECT ${exprs.join(', ')} FROM ${from} ORDER BY r.rowid`);
  }
  await dropQuietly(engine, txt);
  return cols.map((c) => ({ name: c.name, type: c.type }));
}

async function register(ds: Dataset, base: string, source: string, rawTable: string, raw: DataColumn[], problems: ColumnProblem[]) {
  const name = uniqueTableName(ds, base);
  const plan = await buildShaped(ds, name, rawTable, raw, []);
  if (!plan.ok) throw new Error(plan.reason);
  const table: ImportedTable = { name, source, rawTable, raw, steps: [], columns: plan.columns, problems };
  ds.tables.push(table);
  return table;
}

async function dropQuietly(engine: Engine, ...tables: string[]) {
  for (const t of tables) await engine.exec(`DROP TABLE IF EXISTS ${sqlIdent(t)}`).catch(() => {});
}

const queues = new WeakMap<Dataset, Promise<unknown>>();
/** Runs imports of one dataset one after another, so names and raw tables never collide. */
function serialised<T>(ds: Dataset, job: () => Promise<T>): Promise<T> {
  const run = (queues.get(ds) ?? Promise.resolve()).catch(() => {}).then(job);
  queues.set(ds, run);
  return run;
}

export function importCsv(ds: Dataset, fileName: string, bytes: Uint8Array): Promise<ImportedTable> {
  return serialised(ds, () => importCsvNow(ds, fileName, bytes));
}

async function importCsvNow(ds: Dataset, fileName: string, bytes: Uint8Array): Promise<ImportedTable> {
  const n = nextId(ds);
  const rawTable = `__raw_${n}`;
  const base = fileName.replace(/\.[^.]*$/, '') || fileName;
  const name = uniqueTableName(ds, base);
  try {
    const file = `import_${n}_${fileName.replace(/[\\/]/g, '_')}`;
    await ds.engine.registerFile(file, toUtf8(bytes));
    await ds.engine.exec(
      `CREATE OR REPLACE TABLE ${sqlIdent(rawTable)} AS SELECT * FROM read_csv(${sqlString(file)}, ${CSV_OPTIONS})`,
    );
    const raw = await normaliseRaw(ds.engine, rawTable, file, n);
    return await register(ds, base, fileName, rawTable, raw, []);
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
    if (rows.length === 0) {
      const defs = columns.map((c) => `${sqlIdent(c.name)} ${MODEL_TYPE_MAP[c.type]}`).join(', ');
      await ds.engine.exec(`CREATE OR REPLACE TABLE ${sqlIdent(rawTable)} (${defs})`);
    } else {
      const file = `import_${n}_rows.csv`;
      const text = [columns.map((c) => csvCell(c.name)).join(','), ...rows.map((r) => columns.map((_, i) => csvCell(r[i] ?? null)).join(','))].join('\r\n') + '\r\n';
      await ds.engine.registerFile(file, new TextEncoder().encode(text));
      const types = columns.map((c) => `${sqlString(c.name)}: ${sqlString(MODEL_TYPE_MAP[c.type])}`).join(', ');
      await ds.engine.exec(
        `CREATE OR REPLACE TABLE ${sqlIdent(rawTable)} AS SELECT * FROM read_csv(${sqlString(file)}, columns={${types}}, header=true, allow_quoted_nulls=false)`,
      );
    }
    return await register(ds, base, source, rawTable, columns, problems);
  } catch (e) {
    await dropQuietly(ds.engine, rawTable, name);
    return fail(e);
  }
}

function findTable(ds: Dataset, name: string): ImportedTable {
  const t = ds.tables.find((x) => x.name === name);
  if (!t) throw new Error(`Table ${name} not found`);
  return t;
}

/** Rebuilds the shaped table for `steps`; commits steps and columns to `t` only when that works. */
async function commit(ds: Dataset, t: ImportedTable, steps: Step[], engineErrorPrefix = ''): Promise<StepResult> {
  try {
    const plan = await buildShaped(ds, t.name, t.rawTable, t.raw, steps);
    if (!plan.ok) return { ok: false, reason: plan.reason };
    t.steps = steps;
    t.columns = plan.columns;
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: engineErrorPrefix + messageOf(e) };
  }
}

export async function applyStep(ds: Dataset, table: string, step: Step): Promise<StepResult> {
  const t = findTable(ds, table);
  const steps = [...t.steps, step];
  const plan = planSteps(t.raw, steps);
  if (!plan.ok) return { ok: false, reason: plan.reason };
  if (step.kind === 'changeType') {
    try {
      const col = sqlIdent(step.column);
      const rows = await ds.engine.query(
        `SELECT COUNT(*) FILTER (WHERE ${col} IS NOT NULL AND TRY_CAST(${col} AS ${MODEL_TYPE_MAP[step.to]}) IS NULL) AS n FROM ${sqlIdent(t.name)}`,
      );
      const bad = Number(rows[0].n);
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
  return commit(ds, t, steps);
}

export async function removeStep(ds: Dataset, table: string, index: number): Promise<StepResult> {
  const t = findTable(ds, table);
  return commit(ds, t, t.steps.filter((_, i) => i !== index), 'Removing this step would break a later step: ');
}

/** Names of the raw columns that still feed a shaped column after `steps`. */
function liveRawColumns(t: ImportedTable): Set<string> {
  let cols = t.raw.map((c) => ({ name: c.name, raw: c.name }));
  for (const s of t.steps) {
    if (s.kind === 'remove') cols = cols.filter((c) => c.name !== s.column);
    else if (s.kind === 'rename') cols = cols.map((c) => (c.name === s.column ? { ...c, name: s.to.trim() } : c));
  }
  return new Set(cols.map((c) => c.raw));
}

export function datasetModel(ds: Dataset): Model {
  const tables: Table[] = ds.tables.map((t) => ({
    name: t.name,
    columns: t.columns.map((c) => ({
      table: t.name,
      name: c.name,
      dataType: c.type,
      sourceColumn: c.name,
      summarizeBy: c.type === 'int64' || c.type === 'double' || c.type === 'decimal' ? 'sum' : 'none',
      isHidden: false,
    })),
    measures: [],
    partitions: [{ kind: 'other', raw: 'imported' }],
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
    relationships: [],
    unsupported,
    docs: [],
  };
}
