import type { Model, Relationship } from '../../model/types';

/** Model diagram geometry, in CSS pixels. */
export const CARD_WIDTH = 208;
export const HEADER = 36;
export const ROW = 26;
const PAD = 6;
const GAP_X = 104;
const GAP_Y = 48;
const MARGIN = 24;

export interface Box { x: number; y: number; width: number; height: number }

/** Boxes for the tables, row by row in model order (at most 4 a row), and the size of the whole diagram. */
export function layoutTables(model: Model): { boxes: Map<string, Box>; width: number; height: number } {
  const n = model.tables.length;
  const perRow = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(n))));
  const boxes = new Map<string, Box>();
  let y = MARGIN;
  let width = 0;
  for (let start = 0; start < n; start += perRow) {
    const row = model.tables.slice(start, start + perRow);
    let tallest = 0;
    row.forEach((t, i) => {
      const height = HEADER + Math.max(1, t.columns.length) * ROW + PAD;
      const x = MARGIN + i * (CARD_WIDTH + GAP_X);
      boxes.set(t.name.toLowerCase(), { x, y, width: CARD_WIDTH, height });
      tallest = Math.max(tallest, height);
      width = Math.max(width, x + CARD_WIDTH + MARGIN);
    });
    y += tallest + GAP_Y;
  }
  return { boxes, width, height: n === 0 ? 0 : y - GAP_Y + MARGIN };
}

/** The y of the middle of a column's row in its table box. */
const rowY = (box: Box, index: number) => box.y + HEADER + Math.max(0, index) * ROW + ROW / 2;

export interface Line {
  /** SVG path from the many side to the one side. */
  d: string;
  many: { x: number; y: number };
  one: { x: number; y: number };
  /** Which way each end leaves its box: +1 to the right, -1 to the left. */
  manyDir: 1 | -1;
  oneDir: 1 | -1;
}

/**
 * The line of a relationship: from the many-side column's row to the one-side column's row, leaving each box on the
 * side facing the other (both on the right when the boxes are one above the other).
 */
export function relationshipLine(model: Model, boxes: Map<string, Box>, r: Relationship): Line | undefined {
  const a = boxes.get(r.fromTable.toLowerCase());
  const b = boxes.get(r.toTable.toLowerCase());
  if (!a || !b) return undefined;
  const index = (table: string, column: string) =>
    model.tables.find((t) => t.name.toLowerCase() === table.toLowerCase())?.columns
      .findIndex((c) => c.name.toLowerCase() === column.toLowerCase()) ?? 0;
  const ay = rowY(a, index(r.fromTable, r.fromColumn));
  const by = rowY(b, index(r.toTable, r.toColumn));
  let manyDir: 1 | -1;
  let oneDir: 1 | -1;
  if (a.x + a.width <= b.x) [manyDir, oneDir] = [1, -1];
  else if (b.x + b.width <= a.x) [manyDir, oneDir] = [-1, 1];
  else [manyDir, oneDir] = [1, 1];
  const many = { x: manyDir === 1 ? a.x + a.width : a.x, y: ay };
  const one = { x: oneDir === 1 ? b.x + b.width : b.x, y: by };
  const reach = Math.max(40, Math.abs(one.x - many.x) / 2);
  const d = `M ${many.x} ${many.y} C ${many.x + manyDir * reach} ${many.y}, ${one.x + oneDir * reach} ${one.y}, ${one.x} ${one.y}`;
  return { d, many, one, manyDir, oneDir };
}
