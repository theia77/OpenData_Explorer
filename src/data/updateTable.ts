import { messageOf } from '../app/loadProject';
import { sqlIdent, type Engine } from '../engine/engine';
import { MODEL_TYPE_MAP } from '../m/toSql';
import type { DataType, Relationship } from '../model/types';
import { textOf } from './cellText';
import {
  buildShaped, dropQuietly, fillRows, followColumns, liveRawColumns, nextId, pruneDateMark, pruneOneSides, pruneRelationships,
  readCsvInto, registerCsv, serialised, shapedNames, SNAPSHOT_NOTE, unconvertible, type ColumnProblem, type Dataset, type ImportedTable,
} from './dataset';
import { growDateTables, isMadeDateTable } from './dateTable';
import { planSteps, TYPE_LABELS, type DataColumn } from './steps';
import type { readWorkbook } from './xlsx';

// Update data: puts the rows of a newer file into a table that exists. The table keeps its name, its columns' names and
// types, its steps, measures, relationships and visuals. Nothing changes until `updateTable`; `planUpdate` says before
// that what it would do. A value that doesn't fit a column is never bent to fit: the update is refused and says why.

const q = sqlIdent;
const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const NUMBERS: readonly DataType[] = ['int64', 'double', 'decimal'];

/** A file read for an update, in a table of its own until it is used or let go (`discardIncoming`). */
export interface Incoming {
  id: number;
  rawTable: string;
  /** What the table's source line says: "sales.csv" or "Budget.xlsx, sheet Q1". */
  label: string;
  raw: DataColumn[];
  problems: ColumnProblem[];
  notes: string[];
  /** A CSV can be read again with some columns as their text, so that a code such as 007 isn't made a number. */
  csv?: { name: string; path: string; sniffed: DataColumn[]; kept: string[]; leftOut: string[] };
}

/** `replace`: the file's rows take the place of all rows. `add`: they follow the rows already there. */
export type UpdateMode = 'replace' | 'add';
export interface UpdateChoice {
  mode: UpdateMode;
  /** For a column the file doesn't have: the file's column to use instead, or null to leave it blank. */
  columns: Record<string, string | null>;
}

export interface UpdatePlan {
  /** Rows of the table now and after the update, with its steps applied. */
  before: number;
  after: number;
  /** Columns of the file the table didn't have, which it gets, and those it can't take because their names are in use. */
  added: string[];
  leftOut: string[];
  blank: string[];
  warnings: string[];
}
export interface UpdatePreview {
  fileRows: number;
  /** Columns in use that the file doesn't have: each needs a choice before there is a plan. */
  missing: string[];
  /** The file's columns that no column of the table took: what can be chosen for a missing one. */
  unused: string[];
  problem?: string;
  plan?: UpdatePlan;
}

/** Tables a file can update: not those made from other tables. */
export const canUpdate = (t: ImportedTable) => !t.notes.includes(SNAPSHOT_NOTE);

const count = async (engine: Engine, from: string) => Number((await engine.query(`SELECT COUNT(*) AS n FROM ${from}`))[0].n);
const many = (n: number, one: string, more = `${one}s`) => `${new Intl.NumberFormat('en-US').format(n)} ${n === 1 ? one : more}`;
const views = (f: Incoming) => ({ raw: `__next_raw_${f.id}`, shaped: `__next_${f.id}` });

async function dropViews(engine: Engine, f: Incoming) {
  const v = views(f);
  for (const x of [v.shaped, v.raw]) await engine.exec(`DROP VIEW IF EXISTS ${q(x)}`).catch(() => {});
}

export function readCsvUpdate(ds: Dataset, fileName: string, bytes: Uint8Array): Promise<Incoming> {
  return serialised(ds, async () => {
    const id = nextId(ds);
    const rawTable = `__raw_${id}`;
    const name = `import_${id}_${fileName.replace(/[\\/]/g, '_')}`;
    try {
      const { file, leftOut } = await registerCsv(ds.engine, name, bytes);
      const { columns, notes } = await readCsvInto(ds.engine, rawTable, file, id);
      return {
        id, rawTable, label: fileName, raw: columns, problems: [], notes: [...leftOut, ...notes],
        csv: { name, path: file, sniffed: columns, kept: [], leftOut },
      };
    } catch (e) {
      await dropQuietly(ds.engine, rawTable);
      await ds.engine.dropFile?.(name).catch(() => {});
      throw new Error(messageOf(e));
    }
  });
}

export function readSheetUpdate(ds: Dataset, book: Awaited<ReturnType<typeof readWorkbook>>, sheet: string): Promise<Incoming> {
  const { columns, rows, problems } = book.sheet(sheet);
  return serialised(ds, async () => {
    const id = nextId(ds);
    const rawTable = `__raw_${id}`;
    try {
      await fillRows(ds.engine, rawTable, id, columns, rows);
      return { id, rawTable, label: `${book.fileName}, sheet ${sheet}`, raw: columns, problems, notes: [] };
    } catch (e) {
      await dropQuietly(ds.engine, rawTable);
      throw new Error(messageOf(e));
    }
  });
}

/** Lets go of a file that won't be used (any more). */
export function discardIncoming(ds: Dataset, f: Incoming): Promise<void> {
  return serialised(ds, async () => {
    await dropViews(ds.engine, f);
    await dropQuietly(ds.engine, f.rawTable);
    if (f.csv) await ds.engine.dropFile?.(f.csv.name).catch(() => {});
  });
}

/** Which of the file's columns each of the table's columns takes: the same name, else the same but for case and spaces around it. */
export function matchColumns(table: DataColumn[], file: DataColumn[]): Map<string, string> {
  const out = new Map<string, string>();
  const free = new Set(file.map((c) => c.name));
  const same = [(a: string, b: string) => a === b, (a: string, b: string) => eq(a.trim(), b.trim())];
  for (const is of same) {
    for (const c of table) {
      if (out.has(c.name)) continue;
      const hit = [...free].find((n) => is(c.name, n));
      if (hit === undefined) continue;
      out.set(c.name, hit);
      free.delete(hit);
    }
  }
  return out;
}

/** The raw columns the table's result rests on: those that reach it, and those its duplicates are found by. */
function neededColumns(t: ImportedTable): Set<string> {
  const needed = liveRawColumns(t);
  t.steps.forEach((s, i) => {
    if (s.kind !== 'removeDuplicates') return;
    for (const [raw, name] of shapedNames(t.raw, t.steps.slice(0, i))) {
      if ((s.columns.length === 0 || s.columns.includes(name)) && t.raw.some((c) => c.name === raw)) needed.add(raw);
    }
  });
  return needed;
}

type Fitted = { type: DataType; sql: string } | { problem: string };

/** The file's column `s` as a value of the table's column `c`, exactly, or why it can't be. */
async function fit(engine: Engine, f: Incoming, c: DataColumn, s: DataColumn): Promise<Fitted> {
  const x = q(s.name);
  const from = q(f.rawTable);
  if (s.type === c.type) return { type: c.type, sql: x };
  if (c.type === 'string') return { type: 'string', sql: textOf(x, s.type) };
  const [{ n: filled }] = await engine.query(`SELECT COUNT(${s.type === 'string' ? `NULLIF(trim(${x}), '')` : x}) AS n FROM ${from}`);
  if (Number(filled) === 0) return { type: c.type, sql: `CAST(NULL AS ${MODEL_TYPE_MAP[c.type]})` };
  if (NUMBERS.includes(c.type) && NUMBERS.includes(s.type)) {
    const cast = `TRY_CAST(${x} AS ${MODEL_TYPE_MAP[c.type]})`;
    const [{ n }] = await engine.query(`SELECT COUNT(*) AS n FROM ${from} WHERE ${x} IS NOT NULL AND (${cast} IS NULL OR CAST(${cast} AS DOUBLE) <> CAST(${x} AS DOUBLE))`);
    // Whole numbers that now have decimals, say: the column takes the wider type and no value is rounded.
    return Number(n) === 0 ? { type: c.type, sql: cast } : { type: 'double', sql: `CAST(${x} AS DOUBLE)` };
  }
  const is = `${c.name} is ${TYPE_LABELS[c.type]} in this table`;
  if (s.type === 'string' && NUMBERS.includes(c.type)) {
    const bad = `${x} IS NOT NULL AND trim(${x}) <> '' AND TRY_CAST(${x} AS DOUBLE) IS NULL`;
    const [{ n, v }] = await engine.query(`SELECT COUNT(*) AS n, first(${x}) AS v FROM ${from} WHERE ${bad}`);
    if (Number(n) > 0) {
      return { problem: `${is}, but ${many(Number(n), 'value')} of the file ${Number(n) === 1 ? "isn't a number" : "aren't numbers"}, such as "${String(v)}". Correct the file, then choose it again.` };
    }
  }
  const why = f.notes.find((n) => n.startsWith(`${s.name} loaded as Text: `))?.slice(`${s.name} loaded as Text: `.length);
  return {
    problem: `${is}, but ${s.name === c.name ? 'the file has' : `${s.name} in the file has`} ${TYPE_LABELS[s.type]}${why ? `: ${why}` : '.'} `
      + `${c.type === 'dateTime' ? 'Write its dates like 2025-01-31' : 'Correct the file'}, then choose it again.`,
  };
}

/** What is needed to carry an update out, worked out with its preview. */
interface Prepared { raw: DataColumn[]; columns: DataColumn[]; relationships: Relationship[]; dateMarks: Dataset['dateMarks']; notes: string[]; problems: ColumnProblem[] }

/**
 * Works out an update without changing the dataset. The new raw and shaped tables are views (`views`), so looking
 * costs no second copy of the rows; the caller drops them.
 */
async function prepare(ds: Dataset, t: ImportedTable, f: Incoming, choice: UpdateChoice): Promise<{ preview: UpdatePreview; prepared?: Prepared }> {
  const { engine } = ds;
  const matched = matchColumns(t.raw, f.raw);
  const nothing = matched.size === 0;
  const needed = neededColumns(t);
  const missing = t.raw.filter((c) => !matched.has(c.name) && needed.has(c.name)).map((c) => c.name);
  const taken = new Set(matched.values());
  const unused = f.raw.map((c) => c.name).filter((n) => !taken.has(n));
  const preview: UpdatePreview = { fileRows: await count(engine, q(f.rawTable)), missing, unused };
  const no = (problem: string) => ({ preview: { ...preview, problem } });

  const blank: string[] = [];
  let open = false;
  for (const name of missing) {
    const to = choice.columns[name];
    if (to === undefined || (to !== null && !unused.includes(to))) open = true;
    else if (to === null) blank.push(name);
    else if ([...matched.values()].includes(to)) return no(`${to} is chosen for two columns. Choose another for one of them.`);
    else matched.set(name, to);
  }
  if (nothing && matched.size === 0) return no(`None of the columns of ${t.name} are in ${f.label}. Is it the right file?`);
  if (open) return { preview };

  // Text columns take the file's text, not a number or date read from it.
  if (f.csv) {
    const kept = f.csv.sniffed.filter((s) => s.type !== 'string' && t.raw.some((c) => c.type === 'string' && matched.get(c.name) === s.name)).map((s) => s.name);
    if (kept.join('\n') !== f.csv.kept.join('\n')) {
      const { columns, notes } = await readCsvInto(engine, f.rawTable, f.csv.path, f.id, new Set(kept));
      f.raw = columns;
      f.notes = [...f.csv.leftOut, ...notes];
      f.csv.kept = kept;
    }
  }

  const base: DataColumn[] = [];
  const now: string[] = []; // the table's own columns, for the rows it has
  const next: string[] = []; // the same columns from the file
  for (const c of t.raw) {
    const s = f.raw.find((x) => x.name === matched.get(c.name));
    const got: Fitted = s ? await fit(engine, f, c, s) : { type: c.type, sql: `CAST(NULL AS ${MODEL_TYPE_MAP[c.type]})` };
    if ('problem' in got) return no(got.problem);
    base.push({ ...c, type: got.type });
    now.push(`${got.type === c.type ? q(c.name) : `CAST(${q(c.name)} AS ${MODEL_TYPE_MAP[got.type]})`} AS ${q(c.name)}`);
    next.push(`${got.sql} AS ${q(c.name)}`);
  }
  const plain = planSteps(base, t.steps);
  if (!plain.ok) return no(`An applied step doesn't work with this file: ${plain.reason}.`);

  // New columns come last. One whose name a step or a measure uses for something else is left out.
  const before = shapedNames(t.raw, t.steps);
  const fits = (raw: DataColumn[]) => planSteps(raw, t.steps).ok && 'measures' in followColumns(ds, t, before, shapedNames(raw, t.steps));
  const extras = f.raw.filter((c) => ![...matched.values()].includes(c.name));
  const added: DataColumn[] = [];
  for (const c of extras) if (!base.some((b) => eq(b.name, c.name)) && fits([...base, ...added, c])) added.push(c);
  const raw = [...base, ...added];
  const plan = planSteps(raw, t.steps);
  if (!plan.ok) return no(plan.reason);

  const v = views(f);
  const fromFile = `SELECT ${[...next, ...added.map((c) => q(c.name))].join(', ')} FROM ${q(f.rawTable)}`;
  const fromTable = `SELECT ${[...now, ...added.map((c) => `CAST(NULL AS ${MODEL_TYPE_MAP[c.type]}) AS ${q(c.name)}`)].join(', ')} FROM ${q(t.rawTable)}`;
  await engine.exec(`CREATE OR REPLACE VIEW ${q(v.raw)} AS ${choice.mode === 'add' ? `${fromTable} UNION ALL ` : ''}${fromFile}`);
  for (const [i, s] of t.steps.entries()) {
    if (s.kind !== 'changeType') continue;
    const upTo = planSteps(raw, t.steps.slice(0, i));
    if (!upTo.ok) return no(upTo.reason);
    const bad = await unconvertible(engine, `(SELECT ${upTo.select} FROM ${(upTo.from ?? String)(q(v.raw))})`, s);
    if (bad > 0) return no(`${many(bad, 'value')} in ${s.column} can't be converted to ${TYPE_LABELS[s.to]}, which one of the applied steps does. Correct the file, then choose it again.`);
  }
  await engine.exec(`CREATE OR REPLACE VIEW ${q(v.shaped)} AS SELECT ${plan.select} FROM ${(plan.from ?? String)(q(v.raw))}`);

  // What hangs on the table is worked out on a copy of the dataset, with the rows read from the view.
  const t2: ImportedTable = { ...t, raw, columns: plan.columns };
  const ds2: Dataset = { ...ds, tables: ds.tables.map((x) => (x === t ? t2 : x)) };
  const warnings: string[] = [];
  const lost = [pruneRelationships(ds2, t2, new Map()), await pruneOneSides(ds2, t2, v.shaped), await pruneDateMark(ds2, t2, new Map(), v.shaped)];
  for (const w of lost) if (w) warnings.push(w.replace(/ was removed(:| because)/g, ' will be removed$1').replace('is no longer marked', 'will no longer be marked'));
  if (choice.mode === 'add') {
    const twice = await count(engine, `(SELECT ${next.join(', ')} FROM ${q(f.rawTable)} INTERSECT ALL SELECT ${now.join(', ')} FROM ${q(t.rawTable)})`);
    if (twice > 0) warnings.push(`${twice === preview.fileRows ? `All ${many(twice, 'row')}` : many(twice, 'row')} of the file ${twice === 1 ? 'is' : 'are'} already in the table and would be there twice.`);
  }
  for (const r of ds2.relationships) {
    const mine = eq(r.fromTable, t.name) ? 'from' : eq(r.toTable, t.name) ? 'to' : undefined;
    const one = ds2.tables.find((x) => eq(x.name, r.toTable));
    if (!mine || !one || (mine === 'from' && isMadeDateTable(one))) continue; // a date table of the app's grows with the data
    const text = one.columns.find((c) => eq(c.name, r.toColumn))?.type === 'string';
    const key = (a: string, c: string) => (text ? `lower(${a}.${q(c)})` : `${a}.${q(c)}`);
    const orphans = (from: string, to: string) => count(engine,
      `${q(from)} m WHERE m.${q(r.fromColumn)} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${q(to)} o WHERE ${key('o', r.toColumn)} = ${key('m', r.fromColumn)})`);
    const was = await orphans(r.fromTable, r.toTable);
    const will = await orphans(mine === 'from' ? v.shaped : r.fromTable, mine === 'to' ? v.shaped : r.toTable);
    if (will > was) warnings.push(`${many(will, 'row')} of ${r.fromTable} will have a ${r.fromColumn} that isn't in ${r.toTable}, so ${will === 1 ? 'it counts' : 'they count'} under (Blank) there.`);
  }
  const labelOf = (column: string) => t.raw.find((c) => matched.get(c.name) === column)?.name ?? (added.some((c) => c.name === column) ? column : undefined);
  const problems = f.problems.flatMap((p) => { const column = labelOf(p.column); return column === undefined ? [] : [{ column, reason: p.reason }]; });
  warnings.push(...problems.filter((p) => liveRawColumns(t2).has(p.column)).map((p) => p.reason));
  // The source line of a made table names what it was made from, as a word of its own.
  const named = new RegExp(`(?<![\\p{L}\\p{N}_])${t.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu');
  const stale = ds.tables.filter((x) => x !== t && !canUpdate(x) && !isMadeDateTable(x) && named.test(x.source)).map((x) => x.name);
  if (stale.length) warnings.push(`${stale.join(', ')} ${stale.length === 1 ? 'was' : 'were'} made from ${t.name} and won't change. Make ${stale.length === 1 ? 'it' : 'them'} again to get the new rows.`);

  const blankNotes = blank.map((c) => `${c} is blank${choice.mode === 'add' ? ` in the rows from ${f.label}` : ''}: the file has no such column.`);
  const add = choice.mode === 'add';
  return {
    preview: {
      ...preview,
      plan: {
        before: await count(engine, q(t.name)), after: await count(engine, q(v.shaped)),
        added: added.map((c) => c.name), leftOut: extras.filter((c) => !added.includes(c)).map((c) => c.name), blank, warnings,
      },
    },
    prepared: {
      raw, columns: plan.columns, relationships: ds2.relationships, dateMarks: ds2.dateMarks,
      notes: [...new Set([...(add ? t.notes : []), ...f.notes, ...blankNotes])],
      problems: [...(add ? t.problems : []), ...problems],
    },
  };
}

const tableOf = (ds: Dataset, name: string) => {
  const t = ds.tables.find((x) => x.name === name);
  if (!t) throw new Error(`Table ${name} not found`);
  return t;
};

/** What an update would do. Changes nothing. */
export function planUpdate(ds: Dataset, table: string, f: Incoming, choice: UpdateChoice): Promise<UpdatePreview> {
  return serialised(ds, async () => {
    try {
      return (await prepare(ds, tableOf(ds, table), f, choice)).preview;
    } catch (e) {
      return { fileRows: 0, missing: [], unused: [], problem: messageOf(e) };
    } finally {
      await dropViews(ds.engine, f);
    }
  });
}

export type UpdateResult = { ok: true; rows: number; notices: string[] } | { ok: false; reason: string };

/** Carries the update out, or changes nothing and says why. The file is used up on success. */
export function updateTable(ds: Dataset, table: string, f: Incoming, choice: UpdateChoice): Promise<UpdateResult> {
  return serialised(ds, async (): Promise<UpdateResult> => {
    const { engine } = ds;
    const rawTable = `__raw_${nextId(ds)}`;
    let done: { t: ImportedTable; rows: number };
    try {
      const t = tableOf(ds, table);
      const { preview, prepared } = await prepare(ds, t, f, choice);
      if (!prepared || !preview.plan) return { ok: false, reason: preview.problem ?? `Choose what to use for ${preview.missing.join(', ')}.` };
      await engine.exec(`CREATE OR REPLACE TABLE ${q(rawTable)} AS SELECT * FROM ${q(views(f).raw)}`);
      const built = await buildShaped(ds, t.name, rawTable, prepared.raw, t.steps);
      if (!built.ok) throw new Error(built.reason);
      // From here nothing can fail: the table, and what hangs on it, change together.
      const old = t.rawTable;
      Object.assign(t, {
        rawTable, raw: prepared.raw, columns: built.columns, notes: prepared.notes, problems: prepared.problems,
        source: choice.mode === 'add' ? `${t.source} + ${f.label}` : f.label, revision: (t.revision ?? 0) + 1,
      });
      ds.relationships = prepared.relationships;
      if (ds.dateMarks) ds.dateMarks = prepared.dateMarks;
      await dropViews(engine, f);
      await dropQuietly(engine, old, f.rawTable);
      if (f.csv) await engine.dropFile?.(f.csv.name).catch(() => {});
      done = { t, rows: preview.plan.after };
    } catch (e) {
      await dropViews(engine, f);
      await dropQuietly(engine, rawTable);
      return { ok: false, reason: messageOf(e) };
    }
    let notices: string[];
    try {
      notices = await growDateTables(ds, done.t);
    } catch (e) {
      notices = [`The date table was not extended: ${messageOf(e)}`];
    }
    return { ok: true, rows: done.rows, notices };
  });
}
