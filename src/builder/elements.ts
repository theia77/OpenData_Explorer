/**
 * Shapes, pictures and buttons: what a page can hold besides data. Their settings are stored as Power BI stores them
 * where it has the same one; what someone wrote or picked (words, the picture) is under `general`, apart from the look.
 */
import { objectProp } from '../report/load';
import type { Literal, Report, Theme, Visual } from '../report/types';
import { lit, propsOf, solid, withProp } from './pbir';
import { addVisual, BuilderError, mapVisual, type Rect } from './report';
import { isElement, labelOfType, type ElementType } from './roles';

export const SHAPES = ['rectangle', 'rectangleRounded', 'oval', 'triangle', 'diamond', 'arrow', 'line'] as const;
export type Shape = (typeof SHAPES)[number];
export const SHAPE_LABELS: Record<Shape, string> = {
  rectangle: 'Rectangle', rectangleRounded: 'Rounded rectangle', oval: 'Oval', triangle: 'Triangle', diamond: 'Diamond', arrow: 'Arrow', line: 'Line',
};
/** Shapes that look different when turned. */
export const TURNS: ReadonlySet<Shape> = new Set<Shape>(['triangle', 'arrow', 'line']);

export const SCALINGS = ['Fit', 'Fill', 'Stretch'] as const;

/** What a click does. */
export type ElementAction = { type: 'page'; page: string } | { type: 'back' } | { type: 'web'; url: string }
  | { type: 'clearSlicers' } | { type: 'bookmark'; bookmark: string }
  /** While a page has one, what is picked in its slicers waits for the click. */
  | { type: 'applySlicers' };
const LINK_TYPES: Record<ElementAction['type'], string> = { page: 'PageNavigation', back: 'Back', web: 'WebUrl', clearSlicers: 'ClearAllSlicers', bookmark: 'Bookmark', applySlicers: 'ApplyAllSlicers' };

/** The address with its scheme if a click may open it, else undefined: never a script or a file. */
export function webAddress(text: string): string | undefined {
  const t = text.trim();
  if (!t || /\s/.test(t)) return undefined;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[^/:]+:\d/.test(t) ? t : `https://${t}`);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname !== '' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** Only pictures held in the report itself are shown: one from elsewhere would tell its server who opened the report. */
const PICTURE = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

export function actionOf(v: Visual): ElementAction | undefined {
  const get = (p: string) => objectProp(v.vcObjects, 'visualLink', p);
  if (get('show') !== true) return undefined;
  switch (get('type')) {
    case 'PageNavigation': return { type: 'page', page: String(get('navigationSection') ?? '') };
    case 'Back': return { type: 'back' };
    case 'ClearAllSlicers': return { type: 'clearSlicers' };
    case 'ApplyAllSlicers': return { type: 'applySlicers' };
    case 'Bookmark': return { type: 'bookmark', bookmark: String(get('bookmark') ?? '') };
    case 'WebUrl': return { type: 'web', url: webAddress(String(get('webUrl') ?? '')) ?? '' };
    default: return undefined;
  }
}

/** The report without the action (null), or with this one; a web address not written yet is kept empty. */
export function setAction(r: Report, visual: string, a: ElementAction | null): Report {
  return change(r, visual, (v) => {
    const { visualLink: _, ...rest } = v.vcObjects;
    if (!a) return { ...v, vcObjects: rest };
    if (a.type === 'web' && a.url !== '' && !webAddress(a.url)) throw new BuilderError(`${a.url} is not a web address like https://example.com`);
    const properties = {
      show: lit(true), type: lit(LINK_TYPES[a.type]),
      ...(a.type === 'bookmark' ? { bookmark: lit(a.bookmark) } : {}),
      ...(a.type === 'page' ? { navigationSection: lit(a.page) } : {}), ...(a.type === 'web' ? { webUrl: lit(webAddress(a.url) ?? '') } : {}),
    };
    return { ...v, vcObjects: { ...rest, visualLink: [{ properties }] } };
  });
}

function change(r: Report, visual: string, op: (v: Visual) => Visual): Report {
  return mapVisual(r, visual, (v) => {
    if (!isElement(v.type)) throw new BuilderError(`A ${labelOfType(v.type).toLowerCase()} is not a shape, picture or button`);
    return op(v);
  });
}

type Kind = 'bool' | 'colour' | 'text' | [min: number, max: number] | readonly string[];
const STYLE = {
  'shape.tileShape': SHAPES, 'shape.rotation': ['0', '90', '180', '270'],
  'fill.show': 'bool', 'fill.fillColor': 'colour', 'fill.transparency': [0, 100],
  'outline.show': 'bool', 'outline.lineColor': 'colour', 'outline.weight': [1, 20],
  'text.fontColor': 'colour', 'text.fontSize': [6, 96], 'text.bold': 'bool', 'text.horizontalAlignment': ['left', 'center', 'right'],
  'general.text': 'text', 'general.altText': 'text', 'imageScaling.imageScalingType': SCALINGS,
} as const satisfies Record<string, Kind>;
export type ElementSetting = keyof typeof STYLE;

const split = (s: ElementSetting) => s.split('.') as [string, string];
export const settingOf = (v: Visual, s: ElementSetting): Literal | undefined => objectProp(v.objects, ...split(s));

/** Changes one setting; null goes back to what the element starts with. */
export function setElement(r: Report, visual: string, s: ElementSetting, value: Literal): Report {
  const kind = STYLE[s] as Kind;
  const no = (what: string): never => { throw new BuilderError(what); };
  const numbers = Array.isArray(kind) && typeof kind[0] === 'number' ? (kind as [number, number]) : undefined;
  if (value !== null) {
    if (kind === 'colour') { if (!/^#[0-9a-f]{6}$/i.test(String(value))) no(`${String(value)} is not a colour like #2A78D6`); }
    else if (kind === 'bool') { if (typeof value !== 'boolean') no(`${s} is on or off`); }
    else if (kind === 'text') { if (typeof value !== 'string') no(`${s} is text`); }
    else if (numbers) { if (typeof value !== 'number' || !(value >= numbers[0] && value <= numbers[1])) no(`Choose a number between ${numbers[0]} and ${numbers[1]}`); }
    else if (!(kind as readonly string[]).includes(String(value))) no(`${String(value)} is not one of ${(kind as readonly string[]).join(', ')}`);
  }
  return change(r, visual, (v) => ({
    ...v, objects: withProp(v.objects, ...split(s), value === null ? undefined : kind === 'colour' ? solid(String(value)) : lit(value)),
  }));
}

/** Puts a picture in an image element. It is one long text without quotes, so it is kept as it is. */
export function setPicture(r: Report, visual: string, dataUrl: string): Report {
  if (!PICTURE.test(dataUrl)) throw new BuilderError('This is not a picture the report can hold');
  return change(r, visual, (v) => ({ ...v, objects: withProp(v.objects, 'general', 'imageUrl', dataUrl) }));
}

export function pictureOf(v: Visual): string | undefined {
  const url = propsOf(v.objects, 'general').imageUrl;
  return typeof url === 'string' && PICTURE.test(url) ? url : undefined;
}

export const elementText = (v: Visual): string => String(settingOf(v, 'general.text') ?? '');

/** Black or white, whichever reads better on the colour. */
export function readableOn(hex: string): string {
  const part = (i: number) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * part(0) + 0.7152 * part(1) + 0.0722 * part(2);
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? '#FFFFFF' : '#000000';
}

export interface ElementLook {
  shape: Shape; rotation: number; fill?: string; transparency: number; line?: string; weight: number;
  text: string; textColour: string; fontSize: number; bold: boolean; align: 'left' | 'center' | 'right';
}

/** How a shape or button is drawn. What nobody chose follows the theme, so it changes with it. */
export function lookOf(v: Visual, theme: Theme): ElementLook {
  const get = (s: ElementSetting) => settingOf(v, s);
  const button = v.type === 'actionButton';
  const shape = (get('shape.tileShape') ?? (button ? 'rectangleRounded' : 'rectangle')) as Shape;
  const accent = theme.dataColors[0] ?? '#117865';
  const colour = String(get('fill.fillColor') ?? accent);
  const filled = shape !== 'line' && get('fill.show') !== false;
  const transparency = Number(get('fill.transparency') ?? 0);
  return {
    shape: SHAPES.includes(shape) ? shape : 'rectangle', rotation: Number(get('shape.rotation') ?? 0), ...(filled ? { fill: colour } : {}), transparency,
    ...(shape === 'line' || get('outline.show') === true ? { line: String(get('outline.lineColor') ?? (shape === 'line' ? accent : theme.foreground)) } : {}),
    weight: Number(get('outline.weight') ?? (shape === 'line' ? 3 : 1)),
    // On a fill one can see through, the page shows: the theme's text colour reads best there.
    text: elementText(v), textColour: String(get('text.fontColor') ?? (filled && transparency < 50 ? readableOn(colour) : theme.foreground)),
    fontSize: Number(get('text.fontSize') ?? 12), bold: get('text.bold') === true, align: (get('text.horizontalAlignment') ?? 'center') as ElementLook['align'],
  };
}

export interface NewElement { type: ElementType; size?: { width: number; height: number }; settings?: [ElementSetting, Literal][]; action?: ElementAction; picture?: string }

/** Adds an element, set up, in one step. */
export function addElement(r: Report, page: string, e: NewElement): { report: Report; visual: string } {
  const at: Partial<Rect> = e.size ?? {};
  const { report, visual } = addVisual(r, page, e.type, at);
  let out = (e.settings ?? []).reduce((x, [s, value]) => setElement(x, visual, s, value), report);
  if (e.picture) out = setPicture(out, visual, e.picture);
  if (e.action) out = setAction(out, visual, e.action);
  return { report: out, visual };
}

/** Whether the page's slicers wait for an Apply button (one that shows). */
export const waitsToApply = (p: { visuals: Visual[] } | undefined): boolean =>
  p?.visuals.some((v) => isElement(v.type) && actionOf(v)?.type === 'applySlicers' && (v.raw as { isHidden?: boolean } | null)?.isHidden !== true) ?? false;
