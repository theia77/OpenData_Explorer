import type { DataType } from '../model/types';
import { MODEL_TYPE_MAP } from '../m/toSql';
import { sqlIdent, sqlString } from '../engine/engine';
import { textOf } from './cellText';
import { rowFormula } from '../dax/rowFormula';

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
  | { kind: 'datePart'; column: string; part: DatePart; to: string }
  /** Keeps the first of the rows with the same values in `columns`; [] compares every column. */
  | { kind: 'removeDuplicates'; columns: string[] }
  /** Adds two columns: the text before and after the first (or last) `by`, without spaces around it. */
  | { kind: 'split'; column: string; by: string; at: 'first' | 'last'; to: [string, string] }
  /** '' stands for a blank, as what is looked for and as what is put there. `whole`: only cells that are just `find`. */
  | { kind: 'replace'; column: string; find: string; with: string; whole: boolean }
  /** Gives each blank the value of the nearest row above that has one. */
  | { kind: 'fillDown'; column: string }
  /** Turns columns into rows: `name` holds which column a value was in, `value` the value. Blank values make no row. */
  | { kind: 'unpivot'; columns: string[]; name: string; value: string }
  /** Adds column `to`: a DAX formula worked out for each row from the other columns; `table` is the table's own name in it. */
  | { kind: 'formula'; table: string; to: string; formula: string }
  /** One row for each combination of the `by` columns. */
  | { kind: 'groupBy'; by: string[]; values: GroupValue[] };

export type GroupFn = 'count' | 'sum' | 'avg' | 'median' | 'min' | 'max' | 'distinctcount';
/** `column` is not used by 'count', which counts rows. */
export interface GroupValue { fn: GroupFn; column?: string; to: string }
export const GROUP_LABELS: Record<GroupFn, string> = {
  count: 'Count rows', sum: 'Sum', avg: 'Average', median: 'Median', min: 'Min', max: 'Max', distinctcount: 'Count (Distinct)',
};
const NUMBERS: readonly DataType[] = ['int64', 'double', 'decimal'];
/** Whether a column of this type can be summarised so. */
export const groupTakes = (fn: GroupFn, type: DataType) => !['sum', 'avg', 'median'].includes(fn) || NUMBERS.includes(type);

export type StepPlan =
  | { ok: true; columns: DataColumn[]; /** SELECT list over `from`, in output order */ select: string; /** What follows FROM, given the raw table's quoted name; absent: that table itself */ from?: (raw: string) => string }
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
  derived?: { from?: WorkingColumn; part: DatePart };
}

/** The value typed for a column of this type as SQL (NULL for ''), or undefined when it is not one. */
function typedValue(text: string, type: DataType): string | undefined {
  if (type === 'string') return text === '' ? 'NULL' : sqlString(text);
  const t = text.trim();
  if (t === '') return 'NULL';
  const ok = type === 'int64' ? /^[+-]?\d+$/.test(t) && Number.isSafeInteger(Number(t))
    : type === 'double' ? /^[+-]?\d+(\.\d+)?$/.test(t)
      : type === 'decimal' ? /^[+-]?\d{1,11}(\.\d{1,4})?$/.test(t)
        : type === 'boolean' ? /^(true|false)$/i.test(t)
          : /^\d{4}-\d\d-\d\d( \d\d:\d\d:\d\d)?$/.test(t) && validDate(t);
  return ok ? `CAST(${sqlString(t)} AS ${MODEL_TYPE_MAP[type]})` : undefined;
}
function validDate(t: string): boolean {
  const iso = `${t.slice(0, 10)}T${t.slice(11) || '00:00:00'}`;
  const d = new Date(`${iso}Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso);
}
const TYPED_LIKE: Record<DataType, string> = {
  int64: 'a whole number', double: 'a number like 12.5', decimal: 'a number with up to 4 decimals', string: 'text',
  boolean: 'True or False', dateTime: 'a date like 2025-01-31',
};

/** A blank text cell counts as blank whether it holds nothing or an empty text. */
const orBlank = (x: string, type: DataType) => (type === 'string' ? `NULLIF(${x}, '')` : x);

/** SQL for column `x` after a replace step, or why it can't be. */
export function replaceSql(x: string, type: DataType, s: Extract<Step, { kind: 'replace' }>): { sql: string } | { reason: string } {
  if (type === 'string' && !s.whole && s.find !== '') return { sql: `NULLIF(replace(${x}, ${sqlString(s.find)}, ${sqlString(s.with)}), '')` };
  const find = typedValue(s.find, type);
  const put = typedValue(s.with, type);
  const wrong = find === undefined ? s.find : put === undefined ? s.with : undefined;
  if (wrong !== undefined) return { reason: `${s.column} is ${TYPE_LABELS[type]}: write ${TYPED_LIKE[type]}, not ${wrong}` };
  return { sql: find === 'NULL' ? `COALESCE(${orBlank(x, type)}, ${put})` : `CASE WHEN ${x} = ${find} THEN ${put} ELSE ${x} END` };
}

const ROW = sqlIdent('__odx_row');

/** Applies the steps in order over the raw columns; each type change nests one CAST, so the build equals the step-by-step result (validity is checked elsewhere). */
export function planSteps(raw: DataColumn[], steps: Step[]): StepPlan {
  let cols: WorkingColumn[] = raw.map((c) => ({ name: c.name, sourceName: c.name, type: c.type, expr: null }));
  // Steps that work on whole rows read the steps before them as a table: each stage names its columns c0, c1, ... and
  // carries the row's position, so that "first" and "above" keep meaning what the grid shows.
  let from: ((raw: string) => string) | undefined;
  const exprOf = (c: WorkingColumn) => c.expr ?? `CAST(${sqlIdent(c.sourceName)} AS ${MODEL_TYPE_MAP[c.type]})`;
  const stage = () => {
    const before = from;
    const list = cols.map((c, k) => `${exprOf(c)} AS "c${k}"`);
    from = (raw) => `(SELECT ${[...list, before ? ROW : `row_number() OVER () AS ${ROW}`].join(', ')} FROM ${before ? before(raw) : raw})`;
    cols.forEach((c, k) => { c.sourceName = `c${k}`; c.expr = null; });
  };
  /** Wraps the current stage in another SELECT of the same columns. */
  const wrap = (sql: (inner: string) => string) => {
    const before = from!;
    from = (raw) => `(${sql(before(raw))})`;
  };
  const src = (c: WorkingColumn) => sqlIdent(c.sourceName);
  /** The column's values are no longer those its period came from, nor those another column's came from. */
  const changedValues = (col: WorkingColumn) => {
    delete col.derived;
    for (const c of cols) if (c.derived?.from === col) delete c.derived.from;
  };
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const no = (reason: string): StepPlan => ({ ok: false, step: i, reason });
    const missing = (step.kind === 'groupBy' ? [...step.by, ...step.values.flatMap((v) => (v.fn === 'count' ? [] : [v.column ?? '']))]
      // A formula says itself what it can't find (rowFormula).
      : step.kind === 'formula' ? [] : 'columns' in step ? step.columns : [step.column])
      .find((n) => !cols.some((c) => c.name === n));
    if (missing !== undefined) return no(`Column ${missing} no longer exists`);
    const named = (n: string) => cols.find((c) => c.name === n)!;
    /** Why these can't be the names of new columns beside `kept`. */
    const badName = (names: string[], kept: WorkingColumn[]) => {
      const taken = new Set(kept.map((c) => c.name.toLowerCase()));
      for (const n of names) {
        if (n === '') return "A column name can't be blank";
        if (taken.has(n.toLowerCase())) return `A column named ${n} already exists`;
        taken.add(n.toLowerCase());
      }
      return undefined;
    };
    if (step.kind === 'removeDuplicates') {
      stage();
      const by = (step.columns.length ? step.columns.map(named) : cols).map(src).join(', ');
      wrap((t) => `SELECT * FROM ${t} QUALIFY row_number() OVER (PARTITION BY ${by} ORDER BY ${ROW}) = 1`);
      continue;
    }
    if (step.kind === 'unpivot') {
      const picked = [...new Set(step.columns)].map(named);
      if (picked.length === 0) return no('Choose the columns to turn into rows');
      const kept = cols.filter((c) => !picked.includes(c));
      const [name, value] = [step.name.trim(), step.value.trim()];
      const bad = badName([name, value], kept);
      if (bad) return no(bad);
      const types = new Set(picked.map((c) => c.type));
      const type: DataType = types.size === 1 ? picked[0].type : picked.every((c) => NUMBERS.includes(c.type)) ? 'double' : 'string';
      stage();
      const values = picked.map((c) => (type === 'string' ? orBlank(textOf(src(c), c.type), 'string') : `CAST(${src(c)} AS ${MODEL_TYPE_MAP[type]})`));
      // The lists unfold side by side, one row for each picked column.
      const list = [...kept.map((c, k) => `${src(c)} AS "k${k}"`), `unnest([${picked.map((c) => sqlString(c.name)).join(', ')}]) AS "n"`,
        `unnest([${values.join(', ')}]) AS "v"`, `unnest([${picked.map((_, k) => k).join(', ')}]) AS "i"`, ROW].join(', ');
      wrap((t) => `SELECT * EXCLUDE ("i", ${ROW}), row_number() OVER (ORDER BY ${ROW}, "i") AS ${ROW} FROM (SELECT ${list} FROM ${t}) WHERE "v" IS NOT NULL`);
      kept.forEach((c, k) => { c.sourceName = `k${k}`; });
      cols = [...kept, { name, sourceName: 'n', type: 'string', expr: null }, { name: value, sourceName: 'v', type, expr: null }];
      continue;
    }
    if (step.kind === 'groupBy') {
      const by = [...new Set(step.by)].map(named);
      if (by.length === 0) return no('Choose at least one column to group by');
      const outs = step.values.map((v) => ({ ...v, to: v.to.trim(), col: v.fn === 'count' ? undefined : named(v.column!) }));
      const bad = badName(outs.map((v) => v.to), by);
      if (bad) return no(bad);
      const wrong = outs.find((v) => v.col && !groupTakes(v.fn, v.col.type));
      if (wrong) return no(`${GROUP_LABELS[wrong.fn]} needs a number column: ${wrong.col!.name} is ${TYPE_LABELS[wrong.col!.type]}`);
      stage();
      const made = outs.map((v): WorkingColumn & { sql: string } => {
        const type: DataType = v.fn === 'count' || v.fn === 'distinctcount' ? 'int64' : v.fn === 'avg' || v.fn === 'median' ? 'double' : v.col!.type;
        const x = v.col ? src(v.col) : '*';
        const sql = v.fn === 'distinctcount' ? `COUNT(DISTINCT ${x})` : `${v.fn}(${x})`;
        return { name: v.to, sourceName: '', type, expr: null, sql: `CAST(${sql} AS ${MODEL_TYPE_MAP[type]})` };
      });
      const keys = by.map(src);
      wrap((t) => `SELECT ${[...keys.map((x, k) => `${x} AS "k${k}"`), ...made.map((m, k) => `${m.sql} AS "v${k}"`)].join(', ')}, MIN(${ROW}) AS ${ROW} FROM ${t} GROUP BY ${keys.join(', ')}`);
      by.forEach((c, k) => { c.sourceName = `k${k}`; });
      cols = [...by, ...made.map(({ sql: _sql, ...m }, k) => ({ ...m, sourceName: `v${k}` }))];
      continue;
    }
    if (step.kind === 'formula') {
      const to = step.to.trim();
      const bad = badName([to], cols);
      if (bad) return no(bad);
      stage();
      const r = rowFormula(step.table, cols.map((c) => ({ name: c.name, type: c.type, sql: src(c) })), step.formula);
      if ('reason' in r) return no(r.reason);
      cols.push({ name: to, sourceName: '', type: r.type, expr: `CAST(${r.sql} AS ${MODEL_TYPE_MAP[r.type]})` });
      stage(); // worked out once, however many later formulas read it
      continue;
    }
    const col = named(step.column);
    if (step.kind === 'split') {
      if (col.type !== 'string') return no(`Column ${col.name} is ${TYPE_LABELS[col.type]}. Change its type to Text to split it`);
      if (step.by === '') return no('Write what to split at, such as a comma');
      const to = step.to.map((n) => n.trim());
      const bad = badName(to, cols);
      if (bad) return no(bad);
      stage();
      const parts = `string_split(${src(col)}, ${sqlString(step.by)})`;
      const join = (list: string) => `array_to_string(${list}, ${sqlString(step.by)})`;
      const [a, b] = step.at === 'first' ? [`${parts}[1]`, join(`${parts}[2:]`)]
        : [`CASE WHEN len(${parts}) = 1 THEN ${src(col)} ELSE ${join(`${parts}[1:len(${parts}) - 1]`)} END`, `CASE WHEN len(${parts}) > 1 THEN ${parts}[len(${parts})] END`];
      [a, b].forEach((x, k) => cols.push({ name: to[k], sourceName: col.sourceName, type: 'string', expr: `NULLIF(trim(${x}), '')` }));
      continue;
    }
    if (step.kind === 'replace') {
      stage();
      const r = replaceSql(src(col), col.type, step);
      if ('reason' in r) return no(r.reason);
      col.expr = r.sql;
      changedValues(col);
      continue;
    }
    if (step.kind === 'fillDown') {
      stage();
      col.expr = `last_value(${orBlank(src(col), col.type)} IGNORE NULLS) OVER (ORDER BY ${ROW} ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`;
      changedValues(col);
      stage();
      continue;
    }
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
      const date = col.expr ?? `CAST(${sqlIdent(col.sourceName)} AS TIMESTAMP)`;
      cols.push({
        name: to, sourceName: col.sourceName, type: 'dateTime',
        expr: `CAST(date_trunc('${step.part === 'date' ? 'day' : step.part}', ${date}) AS TIMESTAMP)`, derived: { from: col, part: step.part },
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
      ...(c.derived ? { derived: { ...(c.derived.from && cols.includes(c.derived.from) ? { from: c.derived.from.name } : {}), part: c.derived.part } } : {}),
    })),
    select: cols.map((c) => `${exprOf(c)} AS ${sqlIdent(c.name)}`).join(', '),
    ...(from ? { from: (raw: string) => `${from!(raw)} ORDER BY ${ROW}` } : {}),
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
    case 'removeDuplicates':
      return step.columns.length ? `Removed rows with a repeated ${step.columns.join(', ')}` : 'Removed duplicate rows';
    case 'split':
      return `Split ${step.column} into ${step.to.map((n) => n.trim()).join(' and ')}`;
    case 'replace':
      return `Replaced ${step.find === '' ? 'blanks' : `"${step.find}"`} with ${step.with === '' ? 'blank' : `"${step.with}"`} in ${step.column}`;
    case 'fillDown':
      return `Filled down ${step.column}`;
    case 'unpivot':
      return `Turned ${step.columns.length === 1 ? step.columns[0] : `${step.columns.length} columns`} into rows`;
    case 'formula':
      return `Added ${step.to.trim()} = ${step.formula.trim()}`;
    case 'groupBy':
      return `Grouped rows by ${step.by.join(', ')}`;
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
