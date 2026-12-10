import { messageOf } from '../app/loadProject';
import type { Engine } from '../engine/engine';
import { sqlString } from '../engine/engine';
import { addDerivedTable, type Dataset, type TableResult } from './dataset';

/** Rows the SQL view shows of a result. */
export const PREVIEW_ROWS = 1000;

export interface QueryColumn { name: string; /** DuckDB's type name */ type: string }
export type QueryResult =
  | { ok: true; columns: QueryColumn[]; /** DuckDB's own text for each value; null for NULL */ rows: (string | null)[][]; more: boolean }
  | { ok: false; reason: string };

export const SINGLE_SELECT_ONLY =
  'Only a single SELECT query runs here (it may start with WITH). Statements that change data or settings, and several statements at once, are refused.';
const WEB_ADDRESS =
  'This query names a web address. Queries only read the tables in this project: nothing is fetched from the network.';

/** Why `sql` is refused before it reaches the engine, or undefined. A web address anywhere in the text is refused. */
export function checkQuery(sql: string): string | undefined {
  if (sql.trim() === '') return 'Write a query to run.';
  if (/[a-z][a-z0-9+.-]*:\/\//i.test(sql)) return WEB_ADDRESS;
  return undefined;
}

/**
 * The query as a single SELECT for the engine. DuckDB's query() table function parses the text itself and accepts
 * exactly one SELECT statement: anything else ("DROP ...", "SELECT 1; DELETE ...", a closing parenthesis that would
 * escape a subquery) fails to parse. The text travels as one string literal, so it can't break out of the call.
 * (The engine is also sandboxed: no network, no files, no extensions. See src/engine/sandbox.ts.)
 */
export function wrapQuery(sql: string): string {
  return `SELECT * FROM query(${sqlString(sql)})`;
}

/** DuckDB's message for a failed query, without the location lines (they point into the wrapper, not the query). */
export function queryError(e: unknown): string {
  const message = messageOf(e);
  if (/Expected a single SELECT statement/.test(message)) return SINGLE_SELECT_ONLY;
  return message.replace(/\n+LINE \d+:[\s\S]*$/, '').trim();
}

/** Runs a checked query and returns its first `limit` rows, each value as DuckDB's own text (exact for every type). */
export async function runQuery(engine: Engine, sql: string, limit = PREVIEW_ROWS): Promise<QueryResult> {
  const refused = checkQuery(sql);
  if (refused) return { ok: false, reason: refused };
  const inner = wrapQuery(sql);
  try {
    const described = await engine.query(`DESCRIBE ${inner}`);
    const columns = described.map((r) => ({ name: String(r.column_name), type: String(r.column_type) }));
    // Columns are read by position, so names that differ only in case (or repeat) can't collide.
    const alias = columns.map((_, i) => `c${i}`);
    const rows = await engine.query(
      `SELECT ${alias.map((a) => `CAST(${a} AS VARCHAR) AS ${a}`).join(', ')} FROM (${inner}) AS __q(${alias.join(', ')}) LIMIT ${limit + 1}`,
    );
    return {
      ok: true,
      columns,
      rows: rows.slice(0, limit).map((r) => alias.map((a) => (r[a] === null ? null : String(r[a])))),
      more: rows.length > limit,
    };
  } catch (e) {
    return { ok: false, reason: queryError(e) };
  }
}

/** Saves a query's whole result as a new dataset table named `name` (types as in src/data/queryTypes.ts). */
export function addQueryTable(ds: Dataset, name: string, sql: string): Promise<TableResult> {
  const refused = checkQuery(sql);
  if (refused) return Promise.resolve({ ok: false, reason: refused });
  return addDerivedTable(ds, name, 'SQL query', wrapQuery(sql), { describeError: queryError });
}
