import type { FilterDef, Page, Report, Visual } from '../report/types';
import { allFilters, BuilderError, clampRect, findVisual, mapVisual, nextNumber, pageOf } from './report';

// Copying visuals, their look and whole pages. A copy gets filters of its own names: conditions picked for one filter
// are kept by its name, and must not change the other.

function freshFilters(r: Report): { rename: (fs: FilterDef[]) => FilterDef[]; last: () => number } {
  let n = Math.max(nextNumber(allFilters(r).map((f) => f.name), /^f(\d+)$/) - 1, r.lastFilterNumber ?? 0);
  return { rename: (fs) => fs.map((f) => ({ ...f, name: `f${++n}` })), last: () => n };
}

const nextVisual = (r: Report) => nextNumber(r.pages.flatMap((p) => p.visuals.map((v) => v.name)), /^v(\d+)$/);

/** Puts a copy of a visual (perhaps cut, or from another page) on top of the page, clear of one already in its place. */
export function pasteVisual(r: Report, page: string, visual: Visual): { report: Report; visual: string } {
  const p = pageOf(r, page);
  let { x, y } = visual;
  while (p.visuals.some((v) => v.x === x && v.y === y) && x + visual.width + 20 <= p.width && y + visual.height + 20 <= p.height) { x += 20; y += 20; }
  const name = `v${nextVisual(r)}`;
  const fresh = freshFilters(r);
  const { parentGroupName: _group, ...whole } = structuredClone(visual);
  const copy: Visual = {
    ...whole, name, z: p.visuals.reduce((z, v) => Math.max(z, v.z), 0) + 1, filters: fresh.rename(whole.filters),
    ...clampRect(p, { x, y, width: visual.width, height: visual.height }),
  };
  return { report: { ...r, lastFilterNumber: fresh.last(), pages: r.pages.map((q) => (q === p ? { ...q, visuals: [...q.visuals, copy] } : q)) }, visual: name };
}

/** Content, not looks: an element's words or picture, a text box's words and a slicer's search, and what a visual says about its own fields. */
const CONTENT = new Set(['general', 'data']);
type Entry = { selector?: unknown };
const forAll = (list: unknown) => (Array.isArray(list) ? (list as Entry[]).filter((e) => !e.selector) : []);
const forSome = (list: unknown) => (Array.isArray(list) ? (list as Entry[]).filter((e) => e.selector) : []);

/**
 * Format painter: gives `to` the look of `from`. Its title's words, its fields and colours set for single values or by
 * rules stay its own; the inside of a visual (labels, legend, axes) is copied only between visuals of the same type.
 */
export function paintFormat(r: Report, from: Visual, to: string): Report {
  const target = findVisual(r, to)?.visual;
  if (!target) throw new BuilderError('Choose a visual to paint');
  const merge = (a: Record<string, unknown>, b: Record<string, unknown>, keep: (k: string) => boolean) => {
    const out: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const list = keep(k) ? b[k] : [...forAll(a[k]), ...forSome(b[k])];
      if (Array.isArray(list) ? list.length > 0 : list !== undefined) out[k] = structuredClone(list);
    }
    return out;
  };
  const vcObjects = merge(from.vcObjects, target.vcObjects, (k) => k === 'visualLink'); // what a click does is no look
  const propsOf = (o: Record<string, unknown>) => (forAll(o.title)[0] as { properties?: Record<string, unknown> } | undefined)?.properties;
  const { text: _, ...look } = propsOf(from.vcObjects) ?? {};
  const words = propsOf(target.vcObjects)?.text;
  if (Object.keys(look).length || words !== undefined) vcObjects.title = [{ properties: { ...look, ...(words === undefined ? {} : { text: words }) } }];
  return mapVisual(r, to, (v) => ({ ...v, vcObjects, objects: from.type === v.type ? merge(from.objects, v.objects, (k) => CONTENT.has(k)) : v.objects }));
}

/** A copy of a page, right after it, with visuals and filters of its own. */
export function duplicatePage(r: Report, page: string): { report: Report; page: string } {
  const p = pageOf(r, page);
  const fresh = freshFilters(r);
  let n = nextVisual(r);
  const names = new Map(p.visuals.map((v) => [v.name, `v${n++}`]));
  const taken = new Set(r.pages.map((x) => x.displayName.toLowerCase()));
  let displayName = `${p.displayName} copy`;
  for (let i = 2; taken.has(displayName.toLowerCase()); i++) displayName = `${p.displayName} copy ${i}`;
  const copy: Page = {
    ...structuredClone(p), displayName, name: `page${nextNumber(r.pages.map((x) => x.name), /^page(\d+)$/)}`,
    filters: fresh.rename(p.filters),
    visuals: p.visuals.map((v) => ({
      ...structuredClone(v), name: names.get(v.name)!, filters: fresh.rename(v.filters),
      ...(v.parentGroupName ? { parentGroupName: names.get(v.parentGroupName) ?? v.parentGroupName } : {}),
    })),
    ...(p.mobile ? { mobile: Object.fromEntries(Object.entries(p.mobile).map(([n, at]) => [names.get(n) ?? n, at])) } : {}),
    ...(p.visualInteractions ? {
      visualInteractions: p.visualInteractions.map((i) => ({ ...i, source: names.get(i.source) ?? i.source, target: names.get(i.target) ?? i.target })),
    } : {}),
  };
  const at = r.pages.indexOf(p) + 1;
  return { report: { ...r, lastFilterNumber: fresh.last(), pages: [...r.pages.slice(0, at), copy, ...r.pages.slice(at)] }, page: copy.name };
}
