import { applyStep, type Dataset } from './dataset';
import { DATE_PART_LABELS, type DatePart } from './steps';

/** How a date column is shown: by its own dates ('day'), or by the month or year a date step groups it into. */
export type DateGrain = 'day' | DatePart;

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * What a date column of a table is: the date column it groups (itself for a plain date column) and by what, or
 * undefined for a column that is not a date, or a grouped column whose date column was removed.
 */
export function dateGrainOf(ds: Dataset, table: string, column: string): { base: string; grain: DateGrain } | undefined {
  const t = ds.tables.find((x) => eq(x.name, table));
  const c = t?.columns.find((x) => eq(x.name, column));
  if (!c || c.type !== 'dateTime') return undefined;
  if (!c.derived) return { base: c.name, grain: 'day' };
  return c.derived.from === undefined ? undefined : { base: c.derived.from, grain: c.derived.part };
}

/**
 * The column that shows date column `column` of `table` by `grain`: the date column itself for 'day', else the
 * column a date step made for it, added (as "<column> (Month)") when there is none yet.
 */
export async function columnForGrain(
  ds: Dataset, table: string, column: string, grain: DateGrain,
): Promise<{ ok: true; column: string } | { ok: false; reason: string }> {
  const of = dateGrainOf(ds, table, column);
  if (!of) return { ok: false, reason: `${column} can't be grouped by period: it isn't a date column of ${table}` };
  if (grain === 'day') return { ok: true, column: of.base };
  const t = ds.tables.find((x) => eq(x.name, table))!;
  const existing = t.columns.find((c) => c.derived?.part === grain && c.derived.from !== undefined && eq(c.derived.from, of.base));
  if (existing) return { ok: true, column: existing.name };
  const base = `${of.base} (${DATE_PART_LABELS[grain]})`;
  let name = base;
  for (let i = 2; t.columns.some((c) => eq(c.name, name)); i++) name = `${base} ${i}`;
  const r = await applyStep(ds, t.name, { kind: 'datePart', column: of.base, part: grain, to: name });
  return r.ok ? { ok: true, column: name } : r;
}
