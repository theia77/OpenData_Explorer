import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, CustomChart, LineChart, PieChart, ScatterChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { LabelLayout } from 'echarts/features';
import { SVGRenderer } from 'echarts/renderers';
import { formatValue, formatWithUnits } from '../../format/format';
import type { Literal } from '../../report/types';
import type { VisualSpec } from '../../query/visualQuery';
import { pivotLookup, pivotSeries } from '../../query/series';
import { cellText } from '../data/cell';
import { literalKey, sameLiteral } from '../interaction';
import { withChartDefaults } from './chartDefaults';
import { seriesColorOf, type SeriesKey } from '../../builder/format';
import { colourFor, paintOf, paintsBars, rangeOfValues } from '../../builder/conditional';
import { sameFieldRef } from '../../builder/report';
import { STACKED_AREAS, STACKED_CHARTS } from '../../builder/roles';
import { measureKey } from '../../report/measureKey';
import { boolProp, numProp, ruleColour, strProp, themeColor } from '../theme';
import { allNames, widest, withAxisNames } from './axisNames';
import { Chart, type Drawn, type Shared } from './Chart';
import type { VisualProps } from './registry';
import { extrasOf, NO_EXTRAS, trendSeries } from './trendLines';
import { fieldFormat, labelFormat, roleItems, scaleMaxOf, useVisualData, type LabelFormat, type ReadyData } from './useVisualData';

echarts.use([BarChart, CustomChart, LineChart, PieChart, ScatterChart, GridComponent, TooltipComponent, LegendComponent, LabelLayout, SVGRenderer]);

/** Points (Power BI font sizes) to CSS pixels, as ECharts takes them. */
export const px = (ptSize: number | undefined) => (ptSize === undefined ? undefined : (ptSize * 4) / 3);

/** An ECharts instance with the SVG renderer, resized with its box. `onClick` receives the clicked data index and whether Ctrl (Cmd) was held. */
export function EChart({ option, onClick }: { option: echarts.EChartsCoreOption; onClick?: (dataIndex: number, additive: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<ReturnType<typeof echarts.init>>();
  const click = useRef(onClick);
  click.current = onClick;

  useEffect(() => {
    const c = echarts.init(box.current!, undefined, { renderer: 'svg' });
    chart.current = c;
    c.on('click', (p: { dataIndex?: number; event?: { event?: { ctrlKey?: boolean; metaKey?: boolean } } }) => {
      const e = p.event?.event;
      if (p.dataIndex !== undefined) click.current?.(p.dataIndex, Boolean(e?.ctrlKey || e?.metaKey));
    });
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => c.resize());
    ro?.observe(box.current!);
    return () => {
      ro?.disconnect();
      c.dispose();
      chart.current = undefined;
    };
  }, []);
  useEffect(() => { chart.current?.setOption(withChartDefaults(option as Record<string, unknown>), true); }, [option]);

  return <div ref={box} style={{ width: '100%', height: '100%' }} />;
}

/** What bar, column, line and area charts share: categories, one series per measure (or legend value), labels and colours. */
export interface ChartModel {
  categories: Literal[];
  categoryText: string[];
  /** The lines of a line-and-column chart, and the labels of their axis. */
  lines?: ChartModel['series'];
  lineAxisLabel?: (v: number) => string;
  series: {
    name: string; values: Literal[]; color: string; formatString?: string; label: (v: Literal) => string;
    /** What this series' own colour is stored under. */
    key: SeriesKey;
    /** The highlighted values per category (another visual's highlight), drawn over `values`. */
    highlighted?: Literal[];
    /** The colour of each bar that follows its value; the others have the series' colour. */
    colors?: (string | undefined)[];
  }[];
  /** Per category: whether it is selected in this chart (the highlight's source). */
  selected?: boolean[];
  valueAxisLabel: (v: number) => string;
  /** Set for a chart with a legend: its series are the legend field's values, named in a legend. */
  legend?: { title: string };
}

/** Opacity of a chart's base series under another visual's highlight, as Power BI draws it. */
export const DIMMED = 0.4;

/** "(Blank)" for BLANK, else the value in the field's format. */
export const valueText = (v: Literal, fs: string | undefined, grouping: VisualProps['grouping']) =>
  (v === null ? '(Blank)' : typeof v === 'string' && fs === undefined ? cellText(v) : formatValue(v, fs, grouping));

export { measureKey };

/** Builds the chart model from the query result(s), or the reason the chart cannot be drawn exactly. */
export function chartModel(props: VisualProps, data: ReadyData, shared?: Shared): ChartModel | { unsupported: string } {
  const { project, visual, grouping } = props;
  const { spec, result, highlighted, selected } = data;
  const objs = visual.objects;
  const [cat] = roleItems(spec, 'Category');
  const ys = roleItems(spec, 'Y');
  const [ser] = roleItems(spec, 'Series');
  if (!cat || ys.length === 0) return { unsupported: 'chart without a category and a value' };
  const fmt: LabelFormat | { unsupported: string } = labelFormat(objs, 'labels', grouping);
  if ('unsupported' in fmt) return fmt;
  const catFs = fieldFormat(project.model, cat.field);
  const theme = project.report.theme;

  let categories: Literal[];
  let series: ChartModel['series'];
  if (ser) {
    if (!data.categories) return { unsupported: 'legend without category totals' };
    const p = pivotSeries(spec, result, data.categories);
    if ('unsupported' in p) return p;
    const hl = highlighted && pivotLookup(spec, p, highlighted);
    const fs = fieldFormat(project.model, ys[0].field);
    const serFs = fieldFormat(project.model, ser.field);
    // One measure: one display unit for all its series.
    const scaleMax = scaleMaxOf(p.series.flatMap((x) => x.values));
    categories = p.categories;
    series = p.series.map((x, i) => {
      const key = { table: ser.field.table, column: ser.field.name, value: x.value };
      return {
      name: valueText(x.value, serFs, grouping),
      values: x.values,
      key,
      color: seriesColorOf(objs, key) ?? themeColor(theme, i),
      formatString: fs,
      label: (v: Literal) => fmt(v, fs, scaleMax),
      ...(hl ? { highlighted: hl[i] } : {}),
      };
    });
    if (new Set(series.map((x) => x.name)).size !== series.length) return { unsupported: 'two legend values that show as the same text' };
  } else {
    categories = result.rows.map((r) => r[cat.key] ?? null);
    const fill = strProp(objs, 'dataPoint', 'fill');
    // Highlighted rows by category; a category the highlight leaves out has no highlighted value. Text categories match
    // ignoring case: each query labels a group with its own MIN, so one group can be "DELTA" in one and "Delta" in the other.
    const hRows = highlighted && new Map(highlighted.rows.map((r) => [literalKey(r[cat.key] ?? null), r]));
    const painted = paintsBars(visual) ? paintOf(visual, 'fill') : undefined;
    const by = painted && [...ys, ...roleItems(spec, 'Y2')].find((y) => sameFieldRef(y.field, painted.by));
    const follows = by && result.rows.map((r) => r[by.key] ?? null);
    const range = follows && rangeOfValues(shared ? shared.rows.map((r) => r[by.key]) : follows);
    series = ys.map((y, i) => {
      const values = result.rows.map((r) => r[y.key] ?? null);
      const fs = fieldFormat(project.model, y.field);
      const scaleMax = scaleMaxOf(values);
      return {
        name: y.displayName,
        values,
        key: { measure: measureKey(y.field) },
        color: seriesColorOf(objs, { measure: measureKey(y.field) }) ?? (ys.length === 1 ? fill : undefined) ?? themeColor(theme, i),
        formatString: fs,
        label: (v: Literal) => fmt(v, fs, scaleMax),
        ...(follows ? { colors: follows.map((v) => colourFor(painted!.paint, v, range)) } : {}),
        ...(hRows ? { highlighted: categories.map((c) => hRows.get(literalKey(c))?.[y.key] ?? null) } : {}),
      };
    });
  }
  // A line-and-column chart's lines: never split by the legend, so with one they come from the category totals.
  const lineRows = ser ? data.categories!.rows : result.rows;
  const lines: ChartModel['series'] = roleItems(spec, 'Y2').map((y, i) => {
    const values = lineRows.map((r) => r[y.key] ?? null);
    const fs = fieldFormat(project.model, y.field);
    const scaleMax = scaleMaxOf(values);
    const key = { measure: measureKey(y.field) };
    return {
      name: y.displayName, values, key, color: seriesColorOf(objs, key) ?? themeColor(theme, series.length + i), formatString: fs,
      label: (v: Literal) => fmt(v, fs, scaleMax),
    };
  });
  const lineMax = shared?.lineMax ?? Math.max(0, ...lines.map((s) => scaleMaxOf(s.values)));
  // Stacked series share one scale that reaches the height of the whole stack.
  const stackMax = () => Math.max(0, ...categories.map((_, i) => series.reduce((t, s) => {
    const v = s.values[i];
    return t + (typeof v === 'number' ? Math.abs(v) : 0);
  }, 0)));
  const axisMax = shared?.axisMax !== undefined ? shared.axisMax : STACKED_CHARTS.has(visual.type) || STACKED_AREAS.has(visual.type) || visual.type === 'ribbonChart' ? stackMax() : Math.max(0, ...series.map((s) => scaleMaxOf(s.values)));
  const axisFs = series[0]?.formatString ?? fieldFormat(project.model, ys[0].field);
  // Labels are formatted later, inside the chart: a format that cannot be honoured (it depends on the series'
  // display unit, not on the value) fails the whole chart now.
  try {
    for (const s of [...series, ...lines]) s.label(scaleMaxOf(s.values));
    if (lines.length) formatWithUnits(lineMax, lines[0].formatString, 'auto', undefined, grouping, lineMax);
    formatWithUnits(axisMax, axisFs, 'auto', undefined, grouping, axisMax);
  } catch (e) {
    return { unsupported: e instanceof Error ? e.message : String(e) };
  }
  return {
    categories,
    categoryText: categories.map((c) => valueText(c, catFs, grouping)),
    series,
    ...(selected ? { selected: categories.map((c) => selected.some((v) => sameLiteral(v, c))) } : {}),
    valueAxisLabel: (v) => formatWithUnits(v, axisFs, 'auto', undefined, grouping, axisMax),
    ...(ser ? { legend: { title: ser.displayName } } : {}),
    ...(lines.length ? { lines, lineAxisLabel: (v: number) => formatWithUnits(v, lines[0].formatString, 'auto', undefined, grouping, lineMax) } : {}),
  };
}

/** The legend of a chart with more than one series, or with a legend field; undefined when there is nothing to tell apart. */
export function chartLegend(props: VisualProps, m: ChartModel) {
  const names = [...m.series, ...(m.lines ?? [])].map((s) => s.name);
  return m.legend || names.length > 1 ? legendOption(props, names) : undefined;
}

/** The ECharts legend of a chart with a legend (series named by the legend field's values), or undefined. */
export function legendOption(props: VisualProps, names: string[]) {
  if (!(boolProp(props.visual.objects, 'legend', 'show') ?? true)) return undefined;
  const label = props.project.report.theme.textClasses.label ?? {};
  const position = legendPosition(props);
  // Power BI's own places for it: TopRight, BottomCenter and so on.
  const along = position.endsWith('Right') ? { right: 0 } : position.endsWith('Center') ? { left: 'center' } : { left: 0 };
  const place = position.startsWith('Right') ? { orient: 'vertical', right: 0, top: 'middle' }
    : position.startsWith('Bottom') ? { bottom: 0, ...along } : { top: 0, ...along };
  const color = strProp(props.visual.objects, 'legend', 'labelColor') ?? label.color;
  return {
    show: true, type: 'scroll', ...place, data: names, selectedMode: false,
    textStyle: { color, fontSize: px(numProp(props.visual.objects, 'legend', 'fontSize') ?? label.fontSize) },
    // The arrows of a legend too long for its chart.
    pageTextStyle: { color: label.color }, pageIconColor: label.color, pageIconInactiveColor: '#8A8886',
  };
}

/** Text for an ECharts tooltip formatter, which renders HTML. */
export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Space above or below the plot for the legend, and beside it for one on the right. */
export const LEGEND_SPACE = 28;
const LEGEND_WIDTH = 120;

export const legendPosition = (props: VisualProps) => strProp(props.visual.objects, 'legend', 'position') ?? 'Top';

/** The plot's margins with room made for the legend, when there is one. */
export function legendGrid(props: VisualProps, legend: unknown, margins: { left: number; right: number; top: number; bottom: number }) {
  const at = legend ? legendPosition(props) : undefined;
  return {
    ...margins,
    top: margins.top + (at?.startsWith('Top') ? LEGEND_SPACE : 0),
    bottom: margins.bottom + (at?.startsWith('Bottom') ? LEGEND_SPACE : 0),
    right: margins.right + (at?.startsWith('Right') ? LEGEND_WIDTH : 0),
    containLabel: true,
  };
}

/** Axis, label and grid options read from the visual's objects. */
export function axisStyle(props: VisualProps) {
  const objs = props.visual.objects;
  const label = props.project.report.theme.textClasses.label ?? {};
  return {
    showValueAxis: boolProp(objs, 'valueAxis', 'show') ?? true,
    gridlines: boolProp(objs, 'valueAxis', 'gridlineShow') ?? true,
    gridColor: strProp(objs, 'valueAxis', 'gridlineColor') ?? ruleColour(props.project.report.theme),
    valueLabel: { color: strProp(objs, 'valueAxis', 'labelColor') ?? label.color, fontSize: px(numProp(objs, 'valueAxis', 'fontSize') ?? label.fontSize) },
    categoryLabel: { color: strProp(objs, 'categoryAxis', 'labelColor') ?? label.color, fontSize: px(numProp(objs, 'categoryAxis', 'fontSize') ?? label.fontSize) },
    showDataLabels: boolProp(objs, 'labels', 'show') ?? false,
    dataLabel: { color: strProp(objs, 'labels', 'color') ?? label.color, fontSize: px(numProp(objs, 'labels', 'fontSize') ?? label.fontSize) },
  };
}

/** Names every column of a Power BI file's chart when there is room: left to itself the chart library skips some too soon. */
export function allNamed(props: VisualProps, m: ChartModel): { interval?: 0 } {
  const room = (props.visual.width - 70) / (m.categoryText.length || 1);
  const size = axisStyle(props).categoryLabel.fontSize ?? 12;
  return !props.project.dataset && widest(m.categoryText).length * size * 0.55 <= room ? { interval: 0 } : {};
}

/** A chart's option with the names of its category and its values beside the axes, where the report asks for them. */
export function namedAxes(props: VisualProps, data: ReadyData, m: ChartModel, option: Record<string, unknown>, horizontal = false) {
  const top = Math.max(0, ...m.series.map((s) => scaleMaxOf(s.values)));
  const cat = { card: 'categoryAxis', name: roleItems(data.spec, 'Category')[0].displayName, widest: widest(m.categoryText) };
  const val = { card: 'valueAxis', name: allNames(roleItems(data.spec, 'Y').map((y) => y.displayName)), widest: m.valueAxisLabel(top) };
  return horizontal ? withAxisNames(props, option, val, cat) : withAxisNames(props, option, cat, val);
}

/** Clicking a category highlights it on the page (Ctrl-click adds it); clicking the same one again clears. */
export function highlightOnClick(props: VisualProps, spec: VisualSpec, categories: Literal[]) {
  const [cat] = roleItems(spec, 'Category');
  return (i: number, additive: boolean) => props.dispatch({
    type: 'highlight', source: props.visual.name, field: cat.field, value: categories[i], additive,
  });
}

/** The emphasis of a selected data point in the highlight's source chart. */
export const SELECTED_BORDER = { borderColor: '#252423', borderWidth: 2 };

const barValue = (v: Literal) => (v === null ? '-' : v);

/** A bar's data: its value, with a colour of its own and the border of a selected one where it has them. */
export function barItem(value: Literal, color: string | undefined, selected: boolean | undefined, extra: object = {}) {
  if (!color && !selected) return value;
  return { value, itemStyle: { ...(color ? { color } : {}), ...(selected ? SELECTED_BORDER : {}) }, ...(color ? extra : {}) };
}

/** Clustered bar (horizontal) and column (vertical) charts. */
export function BarColumn(props: VisualProps) {
  return <Chart props={props} data={useVisualData(props, { chart: 'split' })} draw={drawBars} />;
}

function drawBars(props: VisualProps, data: ReadyData, shared?: Shared): Drawn | { unsupported: string } {
  const m = chartModel(props, data, shared);
  if ('unsupported' in m) return m;

  const horizontal = props.visual.type === 'clusteredBarChart';
  const st = axisStyle(props);
  const categoryAxis = {
    type: 'category', data: m.categoryText, inverse: horizontal,
    axisLabel: { ...st.categoryLabel, ...(shared || horizontal ? {} : allNamed(props, m)) }, axisTick: { show: false },
  };
  const valueAxis = {
    type: 'value', show: st.showValueAxis, ...shared?.scale,
    axisLabel: { ...st.valueLabel, formatter: m.valueAxisLabel },
    splitLine: { show: st.gridlines, lineStyle: { color: st.gridColor } },
  };
  const overlay = m.series.some((s) => s.highlighted);
  // The highlighted bars sit on a hidden copy of the category axis, so each covers its base bar exactly.
  const categoryAxes = overlay ? [categoryAxis, { ...categoryAxis, show: false }] : categoryAxis;
  const label = (s: ChartModel['series'][number], show: boolean) => ({
    show, position: horizontal ? 'right' : 'top', ...st.dataLabel,
    formatter: (p: { value: Literal }) => s.label(p.value),
  });
  const onAxis = (i: number) => (horizontal ? { yAxisIndex: i } : { xAxisIndex: i });
  const base = m.series.map((s) => ({
    type: 'bar',
    name: s.name,
    data: s.values.map((v, i) => barItem(barValue(v), s.colors?.[i], m.selected?.[i])),
    itemStyle: { color: s.color, opacity: overlay ? DIMMED : 1 },
    label: label(s, st.showDataLabels && !overlay),
    tooltip: { valueFormatter: (v: Literal) => s.label(v) },
    ...(overlay ? onAxis(0) : {}),
  }));
  const highlights = m.series.filter((s) => s.highlighted).map((s) => ({
    type: 'bar',
    name: s.name,
    data: s.highlighted!.map((v, i) => barItem(barValue(v), s.colors?.[i], false)),
    itemStyle: { color: s.color },
    label: label(s, st.showDataLabels),
    tooltip: { valueFormatter: (v: Literal) => s.label(v) },
    ...onAxis(1),
  }));
  const legend = shared ? undefined : chartLegend(props, m);
  const extras = shared ? NO_EXTRAS : extrasOf(props, m);
  const top = horizontal ? 4 : 20;
  const plain = {
    grid: legendGrid(props, legend, { left: 4, right: !horizontal ? 8 : shared && !st.showDataLabels ? 14 : 48, top: shared && !st.showDataLabels ? 6 : top, bottom: 4 }),
    tooltip: { trigger: 'item' },
    ...(legend ? { legend } : {}),
    xAxis: horizontal ? valueAxis : categoryAxes,
    yAxis: horizontal ? categoryAxes : valueAxis,
    series: [...base, ...highlights, ...trendSeries(props, m, extras.trends)],
  };
  const option = shared ? plain : namedAxes(props, data, m, plain, horizontal);
  // A click on a legend chart would select a category and a legend value together, which a highlight cannot hold.
  return { option, notes: extras.notes, onClick: m.legend ? undefined : highlightOnClick(props, data.spec, m.categories) };
}
