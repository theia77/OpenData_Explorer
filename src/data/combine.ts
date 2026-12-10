import { messageOf } from '../app/loadProject';
import { sqlIdent } from '../engine/engine';
import { MODEL_TYPE_MAP } from '../m/toSql';
import type { DataType } from '../model/types';
import { addDerivedTable, checkNewTableName, type Dataset, type ImportedTable, type TableResult } from './dataset';
import { decimalText } from './queryTypes';
import { freeName, numbered } from './order';
import { TYPE_LABELS, type DataColumn } from './steps';

// Merge queries and Append queries: each makes a new dataset table from existing ones, with the source columns' own
// types (so no value changes on the way), except where Append has to reconcile two types (see appendPlan).

export type JoinKind = 'leftOuter' | 'rightOuter' | 'fullOuter' | 'inner' | 'leftAnti' | 'rightAnti';
export const JOIN_KINDS: { kind: JoinKind; label: string; description: string }[] = [
  { kind: 'leftOuter', label: 'Left outer', description: 'All rows from the first table, with matching rows from the second' },
  { kind: 'rightOuter', label: 'Right outer', description: 'All rows from the second table, with matching rows from the first' },
  { kind: 'fullOuter', label: 'Full outer', description: 'All rows from both tables' },
  { kind: 'inner', label: 'Inner', description: 'Only rows that match in both tables' },
  { kind: 'leftAnti', label: 'Left anti', description: 'Only rows from the first table with no match (its columns only)' },
  { kind: 'rightAnti', label: 'Right anti', description: 'Only rows from the second table with no match (its columns only)' },
];

export interface MergeSpec {
  left: string;
  leftKeys: string[];
  right: string;
  rightKeys: string[];
  kind: JoinKind;
  /** Name of the new table. */
  name: string;
}

type Refused = { ok: false; reason: string };
export type MergePlan =
  | { ok: true; select: string; statsSql: string; columns: DataColumn[]; notes: string[]; source: string }
  | Refused;

const NUMBERS = new Set<DataType>(['int64', 'double', 'decimal']);
const q = sqlIdent;

/** 'a', 'a and b', 'a, b and c' */
export const listText = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

function findTable(ds: Dataset, name: string): ImportedTable | undefined {
  return ds.tables.find((t) => t.name === name) ?? ds.tables.find((t) => t.name.toLowerCase() === name.toLowerCase());
}
const findColumn = (t: ImportedTable, name: string) =>
  t.columns.find((c) => c.name === name) ?? t.columns.find((c) => c.name.toLowerCase() === name.toLowerCase());

/**
 * The SQL and resulting columns of a merge, or why it can't be done. Rows match when every pair of key columns is
 * equal; text matches exactly (case included) and blank keys match each other, as in Power Query. Numbers of
 * different types (whole, decimal, fixed decimal) can be keys together; any other mix is refused. A column of the
 * second table whose name is already taken gets the table's name as a prefix ("customers.id").
 * Rows come in the first table's order, each followed by its matches in the second table's order.
 */
export function mergePlan(ds: Dataset, s: MergeSpec): MergePlan {
  const L = findTable(ds, s.left);
  const R = findTable(ds, s.right);
  if (!L) return { ok: false, reason: `No table named ${s.left}.` };
  if (!R) return { ok: false, reason: `No table named ${s.right}.` };
  if (s.leftKeys.length === 0 || s.rightKeys.length === 0) return { ok: false, reason: 'Choose at least one key column in each table.' };
  if (s.leftKeys.length !== s.rightKeys.length) {
    return {
      ok: false,
      reason: `Choose the same number of key columns in each table (${s.leftKeys.length} in ${L.name}, ${s.rightKeys.length} in ${R.name}).`,
    };
  }
  const keys: [DataColumn, DataColumn][] = [];
  for (const [t, list] of [[L, s.leftKeys], [R, s.rightKeys]] as const) {
    const seen = new Set<string>();
    for (const k of list) {
      const c = findColumn(t, k);
      if (!c) return { ok: false, reason: `${t.name} has no column ${k}.` };
      if (seen.has(c.name.toLowerCase())) return { ok: false, reason: `${t.name}[${c.name}] is chosen twice as a key.` };
      seen.add(c.name.toLowerCase());
    }
  }
  for (let i = 0; i < s.leftKeys.length; i++) {
    const a = findColumn(L, s.leftKeys[i])!;
    const b = findColumn(R, s.rightKeys[i])!;
    if (a.type !== b.type && !(NUMBERS.has(a.type) && NUMBERS.has(b.type))) {
      return {
        ok: false,
        reason: `Key columns must have matching types: ${L.name}[${a.name}] is ${TYPE_LABELS[a.type]} but ${R.name}[${b.name}] is ${TYPE_LABELS[b.type]}. Change a type in the Data view first.`,
      };
    }
    keys.push([a, b]);
  }
  const bad = checkNewTableName(ds, s.name);
  if (bad) return { ok: false, reason: bad };

  const leftCols = s.kind === 'rightAnti' ? [] : L.columns;
  const rightCols = s.kind === 'leftAnti' ? [] : R.columns;
  const taken = new Set(leftCols.map((c) => c.name.toLowerCase()));
  const renamed: string[] = [];
  const out: { from: string; column: DataColumn; name: string }[] = leftCols.map((c) => ({ from: 'l', column: c, name: c.name }));
  for (const c of rightCols) {
    let name = c.name;
    if (taken.has(name.toLowerCase())) {
      name = `${R.name}.${c.name}`;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${R.name}.${c.name} (${n})`;
      renamed.push(name);
    }
    taken.add(name.toLowerCase());
    out.push({ from: 'r', column: c, name });
  }
  const on = keys.map(([a, b]) => `l.${q(a.name)} IS NOT DISTINCT FROM r.${q(b.name)}`).join(' AND ');
  const list = out.map((o) => `${o.from}.${q(o.column.name)} AS ${q(o.name)}`).join(', ');
  const [lt, rt] = [q(L.name), q(R.name)];
  // Row positions come from numbered scans, never from `rowid`, which a column of that name would hide.
  const ordName = freeName('__odx_row', [...L.columns, ...R.columns].map((c) => c.name));
  const ord = q(ordName);
  const [ln, rn] = [`${numbered(L.name, ordName)} l`, `${numbered(R.name, ordName)} r`];
  const select = {
    leftOuter: `SELECT ${list} FROM ${ln} LEFT JOIN ${rn} ON ${on} ORDER BY l.${ord}, r.${ord}`,
    rightOuter: `SELECT ${list} FROM ${ln} RIGHT JOIN ${rn} ON ${on} ORDER BY l.${ord} NULLS LAST, r.${ord}`,
    fullOuter: `SELECT ${list} FROM ${ln} FULL JOIN ${rn} ON ${on} ORDER BY l.${ord} NULLS LAST, r.${ord} NULLS LAST`,
    inner: `SELECT ${list} FROM ${ln} JOIN ${rn} ON ${on} ORDER BY l.${ord}, r.${ord}`,
    leftAnti: `SELECT ${list} FROM ${ln} WHERE NOT EXISTS (SELECT 1 FROM ${rt} r WHERE ${on}) ORDER BY l.${ord}`,
    rightAnti: `SELECT ${list} FROM ${rn} WHERE NOT EXISTS (SELECT 1 FROM ${lt} l WHERE ${on}) ORDER BY r.${ord}`,
  }[s.kind];
  const statsSql = `SELECT (SELECT COUNT(*) FROM (${select})) AS rows, `
    + `(SELECT COUNT(*) FROM ${lt} l WHERE EXISTS (SELECT 1 FROM ${rt} r WHERE ${on})) AS matched, (SELECT COUNT(*) FROM ${lt}) AS total`;
  const label = JOIN_KINDS.find((k) => k.kind === s.kind)!.label.toLowerCase();
  return {
    ok: true,
    select,
    statsSql,
    columns: out.map((o) => ({ name: o.name, type: o.column.type })),
    notes: renamed.length > 0 ? [`Columns also in ${L.name} were renamed: ${renamed.join(', ')}.`] : [],
    source: `Merge of ${L.name} and ${R.name} (${label})`,
  };
}

export type MergePreview = { ok: true; rows: number; matched: number; total: number } | Refused;

/** Rows the merge would make, and how many of the first table's rows have a match. */
export async function previewMerge(ds: Dataset, s: MergeSpec): Promise<MergePreview> {
  const plan = mergePlan(ds, s);
  if (!plan.ok) return plan;
  try {
    const [r] = await ds.engine.query(plan.statsSql);
    return { ok: true, rows: Number(r.rows), matched: Number(r.matched), total: Number(r.total) };
  } catch (e) {
    return { ok: false, reason: messageOf(e) };
  }
}

export async function mergeTables(ds: Dataset, s: MergeSpec): Promise<TableResult> {
  const plan = mergePlan(ds, s);
  if (!plan.ok) return plan;
  return addDerivedTable(ds, s.name, plan.source, plan.select, { columns: plan.columns, notes: plan.notes });
}

// ---------------------------------------------------------------------------------------------------------------

export interface AppendSpec { tables: string[]; name: string }
export type AppendPlan = { ok: true; select: string; columns: DataColumn[]; notes: string[]; source: string } | Refused;

/** SQL text of a value as the grid shows it (12.5 not 12.5000, True/False, a midnight date-time as its date). */
function textOf(x: string, type: DataType): string {
  switch (type) {
    case 'string': return x;
    case 'int64': return `CAST(${x} AS VARCHAR)`;
    case 'double': return `regexp_replace(CAST(${x} AS VARCHAR), '\\.0$', '')`;
    case 'decimal': return decimalText(x);
    case 'boolean': return `CASE WHEN ${x} THEN 'True' WHEN NOT ${x} THEN 'False' END`;
    case 'dateTime': return `regexp_replace(CAST(${x} AS VARCHAR), ' 00:00:00$', '')`;
  }
}

/** Fixed decimal numbers hold 15 digits before the point. */
const FIXED_LIMIT = '999999999999999';

/**
 * Stacks two or more tables (the same table may repeat) by column name, ignoring case; the first spelling names the
 * column, in order of first appearance. A table without a column gives blanks there. Where the tables disagree on a
 * column's type: Whole and Decimal number make Decimal number (exact up to 2^53); Whole and Fixed decimal number make
 * Fixed decimal when every whole number fits it; any other mix makes Text (each value as the grid shows it), with a
 * note. Rows keep their order, table by table.
 */
export async function appendPlan(ds: Dataset, s: AppendSpec): Promise<AppendPlan> {
  if (s.tables.length < 2) return { ok: false, reason: 'Choose two or more tables to append.' };
  const tables: ImportedTable[] = [];
  for (const name of s.tables) {
    const t = findTable(ds, name);
    if (!t) return { ok: false, reason: `No table named ${name}.` };
    tables.push(t);
  }
  const bad = checkNewTableName(ds, s.name);
  if (bad) return { ok: false, reason: bad };

  const order: string[] = [];
  const byKey = new Map<string, { name: string; types: Set<DataType> }>();
  for (const t of tables) {
    for (const c of t.columns) {
      const key = c.name.toLowerCase();
      if (!byKey.has(key)) { byKey.set(key, { name: c.name, types: new Set() }); order.push(key); }
      byKey.get(key)!.types.add(c.type);
    }
  }
  const notes: string[] = [];
  const columns: DataColumn[] = [];
  for (const key of order) {
    const { name, types } = byKey.get(key)!;
    const all = [...types];
    const only = (...allowed: DataType[]) => all.every((t) => allowed.includes(t));
    let type: DataType;
    let tooBig = false;
    if (all.length === 1) type = all[0];
    else if (only('int64', 'double')) type = 'double';
    else if (only('int64', 'decimal')) {
      for (const t of tables) {
        const c = findColumn(t, name);
        if (!c || c.type !== 'int64') continue;
        const [r] = await ds.engine.query(
          `SELECT COUNT(*) FILTER (WHERE NOT (${q(c.name)} BETWEEN -${FIXED_LIMIT} AND ${FIXED_LIMIT})) AS n FROM ${q(t.name)}`,
        );
        if (Number(r.n) > 0) tooBig = true;
      }
      type = tooBig ? 'string' : 'decimal';
    } else type = 'string';
    if (all.length > 1 && type === 'string') {
      const parts = all.map((ty) => {
        const where = [...new Set(tables.filter((t) => findColumn(t, name)?.type === ty).map((t) => t.name))];
        return `${TYPE_LABELS[ty]} in ${listText(where)}`;
      });
      notes.push(`${name} is Text: it is ${listText(parts)}${tooBig ? ', and some whole numbers are too large for a Fixed decimal number' : ''}.`);
    }
    columns.push({ name, type });
  }

  // Each table's rows keep their stored order (a numbered scan; `rowid` could be hidden by a column of that name).
  const tq = q(freeName('__odx_t', columns.map((c) => c.name)));
  const rq = q(freeName('__odx_r', columns.map((c) => c.name)));
  const branches = tables.map((t, i) => {
    const exprs = columns.map((col) => {
      const c = findColumn(t, col.name);
      if (!c) return `CAST(NULL AS ${MODEL_TYPE_MAP[col.type]}) AS ${q(col.name)}`;
      const x = q(c.name);
      const value = col.type === 'string' ? textOf(x, c.type) : `CAST(${x} AS ${MODEL_TYPE_MAP[col.type]})`;
      return `${value} AS ${q(col.name)}`;
    });
    return `SELECT ${exprs.join(', ')}, ${i} AS ${tq}, row_number() OVER () AS ${rq} FROM ${q(t.name)}`;
  });
  const select = `SELECT ${columns.map((c) => q(c.name)).join(', ')} FROM (${branches.join(' UNION ALL ')}) ORDER BY ${tq}, ${rq}`;
  return { ok: true, select, columns, notes, source: `Append of ${listText(tables.map((t) => t.name))}` };
}

export async function appendTables(ds: Dataset, s: AppendSpec): Promise<TableResult> {
  let plan: AppendPlan;
  try {
    plan = await appendPlan(ds, s);
  } catch (e) {
    return { ok: false, reason: messageOf(e) };
  }
  if (!plan.ok) return plan;
  return addDerivedTable(ds, s.name, plan.source, plan.select, { columns: plan.columns, notes: plan.notes });
}
