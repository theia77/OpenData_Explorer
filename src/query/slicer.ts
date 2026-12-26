import { objectProp } from '../report/load';
import type { DataType } from '../model/types';
import type { Condition, Literal, Visual } from '../report/types';
import type { InteractionState } from './visualQuery';

/** How a slicer is picked from: values in a list, or a range or relative period kept as a condition. */
export type SlicerStyle = 'list' | 'dropdown' | 'range' | 'relative' | 'buttons' | 'text';
export type Relative = Extract<Condition, { op: 'relative' }>;

const NUMBERS: DataType[] = ['int64', 'double', 'decimal'];
const RANGES = ['Between', 'Before', 'After'];

/** The style the report asks for (Power BI's `data.mode`), or a list where the column's type can't take it. */
export function slicerStyle(v: Visual, type: DataType | undefined): SlicerStyle {
  if (v.type === 'advancedSlicerVisual') return 'buttons';
  if (v.type === 'textSlicer') return 'text';
  if (v.type === 'listSlicer') return 'list';
  const mode = objectProp(v.objects, 'data', 'mode');
  if (mode === 'Dropdown') return 'dropdown';
  if (RANGES.includes(String(mode)) && type && (type === 'dateTime' || NUMBERS.includes(type))) return 'range';
  if (mode === 'Relative' && type === 'dateTime') return 'relative';
  return 'list';
}

/** Where a slicer's range or period is kept among the filter conditions (filters of a report are named otherwise). */
export const slicerKey = (visual: string) => `slicer:${visual}`;
export const slicerOfKey = (key: string) => (key.startsWith('slicer:') ? key.slice('slicer:'.length) : undefined);

/** What a slicer filters its column by now, whatever its style; null for everything. */
export function slicerCondition(v: Visual, type: DataType | undefined, s: Pick<InteractionState, 'slicers' | 'filterOverrides'>): Condition | null {
  const style = slicerStyle(v, type);
  if (style === 'range' || style === 'relative' || style === 'text') {
    const c = s.filterOverrides.get(slicerKey(v.name)) ?? null;
    const made = c?.op === 'relative' ? 'relative' : c?.op === 'contains' ? 'text' : 'range';
    return c === null || made !== style || (style === 'text' && type !== 'string') ? null : c;
  }
  const values = s.slicers.get(v.name) ?? [];
  return values.length ? { op: 'in', values } : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Dates, as 'YYYY-MM-DD'. They are counted in UTC so that no clock change moves a day.

const DAY = 86400000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const dayNumber = (date: string) => Math.round(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / DAY);
export const dayOf = (n: number) => iso(n * DAY);
export const addDays = (date: string, n: number) => dayOf(dayNumber(date) + n);

/** The same day of another month, or that month's last day when it has no such day. */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + n, Math.min(d, last)));
}

/** Today by this device's clock. */
export function todayIso(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** The first and last day of a period. "Last" and "next" count today; a week starts on Sunday, as in Power BI. */
export function relativeDays(r: Relative, today: string): { from: string; to: string } {
  const move = (n: number) => (r.unit === 'day' ? addDays(today, n) : r.unit === 'week' ? addDays(today, 7 * n) : addMonths(today, r.unit === 'month' ? n : 12 * n));
  if (r.dir === 'last') return { from: addDays(move(-r.n), 1), to: today };
  if (r.dir === 'next') return { from: today, to: addDays(move(r.n), -1) };
  const start = r.unit === 'day' ? today
    : r.unit === 'week' ? addDays(today, -new Date(`${today}T00:00:00Z`).getUTCDay())
      : r.unit === 'month' ? `${today.slice(0, 8)}01` : `${today.slice(0, 5)}01-01`;
  const next = r.unit === 'day' ? addDays(start, 1) : r.unit === 'week' ? addDays(start, 7) : addMonths(start, r.unit === 'month' ? 1 : 12);
  return { from: start, to: addDays(next, -1) };
}

// ---------------------------------------------------------------------------------------------------------------
// Ranges

export interface Range<T = string | number> { from?: T; to?: T }

/**
 * A range as a condition. Both ends belong to it: a last day counts up to midnight, whatever times its rows have. Rows
 * without a value are in no range.
 */
export function rangeCondition({ from, to }: Range): Condition | null {
  const parts: Condition[] = [];
  if (from !== undefined) parts.push({ op: 'cmp', cmp: '>=', value: from });
  if (to !== undefined) parts.push(typeof to === 'string' ? { op: 'cmp', cmp: '<', value: addDays(to, 1) } : { op: 'cmp', cmp: '<=', value: to });
  if (parts.length === 0) return null;
  parts.unshift({ op: 'not', of: { op: 'in', values: [null] } });
  return parts.reduce((left, right) => ({ op: 'and', left, right }));
}

/** The ends of a range condition, as rangeCondition or a Power BI report wrote it. */
export function rangeOf(c: Condition | null): Range {
  if (c === null) return {};
  if (c.op === 'and') return { ...rangeOf(c.left), ...rangeOf(c.right) };
  if (c.op !== 'cmp' || c.value === null || typeof c.value === 'boolean') return {};
  const date = typeof c.value === 'string';
  const day = date ? (c.value as string).slice(0, 10) : c.value;
  if (c.cmp === '>=' || c.cmp === '>') return { from: day };
  if (c.cmp === '<') return { to: date ? addDays(day as string, -1) : day };
  return c.cmp === '<=' ? { to: day } : { from: day, to: day };
}

/** Whether a saved condition is a plain range (comparisons joined by "and"), which a range slicer can show. */
export const isRange = (c: Condition): boolean => (c.op === 'and' ? isRange(c.left) && isRange(c.right)
  : c.op === 'cmp' && c.cmp !== '=' && (typeof c.value === 'string' || typeof c.value === 'number'));

/** The smallest and largest value of a column's sorted values, without the blanks. */
export function bounds(values: Literal[]): { min: string | number; max: string | number } | undefined {
  const own = values.filter((v): v is string | number => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)));
  if (own.length === 0) return undefined;
  const tidy = (v: string | number) => (typeof v === 'string' ? v.slice(0, 10) : v);
  return { min: tidy(own[0]), max: tidy(own[own.length - 1]) };
}
