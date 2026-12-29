import { isElement, LINE_AND_COLUMN, NEW_IN_8 } from '../builder/roles';
import { isSplit } from '../query/smallMultiples';
import { actionOf } from '../builder/elements';
import { isBookmark } from '../builder/bookmarks';
import { drillFields } from '../query/drill';
import JSZip from 'jszip';
import { adoptTable, createDataset, removedColumnsOf, serialised, type Dataset, type SavedTable } from './dataset';
import { sqlIdent, sqlString, type Engine } from '../engine/engine';
import { registerEngineFile } from '../engine/sandbox';
import { MODEL_TYPE_MAP } from '../m/toSql';
import { messageOf } from '../app/loadProject';
import { freeName } from './order';
import { DATE_PARTS, GROUP_LABELS, type DataColumn } from './steps';
import { isFormats } from './formats';
import type { ColumnRef } from './relationships';
import type { Measure, Relationship } from '../model/types';
import { slicerOfKey } from '../query/slicer';
import type { Condition, Literal, Report } from '../report/types';

/**
 * A saved report (`.odx`): a zip of `manifest.json` and one CSV of raw rows per table. Every column's type is declared
 * in the manifest, so nothing is guessed when it is read back. (DuckDB-WASM has no built-in Parquet, and the sandbox
 * forbids fetching it.)
 */
/** The newest file format this app reads. Version 2 adds date steps; a file without one is still written as 1. */
export const ODX_VERSION = 11;
const FORMAT = 'opendata-explorer-report';

/** What the user picked on the report: slicer selections and filter-card conditions. */
export interface SavedView {
  slicers: [string, Literal[]][];
  filters: [string, Condition | null][];
}

interface ManifestTable extends SavedTable {
  file: string;
  rows: number;
}
interface Manifest {
  format: typeof FORMAT;
  version: number;
  tables: ManifestTable[];
  measures: Measure[];
  relationships: Relationship[];
  dateTables?: ColumnRef[];
  report: Report;
  view: SavedView;
}

const NOT_A_REPORT = "This file isn't a saved OpenData Explorer report, or it is damaged.";
const NEWER = 'This report was made by a newer version of OpenData Explorer. Reload the page to get the latest one.';

// JSON turns Infinity and NaN into null, which would be a different slicer choice; they travel as tagged text.
const NUMBER_TAG = '$odxNumber';
const encode = (_: string, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? { [NUMBER_TAG]: String(v) } : v);
const decode = (_: string, v: unknown) => {
  const tagged = v !== null && typeof v === 'object' ? (v as Record<string, unknown>)[NUMBER_TAG] : undefined;
  return typeof tagged === 'string' ? Number(tagged) : v;
};

const byName = <T>(entries: [string, T][]) => [...entries].sort((a, b) => a[0].localeCompare(b[0]));

/** Formula columns, bookmarks and what follows them came with version 7. */
const needs7 = (ds: Dataset) => (ds.dateMarks?.length ?? 0) > 0 || (ds.report.bookmarks?.length ?? 0) > 0 || ds.tables.some((t) => t.steps.some((s) => s.kind === 'formula'))
  || ds.report.pages.some((p) => p.visuals.some((v) => { const a = actionOf(v)?.type; return a === 'bookmark' || a === 'applySlicers'; }));

/** Everything saved except the rows, as it is now. */
function snapshot(ds: Dataset, view: SavedView) {
  return {
    format: FORMAT,
    // The oldest version that reads it right: one that doesn't know a slicer's range would show every row instead.
    version: ds.report.pages.some((p) => p.visuals.some((v) => isSplit(v) && LINE_AND_COLUMN.has(v.type))) ? 11 : ds.report.pages.some((p) => p.visuals.some(isSplit)) ? 10 : ds.report.formats || ds.measures.some((m) => m.formatString?.startsWith('[$')) ? 9 : ds.report.pages.some((p) => p.visuals.some((v) => NEW_IN_8.has(v.type))) ? 8 : needs7(ds) ? 7 : ds.report.pages.some((p) => p.visuals.some((v) => isElement(v.type))) ? 6 : ds.tables.some((t) => t.steps.some((s) => !['rename', 'remove', 'changeType', 'datePart'].includes(s.kind))) ? 5 : ds.tables.some((t) => t.steps.some((s) => s.kind === 'datePart' && s.part === 'date'))
      || ds.report.pages.some((p) => p.visuals.some((v) => drillFields(v).length > 0)) ? 4 : view.filters.some(([name, c]) => c !== null && slicerOfKey(name) !== undefined) ? 3 : ds.tables.some((t) => t.steps.some((s) => s.kind === 'datePart')) ? 2 : 1,
    tables: ds.tables.map((t, i) => ({
      name: t.name,
      source: t.source,
      file: `data/${i}.csv`,
      raw: t.raw,
      steps: t.steps,
      problems: t.problems,
      notes: t.notes,
      removed: removedColumnsOf(t),
      ...(t.revision ? { revision: t.revision } : {}),
    })),
    measures: ds.measures,
    relationships: ds.relationships,
    ...(ds.dateMarks?.length ? { dateTables: ds.dateMarks } : {}),
    report: ds.report,
    view: {
      slicers: byName(view.slicers.filter(([, values]) => values.length > 0)),
      filters: byName(view.filters),
    },
  };
}

/** Equal exactly when saving would write the same report. A table's raw rows only change with its `revision`. */
export function savedSignature(ds: Dataset, view: SavedView): string {
  return JSON.stringify(snapshot(ds, view), encode);
}

/** The columns of a table's CSV: its raw columns and a last marker, so no row is ever an empty line. */
function csvColumns(raw: DataColumn[]) {
  const marker = freeName('__odx_end', raw.map((c) => c.name));
  const types = [...raw.map((c) => `${sqlString(c.name)}: ${sqlString(MODEL_TYPE_MAP[c.type])}`), `${sqlString(marker)}: 'BIGINT'`];
  return { marker, ids: raw.map((c) => sqlIdent(c.name)).join(', '), types: types.join(', ') };
}

const selectCsv = (path: string, raw: DataColumn[]) => {
  const { ids, types } = csvColumns(raw);
  return `SELECT ${ids} FROM read_csv(${sqlString(path)}, columns={${types}}, header=false, auto_detect=false, delim=',', quote='"', `
    + `escape='"', new_line='\\n', nullstr='\\N', allow_quoted_nulls=false, max_line_size=33554432)`;
};

const countRows = async (engine: Engine, from: string) => Number((await engine.query(`SELECT COUNT(*) AS n FROM ${from}`))[0].n);

/** One table's CSV, read back and compared with the table before it is trusted. */
async function exportTable(engine: Engine, name: string, rawTable: string, raw: DataColumn[], i: number) {
  if (!engine.exportFile) throw new Error('This engine cannot write files.');
  const { marker, ids } = csvColumns(raw);
  const bytes = await engine.exportFile(`save_${i}.csv`, (path) =>
    `COPY (SELECT ${ids}, 1 AS ${sqlIdent(marker)} FROM ${sqlIdent(rawTable)}) TO ${sqlString(path)} `
    + `(FORMAT CSV, HEADER false, NULLSTR '\\N', USE_TMP_FILE false)`);
  const check = `check_${i}.csv`;
  let same = false;
  try {
    const path = await registerEngineFile(engine, check, bytes.slice()); // registering may take the buffer away
    await engine.exec(`CREATE OR REPLACE TABLE "__odx_check" AS ${selectCsv(path, raw)}`);
    const rows = await countRows(engine, sqlIdent(rawTable));
    const differing = await countRows(engine, `(SELECT ${ids} FROM ${sqlIdent(rawTable)} EXCEPT ALL SELECT ${ids} FROM "__odx_check")`);
    same = rows === (await countRows(engine, '"__odx_check"')) && differing === 0;
    if (same) return { bytes, rows };
  } finally {
    await engine.exec('DROP TABLE IF EXISTS "__odx_check"');
    await engine.dropFile?.(check);
  }
  throw new Error(`Table ${name} could not be written exactly. Nothing was saved.`);
}

export function saveOdx(ds: Dataset, view: SavedView): Promise<Uint8Array> {
  // Taken now: edits made while the rows are written don't mix into this file.
  const tables = ds.tables.map((t) => ({ name: t.name, rawTable: t.rawTable, raw: t.raw }));
  const manifest = JSON.parse(savedSignature(ds, view)) as Manifest;
  return serialised(ds, async () => {
    const zip = new JSZip();
    for (const [i, t] of tables.entries()) {
      const { bytes, rows } = await exportTable(ds.engine, t.name, t.rawTable, t.raw, i);
      manifest.tables[i].rows = rows;
      zip.file(manifest.tables[i].file, bytes);
    }
    zip.file('manifest.json', JSON.stringify(manifest)); // already tagged by savedSignature
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  });
}

/** Thrown by `odxParts` when the rows are more than it was allowed to write. */
export class TooManyValues extends Error {}

export interface OdxParts {
  manifest: string;
  /** One key a table, in the manifest's order. The same key always means the same rows. */
  keys: string[];
  /** The rows that `known` did not have yet, by key. */
  rows: Map<string, Uint8Array>;
}

/**
 * What saveOdx writes, in pieces, so that rows already written once are not written again. `known` holds the number of
 * rows of the keys that are.
 */
export function odxParts(ds: Dataset, view: () => SavedView, known: Map<string, number>, maxValues = Infinity): Promise<OdxParts> {
  return serialised(ds, async () => {
    const manifest = JSON.parse(savedSignature(ds, view())) as Manifest;
    const tables = ds.tables.map((t) => ({ name: t.name, rawTable: t.rawTable, raw: t.raw, key: `${t.rawTable}:${t.revision ?? 0}` }));
    let values = 0;
    for (const t of tables) values += (known.get(t.key) ?? await countRows(ds.engine, sqlIdent(t.rawTable))) * t.raw.length;
    if (values > maxValues) throw new TooManyValues();
    const rows = new Map<string, Uint8Array>();
    for (const [i, t] of tables.entries()) {
      if (!known.has(t.key)) {
        const written = await exportTable(ds.engine, t.name, t.rawTable, t.raw, i);
        rows.set(t.key, written.bytes);
        known.set(t.key, written.rows);
      }
      manifest.tables[i].rows = known.get(t.key)!;
    }
    return { manifest: JSON.stringify(manifest), keys: tables.map((t) => t.key), rows };
  });
}

/** The report file made of the pieces: its manifest, and each table's rows in the manifest's order. */
export function packOdx(manifest: string, rows: Uint8Array[]): Promise<Uint8Array> {
  const zip = new JSZip();
  (JSON.parse(manifest) as Manifest).tables.forEach((t, i) => zip.file(t.file, rows[i]));
  zip.file('manifest.json', manifest);
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

const isText = (v: unknown): v is string => typeof v === 'string';
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const every = (v: unknown, test: (x: any) => boolean): boolean => Array.isArray(v) && v.every(test);
const isType = (v: unknown) => isText(v) && Object.hasOwn(MODEL_TYPE_MAP, v);
const isStep = (s: unknown) => isObject(s) && (isColumnStep(s) || isRowStep(s));
const isRowStep = (s: Record<string, unknown>) => (s.kind === 'removeDuplicates' && every(s.columns, isText))
  || (s.kind === 'unpivot' && every(s.columns, isText) && isText(s.name) && isText(s.value))
  || (s.kind === 'formula' && isText(s.table) && isText(s.to) && isText(s.formula))
  || (s.kind === 'groupBy' && every(s.by, isText) && every(s.values, (v) => isObject(v) && isText(v.fn) && Object.hasOwn(GROUP_LABELS, v.fn)
    && isText(v.to) && (v.fn === 'count' || isText(v.column))));
const isColumnStep = (s: Record<string, unknown>) => isText(s.column)
  && (s.kind === 'remove' || (s.kind === 'rename' && isText(s.to)) || (s.kind === 'changeType' && isType(s.to))
    || (s.kind === 'datePart' && isText(s.to) && (DATE_PARTS as readonly unknown[]).includes(s.part))
    || s.kind === 'fillDown'
    || (s.kind === 'replace' && isText(s.find) && isText(s.with) && typeof s.whole === 'boolean')
    || (s.kind === 'split' && isText(s.by) && (s.at === 'first' || s.at === 'last') && Array.isArray(s.to) && s.to.length === 2 && s.to.every(isText)));
const isPair = (v: unknown) => Array.isArray(v) && v.length === 2 && isText(v[0]);

const isTable = (t: unknown) => isObject(t)
  && isText(t.name) && t.name !== '' && isText(t.source) && isText(t.file) && Number.isInteger(t.rows)
  && every(t.raw, (c) => isObject(c) && isText(c.name) && c.name !== '' && isType(c.type))
  && (t.raw as unknown[]).length > 0
  && every(t.steps, isStep)
  && every(t.problems, (p) => isObject(p) && isText(p.column) && isText(p.reason))
  && every(t.notes, isText)
  && every(t.removed, isPair) && (t.revision === undefined || Number.isInteger(t.revision));

const isReport = (r: unknown) => isObject(r) && isObject(r.theme) && Array.isArray(r.filters)
  && every(r.pages, (p) => isObject(p) && isText(p.name) && every(p.visuals, isObject) && Array.isArray(p.filters))
  && (r.pages as unknown[]).length > 0 && (r.bookmarks === undefined || every(r.bookmarks, isBookmark))
  && (r.formats === undefined || isFormats(r.formats));

function checkManifest(m: unknown, zip: JSZip): Manifest {
  if (!isObject(m) || m.format !== FORMAT || !Number.isInteger(m.version)) throw new Error(NOT_A_REPORT);
  if ((m.version as number) > ODX_VERSION) throw new Error(NEWER);
  const ok = every(m.tables, (t) => isTable(t) && zip.file(t.file) !== null)
    && new Set((m.tables as ManifestTable[]).map((t) => t.name.toLowerCase())).size === (m.tables as unknown[]).length
    && every(m.measures, (x) => isObject(x) && isText(x.table) && isText(x.name) && isText(x.expression))
    && every(m.relationships, (x) => isObject(x) && [x.fromTable, x.fromColumn, x.toTable, x.toColumn].every(isText))
    && (m.dateTables === undefined || every(m.dateTables, (x) => isObject(x) && isText(x.table) && isText(x.column)))
    && isReport(m.report)
    && isObject(m.view) && every(m.view.slicers, (s) => isPair(s) && Array.isArray(s[1])) && every(m.view.filters, isPair);
  if (!ok) throw new Error(NOT_A_REPORT);
  return m as unknown as Manifest;
}

async function readZip(bytes: Uint8Array): Promise<{ zip: JSZip; manifest: Manifest }> {
  let zip: JSZip;
  let parsed: unknown;
  try {
    zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
    parsed = JSON.parse(await zip.file('manifest.json')!.async('string'), decode);
  } catch {
    throw new Error(NOT_A_REPORT);
  }
  return { zip, manifest: checkManifest(parsed, zip) };
}

/** Opens a saved report into a new engine. Throws, with the engine closed, when anything about it is wrong. */
export async function openOdx(
  bytes: Uint8Array,
  createEngine: () => Promise<Engine>,
  onProgress: (message: string) => void = () => {},
): Promise<{ ds: Dataset; view: SavedView }> {
  onProgress('Reading the report file');
  const { zip, manifest } = await readZip(bytes);
  onProgress('Starting the engine');
  const engine = await createEngine();
  try {
    const ds = createDataset(engine);
    for (const [i, t] of manifest.tables.entries()) {
      onProgress(`Loading ${t.name}`);
      const file = `open_${i}.csv`;
      const path = await registerEngineFile(engine, file, await zip.file(t.file)!.async('uint8array'));
      await adoptTable(ds, t, async (rawTable) => {
        await engine.exec(`CREATE OR REPLACE TABLE ${sqlIdent(rawTable)} AS ${selectCsv(path, t.raw)}`);
        const rows = await countRows(engine, sqlIdent(rawTable));
        if (rows !== t.rows) throw new Error(`Table ${t.name} has ${rows} rows, not the ${t.rows} that were saved.`);
      });
      await engine.dropFile?.(file);
    }
    ds.measures = manifest.measures;
    ds.relationships = manifest.relationships;
    if (manifest.dateTables) ds.dateMarks = manifest.dateTables;
    ds.report = manifest.report;
    return { ds, view: manifest.view };
  } catch (e) {
    await engine.close().catch(() => {});
    throw new Error(`This report file couldn't be opened. ${messageOf(e)}`);
  }
}
