import { formatWithUnits } from '../../format/format';
import type { Literal } from '../../report/types';
import { literalKey, sameLiteral } from '../interaction';
import { straightLine } from '../../query/trend';
import { boolProp, numProp, strProp, themeColor } from '../theme';
import { seriesColorOf } from '../../builder/format';
import { MAX_SERIES } from '../../query/series';
import { withAxisNames } from './axisNames';
import { axisStyle, DIMMED, EChart, escapeHtml, highlightOnClick, legendGrid, legendOption, SELECTED_BORDER, valueText } from './BarColumn';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { trendWanted, WithNotes } from './trendLines';
import { fieldFormat, labelFormat, roleItems, scaleMaxOf, useVisualData, type ReadyData } from './useVisualData';

export interface ScatterModel {
  points: { category: Literal; name: string; x: number; y: number; xLabel: string; yLabel: string; selected: boolean; series?: number; size?: number }[];
  /** The legend's values, in order, with their colours. */
  series?: { name: string; color: string }[];
  sizeName?: string;
  xName: string;
  yName: string;
  /** Rows with a BLANK X or Y: they have no position, so they are not drawn (and the chart says so). */
  blank: number;
  anySelected: boolean;
  xAxisLabel: (v: number) => string;
  yAxisLabel: (v: number) => string;
  /** Points can be clicked to highlight their Details value. */
  clickable: boolean;
}

/** The points of a scatter chart (one per Details value, or one in all), or the reason they cannot be drawn exactly. */
export function scatterModel(props: VisualProps, data: ReadyData): ScatterModel | { unsupported: string } {
  const { project, visual, grouping } = props;
  const [cat] = roleItems(data.spec, 'Category');
  const [xi] = roleItems(data.spec, 'X');
  const [yi] = roleItems(data.spec, 'Y');
  if (!xi || !yi) return { unsupported: 'scatter chart without an X and a Y value' };
  const [ser] = roleItems(data.spec, 'Series');
  const [zi] = roleItems(data.spec, 'Size');
  const fmt = labelFormat(visual.objects, 'labels', grouping);
  if ('unsupported' in fmt) return fmt;
  const rows = data.result.rows;
  const xs = rows.map((r) => r[xi.key] ?? null);
  const ys = rows.map((r) => r[yi.key] ?? null);
  if ([...xs, ...ys].some((v) => v !== null && typeof v !== 'number')) return { unsupported: 'scatter chart values that are not numbers' };
  const xFs = fieldFormat(project.model, xi.field);
  const yFs = fieldFormat(project.model, yi.field);
  const catFs = cat && fieldFormat(project.model, cat.field);
  const xMax = scaleMaxOf(xs);
  const yMax = scaleMaxOf(ys);
  const zs = zi && rows.map((r) => r[zi.key] ?? null);
  if (zs?.some((v) => v !== null && (typeof v !== 'number' || v < 0))) return { unsupported: 'scatter chart sizes that are not numbers from zero up' };
  const keys = ser ? [...new Map(rows.map((r) => [literalKey(r[ser.key] ?? null), r[ser.key] ?? null])).entries()].sort(([, a], [, b]) => (a === null ? -1 : b === null ? 1 : 0)) : [];
  if (keys.length > MAX_SERIES) return { unsupported: `a legend with more than ${MAX_SERIES} values` };
  const points: ScatterModel['points'] = [];
  let blank = 0;
  try {
    rows.forEach((r, i) => {
      const x = xs[i];
      const y = ys[i];
      if (x === null || y === null) { blank++; return; }
      const category = cat ? r[cat.key] ?? null : null;
      points.push({
        category,
        name: cat ? valueText(category, catFs, grouping) : '',
        x: x as number,
        y: y as number,
        xLabel: fmt(x, xFs, xMax),
        yLabel: fmt(y, yFs, yMax),
        ...(ser ? { series: keys.findIndex(([k]) => k === literalKey(r[ser.key] ?? null)) } : {}),
        ...(zs ? { size: (zs[i] as number | null) ?? 0 } : {}),
        selected: cat !== undefined && (data.selected?.some((s) => sameLiteral(s, category)) ?? false),
      });
    });
    formatWithUnits(xMax, xFs, 'auto', undefined, grouping, xMax);
    formatWithUnits(yMax, yFs, 'auto', undefined, grouping, yMax);
  } catch (e) {
    return { unsupported: e instanceof Error ? e.message : String(e) };
  }
  return {
    points,
    xName: xi.displayName,
    yName: yi.displayName,
    blank,
    anySelected: points.some((p) => p.selected),
    xAxisLabel: (v) => formatWithUnits(v, xFs, 'auto', undefined, grouping, xMax),
    yAxisLabel: (v) => formatWithUnits(v, yFs, 'auto', undefined, grouping, yMax),
    clickable: cat !== undefined,
    ...(ser ? {
      series: keys.map(([, value], i) => ({
        name: valueText(value, fieldFormat(project.model, ser.field), grouping),
        color: seriesColorOf(visual.objects, { table: ser.field.table, column: ser.field.name, value }) ?? themeColor(project.report.theme, i),
      })),
    } : {}),
    ...(zi ? { sizeName: zi.displayName } : {}),
  };
}

/** In pixels across, as Power BI draws it until told otherwise. */
const LARGEST_BUBBLE = 26;

/** Scatter chart: X and Y values per Details value; clicking a point highlights it. */
export function Scatter(props: VisualProps) {
  // Another visual's highlight arrives as a filter; the source keeps all points, the selected ones emphasised.
  const data = useVisualData(props, { chart: 'filter' });
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  const m = scatterModel(props, data);
  if ('unsupported' in m) return <Placeholder reason={m.unsupported} />;

  const objs = props.visual.objects;
  const st = axisStyle(props);
  const color = strProp(objs, 'dataPoint', 'fill') ?? themeColor(props.project.report.theme, 0);
  const valueAxis = (label: (v: number) => string, style: typeof st.valueLabel) => ({
    type: 'value', scale: true,
    axisLabel: { ...style, formatter: label },
    splitLine: { show: st.gridlines, lineStyle: { color: st.gridColor } },
  });
  const tip = (p: (typeof m.points)[number]) => [
    ...(p.name ? [escapeHtml(p.name)] : []),
    ...(p.series === undefined ? [] : [escapeHtml(m.series![p.series].name)]),
    `${escapeHtml(m.xName)}: ${escapeHtml(p.xLabel)}`,
    `${escapeHtml(m.yName)}: ${escapeHtml(p.yLabel)}`,
  ].join('<br/>');
  const wanted = trendWanted(props, 1);
  const line = wanted ? straightLine(m.points) : undefined;
  const xs = m.points.map((p) => p.x);
  const ends = [Math.min(...xs), Math.max(...xs)];
  const lineColor = strProp(objs, 'trend', 'lineColor') ?? color;
  const legend = m.series && legendOption(props, m.series.map((s) => s.name));
  const largest = Math.max(0, ...m.points.map((p) => p.size ?? 0));
  // The area of a point stands for its size.
  const across = (size: number | undefined) => (size === undefined || largest === 0 ? undefined : Math.max(3, LARGEST_BUBBLE * (1 + (numProp(objs, 'bubbles', 'bubbleSize') ?? 0) / 100) * Math.sqrt(size / largest)));
  const plain = {
    ...(legend ? { legend } : {}),
    grid: legendGrid(props, legend, { left: 8, right: 16, top: 16, bottom: 8 }),
    tooltip: { trigger: 'item', formatter: (p: { dataIndex: number }) => tip(m.points[p.dataIndex]) },
    xAxis: valueAxis(m.xAxisLabel, st.categoryLabel),
    yAxis: valueAxis(m.yAxisLabel, st.valueLabel),
    series: [{
      type: 'scatter',
      symbolSize: 10,
      data: m.points.map((p) => ({
        value: [p.x, p.y],
        ...(p.size === undefined ? {} : { symbolSize: across(p.size) }),
        itemStyle: { color: p.series === undefined ? color : m.series![p.series].color, opacity: m.anySelected && !p.selected ? DIMMED : 1, ...(p.selected ? SELECTED_BORDER : {}) },
      })),
      label: {
        show: (boolProp(objs, 'labels', 'show') ?? false) && m.clickable, position: 'right', ...st.dataLabel,
        formatter: (p: { dataIndex: number }) => m.points[p.dataIndex].name,
      },
    },
    // The legend takes its names and colours from series: these have no points of their own.
    ...(m.series ?? []).map((s) => ({ type: 'scatter', name: s.name, data: [], itemStyle: { color: s.color } })),
    ...(line ? [{
      type: 'line', id: 'trend 0', name: 'Trend', data: ends.map((x) => [x, line(x)]), showSymbol: false, silent: true, z: 5, color: lineColor,
      lineStyle: { width: 2, type: [2, 4], cap: 'round', color: lineColor }, tooltip: { show: false },
    }] : [])],
  };
  const top = (values: number[]) => values.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
  const option = withAxisNames(
    props, plain, { card: 'categoryAxis', name: m.xName }, { card: 'valueAxis', name: m.yName, widest: m.yAxisLabel(top(m.points.map((p) => p.y))) },
  );
  const notes = [
    ...(m.blank > 0 ? [`${m.blank === 1 ? '1 point has' : `${m.blank} points have`} a blank X or Y value and ${m.blank === 1 ? 'is' : 'are'} not shown`] : []),
    ...(wanted && !line ? ['A trend line needs at least 3 points at different places along the bottom'] : []),
  ];
  return (
    <WithNotes notes={notes}>
      <EChart option={option} onClick={m.clickable ? highlightOnClick(props, data.spec, m.points.map((p) => p.category)) : undefined} />
    </WithNotes>
  );
}
