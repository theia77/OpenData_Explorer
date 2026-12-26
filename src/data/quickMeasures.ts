import type { Literal } from '../report/types';
import type { Dataset } from './dataset';
import { addMeasure, type MeasureResult } from './measures';

// Quick measures: a common calculation chosen from a list, written as an ordinary DAX measure the user can edit.

/** A number to calculate with: a measure, or the sum of a column. */
export interface QuickValue { kind: 'measure' | 'sum'; table: string; name: string }
export interface QuickColumn { table: string; name: string; type: string }

export type QuickKind = 'average' | 'share' | 'difference' | 'percentDifference' | 'ratio' | 'filtered';
export const QUICK_KINDS: { kind: QuickKind; label: string; description: string; needs: 'value' | 'column' | 'filter' | 'none' }[] = [
  { kind: 'average', label: 'Average per category', description: 'The value of each item of a column, such as each month or shop, averaged', needs: 'column' },
  { kind: 'share', label: 'Percentage of the total', description: 'The value as a share of the same value over a whole column', needs: 'column' },
  { kind: 'filtered', label: 'Value for one item', description: 'The value counting only one item of a column, whatever the page shows', needs: 'filter' },
  { kind: 'difference', label: 'Difference', description: 'The first value minus the second', needs: 'value' },
  { kind: 'percentDifference', label: 'Percentage difference', description: 'How much larger the first value is than the second, in percent of the second', needs: 'value' },
  { kind: 'ratio', label: 'Ratio', description: 'The first value divided by the second', needs: 'value' },
];

export interface QuickSpec { kind: QuickKind; value: QuickValue; other?: QuickValue; column?: QuickColumn; item?: string; name: string }

const quoted = (t: string) => `'${t.replace(/'/g, "''")}'`;
const bracket = (n: string) => `[${n.replace(/]/g, ']]')}]`;
const colRef = (c: { table: string; name: string }) => `${quoted(c.table)}${bracket(c.name)}`;
const valueOf = (v: QuickValue) => (v.kind === 'measure' ? bracket(v.name) : `SUM(${colRef(v)})`);

export function quickValues(ds: Dataset): QuickValue[] {
  return [
    ...ds.measures.map((m) => ({ kind: 'measure' as const, table: m.table, name: m.name })),
    ...ds.tables.flatMap((t) => t.columns.filter((c) => ['int64', 'double', 'decimal'].includes(c.type)).map((c) => ({ kind: 'sum' as const, table: t.name, name: c.name }))),
  ];
}

export const quickLabel = (v: QuickValue) => (v.kind === 'measure' ? v.name : `Sum of ${v.name}`);

/** The name offered for the measure. */
export function quickName(s: Omit<QuickSpec, 'name'>): string {
  const [v, o, c] = [quickLabel(s.value), s.other ? quickLabel(s.other) : '', s.column?.name ?? ''];
  switch (s.kind) {
    case 'average': return `${v} average per ${c}`;
    case 'share': return `${v} % of total`;
    case 'filtered': return `${v} for ${s.item || '...'}`;
    case 'difference': return `${v} minus ${o}`;
    case 'percentDifference': return `${v} % difference from ${o}`;
    case 'ratio': return `${v} per ${o}`;
  }
}

/** The DAX of a quick measure, or why it can't be written. */
export function quickFormula(s: Omit<QuickSpec, 'name'>): { dax: string } | { reason: string } {
  const v = valueOf(s.value);
  const { other, column } = s;
  switch (s.kind) {
    case 'average': case 'share': case 'filtered': {
      if (!column) return { reason: 'Choose a column' };
      if (s.kind === 'average') return { dax: `AVERAGEX(VALUES(${colRef(column)}), CALCULATE(${v}))` };
      if (s.kind === 'share') return { dax: `DIVIDE(${v}, CALCULATE(${v}, ALL(${colRef(column)})))` };
      const item = (s.item ?? '').trim();
      if (item === '') return { reason: 'Write the item to count' };
      const number = ['int64', 'double', 'decimal'].includes(column.type);
      if (number && !/^-?\d+(\.\d+)?$/.test(item)) return { reason: `${column.name} holds numbers: ${item} is not one` };
      return { dax: `CALCULATE(${v}, ${colRef(column)} = ${number ? item : `"${item.replace(/"/g, '""')}"`})` };
    }
    default: {
      if (!other) return { reason: 'Choose a second value' };
      const o = valueOf(other);
      return { dax: s.kind === 'difference' ? `${v} - ${o}` : s.kind === 'ratio' ? `DIVIDE(${v}, ${o})` : `DIVIDE(${v} - ${o}, ${o})` };
    }
  }
}

/** Columns whose items a quick measure can go by: dates and True/False can't be typed as an item. */
export const quickColumns = (ds: Dataset, kind: QuickKind): QuickColumn[] => ds.tables.flatMap((t) => t.columns
  .filter((c) => kind !== 'filtered' || !['dateTime', 'boolean'].includes(c.type))
  .map((c) => ({ table: t.name, name: c.name, type: c.type })));

export async function addQuickMeasure(ds: Dataset, s: QuickSpec): Promise<MeasureResult> {
  const f = quickFormula(s);
  if ('reason' in f) return { ok: false, reason: f.reason };
  const base = s.value.kind === 'measure' ? ds.measures.find((m) => m.table === s.value.table && m.name === s.value.name)?.formatString : undefined;
  const formatString = s.kind === 'share' || s.kind === 'percentDifference' ? '0.0%' : s.kind === 'ratio' ? '0.00' : base;
  const r = await addMeasure(ds, { table: s.value.table, name: s.name, expression: f.dax, ...(formatString ? { formatString } : {}) });
  return r as { ok: true; value: Literal } | { ok: false; reason: string };
}
