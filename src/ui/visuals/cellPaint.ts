import type { CSSProperties } from 'react';
import { barsOf, barSpan, colourFor, paintOf, rangeOfValues, type Range } from '../../builder/conditional';
import { sameFieldRef } from '../../builder/report';
import type { RoleItem } from '../../query/visualQuery';
import type { FieldRef, Literal, Visual } from '../../report/types';
import { strProp } from '../theme';
import { onColour } from './Stacked';

/** The colours of a row of a table or matrix: two that take turns, where the file has them. */
export function rowLook(objs: Record<string, unknown>, i: number): CSSProperties {
  const turn = i % 2 ? 'Secondary' : 'Primary';
  const [color, background] = [strProp(objs, 'values', `fontColor${turn}`), strProp(objs, 'values', `backColor${turn}`)];
  return { ...(color ? { color } : {}), ...(background ? { background } : {}) };
}

/** The colours of a total. */
export function totalLook(objs: Record<string, unknown>, obj: 'total' | 'rowTotal'): CSSProperties {
  const [color, background] = [strProp(objs, obj, 'fontColor'), strProp(objs, obj, 'backColor')];
  return { fontWeight: 'bold', ...(color ? { color } : {}), ...(background ? { background } : {}) };
}

/** The ranges of a table's columns, by key: what the lowest and highest colours stand for. */
export type Ranges = Map<string, Range | undefined>;
export const rangesOf = (items: RoleItem[], rows: Iterable<(key: string) => Literal | undefined>): Ranges => {
  const all = [...rows];
  return new Map(items.map((c) => [c.key, rangeOfValues(all.map((at) => at(c.key)))]));
};

/** The first or last of a column's values in a row that shows the column: that value itself. */
const isItsColumn = (by: FieldRef, shown: FieldRef) => by.kind === 'aggregation' && (by.fn === 'min' || by.fn === 'max')
  && sameFieldRef({ kind: 'column', table: by.table, name: by.name }, shown);

/**
 * How the cells of a table's columns follow their values: for each cell, its style from the row's values (`at`) and
 * the ranges of the rows it is compared with. Undefined when no column of the visual does.
 */
export function cellPainter(visual: Visual, items: RoleItem[]): ((key: string, at: (key: string) => Literal | undefined, ranges: Ranges) => CSSProperties) | undefined {
  const styles = new Map(items.flatMap((c, i) => {
    const ref = visual.roles.Values?.[i]?.queryRef;
    if (!ref) return [];
    // A colour that follows a field the table does not show is left out: its values are not at hand.
    const paint = (target: 'backColor' | 'fontColor') => {
      const p = paintOf(visual, target, ref);
      const by = p && items.find((x) => sameFieldRef(x.field, p.by) || isItsColumn(p.by, x.field));
      return p && by && { paint: p.paint, key: by.key };
    };
    const own = { back: paint('backColor'), font: paint('fontColor'), bars: barsOf(visual, ref) };
    return own.back || own.font || own.bars ? [[c.key, own] as const] : [];
  }));
  if (styles.size === 0) return undefined;
  return (key, at, ranges) => {
    const s = styles.get(key);
    if (!s) return {};
    const colour = (p: typeof s.back) => p && colourFor(p.paint, at(p.key), ranges.get(p.key));
    const back = colour(s.back);
    // On a coloured cell the text takes whichever of dark and light can be read, unless it has a colour of its own.
    const font = colour(s.font) ?? (back && onColour(back));
    const span = s.bars && barSpan(at(key), ranges.get(key));
    const bar = span && `${(at(key) as number) < 0 ? s.bars!.negative : s.bars!.positive}73`;
    const pc = (n: number) => `${+(n * 100).toFixed(2)}%`;
    return {
      ...(back ? { backgroundColor: back } : {}),
      ...(font ? { color: font } : {}),
      ...(span ? { backgroundImage: `linear-gradient(to right, transparent ${pc(span.from)}, ${bar} ${pc(span.from)}, ${bar} ${pc(span.to)}, transparent ${pc(span.to)})` } : {}),
    };
  };
}
