import { sqlIdent } from '../engine/engine';
import { messageOf } from '../app/loadProject';
import type { Relationship } from '../model/types';
import { serialised, type Dataset, type ImportedTable } from './dataset';
import { TYPE_LABELS } from './steps';

// Relationships of an imported dataset: many-to-one, active, filtering from the one side to the many side. They feed
// datasetModel, so the DAX engine (src/dax/context.ts) uses them as it does a .pbip model's: text keys match ignoring
// case, and many-side keys that match nothing (blank ones included) belong to the one side's blank row.

export interface ColumnRef { table: string; column: string }
export type RelationshipResult = { ok: true; relationship: Relationship } | { ok: false; reason: string };

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const ref = (table: string, column: string) => `${table}[${column}]`;

/** "sales[cust] to customers[id]": the many side first. */
export const relationshipText = (r: Relationship) => `${ref(r.fromTable, r.fromColumn)} to ${ref(r.toTable, r.toColumn)}`;

type Resolved = { table: ImportedTable; column: string; type: ImportedTable['columns'][number]['type'] };
function resolve(ds: Dataset, c: ColumnRef): Resolved | string {
  const table = ds.tables.find((t) => t.name === c.table) ?? ds.tables.find((t) => eq(t.name, c.table));
  if (!table) return `No table named ${c.table}.`;
  const col = table.columns.find((x) => x.name === c.column) ?? table.columns.find((x) => eq(x.name, c.column));
  if (!col) return `${table.name} has no column ${c.column}.`;
  return { table, column: col.name, type: col.type };
}

/** The relationships, as a path, that already connect tables a and b (in any direction), or undefined. */
function pathBetween(ds: Dataset, a: string, b: string): Relationship[] | undefined {
  const seen = new Set([a.toLowerCase()]);
  const todo: { table: string; path: Relationship[] }[] = [{ table: a, path: [] }];
  while (todo.length) {
    const { table, path } = todo.shift()!;
    if (eq(table, b)) return path;
    for (const r of ds.relationships) {
      const next = eq(r.fromTable, table) ? r.toTable : eq(r.toTable, table) ? r.fromTable : undefined;
      if (next === undefined || seen.has(next.toLowerCase())) continue;
      seen.add(next.toLowerCase());
      todo.push({ table: next, path: [...path, r] });
    }
  }
  return undefined;
}

/** Why a relationship from `many` to `one` can't be made without looking at the data, or the resolved columns. */
function check(ds: Dataset, many: ColumnRef, one: ColumnRef): { many: Resolved; one: Resolved } | string {
  const m = resolve(ds, many);
  if (typeof m === 'string') return m;
  const o = resolve(ds, one);
  if (typeof o === 'string') return o;
  if (m.table === o.table) return 'A relationship joins two different tables.';
  if (m.type !== o.type) {
    return `The columns have different types: ${ref(m.table.name, m.column)} is ${TYPE_LABELS[m.type]} and `
      + `${ref(o.table.name, o.column)} is ${TYPE_LABELS[o.type]}. Change a type in the Data view first.`;
  }
  const same = ds.relationships.find((r) => (eq(r.fromTable, m.table.name) && eq(r.fromColumn, m.column) && eq(r.toTable, o.table.name) && eq(r.toColumn, o.column))
    || (eq(r.fromTable, o.table.name) && eq(r.fromColumn, o.column) && eq(r.toTable, m.table.name) && eq(r.toColumn, m.column)));
  if (same) return `${ref(m.table.name, m.column)} and ${ref(o.table.name, o.column)} are already related.`;
  const path = pathBetween(ds, m.table.name, o.table.name);
  if (path) {
    return `${m.table.name} and ${o.table.name} are already connected by ${path.map(relationshipText).join(', then ')}. `
      + 'A second path between them would make filters ambiguous.';
  }
  return { many: m, one: o };
}

/**
 * Why `one` can't be the one side, from its data: every row needs a value, and the values must be unique (text
 * compared ignoring case, as the engine matches keys). `from`: where the rows are, when not in the table itself.
 */
export async function oneSideProblem(ds: Dataset, one: Resolved, from = one.table.name): Promise<string | undefined> {
  const c = sqlIdent(one.column);
  const text = one.type === 'string';
  const key = text ? `lower(${c})` : c;
  const name = ref(one.table.name, one.column);
  const t = sqlIdent(from);
  const [dup] = await ds.engine.query(
    `SELECT CAST(min(${c}) AS VARCHAR) AS v, COUNT(*) AS n FROM ${t} WHERE ${c} IS NOT NULL GROUP BY ${key} HAVING COUNT(*) > 1 ORDER BY n DESC, ${key} LIMIT 1`,
  );
  if (dup) {
    return `${name} can't be the "one" side: its values are not unique (${String(dup.v)} appears ${Number(dup.n)} times`
      + `${text ? '; text is compared ignoring case' : ''}). Choose the column whose values are each listed once.`;
  }
  const [blank] = await ds.engine.query(`SELECT COUNT(*) AS n FROM ${t} WHERE ${c} IS NULL`);
  if (Number(blank.n) > 0) return `${name} can't be the "one" side: it has blank values. Every row there needs a value.`;
  return undefined;
}

function nextName(ds: Dataset): string {
  for (let n = 1; ; n++) if (!ds.relationships.some((r) => eq(r.name, `Relationship ${n}`))) return `Relationship ${n}`;
}

async function create(ds: Dataset, many: ColumnRef, one: ColumnRef): Promise<RelationshipResult> {
  const first = check(ds, many, one);
  if (typeof first === 'string') return { ok: false, reason: first };
  try {
    const problem = await oneSideProblem(ds, first.one);
    if (problem) return { ok: false, reason: problem };
  } catch (e) {
    return { ok: false, reason: messageOf(e) };
  }
  const ready = check(ds, many, one); // the tables may have changed while the data was read
  if (typeof ready === 'string') return { ok: false, reason: ready };
  const relationship: Relationship = {
    name: nextName(ds),
    fromTable: ready.many.table.name,
    fromColumn: ready.many.column,
    toTable: ready.one.table.name,
    toColumn: ready.one.column,
    crossFilter: 'single',
    isActive: true,
  };
  ds.relationships = [...ds.relationships, relationship];
  return { ok: true, relationship };
}

/**
 * Relates `many` (any values) to `one` (unique, non-blank values) of another table of the same type, or says why
 * not. Refused too when the two tables are already connected, directly or through other tables.
 */
export function addRelationship(ds: Dataset, many: ColumnRef, one: ColumnRef): Promise<RelationshipResult> {
  return serialised(ds, () => create(ds, many, one));
}

/**
 * A column dropped onto another: the one dropped onto is the one side when it can be, else the dragged one. When
 * neither can, the reason is about the column dropped onto.
 */
export function relateColumns(ds: Dataset, dragged: ColumnRef, target: ColumnRef): Promise<RelationshipResult> {
  return serialised(ds, async () => {
    const asDropped = await create(ds, dragged, target);
    if (asDropped.ok) return asDropped;
    const reversed = await create(ds, target, dragged);
    return reversed.ok ? reversed : asDropped;
  });
}

/** Deletes the relationship with this name; false when there is none. */
export function removeRelationship(ds: Dataset, name: string): boolean {
  const before = ds.relationships.length;
  ds.relationships = ds.relationships.filter((r) => r.name !== name);
  return ds.relationships.length < before;
}
