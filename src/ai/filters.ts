import { BuilderError } from '../builder/report';
import { findColumn } from '../model/load';
import type { DataType, Model } from '../model/types';
import type { Condition, FieldRef, Literal } from '../report/types';

/** One column's condition, and what to say when no row passes it. */
export interface ColumnFilter { field: FieldRef; condition: Condition; checks: { condition: Condition; none: string }[] }

type Op = 'is' | 'is_not' | '<' | '<=' | '>' | '>=';
const OPS: string[] = ['is', 'is_not', '<', '<=', '>', '>='];
const NUMERIC: DataType[] = ['int64', 'double', 'decimal'];
const refuse = (why: string): never => { throw new BuilderError(why); };
const both = (left: Condition, right: Condition): Condition => ({ op: 'and', left, right });
const either = (left: Condition, right: Condition): Condition => ({ op: 'or', left, right });

/** The day itself, or the one after it, as YYYY-MM-DD. */
function day(value: string, column: string, add = 0): string {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : new Date(NaN);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return refuse(`“${value}” is not a date to compare ${column} with`);
  d.setUTCDate(d.getUTCDate() + add);
  return d.toISOString().slice(0, 10);
}

/** The value as the column holds it. */
function literal(value: string, type: DataType, column: string): Literal {
  if (type === 'string') return value;
  if (type === 'boolean') {
    const v = value.toLowerCase();
    return v === 'true' || v === 'false' ? v === 'true' : refuse(`${column} is true or false, not “${value}”`);
  }
  const n = value.trim() === '' ? NaN : Number(value);
  return Number.isFinite(n) ? n : refuse(`“${value}” is not a number to compare ${column} with`);
}

function compare(op: Exclude<Op, 'is' | 'is_not'>, value: string, type: DataType, column: string): Condition {
  if (type === 'dateTime') {
    // A date may carry a time of day: "up to the 5th" means before the 6th starts.
    const next = op === '<=' || op === '>';
    return { op: 'cmp', cmp: op === '<=' ? '<' : op === '>' ? '>=' : op, value: day(value, column, next ? 1 : 0) };
  }
  if (!NUMERIC.includes(type)) return refuse(`${column} can’t be compared with ${op}: it is not a number or a date`);
  return { op: 'cmp', cmp: op, value: literal(value, type, column) };
}

const equal = (value: string, type: DataType, column: string): Condition => (type === 'dateTime'
  ? both({ op: 'cmp', cmp: '>=', value: day(value, column) }, { op: 'cmp', cmp: '<', value: day(value, column, 1) })
  : { op: 'in', values: [literal(value, type, column)] });

/** Whether an empty value, which compares as 0 or as the zero date, passes a comparison. */
function blankPasses(c: Condition): boolean {
  if (c.op !== 'cmp') return false;
  const blank = typeof c.value === 'string' ? '1899-12-30' : 0;
  const v = c.value as string | number;
  return c.cmp === '<' ? blank < v : c.cmp === '<=' ? blank <= v : c.cmp === '>' ? blank > v : blank >= v;
}

/**
 * The AI's filters ({ column, op, values }) as one condition per column, all of which a row must pass. Throws a
 * BuilderError for anything not understood: a filter is never dropped, as the numbers would then be for other rows.
 */
export function readFilters(x: unknown, table: string, model: Model): ColumnFilter[] {
  if (x === undefined || x === null) return [];
  if (!Array.isArray(x)) return refuse('A filter was not understood');
  const byColumn = new Map<string, { field: FieldRef; is: Condition[]; compares: Condition[]; checks: ColumnFilter['checks'] }>();
  for (const f of x as unknown[]) {
    const { column, op, values } = (f ?? {}) as { column?: unknown; op?: unknown; values?: unknown };
    if (typeof column !== 'string' || typeof op !== 'string' || !OPS.includes(op) || !Array.isArray(values)
      || values.length === 0 || values.length > 50 || !values.every((v): v is string => typeof v === 'string')) {
      return refuse('A filter was not understood');
    }
    const c = findColumn(model, table, column.trim()) ?? refuse(`There is no column ${column} in table ${table} to filter on`);
    const key = c.name.toLowerCase();
    const at = byColumn.get(key) ?? { field: { kind: 'column', table: c.table, name: c.name }, is: [], compares: [], checks: [] };
    byColumn.set(key, at);
    if (op === 'is' || op === 'is_not') {
      const each = values.map((v) => ({ condition: equal(v, c.dataType, c.name), none: `${c.name} has no value “${v}”` }));
      at.checks.push(...each);
      const any: Condition = each.every((e) => e.condition.op === 'in')
        ? { op: 'in', values: values.map((v) => literal(v, c.dataType, c.name)) }
        : each.map((e) => e.condition).reduce(either);
      at.is.push(op === 'is' ? any : { op: 'not', of: any });
    } else {
      if (values.length !== 1) return refuse(`${c.name} is compared with more than one value`);
      at.compares.push(compare(op as '<', values[0], c.dataType, c.name));
    }
  }
  return [...byColumn.values()].map(({ field, is, compares, checks }) => {
    // Rows without a value are not "under 100" or "before 2025".
    const blank: Condition[] = compares.length > 0 && compares.every(blankPasses) ? [{ op: 'not', of: { op: 'in', values: [null] } }] : [];
    return { field, condition: [...is, ...compares, ...blank].reduce(both), checks };
  });
}
