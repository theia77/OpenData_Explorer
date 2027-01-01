import { boolProp, numProp, strProp } from '../theme';
import type { VisualProps } from './registry';

type Axis = Record<string, any>;
const ROOM = 18;

/**
 * Writes the names of the axes beside them, where the report asks for it. `across` is the field along the bottom,
 * `up` the one at the side with the widest label it has; the chart library leaves the room for a name to us.
 */
export function withAxisNames(props: VisualProps, option: Axis, across: { card: string; name: string }, up: { card: string; name: string; widest: string }): Axis {
  const objs = props.visual.objects;
  const label = props.project.report.theme.textClasses.label ?? {};
  const size = (card: string) => ((numProp(objs, card, 'titleFontSize') ?? 9) * 4) / 3;
  const wanted = (card: string) => boolProp(objs, card, 'showAxisTitle') === true && (boolProp(objs, card, 'show') ?? true);
  const named = (axis: Axis | Axis[], card: string, name: string, nameGap: number) => {
    const add = (a: Axis) => ({
      ...a, name: strProp(objs, card, 'titleText') || name, nameLocation: 'middle', nameGap,
      nameTextStyle: { color: strProp(objs, card, 'titleColor') ?? label.color, fontSize: size(card) },
    });
    return Array.isArray(axis) ? [add(axis[0]), ...axis.slice(1)] : add(axis);
  };
  const out: Axis = { ...option, grid: { ...option.grid } };
  if (wanted(across.card) && across.name) {
    out.xAxis = named(option.xAxis, across.card, across.name, 26);
    out.grid.bottom += ROOM;
  }
  if (wanted(up.card) && up.name) {
    const font = ((numProp(objs, up.card, 'fontSize') ?? label.fontSize ?? 9) * 4) / 3;
    out.yAxis = named(option.yAxis, up.card, up.name, Math.round(up.widest.length * font * 0.55) + 16);
    out.grid.left += ROOM;
  }
  return out;
}

export const allNames = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
export const widest = (texts: string[]) => texts.reduce((a, b) => (b.length > a.length ? b : a), '');
