import type { Page, Report, Visual } from '../report/types';
import { isSlicer } from './roles';
import { pasteVisual } from './clipboard';
import { BuilderError, findVisual, mapVisual, nextNumber, pageOf, removeVisual, sameFieldRef, setHidden } from './report';

// Slicers that share what is picked across pages (Power BI's Sync slicers pane).

const fieldOf = (v: Visual) => (isSlicer(v.type) && v.roles.Values?.length === 1 ? v.roles.Values[0].field : undefined);
const sameField = (a: Visual, b: Visual) => fieldOf(a) !== undefined && fieldOf(b) !== undefined && sameFieldRef(fieldOf(a)!, fieldOf(b)!);
const isHidden = (v: Visual) => (v.raw as { isHidden?: boolean } | null)?.isHidden === true;

function slicerNamed(r: Report, name: string): { page: Page; visual: Visual } {
  const hit = findVisual(r, name);
  if (!hit || !fieldOf(hit.visual)) throw new BuilderError('Choose a slicer that has a field');
  return hit;
}
/** The slicer that takes part on a page: the one asked about on its own page, else one of its group. */
function memberOn(r: Report, name: string, page: Page): Visual | undefined {
  const own = slicerNamed(r, name);
  if (page.name === own.page.name) return own.visual;
  return page.visuals.find((v) => own.visual.syncGroup !== undefined && v.syncGroup === own.visual.syncGroup && sameField(v, own.visual));
}

export interface SyncRow { page: string; displayName: string; own: boolean; synced: boolean; visible: boolean }
export function syncRows(r: Report, name: string): SyncRow[] {
  const own = slicerNamed(r, name);
  return r.pages.map((p) => {
    const m = memberOn(r, name, p);
    return { page: p.name, displayName: p.displayName, own: p.name === own.page.name, synced: m?.syncGroup !== undefined, visible: m !== undefined && !isHidden(m) };
  });
}

const withGroup = (r: Report, name: string, group: string | undefined) => mapVisual(r, name, ({ syncGroup: _, ...v }) => (group === undefined ? v : { ...v, syncGroup: group }));

/**
 * Makes a page follow the slicer, or stop. A page without a slicer on the field gets a hidden copy, which filters it all
 * the same; it is taken away again when the page stops following, so that nothing unseen goes on filtering.
 */
export function setSynced(r: Report, name: string, page: string, on: boolean): Report {
  const own = slicerNamed(r, name);
  const target = pageOf(r, page);
  const member = memberOn(r, name, target);
  if (on) {
    const group = own.visual.syncGroup ?? `sync${nextNumber(r.pages.flatMap((p) => p.visuals.map((v) => v.syncGroup ?? '')), /^sync(\d+)$/)}`;
    const joined = withGroup(r, name, group);
    if (member) return joined;
    const there = target.visuals.find((v) => v.syncGroup === undefined && sameField(v, own.visual));
    if (there) return withGroup(joined, there.name, group);
    const out = pasteVisual(joined, page, { ...own.visual, syncGroup: group });
    return setHidden(out.report, out.visual, true);
  }
  if (!member?.syncGroup) return r;
  const group = member.syncGroup;
  let out = page !== own.page.name && isHidden(member) ? removeVisual(r, member.name) : withGroup(r, member.name, undefined);
  const left = out.pages.flatMap((p) => p.visuals).filter((v) => v.syncGroup === group && sameField(v, own.visual));
  if (left.length === 1) out = isHidden(left[0]) && left[0].name !== name ? removeVisual(out, left[0].name) : withGroup(out, left[0].name, undefined);
  return out;
}

/** Shows or hides the page's own copy of a synced slicer. */
export function setSyncVisible(r: Report, name: string, page: string, on: boolean): Report {
  const member = memberOn(r, name, pageOf(r, page));
  if (!member) throw new BuilderError('Sync this page first');
  return setHidden(r, member.name, !on);
}
