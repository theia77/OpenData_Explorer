export interface Box { left: number; top: number; width: number; height: number }
interface Size { width: number; height: number }

const GAP = 12;
const EDGE = 12;

/** Where the card goes: below what it points at, else above, left or right of it, else at the bottom of the screen. */
export function placeCard(target: Box | null, card: Size, view: Size): { left: number; top: number } {
  const x = (n: number) => Math.max(EDGE, Math.min(n, view.width - card.width - EDGE));
  const y = (n: number) => Math.max(EDGE, Math.min(n, view.height - card.height - EDGE));
  if (!target) return { left: x((view.width - card.width) / 2), top: y((view.height - card.height) / 2) };
  const below = target.top + target.height + GAP;
  if (below + card.height <= view.height) return { left: x(target.left), top: below };
  const above = target.top - GAP - card.height;
  if (above >= 0) return { left: x(target.left), top: above };
  const before = target.left - GAP - card.width;
  if (before >= 0) return { left: before, top: y(target.top) };
  const after = target.left + target.width + GAP;
  if (after + card.width <= view.width) return { left: after, top: y(target.top) };
  return { left: x((view.width - card.width) / 2), top: y(view.height) };
}
