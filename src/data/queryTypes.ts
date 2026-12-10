import type { Engine } from '../engine/engine';
import { sqlIdent } from '../engine/engine';
import type { DataType } from '../model/types';
import type { DataColumn } from './steps';

/**
 * How a query result's columns become dataset columns. Each DuckDB type maps to the model type that holds its values
 * exactly, checked against the values themselves; a column that would lose anything is kept as text (DuckDB's own
 * text for the value) with a note saying why. Nothing is rounded, truncated or guessed:
 * - whole numbers: Whole number when every value is within +-(2^53 - 1), else Text;
 * - decimals: Fixed decimal when every value has at most 4 decimal places and 15 significant digits, else Decimal
 *   number when every value has at most 15 significant digits (a double shows those exactly), else Text;
 * - FLOAT: Decimal number from the shortest text that reads back as the same float (0.1, not 0.10000000149011612);
 * - dates and timestamps: Date/time when every value is a whole second in the years 1 to 9999 (zone-aware ones as UTC
 *   wall-clock time, as imports do), else Text;
 * - text-like types (VARCHAR, ENUM, UUID, JSON) and BOOLEAN keep their kind; anything else (TIME, INTERVAL, BLOB,
 *   lists, structs, maps...) is Text.
 */

const SMALL_INTS = new Set(['TINYINT', 'SMALLINT', 'INTEGER', 'UTINYINT', 'USMALLINT', 'UINTEGER']);
const BIG_INTS = new Set(['BIGINT', 'UBIGINT', 'HUGEINT', 'UHUGEINT', 'BIGNUM', 'VARINT']);
const DATES = new Set(['DATE', 'TIMESTAMP', 'TIMESTAMP_S', 'TIMESTAMP_MS', 'TIMESTAMP_NS', 'TIMESTAMP WITH TIME ZONE']);
const TEXTS = new Set(['VARCHAR', 'UUID', 'JSON']);

type Kind = 'int' | 'bigint' | 'float' | 'double' | 'decimal' | 'boolean' | 'text' | 'date' | 'other';

function kindOf(duck: string): Kind {
  if (SMALL_INTS.has(duck)) return 'int';
  if (BIG_INTS.has(duck)) return 'bigint';
  if (duck === 'FLOAT' || duck === 'REAL') return 'float';
  if (duck === 'DOUBLE') return 'double';
  if (/^DECIMAL\(\d+,\s*\d+\)$/.test(duck)) return 'decimal';
  if (duck === 'BOOLEAN') return 'boolean';
  if (TEXTS.has(duck) || duck.startsWith('ENUM(')) return 'text';
  if (DATES.has(duck)) return 'date';
  return 'other';
}

const MAX_SAFE = String(Number.MAX_SAFE_INTEGER);
const asText = (x: string) => `CAST(${x} AS VARCHAR)`;
/** Digits of a whole number's text, without the sign. */
const digitsOf = (x: string) => `ltrim(${asText(x)}, '-')`;
/** SQL true when whole number `x` lies outside +-(2^53 - 1); works for every integer type, BIGNUM included. */
const unsafeInt = (x: string) =>
  `(length(${digitsOf(x)}) > ${MAX_SAFE.length} OR (length(${digitsOf(x)}) = ${MAX_SAFE.length} AND ${digitsOf(x)} > '${MAX_SAFE}'))`;
/** Significant digits of decimal `x`: its digits without leading and trailing zeros. */
const significant = (x: string) => `length(ltrim(regexp_replace(regexp_replace(${asText(x)}, '[-.]', '', 'g'), '0+$', ''), '0'))`;
/** A decimal's text without trailing zeros after the point (12.500000 -> 12.5, 100.00 -> 100). */
export const decimalText = (x: string) => `regexp_replace(${asText(x)}, '(\\.[0-9]*[1-9])0+$|\\.0+$', '\\1')`;
/** UTC wall-clock time of a date or timestamp (zone-aware ones through epoch microseconds, as imports do). */
const wallClock = (x: string, duck: string) =>
  duck === 'TIMESTAMP WITH TIME ZONE' ? `make_timestamp(epoch_us(${x}))` : `CAST(${x} AS TIMESTAMP)`;
/** Text of a date or timestamp's wall-clock value; NULL for infinite values. */
const wallText = (x: string, duck: string) =>
  duck === 'TIMESTAMP WITH TIME ZONE' ? `CASE WHEN isfinite(${x}) THEN ${asText(wallClock(x, duck))} END` : asText(x);
const WHOLE_SECONDS = `'[0-9]{4}-[0-9]{2}-[0-9]{2}( [0-9]{2}:[0-9]{2}:[0-9]{2})?'`;

const count = (x: string, cond: string) => `COUNT(*) FILTER (WHERE ${x} IS NOT NULL AND (${cond}))`;

interface Plan {
  name: string;
  duck: string;
  kind: Kind;
  /** Named counts to take over the values (all in one query). */
  checks: Record<string, string>;
}

function planColumn(name: string, duck: string): Plan {
  const x = sqlIdent(name);
  const kind = kindOf(duck);
  const checks: Record<string, string> = {};
  if (kind === 'bigint') checks.unsafe = count(x, unsafeInt(x));
  if (kind === 'decimal') {
    checks.long = count(x, `${significant(x)} > 15`);
    checks.notFixed = count(x, `${x} <> round(${x}, 4) OR abs(${x}) >= 1e15`);
  }
  if (kind === 'date') checks.inexact = count(x, `NOT coalesce(regexp_full_match(${wallText(x, duck)}, ${WHOLE_SECONDS}), false)`);
  return { name, duck, kind, checks };
}

const TEXT_NOTES = {
  digits: (c: string) => `${c} loaded as Text: some values have more digits than a number column can hold exactly.`,
  dates: (c: string) => `${c} loaded as Text: some values have fractions of a second or fall outside the years 1 to 9999.`,
  other: (c: string, duck: string) => `${c} loaded as Text: DuckDB's ${duck} values have no matching column type.`,
};

/** The column's model type, its SELECT expression and a note when it is kept as text. */
function decide(p: Plan, counts: Record<string, number>): { type: DataType; expr: string; note?: string } {
  const x = sqlIdent(p.name);
  switch (p.kind) {
    case 'int':
      return { type: 'int64', expr: `CAST(${x} AS BIGINT)` };
    case 'bigint':
      return counts.unsafe > 0
        ? { type: 'string', expr: asText(x), note: TEXT_NOTES.digits(p.name) }
        : { type: 'int64', expr: `CAST(${x} AS BIGINT)` };
    case 'float':
      return { type: 'double', expr: `CAST(${asText(x)} AS DOUBLE)` };
    case 'double':
      return { type: 'double', expr: x };
    case 'decimal':
      if (counts.long > 0) return { type: 'string', expr: decimalText(x), note: TEXT_NOTES.digits(p.name) };
      if (counts.notFixed > 0) return { type: 'double', expr: `CAST(${x} AS DOUBLE)` };
      return { type: 'decimal', expr: `CAST(${x} AS DECIMAL(19,4))` };
    case 'boolean':
      return { type: 'boolean', expr: x };
    case 'text':
      return { type: 'string', expr: asText(x) };
    case 'date':
      return counts.inexact > 0
        ? { type: 'string', expr: asText(x), note: TEXT_NOTES.dates(p.name) }
        : { type: 'dateTime', expr: wallClock(x, p.duck) };
    case 'other':
      return { type: 'string', expr: asText(x), note: TEXT_NOTES.other(p.name, p.duck) };
  }
}

/**
 * Rebuilds `table` (just made from a query) with every column cast to the model type that holds it exactly, as
 * described above; returns the columns and a note for each column kept as text.
 */
export async function normaliseQueryTable(engine: Engine, table: string): Promise<{ columns: DataColumn[]; notes: string[] }> {
  const described = await engine.query(`DESCRIBE ${sqlIdent(table)}`);
  const plans = described.map((r) => planColumn(String(r.column_name), String(r.column_type).toUpperCase()));
  const keys: string[] = [];
  const exprs: string[] = [];
  plans.forEach((p, i) => {
    for (const [k, e] of Object.entries(p.checks)) {
      keys.push(`${i}:${k}`);
      exprs.push(`${e} AS ${sqlIdent(`${i}:${k}`)}`);
    }
  });
  const found = exprs.length > 0 ? (await engine.query(`SELECT ${exprs.join(', ')} FROM ${sqlIdent(table)}`))[0] : {};
  const decided = plans.map((p, i) => {
    const counts = Object.fromEntries(Object.keys(p.checks).map((k) => [k, Number(found[`${i}:${k}`])]));
    return { name: p.name, ...decide(p, counts) };
  });
  await engine.exec(
    `CREATE OR REPLACE TABLE ${sqlIdent(table)} AS SELECT ${decided.map((d) => `${d.expr} AS ${sqlIdent(d.name)}`).join(', ')} FROM ${sqlIdent(table)}`, // a single-table SELECT keeps the stored order
  );
  return {
    columns: decided.map((d) => ({ name: d.name, type: d.type })),
    notes: decided.flatMap((d) => (d.note ? [d.note] : [])),
  };
}
