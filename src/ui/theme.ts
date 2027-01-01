import { objectProp } from '../report/load';
import type { Theme } from '../report/types';

/** Power BI's default palette, used when the theme defines no data colours. */
const DEFAULT_COLORS = ['#118DFF', '#12239E', '#E66C37', '#6B007B', '#E044A7', '#744EC2', '#D9B300', '#D64550'];

/** The theme's i-th data colour, wrapping around the palette. */
export function themeColor(theme: Theme, i: number): string {
  const colors = theme.dataColors.length ? theme.dataColors : DEFAULT_COLORS;
  return colors[((i % colors.length) + colors.length) % colors.length];
}

type Json = any; // theme JSON is schema-less

function styleColor(theme: Theme, obj: 'background' | 'outspace'): string | undefined {
  const c = (theme.raw as Json)?.visualStyles?.page?.['*']?.[obj]?.[0]?.color?.solid?.color;
  return typeof c === 'string' ? c : undefined;
}

/** The page canvas colour: the theme's page style, else its background. */
export function pageBackground(theme: Theme): string {
  return styleColor(theme, 'background') ?? theme.background;
}

/** The colour around the canvas (Power BI's "wallpaper") when the theme defines one; else the app's own background shows. */
export function outspaceColor(theme: Theme): string | undefined {
  return styleColor(theme, 'outspace');
}

/** Gridlines and table rules: the theme's border colour when it names one, so they stay quiet on a dark page. */
export const ruleColour = (theme: Theme): string => (theme.raw as Json)?.border ?? '#E6E6E6';

/** Power BI font sizes are in points. */
export const pt = (n: number | undefined) => (n === undefined ? undefined : `${n}pt`);

/** A text property of a visual's objects, or undefined. */
export function strProp(objs: Record<string, unknown>, obj: string, prop: string): string | undefined {
  const v = objectProp(objs, obj, prop);
  return typeof v === 'string' ? v : undefined;
}

export function numProp(objs: Record<string, unknown>, obj: string, prop: string): number | undefined {
  const v = objectProp(objs, obj, prop);
  return typeof v === 'number' ? v : undefined;
}

export function boolProp(objs: Record<string, unknown>, obj: string, prop: string): boolean | undefined {
  const v = objectProp(objs, obj, prop);
  return typeof v === 'boolean' ? v : undefined;
}

/** The border colour of a visual whose report asks for a border without naming a colour. */
export const DEFAULT_VISUAL_BORDER = '#E1E4E8';

/** '#RRGGBB' with a Power BI transparency percentage as an rgba() colour. */
export function withTransparency(color: string, transparency: number | undefined): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m || !transparency) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${+(1 - transparency / 100).toFixed(2)})`;
}
