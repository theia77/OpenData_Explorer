import type { Page, Report, Visual } from '../report/types';
import { BuilderError, clampRect, pageOf, type Rect } from './report';

// A page's own layout for a phone held upright: which visuals are on it and where. Everything else (fields, look,
// filters) is the visual's own, on both.

export const MOBILE_WIDTH = 360;
const MIN_HEIGHT = 640;
const GAP = 8;

export const hasMobile = (p: Page | undefined) => p !== undefined && Object.keys(p.mobile ?? {}).length > 0;
const hidden = (v: Visual) => (v.raw as { isHidden?: boolean } | null)?.isHidden === true;
const bottomOf = (m: Record<string, Rect>) => Object.values(m).reduce((b, r) => Math.max(b, r.y + r.height), 0);

/**
 * The page as a phone shows it. A visual left out is hidden, not gone: a slicer among them still filters, so the
 * numbers are those of the whole page. `editing` leaves room below to put more.
 */
export function mobilePage(p: Page, editing: boolean): Page {
  const m = p.mobile ?? {};
  const bottom = bottomOf(m);
  return {
    ...p, width: MOBILE_WIDTH, height: editing ? Math.max(MIN_HEIGHT, bottom + 240) : bottom + GAP,
    visuals: p.visuals.map((v) => (m[v.name] ? { ...v, ...m[v.name] } : { ...v, raw: { ...(v.raw as object), isHidden: true } })),
  };
}

/** The size a visual starts with on a phone: small ones two in a row, others as wide as the screen. */
function sizeOf(v: Visual): { width: number; height: number } {
  const full = MOBILE_WIDTH - 2 * GAP;
  const half = (full - GAP) / 2;
  const scaled = Math.round(full * (v.height / v.width));
  switch (v.type) {
    case 'card': case 'kpi': case 'gauge': return { width: half, height: 104 };
    case 'actionButton': return { width: half, height: 44 };
    case 'multiRowCard': case 'aiNarratives': return { width: full, height: Math.min(260, Math.max(120, v.height)) };
    case 'cardVisual': return { width: full, height: 120 };
    case 'slicer': case 'advancedSlicerVisual': case 'listSlicer': case 'textSlicer': return { width: full, height: Math.min(200, Math.max(72, v.height)) };
    case 'textbox': return { width: full, height: Math.min(200, Math.max(48, v.height)) };
    case 'shape': case 'image': return { width: full, height: Math.min(240, Math.max(20, scaled)) };
    default: return { width: full, height: 260 };
  }
}

function change(r: Report, page: string, fn: (p: Page) => Record<string, Rect>): Report {
  const p = pageOf(r, page);
  const mobile = fn(p);
  const { mobile: _, ...rest } = p;
  return { ...r, pages: r.pages.map((x) => (x === p ? { ...rest, ...(Object.keys(mobile).length ? { mobile } : {}) } : x)) };
}

/** Puts a visual on the phone layout, below what is there, or moves the one that is. */
export function placeMobile(r: Report, page: string, visual: string, rect?: Rect): Report {
  return change(r, page, (p) => {
    const v = p.visuals.find((x) => x.name === visual);
    if (!v) throw new BuilderError('This visual was deleted');
    const now = p.mobile ?? {};
    const bottom = bottomOf(now);
    const at = rect ?? { x: GAP, y: bottom + GAP, ...sizeOf(v) };
    return { ...now, [visual]: clampRect({ ...p, width: MOBILE_WIDTH, height: Math.max(MIN_HEIGHT, bottom + 240, at.y + at.height) }, at) };
  });
}

export const removeMobile = (r: Report, page: string, visual: string): Report => change(r, page, (p) => {
  const { [visual]: _, ...rest } = p.mobile ?? {};
  return rest;
});

/** Lays out the page's visuals for a phone in reading order. Shapes are left out: they decorate the wide page. */
export function arrangeMobile(r: Report, page: string): Report {
  return change(r, page, (p) => {
    const out: Record<string, Rect> = {};
    const order = p.visuals.filter((v) => v.type !== 'shape' && v.type !== 'visualGroup' && !hidden(v))
      // Rows of the wide page: tops within 40 pixels read from left to right.
      .sort((a, b) => (Math.abs(a.y - b.y) > 40 ? a.y - b.y : a.x - b.x));
    if (order.length === 0) throw new BuilderError('This page has no visuals to arrange');
    let y = GAP;
    let left: number | undefined; // the height of a half-width visual waiting for one beside it
    for (const v of order) {
      const size = sizeOf(v);
      const half = size.width < MOBILE_WIDTH / 2;
      if (half && left !== undefined) {
        out[v.name] = { x: MOBILE_WIDTH - GAP - size.width, y, ...size };
        y += Math.max(left, size.height) + GAP;
        left = undefined;
        continue;
      }
      if (left !== undefined) { y += left + GAP; left = undefined; }
      out[v.name] = { x: GAP, y, ...size };
      if (half) left = size.height;
      else y += size.height + GAP;
    }
    return out;
  });
}
