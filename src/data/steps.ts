import type { DataType } from '../model/types';
import { MODEL_TYPE_MAP } from '../m/toSql';
import { sqlIdent } from '../engine/engine';

export interface DataColumn {
  name: string;
  type: DataType;
  /** A column added by a date step: the column it starts from (its name now, if it is still there) and the period. */
  derived?: { from?: string; part: DatePart };
}

/** What a date column can be grouped by: each value becomes the first day of its month or year, or its date without the time. */
export type DatePart = 'date' | 'month' | 'year';
export const DATE_PARTS: readonly DatePart[] = ['date', 'month', 'year'];
export const DATE_PART_LABELS: Record<DatePart, string> = { date: 'Date', month: 'Month', year: 'Year' };
/** How a date step's column is shown: Power BI format strings, applied by src/format/format.ts. */
export const DATE_PART_FORMATS: Record<DatePart, string> = { date: 'yyyy-mm-dd', month: 'mmm yyyy', year: 'yyyy' };

export type Step =
  | { kind: 'rename'; column: string; to: string }
  | { kind: 'remove'; column: string }
  | { kind: 'changeType'; column: string; to: DataType }
  /** Adds column `to`: each date of `column` as the first day of its month or year (Power Query's Start of Month/Year). */
  | { kind: 'datePart'; column: string; part: DatePart; to: string };

export type StepPlan =
  | { ok: true; columns: DataColumn[]; /** SELECT list over the raw table, in output order */ select: string }
  | { ok: false; step: number; reason: string };

export const TYPE_LABELS: Record<DataType, string> = {
  int64: 'Whole number',
  double: 'Decimal number',
  decimal: 'Fixed decimal number',
  string: 'Text',
  boolean: 'True/False',
  dateTime: 'Date/time',
};

interface WorkingColumn {
  name: string;
  sourceName: string;
  type: DataType;
  /** One CAST per type change, in step order; null while the column keeps its raw type. */
  expr: string | null;
  derived?: { from: WorkingColumn; part: DatePart };
}

/** Applies the steps in order over the raw columns; each type change nests one CAST, so the build equals the step-by-step result (validity is checked elsewhere). */
export function planSteps(raw: DataColumn[], steps: Step[]): StepPlan {
  let cols: WorkingColumn[] = raw.map((c) => ({ name: c.name, sourceName: c.name, type: c.type, expr: null }));
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const col = cols.find((c) => c.name === step.column);
    if (!col) return { ok: false, step: i, reason: `Column ${step.column} no longer exists` };
    if (step.kind === 'remove') {
      cols = cols.filter((c) => c !== col);
    } else if (step.kind === 'datePart') {
      if (col.type !== 'dateTime') return { ok: false, step: i, reason: `Column ${col.name} isn't a date` };
      if (!DATE_PARTS.includes(step.part)) return { ok: false, step: i, reason: `Unknown period ${String(step.part)}` };
      const to = step.to.trim();
      if (to === '') return { ok: false, step: i, reason: "A column name can't be blank" };
      if (cols.some((c) => c.name.toLowerCase() === to.toLowerCase())) {
        return { ok: false, step: i, reason: `A column named ${to} already exists` };
      }
      const src = col.expr ?? `CAST(${sqlIdent(col.sourceName)} AS TIMESTAMP)`;
      cols.push({
        name: to, sourceName: col.sourceName, type: 'dateTime',
        expr: `CAST(date_trunc('${step.part === 'date' ? 'day' : step.part}', ${src}) AS TIMESTAMP)`, derived: { from: col, part: step.part },
      });
    } else if (step.kind === 'changeType') {
      col.expr = `CAST(${col.expr ?? sqlIdent(col.sourceName)} AS ${MODEL_TYPE_MAP[step.to]})`;
      col.type = step.to;
    } else {
      const to = step.to.trim();
      if (to === '') return { ok: false, step: i, reason: "A column name can't be blank" };
      if (cols.some((c) => c !== col && c.name.toLowerCase() === to.toLowerCase())) {
        return { ok: false, step: i, reason: `A column named ${to} already exists` };
      }
      col.name = to;
    }
  }
  return {
    ok: true,
    columns: cols.map((c) => ({
      name: c.name, type: c.type,
      ...(c.derived ? { derived: { ...(cols.includes(c.derived.from) ? { from: c.derived.from.name } : {}), part: c.derived.part } } : {}),
    })),
    select: cols.map((c) => `${c.expr ?? `CAST(${sqlIdent(c.sourceName)} AS ${MODEL_TYPE_MAP[c.type]})`} AS ${sqlIdent(c.name)}`).join(', '),
  };
}

export function stepLabel(step: Step): string {
  switch (step.kind) {
    case 'rename':
      return `Renamed ${step.column} to ${step.to.trim()}`;
    case 'remove':
      return `Removed ${step.column}`;
    case 'changeType':
      return `Changed type of ${step.column} to ${TYPE_LABELS[step.to]}`;
    case 'datePart':
      return `Added ${step.to.trim()}: ${step.column} by ${DATE_PART_LABELS[step.part].toLowerCase()}`;
  }
}

const INT_TYPES = new Set(['BIGINT', 'INTEGER', 'SMALLINT', 'TINYINT', 'UINTEGER', 'USMALLINT', 'UTINYINT']);

/** Maps a DuckDB type to a model type; anything not held exactly becomes string, never a lossy number. */
export function duckToModelType(duckType: string): DataType {
  const t = duckType.trim().toUpperCase();
  if (INT_TYPES.has(t)) return 'int64';
  if (t === 'DOUBLE' || t === 'FLOAT') return 'double';
  const dec = /^DECIMAL\((\d+),\s*(\d+)\)$/.exec(t);
  if (dec) return Number(dec[1]) - Number(dec[2]) <= 15 && Number(dec[2]) <= 4 ? 'decimal' : 'string';
  if (t === 'BOOLEAN') return 'boolean';
  if (t === 'DATE' || t === 'TIMESTAMP' || t === 'TIMESTAMP WITH TIME ZONE') return 'dateTime';
  return 'string';
}
