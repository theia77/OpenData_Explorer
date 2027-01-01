/**
 * What a Power BI file leaves to its theme, its groups and the order of its settings, worked out once as it is opened.
 * The rest of the program then finds plain values where it looks. `raw` and the files stay as they were.
 */
import { autoTitle } from '../builder/report';
import { lit, solid } from '../builder/pbir';
import { measureKey } from './measureKey';
import type { AggFn, Page, Theme, Visual } from './types';

type Json = any; // PBIR and theme JSON
type Objects = Record<string, Json[]>;

/** The charts Power BI names after their fields. */
const TITLED: ReadonlySet<string> = new Set([
  'clusteredBarChart', 'clusteredColumnChart', 'barChart', 'columnChart', 'hundredPercentStackedBarChart', 'hundredPercentStackedColumnChart',
  'lineClusteredColumnComboChart', 'lineStackedColumnComboChart', 'lineChart', 'areaChart', 'stackedAreaChart', 'hundredPercentStackedAreaChart',
  'pieChart', 'donutChart', 'scatterChart', 'ribbonChart', 'waterfallChart', 'funnel', 'treemap', 'gauge', 'kpi',
]);
/** Visuals drawn from data: Power BI keeps a little room between them and their frame. */
const PLAIN: ReadonlySet<string> = new Set(['image', 'shape', 'basicShape', 'actionButton', 'visualGroup', 'textbox']);

/** One of the theme's colours: 0 the background, 1 the text, then the data colours; made lighter or darker. */
function themeColour(theme: Theme, id: number, percent: number): string | undefined {
  const base = id === 0 ? theme.background : id === 1 ? theme.foreground : theme.dataColors[(id - 2) % (theme.dataColors.length || 1)];
  const m = /^#([0-9a-f]{6})/i.exec(base ?? '');
  if (!m) return undefined;
  const n = parseInt(m[1], 16);
  const part = (c: number) => Math.round(percent > 0 ? c + (255 - c) * percent : c * (1 + percent));
  return `#${[n >> 16, (n >> 8) & 255, n & 255].map((c) => part(c).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/** The same settings with every theme colour written out. */
function coloured(x: Json, theme: Theme): Json {
  if (Array.isArray(x)) return x.map((y) => coloured(y, theme));
  if (x === null || typeof x !== 'object') return x;
  if (x.ThemeDataColor) {
    const c = themeColour(theme, x.ThemeDataColor.ColorId, x.ThemeDataColor.Percent ?? 0);
    return c ? { Literal: { Value: `'${c}'` } } : x;
  }
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, coloured(v, theme)]));
}

const isGeneral = (e: Json) => !e?.selector || (e.selector.id === 'default' && !e.selector.data && !e.selector.metadata);

/** One entry with the settings of the whole visual, first; those of a series, a state or a column after it. */
function generalFirst(list: Json[]): Json[] {
  const general = list.filter(isGeneral).sort((a, b) => Number(Boolean(a?.selector)) - Number(Boolean(b?.selector)));
  return [{ properties: Object.assign({}, ...general.map((e) => e?.properties)) }, ...list.filter((e) => !isGeneral(e))];
}

/** A theme's own way of writing a setting, as a visual's. */
function setting(v: Json, theme: Theme): Json {
  const c = v?.solid?.color;
  if (c === undefined) return ['string', 'number', 'boolean'].includes(typeof v) ? lit(v) : undefined;
  const hex = typeof c === 'string' && (c.startsWith('#') ? c : (theme.raw as Json)[c]);
  return typeof hex === 'string' ? solid(hex) : undefined;
}

/** The settings of a visual that are read from its theme when the visual says nothing. */
const FROM_THEME: Record<'frame' | 'own', Record<string, readonly string[]>> = {
  frame: {
    background: ['show', 'color', 'transparency'], border: ['show', 'color', 'radius', 'width'], title: ['show', 'fontSize', 'fontColor', 'fontFamily'],
    padding: ['top', 'bottom', 'left', 'right'], subTitle: ['fontSize', 'fontColor', 'fontFamily'],
    dropShadow: ['show', 'color', 'shadowDistance', 'shadowBlur', 'shadowSpread', 'transparency'],
  },
  own: {
    categoryAxis: ['showAxisTitle', 'fontSize', 'labelColor'],
    valueAxis: ['showAxisTitle', 'show', 'fontSize', 'labelColor', 'gridlineShow', 'gridlineColor'],
    legend: ['show', 'position', 'fontSize', 'labelColor'],
    labels: ['show', 'fontSize', 'color', 'fontFamily'],
    categoryLabels: ['show', 'fontSize', 'color', 'fontFamily'],
    lineStyles: ['strokeWidth', 'showMarker', 'markerSize'],
    header: ['show', 'fontColor', 'textSize', 'fontFamily'],
    items: ['fontColor', 'background', 'textSize', 'fontFamily'],
    columnHeaders: ['fontSize', 'fontColor', 'backColor', 'fontFamily'],
    values: ['fontSize', 'fontFamily', 'fontColorPrimary', 'backColorPrimary', 'fontColorSecondary', 'backColorSecondary'],
    grid: ['gridHorizontal', 'gridHorizontalColor'],
    total: ['fontColor', 'backColor'],
    rowTotal: ['fontColor', 'backColor'],
  },
};

function withTheme(objs: Objects, type: string, which: 'frame' | 'own', theme: Theme): Objects {
  const styles = (theme.raw as Json)?.visualStyles;
  const out = { ...objs };
  for (const [obj, props] of Object.entries(FROM_THEME[which])) {
    const said = Object.assign({}, styles?.['*']?.['*']?.[obj]?.[0], styles?.[type]?.['*']?.[obj]?.[0]);
    const extra = Object.fromEntries(props.flatMap((p) => {
      const s = setting(said[p], theme);
      return s === undefined ? [] : [[p, s]];
    }));
    if (Object.keys(extra).length > 0) out[obj] = withDefaults(out[obj], extra);
  }
  return out;
}

const withDefaults = (list: Json[] | undefined, extra: Json): Json[] =>
  [{ ...list?.[0], properties: { ...extra, ...list?.[0]?.properties } }, ...(list ?? []).slice(1)];

/** Settings of a single measure are kept under the name the visual gives it; the program looks them up by the measure. */
function byMeasure(list: Json[] | undefined, v: Visual): Json[] | undefined {
  const names = new Map(Object.values(v.roles).flat().filter((p) => !p.unsupported).map((p) => [p.queryRef, measureKey(p.field)]));
  return list?.map((e) => (names.has(e?.selector?.metadata) ? { ...e, selector: { ...e.selector, metadata: names.get(e.selector.metadata) } } : e));
}

function dress(v: Visual, theme: Theme): void {
  const tidy = (objs: Record<string, unknown>): Objects => Object.fromEntries(
    Object.entries(coloured(objs, theme) as Record<string, Json>).map(([k, list]) => [k, Array.isArray(list) ? generalFirst(list) : list]),
  );
  const own = withTheme(tidy(v.objects), v.type, 'own', theme);
  const themed = Boolean((theme.raw as Json)?.visualStyles);
  // Power BI's own size for these, whatever the theme's labels have.
  if (themed && TITLED.has(v.type)) for (const obj of ['categoryAxis', 'valueAxis', 'labels', 'legend']) own[obj] = withDefaults(own[obj], { fontSize: lit(9) });
  for (const obj of ['dataPoint', 'lineStyles', 'value', 'label']) if (own[obj]) own[obj] = byMeasure(own[obj], v)!;
  v.objects = own;

  const frame = withTheme(tidy(v.vcObjects), v.type, 'frame', theme);
  if (themed && frame.background?.[0]?.properties.show) frame.background = withDefaults(frame.background, { color: solid(theme.background) });
  if (themed && !PLAIN.has(v.type)) frame.padding = withDefaults(frame.padding, { top: lit(5), bottom: lit(5), left: lit(5), right: lit(5) });
  if (TITLED.has(v.type)) {
    const t = theme.textClasses.title;
    frame.title = withDefaults(frame.title, {
      show: lit(true), text: lit(autoTitle(v)),
      ...(t?.fontSize ? { fontSize: lit(t.fontSize) } : {}), ...(t?.color ? { fontColor: solid(t.color) } : {}),
      ...(t?.fontFace ? { fontFamily: lit(`${t.fontFace}, "Segoe UI", sans-serif`) } : {}),
    });
  }
  v.vcObjects = frame;
}

/** Visuals in a group are placed from the group's corner and lie where the group lies in the pile. */
function ungroup(page: Page): void {
  if (!page.visuals.some((v) => v.parentGroupName !== undefined)) return;
  const byName = new Map(page.visuals.map((v) => [v.name, v]));
  const from = new Map(page.visuals.map((v) => {
    const line = [v]; // the visual and the groups around it, outermost first
    for (let up = byName.get(v.parentGroupName ?? ''); up && !line.includes(up); up = byName.get(up.parentGroupName ?? '')) line.unshift(up);
    return [v, { x: line.reduce((t, g) => t + g.x, 0), y: line.reduce((t, g) => t + g.y, 0), pile: line.map((g) => g.z) }] as const;
  }));
  const order = [...page.visuals].sort((a, b) => {
    const [p, q] = [from.get(a)!.pile, from.get(b)!.pile];
    const i = p.findIndex((z, k) => z !== q[k]);
    return i < 0 ? p.length - q.length : q[i] === undefined ? 1 : p[i] - q[i];
  });
  order.forEach((v, z) => Object.assign(v, { x: from.get(v)!.x, y: from.get(v)!.y, z }));
}

/** A copied page keeps its visuals' names; here every visual needs one of its own. The file's stays in `raw`. */
function nameApart(pages: Page[]): void {
  const taken = new Set<string>();
  for (const page of pages) {
    const renamed = new Map(page.visuals.filter((v) => taken.has(v.name)).map((v) => [v.name, `${page.name}/${v.name}`]));
    const now = (name: string) => renamed.get(name) ?? name;
    for (const v of page.visuals) {
      v.name = now(v.name);
      if (v.parentGroupName !== undefined) v.parentGroupName = now(v.parentGroupName);
    }
    if (renamed.size) page.visualInteractions = page.visualInteractions?.map((i) => ({ ...i, source: now(i.source), target: now(i.target) }));
    for (const v of page.visuals) taken.add(v.name);
  }
}

/** What Power BI calls a field that is summed up. What it says for the first and last value depends on the field's type. */
const SUMMED: Partial<Record<AggFn, string>> = { sum: 'Sum', avg: 'Average', median: 'Median', count: 'Count', distinctcount: 'Count' };

function nameSums(v: Visual): void {
  for (const p of Object.values(v.roles).flat()) {
    const said = p.field.kind === 'aggregation' && !p.unsupported ? SUMMED[p.field.fn] : undefined;
    if (said) p.displayName ??= `${said} of ${p.field.name}`;
  }
}

export function applyPowerBiLook(pages: Page[], theme: Theme, namedSums: boolean): void {
  nameApart(pages);
  for (const page of pages) {
    if (namedSums) page.visuals.forEach(nameSums);
    ungroup(page);
    for (const v of page.visuals) dress(v, theme);
  }
}

/** The name of a picture stored in the report that a setting points to. */
export const pictureName = (setting: Json): string | undefined => {
  const item = setting?.image?.url?.expr?.ResourcePackageItem;
  return item?.PackageName === 'RegisteredResources' && typeof item.ItemName === 'string' ? item.ItemName : undefined;
};

/** What a page has behind its visuals, from its `objects`. */
export function pageBehind(objects: Json, theme: Theme): Page['background'] {
  const p = generalFirst(coloured(objects?.background ?? [], theme))[0].properties;
  const value = (s: Json) => {
    const t = s?.expr?.Literal?.Value ?? s?.solid?.color?.expr?.Literal?.Value;
    return typeof t === 'string' ? t.replace(/^'|'$/g, '') : undefined;
  };
  const picture = pictureName(p.image);
  const colour = value(p.color);
  if (!picture && !colour) return undefined;
  const scaling = value(p.image?.image?.scaling);
  return { ...(picture ? { picture } : {}), ...(colour ? { colour } : {}), ...(scaling ? { scaling } : {}), transparency: parseFloat(value(p.transparency) ?? '0') };
}
