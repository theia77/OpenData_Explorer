import { joinPath, type ProjectFiles } from './files';
import type { Report, Visual } from '../report/types';

/**
 * Saving layout edits of a Power BI project (PBIR). Only positions and deletions are written; every other byte of the
 * project stays as Power BI left it.
 */

/** Path → text (byte order mark kept) of every file under the report's pages. */
export type Snapshot = Map<string, string>;
/** One file to change: `before` is what the disk should hold now (null: nothing), `after` what it will (null: removed). */
export interface FileChange { path: string; before: string | null; after: string | null }

export interface Rect { x: number; y: number; width: number; height: number }
const SIDES = ['x', 'y', 'width', 'height'] as const;
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
const pagesDir = (reportDir: string) => `${joinPath(reportDir, 'definition')}/pages/`;

export async function snapshotPages(files: ProjectFiles, reportDir: string): Promise<Snapshot> {
  const out: Snapshot = new Map();
  for (const path of files.list().filter((p) => p.startsWith(pagesDir(reportDir)))) out.set(path, decoder.decode(await files.read(path)));
  return out;
}

/** Visual names that appear more than once: edits find visuals by name, so such a report is not edited. */
export function duplicateNames(r: Report): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const v of r.pages.flatMap((p) => p.visuals)) (seen.has(v.name) ? twice : seen).add(v.name);
  return [...twice];
}

/** Grouped visuals are positioned relative to their group, which is not handled: they can't be moved or deleted. */
export const isGrouped = (v: Visual) => v.type === 'visualGroup' || v.parentGroupName !== undefined;

/**
 * The report with one visual at a new place (no builder minimums). The canvas works in whole pixels, so a side that
 * only comes back rounded was not changed and keeps its exact value.
 */
export function moveLayout(r: Report, visual: string, rect: Rect): Report {
  return {
    ...r,
    pages: r.pages.map((p) => (p.visuals.some((v) => v.name === visual)
      ? { ...p, visuals: p.visuals.map((v) => (v.name === visual ? { ...v, ...changedSides(v, rect) } : v)) }
      : p)),
  };
}

const changedSides = (v: Rect, rect: Rect): Partial<Rect> =>
  Object.fromEntries(SIDES.filter((k) => rect[k] !== Math.round(v[k])).map((k) => [k, rect[k]]));

const parse = (text: string) => JSON.parse(text.replace(/^﻿/, ''));

/** `value` as JSON in the style of `like`: its byte order mark, line ends and final newline. */
function write(value: unknown, like: string): string {
  const eol = like.includes('\r\n') ? '\r\n' : '\n';
  const body = JSON.stringify(value, null, 2).replace(/\n/g, eol);
  return (like.startsWith('﻿') ? '﻿' : '') + body + (like.endsWith('\n') ? eol : '');
}

/** The name a visual has in its file (`name` can differ: see nameApart in src/report/powerBiLook.ts). */
const fileName = (v: Visual) => (v.raw as { name?: string } | null)?.name ?? v.name;

/** What the files should hold for `now`, compared with what `disk` holds. `opened` is the report as first read. */
export function diskChanges(original: Snapshot, disk: Snapshot, reportDir: string, opened: Report, now: Report): FileChange[] {
  const root = pagesDir(reportDir);
  const desired = new Map<string, string | null>(original);
  const pageFolders = new Map<string, string>(); // folder → page name
  for (const [path, text] of original) {
    const m = /^([^/]+)\/page\.json$/.exec(path.slice(root.length));
    if (m) pageFolders.set(m[1], parse(text).name ?? m[1]);
  }
  const removed = new Map<string, Set<string>>(); // page folder → names of deleted visuals
  for (const [path, text] of original) {
    const m = /^([^/]+)\/visuals\/([^/]+)\/visual\.json$/.exec(path.slice(root.length));
    if (!m) continue;
    const [, pageFolder, visualFolder] = m;
    const json = parse(text);
    const find = (r: Report) => r.pages.find((p) => p.name === pageFolders.get(pageFolder))?.visuals.find((v) => fileName(v) === json.name);
    const was = find(opened);
    if (!was) continue;
    const is = find(now);
    if (!is) {
      const folder = `${root}${pageFolder}/visuals/${visualFolder}/`;
      for (const p of original.keys()) if (p.startsWith(folder)) desired.set(p, null);
      removed.set(pageFolder, (removed.get(pageFolder) ?? new Set()).add(json.name));
      continue;
    }
    const moved = SIDES.filter((k) => is[k] !== was[k]);
    if (moved.length === 0) continue;
    for (const k of moved) json.position[k] = is[k];
    desired.set(path, write(json, text));
  }
  for (const [pageFolder, names] of removed) {
    const path = `${root}${pageFolder}/page.json`;
    const text = original.get(path);
    if (text === undefined) continue;
    const json = parse(text);
    const list: { source: string; target: string }[] = json.visualInteractions ?? [];
    const kept = list.filter((i) => !names.has(i.source) && !names.has(i.target));
    if (kept.length === list.length) continue;
    if (kept.length > 0) json.visualInteractions = kept;
    else delete json.visualInteractions;
    desired.set(path, write(json, text));
  }
  const changes: FileChange[] = [];
  for (const [path, after] of desired) {
    const before = disk.get(path) ?? null;
    if (before !== after) changes.push({ path, before, after });
  }
  return changes;
}
