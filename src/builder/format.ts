/**
 * How a built report looks: each visual's settings and the report's theme, stored in the shapes Power BI uses, so they
 * save with the report and the renderer reads them like any other report's.
 */
import { objectProp } from '../report/load';
import type { Literal, Report, Theme, Visual } from '../report/types';
import { literalValue, lit, propsOf, solid, withProp } from './pbir';
import { BuilderError, clampPage, mapVisual, pageOf } from './report';
import { LEGEND_CHARTS, SMALL_MULTIPLES } from './roles';

export type Card = 'title' | 'background' | 'border' | 'labels' | 'legend' | 'valueAxis' | 'categoryAxis' | 'rowHeaders' | 'subTotals' | 'indicator' | 'status' | 'data' | 'general' | 'header' | 'trend' | 'forecast' | 'smallMultiplesLayout';

interface Setting { kind: 'bool' | 'colour' | 'number' | 'choice'; min?: number; max?: number; whole?: boolean; choices?: string[] }

const bool: Setting = { kind: 'bool' };
const colour: Setting = { kind: 'colour' };
const number = (min: number, max: number): Setting => ({ kind: 'number', min, max });
const whole = (min: number, max: number): Setting => ({ kind: 'number', min, max, whole: true });
const textSize = number(6, 60);

/** `title`, `background` and `border` belong to the frame around a visual; the rest to the visual inside it. */
const SETTINGS: Record<Card, Record<string, Setting>> = {
  title: { fontColor: colour, fontSize: textSize, bold: bool },
  background: { show: bool, color: colour, transparency: number(0, 100) },
  border: { show: bool, color: colour, width: number(1, 10), radius: number(0, 40) },
  labels: { color: colour, fontSize: textSize },
  legend: { show: bool, position: { kind: 'choice', choices: ['Top', 'Bottom', 'Right'] } },
  valueAxis: { show: bool, gridlineShow: bool, fontSize: textSize, secShow: bool },
  categoryAxis: { fontSize: textSize },
  /** `expandAll` is this app's own: every row level starts open. */
  rowHeaders: { expandAll: bool },
  subTotals: { rowSubtotals: bool, columnSubtotals: bool },
  indicator: { fontSize: textSize },
  /** A slicer's style, its search box and its heading. */
  data: { mode: { kind: 'choice', choices: ['Basic', 'Dropdown', 'Between', 'Relative'] } },
  general: { selfFilterEnabled: bool },
  header: { show: bool },
  status: { direction: { kind: 'choice', choices: ['Positive', 'Negative'] } },
  /** A line per series; `combineSeries` is Power BI's one line for all of them, which this app doesn't draw. */
  trend: { show: bool, lineColor: colour, combineSeries: bool },
  /** Without a `columnCount` the space decides; `sharedScale` is this app's own. */
  smallMultiplesLayout: { columnCount: whole(1, 6), sharedScale: bool },
  /** All but `show` are this app's own: the forecast of an opened Power BI report is worked out differently. */
  forecast: {
    show: bool, points: whole(1, 120), ignoreLast: whole(0, 60), seasonality: whole(0, 60),
    confidence: { kind: 'choice', choices: ['80', '90', '95'] },
  },
};
const FRAME: ReadonlySet<Card> = new Set(['title', 'background', 'border']);

const AXIS_TYPES = [...LEGEND_CHARTS];
const PIE_TYPES = ['pieChart', 'donutChart'];
/** The visual types whose drawing honours each card. */
const TAKES: Partial<Record<Card, ReadonlySet<string>>> = {
  labels: new Set([...AXIS_TYPES, ...PIE_TYPES, 'scatterChart', 'card', 'waterfallChart', 'funnel']),
  legend: new Set([...AXIS_TYPES, ...PIE_TYPES]),
  valueAxis: new Set([...AXIS_TYPES, 'waterfallChart']),
  categoryAxis: new Set([...AXIS_TYPES, 'waterfallChart']),
  rowHeaders: new Set(['pivotTable']),
  subTotals: new Set(['pivotTable']),
  indicator: new Set(['kpi']),
  data: new Set(['slicer']),
  general: new Set(['slicer']),
  header: new Set(['slicer', 'advancedSlicerVisual', 'listSlicer', 'textSlicer']),
  status: new Set(['kpi']),
  trend: new Set(['lineChart', 'areaChart', 'clusteredColumnChart', 'scatterChart']),
  forecast: new Set(['lineChart']),
  smallMultiplesLayout: SMALL_MULTIPLES,
};

export const takes = (type: string, card: Card) => TAKES[card]?.has(type) ?? true;

const fail = (message: string): never => { throw new BuilderError(message); };

function checkColour(value: unknown): string {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) fail(`${String(value)} is not a colour like #2A78D6`);
  return value as string;
}

export function formatOf(v: Visual, card: Card, prop: string): Literal | undefined {
  return objectProp(FRAME.has(card) ? v.vcObjects : v.objects, card, prop);
}

/** Changes one setting of one visual; null goes back to the theme's or the chart's own. */
export function setFormat(r: Report, visual: string, card: Card, prop: string, value: Literal): Report {
  const setting = SETTINGS[card]?.[prop] ?? fail(`There is no setting ${card}.${prop}`);
  return mapVisual(r, visual, (v) => {
    if (!takes(v.type, card)) fail(`A ${v.type} has no ${card} to format`);
    let encoded: unknown;
    if (value !== null) {
      if (setting.kind === 'colour') encoded = solid(checkColour(value));
      else if (setting.kind === 'bool') encoded = typeof value === 'boolean' ? lit(value) : fail(`${card}.${prop} is on or off`);
      else if (setting.kind === 'choice') encoded = setting.choices!.includes(String(value)) ? lit(value) : fail(`${String(value)} is not one of ${setting.choices!.join(', ')}`);
      else if (typeof value === 'number' && value >= setting.min! && value <= setting.max! && (!setting.whole || Number.isInteger(value))) encoded = lit(value);
      else fail(`${card}.${prop} is a ${setting.whole ? 'whole ' : ''}number between ${setting.min} and ${setting.max}`);
    }
    const bag = FRAME.has(card) ? 'vcObjects' : 'objects';
    return { ...v, [bag]: withProp(v[bag], card, prop, encoded) };
  });
}

/** How far ahead a forecast looks until told otherwise. */
export const FORECAST_POINTS = 6;

/** Turns the trend line on or off, one for each series. */
export function setTrend(r: Report, visual: string, on: boolean): Report {
  return setFormat(setFormat(r, visual, 'trend', 'combineSeries', false), visual, 'trend', 'show', on);
}

/** Turns the forecast on or off; `points` marks it as this app's own. */
export function setForecast(r: Report, visual: string, on: boolean): Report {
  const v = r.pages.flatMap((p) => p.visuals).find((x) => x.name === visual);
  const sized = v && formatOf(v, 'forecast', 'points') === undefined ? setFormat(r, visual, 'forecast', 'points', FORECAST_POINTS) : r;
  return setFormat(sized, visual, 'forecast', 'show', on);
}

// ---------------------------------------------------------------------------------------------------------------
// Series colours

/** One series of a chart: a measure's, or one value of the legend (or pie category) column. */
export type SeriesKey = { measure: string } | { table: string; column: string; value: Literal };

type Json = any; // PBIR JSON

const selectorOf = (key: SeriesKey): Json => ('measure' in key ? { metadata: key.measure } : {
  data: [{ scopeId: { Comparison: {
    ComparisonKind: 0,
    Left: { Column: { Expression: { SourceRef: { Entity: key.table } }, Property: key.column } },
    Right: { Literal: { Value: literalValue(key.value) } },
  } } }],
});

/** Power BI writes a whole number as 2025L, this app as 2025D. */
const asWritten = (selector: Json) => JSON.stringify(selector)?.replace(/"Value":"(-?\d+)L"/g, '"Value":"$1D"');
const sameSelector = (entry: Json, key: SeriesKey) => asWritten(entry?.selector) === asWritten(selectorOf(key));

export function seriesColorOf(objects: Record<string, unknown>, key: SeriesKey): string | undefined {
  const entry = ((objects.dataPoint as Json[] | undefined) ?? []).find((e) => sameSelector(e, key));
  const colour = entry && objectProp({ dataPoint: [entry] }, 'dataPoint', 'fill');
  return typeof colour === 'string' ? colour : undefined;
}

/** A setting of one series of a chart: its own, else the one all have. */
export function seriesProp(objects: Record<string, unknown>, obj: string, key: SeriesKey, prop: string): Literal | undefined {
  const entry = ((objects[obj] as Json[] | undefined) ?? []).find((e) => sameSelector(e, key));
  return (entry && objectProp({ x: [entry] }, 'x', prop)) ?? objectProp(objects, obj, prop);
}

/** A visual's settings as they are for one of its measures: its own over those all have. */
export const settingsOf = (objects: Record<string, unknown>, key: SeriesKey): Record<string, unknown> => Object.fromEntries(
  Object.entries(objects).map(([obj, list]) => {
    const own = Array.isArray(list) ? list.find((e) => sameSelector(e, key)) : undefined;
    return [obj, own ? [{ properties: { ...(list as Json[])[0].properties, ...own.properties } }] : list];
  }),
);

export function setSeriesColor(r: Report, visual: string, key: SeriesKey, value: string | null): Report {
  return mapVisual(r, visual, (v) => {
    const list = (v.objects.dataPoint as Json[] | undefined) ?? [];
    // The settings of the whole visual stay first: that is the entry the rest of the program reads.
    const general = list.find((e) => !e.selector) ?? { properties: propsOf({}, 'dataPoint') };
    const others = list.filter((e) => e.selector && !sameSelector(e, key));
    const own = value === null ? [] : [{ properties: { fill: solid(checkColour(value)) }, selector: selectorOf(key) }];
    return { ...v, objects: { ...v.objects, dataPoint: [general, ...others, ...own] } };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Theme and page

export interface ThemePreset { id: string; name: string; dataColors: string[]; background: string; foreground: string; card: string; border: string }

export const THEME_PRESETS: ThemePreset[] = [
  { id: 'classic', name: 'Classic', dataColors: ['#117865', '#374649', '#E8A800', '#D64550', '#7FBFB0', '#E66C37', '#8C6D46', '#8A8886'], background: '#FFFFFF', foreground: '#252423', card: '#FFFFFF', border: '#E1DFDD' },
  { id: 'slate', name: 'Slate', dataColors: ['#3E5C76', '#748CAB', '#C08552', '#5E8C61', '#A23E48', '#D9AE61', '#1D2D44', '#9A8C98'], background: '#EEF0F2', foreground: '#1D2D44', card: '#FFFFFF', border: '#D5DAE0' },
  { id: 'earth', name: 'Earth', dataColors: ['#9C4A1A', '#C88A3D', '#5F6B3C', '#3B5249', '#B5542F', '#D9B26F', '#6E4F3A', '#8F9779'], background: '#F5F1E8', foreground: '#2F2A24', card: '#FFFDF7', border: '#E2D9C6' },
  { id: 'forest', name: 'Forest', dataColors: ['#14532D', '#3F8F5B', '#A3B86C', '#D08C34', '#1F6F78', '#8C3B2E', '#5C6E58', '#C9C27F'], background: '#F1F5F0', foreground: '#14241A', card: '#FFFFFF', border: '#D8E2D6' },
  { id: 'night', name: 'Night', dataColors: ['#4EC3A5', '#F2C14E', '#F06C5B', '#A7C4BC', '#E0915A', '#8FBF6A', '#C9B79C', '#D87C93'], background: '#161616', foreground: '#F3F2F1', card: '#222222', border: '#3A3A3A' },
  { id: 'ember', name: 'Ember', dataColors: ['#F28C38', '#E5533D', '#F4C95D', '#B8A48C', '#7FA66A', '#D98B73', '#C9A227', '#8FB5A3'], background: '#1F1814', foreground: '#F7EFE8', card: '#2B221D', border: '#46382F' },
  { id: 'sunrise', name: 'Sunrise', dataColors: ['#E4572E', '#F3A712', '#A8C686', '#669B8B', '#C1443C', '#F0C987', '#7A5C46', '#B5B09F'], background: '#FFF7EC', foreground: '#3A2A1E', card: '#FFFFFF', border: '#F0DEC6' },
  { id: 'lagoon', name: 'Lagoon', dataColors: ['#0B7A75', '#F2A65A', '#58A89A', '#D7263D', '#19535F', '#C9B458', '#8FC1B5', '#7B6D62'], background: '#EAF4F2', foreground: '#12312F', card: '#FFFFFF', border: '#CBE2DD' },
  { id: 'berry', name: 'Berry', dataColors: ['#9B2242', '#D9777F', '#5B6B4E', '#E0A458', '#5C1A2B', '#A9B18F', '#C44F4F', '#A08F88'], background: '#FBF1F1', foreground: '#35181F', card: '#FFFFFF', border: '#EBD6D7' },
  { id: 'mono', name: 'Mono', dataColors: ['#2B2B2B', '#F2C811', '#6B6B6B', '#A19F9D', '#B88A00', '#484644', '#C8C6C4', '#8A8886'], background: '#F3F2F1', foreground: '#201F1E', card: '#FFFFFF', border: '#D2D0CE' },
  { id: 'contrast', name: 'High contrast', dataColors: ['#FFE500', '#3DF28B', '#FF8A3D', '#FFFFFF', '#FF6B6B', '#C5E86C', '#FFC2A1', '#BDBDBD'], background: '#000000', foreground: '#FFFFFF', card: '#000000', border: '#FFFFFF' },
];

/** The colours a theme gives the frame of a visual; a theme that doesn't say has the built-in ones. */
export function frameColours(theme: Theme): { card: string; border: string; title: string } {
  const raw = theme.raw as { card?: string; border?: string };
  return { card: raw.card ?? '#FFFFFF', border: raw.border ?? '#E1DFDD', title: theme.foreground };
}

const withRaw = (theme: Theme, change: Record<string, unknown>): Theme => ({ ...theme, raw: { ...(theme.raw as object), ...change } });

export function setTheme(r: Report, preset: ThemePreset): Report {
  const old = frameColours(r.theme);
  const { foreground, background, card, border } = preset;
  const textClasses = Object.fromEntries(Object.entries(r.theme.textClasses).map(([k, c]) => [k, { ...c, color: foreground }]));
  const theme: Theme = {
    dataColors: [...preset.dataColors], background, foreground, textClasses,
    raw: { name: preset.name, card, border },
  };
  // Only colours still at the previous theme's move; anything chosen by hand stays.
  const follow = (objs: Record<string, unknown>, obj: string, prop: string, from: string, to: string) =>
    (String(objectProp(objs, obj, prop) ?? '').toLowerCase() === from.toLowerCase() ? withProp(objs, obj, prop, solid(to)) : objs);
  const recolour = (v: Visual): Visual => ({
    ...v,
    vcObjects: follow(follow(follow(v.vcObjects, 'background', 'color', old.card, card), 'border', 'color', old.border, border), 'title', 'fontColor', old.title, foreground),
  });
  return { ...r, theme, pages: r.pages.map((p) => ({ ...p, visuals: p.visuals.map(recolour) })) };
}

export function setThemeColor(r: Report, index: number, value: string): Report {
  const dataColors = [...r.theme.dataColors];
  if (index < 0 || index >= dataColors.length) fail(`There is no palette colour ${index + 1}`);
  dataColors[index] = checkColour(value);
  return { ...r, theme: { ...r.theme, dataColors } };
}

type PageStyle = Record<string, unknown>;
const pageStyles = (theme: Theme): PageStyle => ((theme.raw as Json)?.visualStyles?.page?.['*'] ?? {}) as PageStyle;

function withPageStyle(theme: Theme, change: PageStyle): Theme {
  const raw = theme.raw as Json;
  return withRaw(theme, { visualStyles: { ...raw?.visualStyles, page: { ...raw?.visualStyles?.page, '*': { ...pageStyles(theme), ...change } } } });
}

export function setPageBackground(r: Report, value: string): Report {
  const theme = withPageStyle(r.theme, { background: [{ color: { solid: { color: checkColour(value) } } }] });
  return { ...r, theme: { ...theme, background: value } };
}

/** The colour around the page. */
export function setWallpaper(r: Report, value: string): Report {
  return { ...r, theme: withPageStyle(r.theme, { outspace: [{ color: { solid: { color: checkColour(value) } } }] }) };
}

export function setPageSize(r: Report, page: string, width: number, height: number): Report {
  const ok = (n: number) => Number.isFinite(n) && n >= 200 && n <= 4000;
  if (!ok(width) || !ok(height)) fail('A page is between 200 and 4000 pixels wide and tall');
  const p = pageOf(r, page);
  const sized = { ...p, width: Math.round(width), height: Math.round(height) };
  return { ...r, pages: r.pages.map((x) => (x === p ? clampPage(sized) : x)) };
}
