import { expect, test } from 'vitest';
import { addBookmark, deleteBookmark, isBookmark, picksOf, renameBookmark, showAsBookmarked } from '../../src/builder/bookmarks';
import { duplicatePage } from '../../src/builder/clipboard';
import { actionOf, addElement } from '../../src/builder/elements';
import { arrangeMobile, mobilePage, placeMobile } from '../../src/builder/mobile';
import { addField, addPage, addVisual, deletePage, newBuiltReport, removeVisual, setHidden } from '../../src/builder/report';
import { setSynced, setSyncVisible, syncRows } from '../../src/builder/sync';
import type { Model } from '../../src/model/types';
import type { Report } from '../../src/report/types';
import { emptyInteractionState, reduceInteraction } from '../../src/ui/interaction';

const model = {
  culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic', relationships: [], unsupported: [], docs: [],
  tables: [{ name: 'T', measures: [], partitions: [], columns: ['City', 'Kind'].map((name) => ({ table: 'T', name, dataType: 'string', summarizeBy: 'none', isHidden: false })) }],
} as Model;
const col = (name: string) => ({ kind: 'column' as const, table: 'T', name });
function start(): { r: Report; slicer: string; page: string; second: string } {
  let r = newBuiltReport();
  const page = r.pages[0].name;
  const s = addVisual(r, page, 'slicer');
  r = addField(s.report, s.visual, 'Values', col('City'), model);
  const p = addPage(r);
  return { r: p.report, slicer: s.visual, page, second: p.page };
}
const on = (r: Report, page: string) => r.pages.find((p) => p.name === page)!;
const isHidden = (r: Report, page: string, v: string) => (on(r, page).visuals.find((x) => x.name === v)!.raw as { isHidden?: boolean } | null)?.isHidden === true;

test('aBookmarkBringsBackPicksAndWhatShows', () => {
  const { r: r0, slicer, page } = start();
  let s = reduceInteraction(emptyInteractionState(r0), { type: 'slicer', visual: slicer, values: ['Pune'] });
  const { report, bookmark } = addBookmark(r0, page, s);
  expect(isBookmark(report.bookmarks![0])).toBe(true);
  s = reduceInteraction(s, { type: 'slicer', visual: slicer, values: ['Delhi'] });
  const now = setHidden(report, slicer, true);
  const b = now.bookmarks!.find((x) => x.name === bookmark)!;
  expect(isHidden(showAsBookmarked(now, b), page, slicer)).toBe(false);
  s = reduceInteraction(s, { type: 'restore', ...picksOf(now, b) });
  expect(s.slicers.get(slicer)).toEqual(['Pune']);
});

test('aBookmarkNeverFiltersAnotherField', () => {
  const { r, slicer, page } = start();
  const s = reduceInteraction(emptyInteractionState(r), { type: 'slicer', visual: slicer, values: ['Pune'] });
  const { report } = addBookmark(r, page, s);
  const other = { ...report, pages: report.pages.map((p) => ({ ...p, visuals: p.visuals.map((v) => (v.name === slicer ? { ...v, roles: { Values: [{ ...v.roles.Values[0], field: col('Kind') }] } } : v)) })) };
  expect(picksOf(other, other.bookmarks![0]).slicers).toEqual([]);
  // A visual made later may get a deleted one's name: the bookmark has forgotten it.
  expect(removeVisual(report, slicer).bookmarks![0].state.slicers).toEqual([]);
});

test('namesAndButtonsOfBookmarks', () => {
  const { r, page, second } = start();
  const s = emptyInteractionState(r);
  const a = addBookmark(r, page, s);
  const b = addBookmark(a.report, page, s);
  expect(b.report.bookmarks!.map((x) => x.displayName)).toEqual(['Bookmark 1', 'Bookmark 2']);
  expect(() => renameBookmark(b.report, b.bookmark, 'bookmark 1')).toThrow(/already/);
  const e = addElement(b.report, page, { type: 'actionButton', action: { type: 'bookmark', bookmark: a.bookmark } });
  const gone = deleteBookmark(e.report, a.bookmark);
  expect(actionOf(on(gone, page).visuals.find((v) => v.name === e.visual)!)).toEqual({ type: 'bookmark', bookmark: '' });
  const go = addElement(r, page, { type: 'actionButton', action: { type: 'page', page: second } });
  expect(actionOf(on(deletePage(go.report, second), page).visuals.find((v) => v.name === go.visual)!)).toMatchObject({ page: '' });
});

test('aSyncedPageGetsAHiddenSlicerThatFollows', () => {
  const { r, slicer, page, second } = start();
  let s = reduceInteraction(emptyInteractionState(r), { type: 'slicer', visual: slicer, values: ['Pune'] });
  const synced = setSynced(r, slicer, second, true);
  expect(syncRows(synced, slicer)).toMatchObject([{ page, own: true, synced: true, visible: true }, { page: second, synced: true, visible: false }]);
  const copy = on(synced, second).visuals[0].name;
  s = reduceInteraction(s, { type: 'sync', report: synced });
  expect(s.slicers.get(copy)).toEqual(['Pune']);
  s = reduceInteraction(s, { type: 'slicer', visual: copy, values: ['Delhi'] });
  expect(s.slicers.get(slicer)).toEqual(['Delhi']);
  expect(syncRows(setSyncVisible(synced, slicer, second, true), slicer)[1].visible).toBe(true);
  // Stopping takes the hidden copy away, and leaves no group of one.
  const off = setSynced(synced, slicer, second, false);
  expect(on(off, second).visuals).toEqual([]);
  expect(on(off, page).visuals[0].syncGroup).toBeUndefined();
});

test('picksWaitForTheApplyButton', () => {
  const { r, slicer } = start();
  const s0 = emptyInteractionState(r);
  const s1 = reduceInteraction(s0, { type: 'draft', of: { type: 'slicer', visual: slicer, values: ['Pune'] } });
  expect(s1.slicers.get(slicer) ?? []).toEqual([]);
  const s2 = reduceInteraction(s1, { type: 'applyDraft' });
  expect(s2.slicers.get(slicer)).toEqual(['Pune']);
  expect(s2.draft).toBeUndefined();
  expect(reduceInteraction(s1, { type: 'page', name: 'x' }).draft).toBeUndefined();
});

test('thePhoneLayoutKeepsEveryVisualAndNoneOverlap', () => {
  const { r: r0, page, slicer } = start();
  let r = r0;
  for (const t of ['card', 'card', 'card', 'clusteredColumnChart'] as const) r = addVisual(r, page, t).report;
  const m = arrangeMobile(r, page);
  const rects = Object.values(on(m, page).mobile!);
  expect(rects.length).toBe(5);
  for (const [i, a] of rects.entries()) {
    expect(a.x >= 0 && a.x + a.width <= 360).toBe(true);
    for (const b of rects.slice(i + 1)) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
  }
  const one = placeMobile(r, page, on(r, page).visuals[1].name);
  const shown = mobilePage(on(one, page), false);
  expect(shown.visuals.length).toBe(5); // the slicer left out still filters
  expect((shown.visuals.find((v) => v.name === slicer)!.raw as { isHidden: boolean }).isHidden).toBe(true);
  expect(on(removeVisual(one, on(r, page).visuals[1].name), page).mobile ?? {}).toEqual({});
  const copy = duplicatePage(one, page);
  const names = on(copy.report, copy.page).visuals.map((v) => v.name);
  expect(Object.keys(on(copy.report, copy.page).mobile!).every((n) => names.includes(n))).toBe(true);
});
