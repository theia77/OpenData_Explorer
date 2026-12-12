import { expect, test } from 'vitest';
import { dragRect, GRID, nudgeRect } from '../../src/ui/builder/geometry';

const page = { width: 1280, height: 720 };
const r = { x: 100, y: 100, width: 200, height: 100 };

test('moveKeepsSizeAndStaysOnThePage', () => {
  expect(dragRect(r, 'move', 30.4, -20.6, page)).toEqual({ x: 130, y: 79, width: 200, height: 100 });
  expect(dragRect(r, 'move', -500, -500, page)).toEqual({ x: 0, y: 0, width: 200, height: 100 });
  expect(dragRect(r, 'move', 5000, 5000, page)).toEqual({ x: 1080, y: 620, width: 200, height: 100 });
});

test('resizeFromEachEdgeAndCorner', () => {
  expect(dragRect(r, 'e', 50, 999, page)).toEqual({ x: 100, y: 100, width: 250, height: 100 });
  expect(dragRect(r, 's', 999, 40, page)).toEqual({ x: 100, y: 100, width: 200, height: 140 });
  expect(dragRect(r, 'w', 50, 0, page)).toEqual({ x: 150, y: 100, width: 150, height: 100 });
  expect(dragRect(r, 'n', 0, -60, page)).toEqual({ x: 100, y: 40, width: 200, height: 160 });
  expect(dragRect(r, 'se', 10, 10, page)).toEqual({ x: 100, y: 100, width: 210, height: 110 });
  expect(dragRect(r, 'nw', -10, -10, page)).toEqual({ x: 90, y: 90, width: 210, height: 110 });
});

test('resizeKeepsTheMinimumSizeAndThePage', () => {
  // Dragging the right edge far left stops at the minimum width; the left edge stays put.
  expect(dragRect(r, 'e', -500, 0, page)).toEqual({ x: 100, y: 100, width: 40, height: 100 });
  // Dragging the left edge past the right edge stops at the minimum width; the right edge stays put.
  expect(dragRect(r, 'w', 500, 0, page)).toEqual({ x: 260, y: 100, width: 40, height: 100 });
  expect(dragRect(r, 'n', 0, 500, page)).toEqual({ x: 100, y: 180, width: 200, height: 20 });
  // Past the page edges.
  expect(dragRect(r, 'w', -500, 0, page)).toEqual({ x: 0, y: 100, width: 300, height: 100 });
  expect(dragRect(r, 'se', 5000, 5000, page)).toEqual({ x: 100, y: 100, width: 1180, height: 620 });
});

test('nudge', () => {
  expect(nudgeRect(r, 'ArrowLeft', 1, page)).toEqual({ ...r, x: 99 });
  expect(nudgeRect(r, 'ArrowDown', 10, page)).toEqual({ ...r, y: 110 });
  expect(nudgeRect({ ...r, x: 0 }, 'ArrowLeft', 10, page)).toEqual({ ...r, x: 0 });
  expect(nudgeRect(r, 'Enter', 1, page)).toBeUndefined();
});

test('snapPutsMovesAndDraggedEdgesOnTheGrid', () => {
  expect(dragRect(r, 'move', 33, 4, page, GRID)).toEqual({ x: 130, y: 100, width: 200, height: 100 });
  expect(dragRect(r, 'se', 33, 27, page, GRID)).toEqual({ x: 100, y: 100, width: 230, height: 130 });
  expect(dragRect({ x: 103, y: 100, width: 200, height: 100 }, 'w', 4, 0, page, GRID)).toEqual({ x: 110, y: 100, width: 193, height: 100 });
  expect(dragRect(r, 'move', 5000, 5000, { width: 1285, height: 725 }, GRID)).toEqual({ x: 1085, y: 625, width: 200, height: 100 });
});
