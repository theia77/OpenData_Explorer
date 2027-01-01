import type { Snapshot } from '../project/pbipSave';
import type { DirHandle } from './pbipWrite';
import type { Engine } from '../engine/engine';
import { registerEngineFile } from '../engine/sandbox';
import type { ProjectFiles } from '../project/files';
import type { PbipProject } from '../project/pbip';
import type { Model, Table, UnsupportedItem } from '../model/types';
import type { Report } from '../report/types';
import { loadModel } from '../model/load';
import { loadReport } from '../report/load';
import { decodeForDuckDb, emptyTableSql, planPartition, type FileNeed, type LoadPlan } from '../m/toSql';
import { PBIX_LAYOUT_ONLY_MESSAGE } from '../project/pbix';
import { materializeCalculated } from '../dax/calculated';
import { projectPictures, type Pictures } from './pictures';
import type { Dataset } from '../data/dataset';
import type { SavedView } from '../data/odx';

/** A located data file: its size is known without reading it. */
export interface ResolvedFile {
  size: number;
  read(): Promise<Uint8Array>;
  /** Set for a file the user chose: drops it, so the next open asks again instead of failing on it for ever. */
  forget?(): Promise<void>;
}

/** Resolves a data file the project needs. Resolves null when the user skipped it. Bytes are accepted for convenience. */
export type FileResolver = (need: FileNeed, project: string) => Promise<ResolvedFile | Uint8Array | null>;

const asResolved = (r: ResolvedFile | Uint8Array | null): ResolvedFile | null =>
  r instanceof Uint8Array ? { size: r.byteLength, read: async () => r } : r;

import type { CloudRef } from '../sync/reports';

export interface LoadedProject {
  project: PbipProject;
  model: Model;
  report: Report;
  engine: Engine;
  /** The pictures stored in a Power BI report. */
  pictures?: Pictures;
  issues: UnsupportedItem[];
  /** True when the project needs data files but none could be loaded: the report shows its layout only. */
  layoutOnly: boolean;
  /** Replaces the default layout-only wording in placeholders and the banner (a known state, not an unsupported feature). */
  layoutOnlyReason?: string;
  /** Set for a workspace built from imported Excel/CSV files. */
  dataset?: Dataset;
  /** Set when opened from a saved report: the choices it was saved with. */
  saved?: SavedView;
  /** Set when opened from the signed-in account. */
  cloud?: CloudRef;
  /** Set when it was opened from a recovery copy: which one. Its changes count as not saved. */
  recovered?: string;
  /** Set when a newer version replaced the open one by itself: where the person was, so the screen does not jump. */
  resume?: Resume;
  /** Set for a .pbip project whose layout can be edited and written back into its folder. */
  folder?: ProjectFolder;
}

export interface Resume {
  page?: string;
  view: 'report' | 'data' | 'model';
  filtersOpen: boolean;
  vizOpen: boolean;
  dataOpen: boolean;
  commentsOpen?: boolean;
  zoom?: number;
}

export interface ProjectFolder {
  /** The report as edited; `opened` is as first read. */
  report: Report;
  opened: Report;
  /** The page files as first read, and what the disk holds since the last save. */
  original: Snapshot;
  disk: Snapshot;
  reportDir: string;
  handle: DirHandle;
}

export interface LoadOptions {
  /** Called when the needed files total more than `largeBytes`. Resolving false skips every data file. */
  confirmLarge?: (totalBytes: number) => Promise<boolean>;
  largeBytes?: number;
}

export { PBIX_LAYOUT_ONLY_MESSAGE };
export const LARGE_DATA_BYTES = 1024 ** 3;
export const OUT_OF_MEMORY_MESSAGE = 'This dataset is too large for the browser';

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

const segments = (path: string) => path.toLowerCase().split(/[\\/]/).filter((s) => s !== '');

/** How many trailing path segments two paths share (case-insensitive); 0 when the file names differ. */
function sharedTail(a: string[], b: string[]): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

/**
 * Matches by file name (case-insensitive) anywhere in the opened folder; among several files of that name, the one
 * sharing the most trailing folders with the wanted path. Null when nothing matches, or when the best match is not
 * unique (the user is asked instead).
 */
export async function autoResolve(files: ProjectFiles, need: FileNeed): Promise<ResolvedFile | null> {
  const wanted = segments(need.originalPath);
  let best = 0;
  let hits: string[] = [];
  for (const p of files.list()) {
    const score = sharedTail(wanted, segments(p));
    if (score === 0 || score < best) continue;
    if (score > best) [best, hits] = [score, []];
    hits.push(p);
  }
  if (hits.length !== 1) return null;
  const hit = hits[0];
  return { size: await files.size(hit), read: () => files.read(hit) };
}

export function formatGb(bytes: number): string {
  return (bytes / 1024 ** 3).toFixed(1);
}

/** The column a query named that the data file does not have, from DuckDB's own words. */
const missingColumn = (e: unknown) =>
  /Binder Error:.*?column "([^"]+)".*?not found in FROM clause/i.exec(e instanceof Error ? e.message : String(e))?.[1];

const OOM_PATTERNS = [/out of memory|std::bad_alloc|memory limit/i, /\bOOM\b/]; // OOM is case-sensitive: "room" and "zoom" must not match
export const isOutOfMemory = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  return OOM_PATTERNS.some((re) => re.test(m));
};
export const messageOf = (e: unknown) => {
  const said = e instanceof Error ? e.message : String(e);
  if (!isOutOfMemory(e)) return said;
  console.warn(`Out of memory: ${said}`); // the engine's own words, for whoever looks into it
  return OUT_OF_MEMORY_MESSAGE;
};

/**
 * Loads a project into `engine`: model, report, one DuckDB table per M partition, then calculated tables/columns.
 * File lookup order is autoResolve, then `resolve`. One table failing (skipped file, unsupported M, SQL error)
 * leaves that table empty and is listed in model.unsupported (so its visuals are Unsupported) and in `issues`;
 * the rest still load. If loading fails as a whole it closes `engine` and rethrows.
 */
export async function loadProject(
  files: ProjectFiles,
  project: PbipProject,
  engine: Engine,
  resolve: FileResolver,
  onProgress: (msg: string) => void,
  options: LoadOptions = {},
): Promise<LoadedProject> {
  try {
    return await loadInto(files, project, engine, resolve, onProgress, options);
  } catch (e) {
    await engine.close().catch(() => {});
    throw e;
  }
}

async function loadInto(
  files: ProjectFiles,
  project: PbipProject,
  engine: Engine,
  resolve: FileResolver,
  onProgress: (msg: string) => void,
  options: LoadOptions = {},
): Promise<LoadedProject> {
  onProgress('Reading model');
  const model = await loadModel(files, project.modelDir);
  onProgress('Reading report');
  const report = await loadReport(files, project.reportDir);

  const issues: UnsupportedItem[] = [];
  const plans = new Map<Table, LoadPlan>();
  for (const t of model.tables) {
    if (t.partitions[0]?.kind === 'calculated') continue; // built by materializeCalculated
    plans.set(t, planPartition(t, model.sourceQueryCulture, model.parameters));
  }

  // Locate every needed file once (several tables may share one) and total their sizes before reading any bytes.
  const found = new Map<string, ResolvedFile | null>();
  for (const plan of plans.values()) {
    if (!plan.ok) continue;
    for (const need of plan.needs) {
      if (found.has(need.originalPath)) continue;
      onProgress(`Locating ${baseName(need.originalPath)}`);
      found.set(need.originalPath, (await autoResolve(files, need)) ?? asResolved(await resolve(need, project.name)));
    }
  }
  let total = 0;
  for (const f of found.values()) total += f?.size ?? 0;
  const limit = options.largeBytes ?? LARGE_DATA_BYTES;
  if (total > limit && options.confirmLarge && !(await options.confirmLarge(total))) {
    for (const k of found.keys()) found.set(k, null);
  }

  let tablesWithData = 0;
  let tablesNeedingData = 0;
  const registeredNames = new Map<string, string>(); // originalPath -> name registered in the engine
  for (const [table, plan] of plans) {
    onProgress(`Loading ${table.name}`);
    // A table that cannot be loaded is listed in model.unsupported (and from there in issues), so queries refuse it
    // instead of reading its empty stand-in.
    const fail = async (reason: string) => {
      model.unsupported.push({ where: `table ${table.name}`, reason });
      await engine.exec(emptyTableSql(table));
    };
    if (!plan.ok) {
      await fail(plan.reason);
      continue;
    }
    if (plan.needs.length > 0) tablesNeedingData++;
    const missing = plan.needs.filter((n) => found.get(n.originalPath) == null);
    if (missing.length > 0) {
      await fail(`No data file provided for ${missing.map((n) => baseName(n.originalPath)).join(', ')}`);
      continue;
    }
    try {
      for (const need of plan.needs) {
        if (registeredNames.has(need.originalPath)) continue;
        onProgress(`Reading ${baseName(need.originalPath)}`);
        // Two files can share a name in different folders, so each path gets its own name in the engine.
        const engineName = `${registeredNames.size}_${need.fileName}`;
        const path = await registerEngineFile(engine, engineName, decodeForDuckDb(await found.get(need.originalPath)!.read(), need.encoding));
        registeredNames.set(need.originalPath, path);
      }
      const registered = new Map(plan.needs.map((n) => [n.originalPath, registeredNames.get(n.originalPath)!]));
      try {
        for (const sql of plan.sql(registered)) await engine.exec(sql);
        if (plan.castCheckSql) {
          for (const r of await engine.query(plan.castCheckSql(registered))) {
            const failed = Number(r.failed);
            if (failed > 0) {
              // Listed in model.unsupported (and from there in issues once), so queries refuse the table rather than show blanks.
              model.unsupported.push({
                where: `table ${table.name}`,
                reason: `${failed} value(s) in column ${r.column} could not be converted to ${typeOf(table, String(r.column))}`,
              });
            }
          }
        }
      } finally {
        for (const sql of plan.cleanupSql?.() ?? []) await engine.exec(sql);
      }
      if (plan.needs.length > 0) tablesWithData++;
    } catch (e) {
      const column = missingColumn(e);
      const chosen = plan.needs.map((n) => found.get(n.originalPath)).filter((f) => f?.forget);
      if (column !== undefined) for (const f of chosen) await f!.forget!().catch(() => {});
      try {
        await fail(column === undefined ? messageOf(e)
          : `The data file has no column "${column}", which this report uses.`
            + (chosen.length ? ' It may be the wrong file: open the project again to choose another.' : ''));
      } catch (e2) {
        issues.push({ where: `table ${table.name}`, reason: messageOf(e2) });
      }
    }
  }

  onProgress('Calculating tables and columns');
  await materializeCalculated(engine, model); // its failures are recorded in model.unsupported
  issues.push(...model.unsupported);

  return { project, model, report, engine, issues, pictures: projectPictures(files, project.reportDir), layoutOnly: tablesNeedingData > 0 && tablesWithData === 0 };
}

function typeOf(table: Table, column: string): string {
  return table.columns.find((c) => c.name === column)?.dataType ?? 'its column type';
}

/** An engine with no tables: a layout-only project never queries it. */
const inertEngine: Engine = {
  exec: async () => {},
  query: async () => [],
  registerFile: async () => {},
  close: async () => {},
};

/** A `.pbix` opened by `openPbix`: its report, an empty model and no data. */
export async function loadPbixProject(files: ProjectFiles, name: string): Promise<LoadedProject> {
  const report = await loadReport(files, 'Report');
  const model: Model = { culture: '', sourceQueryCulture: '', valueFilterBehavior: 'automatic', tables: [], relationships: [], unsupported: [], docs: [] };
  return {
    project: { name, pbipPath: `${name}.pbix`, reportDir: 'Report', modelDir: '' },
    model, report, pictures: projectPictures(files, 'Report'), engine: inertEngine, issues: [], layoutOnly: true, layoutOnlyReason: PBIX_LAYOUT_ONLY_MESSAGE,
  };
}
