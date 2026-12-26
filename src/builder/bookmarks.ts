import type { Drill } from '../query/drill';
import { drillFields } from '../query/drill';
import { slicerKey } from '../query/slicer';
import type { InteractionState } from '../query/visualQuery';
import type { Bookmark, Condition, FieldRef, Literal, Report } from '../report/types';
import { isSlicer } from './roles';
import { allFilters, BuilderError, forgetTarget, nextNumber, sameFieldRef, setHidden } from './report';

// Bookmarks: a page as it was looked at (what is picked and filtered, which visuals show), to come back to.

const hidden = (v: { raw: unknown }) => (v.raw as { isHidden?: boolean } | null)?.isHidden === true;
const slicersOf = (r: Report) => r.pages.flatMap((p) => p.visuals).flatMap((v) => {
  const ps = v.roles.Values ?? [];
  return isSlicer(v.type) && ps.length === 1 && !ps[0].unsupported ? [{ visual: v.name, field: ps[0].field }] : [];
});

/** How the report looks now. Each choice is kept with the field it was made on, so it never lands on another. */
function capture(r: Report, page: string, s: InteractionState): Bookmark['state'] {
  return {
    page,
    visuals: r.pages.find((p) => p.name === page)!.visuals.map((v) => ({ name: v.name, hidden: hidden(v) })),
    slicers: slicersOf(r).map((x) => ({ ...x, values: s.slicers.get(x.visual) ?? [], range: s.filterOverrides.get(slicerKey(x.visual)) ?? null })),
    filters: allFilters(r).filter((f) => !f.unsupported).map((f) => ({ name: f.name, field: f.field, condition: s.filterOverrides.has(f.name) ? s.filterOverrides.get(f.name)! : f.condition })),
    drills: r.pages.flatMap((p) => p.visuals).filter((v) => drillFields(v).length > 0)
      .map((v) => ({ visual: v.name, fields: drillFields(v).map((p) => p.field), to: s.drill?.get(v.name) ?? null })),
  };
}

const list = (r: Report) => r.bookmarks ?? [];
export const findBookmark = (r: Report, name: string) => list(r).find((b) => b.name === name);
const mapOne = (r: Report, name: string, fn: (b: Bookmark) => Bookmark): Report => {
  if (!findBookmark(r, name)) throw new BuilderError('This bookmark was deleted');
  return { ...r, bookmarks: list(r).map((b) => (b.name === name ? fn(b) : b)) };
};

export function addBookmark(r: Report, page: string, s: InteractionState): { report: Report; bookmark: string } {
  const name = `b${nextNumber(list(r).map((b) => b.name), /^b(\d+)$/)}`;
  let n = list(r).length + 1;
  while (list(r).some((b) => b.displayName.toLowerCase() === `bookmark ${n}`)) n++;
  const b: Bookmark = { name, displayName: `Bookmark ${n}`, data: true, display: true, currentPage: true, state: capture(r, page, s) };
  return { report: { ...r, bookmarks: [...list(r), b] }, bookmark: name };
}

/** Keeps the page as it looks now under the same bookmark. */
export const updateBookmark = (r: Report, name: string, page: string, s: InteractionState): Report => mapOne(r, name, (b) => ({ ...b, state: capture(r, page, s) }));

export function renameBookmark(r: Report, name: string, displayName: string): Report {
  const to = displayName.trim();
  if (to === '') throw new BuilderError("A bookmark's name can't be blank");
  if (list(r).some((b) => b.name !== name && b.displayName.toLowerCase() === to.toLowerCase())) throw new BuilderError(`There is already a bookmark named ${to}`);
  return mapOne(r, name, (b) => ({ ...b, displayName: to }));
}

/** What a bookmark brings back: the picks and filters, which visuals show, the page. */
export function setBookmarkOption(r: Report, name: string, option: 'data' | 'display' | 'currentPage', on: boolean): Report {
  return mapOne(r, name, (b) => ({ ...b, [option]: on }));
}

export function moveBookmark(r: Report, name: string, by: -1 | 1): Report {
  const all = [...list(r)];
  const i = all.findIndex((b) => b.name === name);
  if (i < 0 || !all[i + by]) return r;
  [all[i], all[i + by]] = [all[i + by], all[i]];
  return { ...r, bookmarks: all };
}

export const deleteBookmark = (r: Report, name: string): Report => forgetTarget({ ...r, bookmarks: list(r).filter((b) => b.name !== name) }, 'bookmark', name);

/** The report with the visuals of the bookmark's page shown and hidden as they were; the same report if they are. */
export function showAsBookmarked(r: Report, b: Bookmark): Report {
  const there = new Set(r.pages.find((p) => p.name === b.state.page)?.visuals.map((v) => v.name));
  return b.state.visuals.filter((v) => there.has(v.name)).reduce((x, v) => setHidden(x, v.name, v.hidden), r);
}

/** What to put back in the interaction state; `undefined` lets a filter's own condition apply. */
export interface Restore { slicers: [string, Literal[]][]; filters: [string, Condition | null | undefined][]; drill: [string, Drill | null][] }

/** The choices of a bookmark whose slicer, filter or chart is still there, on the same fields. Others stay as they are. */
export function picksOf(r: Report, b: Bookmark): Restore {
  const same = (a: FieldRef[], c: FieldRef[]) => a.length === c.length && a.every((f, i) => sameFieldRef(f, c[i]));
  const slicers = new Map(slicersOf(r).map((x) => [x.visual, x.field]));
  const now = b.state.slicers.filter((x) => slicers.has(x.visual) && same([slicers.get(x.visual)!], [x.field]));
  const filters = new Map(allFilters(r).map((f) => [f.name, f]));
  const charts = new Map(r.pages.flatMap((p) => p.visuals).map((v) => [v.name, drillFields(v).map((p) => p.field)]));
  return {
    slicers: now.map((x) => [x.visual, x.values]),
    filters: [
      ...now.map((x): [string, Condition | null] => [slicerKey(x.visual), x.range]),
      ...b.state.filters.flatMap((x): [string, Condition | null | undefined][] => {
        const f = filters.get(x.name);
        if (!f || !same([f.field], [x.field])) return [];
        return [[x.name, JSON.stringify(f.condition) === JSON.stringify(x.condition) ? undefined : x.condition]];
      }),
    ],
    drill: b.state.drills.filter((x) => same(charts.get(x.visual) ?? [], x.fields)).map((x) => [x.visual, x.to]),
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Whether a saved file's bookmark has every part this app reads. */
export function isBookmark(b: unknown): boolean {
  if (!isObject(b) || typeof b.name !== 'string' || typeof b.displayName !== 'string' || !isObject(b.state)) return false;
  const s = b.state;
  const all = (v: unknown, test: (x: Record<string, unknown>) => boolean) => Array.isArray(v) && v.every((x) => isObject(x) && test(x));
  return [b.data, b.display, b.currentPage].every((x) => typeof x === 'boolean') && typeof s.page === 'string'
    && all(s.visuals, (x) => typeof x.name === 'string' && typeof x.hidden === 'boolean')
    && all(s.slicers, (x) => typeof x.visual === 'string' && isObject(x.field) && Array.isArray(x.values))
    && all(s.filters, (x) => typeof x.name === 'string' && isObject(x.field))
    && all(s.drills, (x) => typeof x.visual === 'string' && Array.isArray(x.fields) && x.fields.every(isObject));
}
