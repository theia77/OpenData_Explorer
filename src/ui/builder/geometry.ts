import type { Rect } from '../../builder/report';

/** A resize handle: the edge or corner it drags. */
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export const MIN_SIZE = { width: 40, height: 20 };
/** The spacing of the gridlines and of "snap to grid", in page pixels. */
export const GRID = 10;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** One axis of a resize: the dragged edge moves, the opposite edge stays, within [0, size] and the minimum length. */
function edge(pos: number, len: number, d: number, side: 'start' | 'end' | 'none', size: number, min: number): [number, number] {
  if (side === 'end') return [pos, clamp(len + d, Math.min(min, size - pos), size - pos)];
  if (side === 'start') {
    const end = pos + len;
    const start = clamp(pos + d, 0, Math.max(0, end - min));
    return [start, end - start];
  }
  return [pos, len];
}

const toGrid = (v: number, grid: number) => Math.round(v / grid) * grid;

/**
 * The rectangle after dragging by (dx, dy) page pixels: `move` keeps the size and stays on the page; a handle moves
 * its edges only, keeping the minimum size and the page. Whole pixels; with a `grid`, what was dragged lands on it.
 */
export function dragRect(
  start: Rect, mode: Handle | 'move', dx: number, dy: number, page: { width: number; height: number }, grid = 1,
): Rect {
  const r = { x: Math.round(start.x), y: Math.round(start.y), width: Math.round(start.width), height: Math.round(start.height) };
  const ix = Math.round(dx);
  const iy = Math.round(dy);
  if (mode === 'move') {
    return {
      ...r,
      x: clamp(toGrid(r.x + ix, grid), 0, Math.max(0, page.width - r.width)),
      y: clamp(toGrid(r.y + iy, grid), 0, Math.max(0, page.height - r.height)),
    };
  }
  const h = mode.includes('w') ? 'start' : mode.includes('e') ? 'end' : 'none';
  const v = mode.includes('n') ? 'start' : mode.includes('s') ? 'end' : 'none';
  /** How far the dragged edge moves so that it ends on the grid. */
  const snapped = (pos: number, len: number, d: number, side: 'start' | 'end' | 'none') => {
    const from = side === 'end' ? pos + len : pos;
    return side === 'none' ? d : toGrid(from + d, grid) - from;
  };
  const [x, width] = edge(r.x, r.width, snapped(r.x, r.width, ix, h), h, page.width, MIN_SIZE.width);
  const [y, height] = edge(r.y, r.height, snapped(r.y, r.height, iy, v), v, page.height, MIN_SIZE.height);
  return { x, y, width, height };
}

const STEPS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** The rectangle moved `step` pixels by an arrow key (kept on the page); undefined for other keys. */
export function nudgeRect(r: Rect, key: string, step: number, page: { width: number; height: number }): Rect | undefined {
  const d = STEPS[key];
  if (!d) return undefined;
  return dragRect(r, 'move', d[0] * step, d[1] * step, page);
}
