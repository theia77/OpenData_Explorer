import { DATE_ANY_TIME, formatDateText } from '../format/format';
import type { DataType } from '../model/types';
import type { Report, ReportFormats } from '../report/types';

export type { ReportFormats } from '../report/types';

/** How a number column can be shown. A date column's choice is a date format instead, such as `dd/mm/yyyy`. */
export const NUMBER_STYLES = ['whole', 'decimal', 'percent', 'currency', 'currencyWhole'] as const;
export type NumberStyle = (typeof NUMBER_STYLES)[number];
export const CURRENCIES = [
  { symbol: '₹', name: 'Rupee' }, { symbol: '$', name: 'Dollar' }, { symbol: '€', name: 'Euro' },
  { symbol: '£', name: 'Pound' }, { symbol: '¥', name: 'Yen or yuan' },
];
export const DATE_FORMATS = ['dd/mm/yyyy', 'dd-mm-yyyy', 'dd mmm yyyy', 'mm/dd/yyyy', 'mmm d, yyyy', 'yyyy-mm-dd'];

const isNumber = (t: DataType) => t === 'int64' || t === 'double' || t === 'decimal';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The symbol used until one is chosen: this device's. */
export const deviceCurrency = (lang: string) => (/-IN$/i.test(lang) ? '₹' : '$');

/** A style as a format string. The brackets keep the symbol when the number is shortened (₹1.2 Cr). */
export function styleFormat(style: NumberStyle, currency = '$'): string {
  switch (style) {
    case 'whole': return '#,0';
    case 'decimal': return '#,0.00';
    case 'percent': return '0.0%';
    case 'currency': return `[$${currency}]#,0.00`;
    case 'currencyWhole': return `[$${currency}]#,0`;
  }
}

/** What was chosen for one column, if anything. */
export const columnStyle = (f: ReportFormats | undefined, table: string, column: string) =>
  f?.columns?.find((c) => same(c.table, table) && same(c.column, column))?.as;

/** The format string of a column under the report's choices; undefined when it has none, or one meant for another type. */
export function columnFormat(f: ReportFormats | undefined, table: string, column: string, type: DataType): string | undefined {
  const as = columnStyle(f, table, column);
  if (isNumber(type)) return (NUMBER_STYLES as readonly (string | undefined)[]).includes(as) ? styleFormat(as as NumberStyle, f?.currency) : undefined;
  if (type !== 'dateTime') return undefined;
  const date = as !== undefined && isDateFormat(as) ? as : f?.date;
  return date === undefined ? undefined : date + DATE_ANY_TIME; // a time of day is never hidden
}

export const isDateFormat = (s: string) => /^[dmy\s\-/.,]+$/.test(s) && formatDateText('2025-01-31', s) !== undefined;

const tidy = (f: ReportFormats): ReportFormats | undefined => {
  const out: ReportFormats = {
    ...(f.digits ? { digits: f.digits } : {}), ...(f.currency ? { currency: f.currency } : {}), ...(f.date ? { date: f.date } : {}),
    ...(f.columns?.length ? { columns: f.columns } : {}),
  };
  return Object.keys(out).length ? out : undefined;
};
const withFormats = (r: Report, f: ReportFormats): Report => {
  const { formats: _, ...rest } = r;
  const next = tidy(f);
  return next ? { ...rest, formats: next } : rest;
};

/** Sets the report's defaults, keeping what was chosen for single columns. */
export const setDefaultFormats = (r: Report, f: Omit<ReportFormats, 'columns'>): Report =>
  withFormats(r, { ...f, ...(r.formats?.columns ? { columns: r.formats.columns } : {}) });

/** Sets or (undefined) clears one column's format. `currency`: the symbol to settle on when the report has none. */
export function setColumnFormat(r: Report, table: string, column: string, as: string | undefined, currency: string): Report {
  const columns = (r.formats?.columns ?? []).filter((c) => !(same(c.table, table) && same(c.column, column)));
  if (as !== undefined) columns.push({ table, column, as });
  const money = as === 'currency' || as === 'currencyWhole';
  return withFormats(r, { ...r.formats, columns, ...(money && !r.formats?.currency ? { currency } : {}) });
}

/** Keeps the choices on their columns when those are renamed (old name in small letters → new name). */
export function renameFormatColumns(f: ReportFormats | undefined, table: string, renames: Map<string, string>): ReportFormats | undefined {
  if (!f?.columns) return f;
  return { ...f, columns: f.columns.map((c) => (same(c.table, table) ? { ...c, column: renames.get(c.column.toLowerCase()) ?? c.column } : c)) };
}

/** Whether something read from a file or from this device is a set of formats. */
export function isFormats(v: unknown): v is ReportFormats {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const f = v as Record<string, unknown>;
  return (f.digits === undefined || f.digits === 'indian' || f.digits === 'international')
    && (f.currency === undefined || (typeof f.currency === 'string' && /^[^\]"\\]{1,4}$/.test(f.currency)))
    && (f.date === undefined || (typeof f.date === 'string' && isDateFormat(f.date)))
    && (f.columns === undefined || (Array.isArray(f.columns) && f.columns.every((c) => c !== null && typeof c === 'object'
      && typeof c.table === 'string' && typeof c.column === 'string' && typeof c.as === 'string')));
}

const KEY = 'odx-formats';
/** The formats new reports start with on this device. */
export function deviceFormats(): ReportFormats | undefined {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return isFormats(saved) ? tidy({ ...saved, columns: undefined }) : undefined;
  } catch { return undefined; /* storage unavailable or not ours */ }
}
/** Gives a new report the formats this device keeps for new reports. */
export function startWithDeviceFormats<T extends { report: Report }>(ds: T): T {
  const f = deviceFormats();
  if (f) ds.report = { ...ds.report, formats: f };
  return ds;
}
export function keepDeviceFormats(f: ReportFormats | undefined): void {
  try {
    const { columns: _, ...own } = f ?? {};
    if (tidy(own)) localStorage.setItem(KEY, JSON.stringify(own));
    else localStorage.removeItem(KEY);
  } catch { /* storage unavailable */ }
}
