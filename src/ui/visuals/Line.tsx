import type { Literal } from '../../report/types';
import { STACKED_AREAS } from '../../builder/roles';
import { boolProp, numProp } from '../theme';
import { percent } from './additive';
import {
  axisStyle, chartLegend, chartModel, highlightOnClick, legendGrid, SELECTED_BORDER, valueText, type ChartModel,
} from './BarColumn';
import { Chart, type Drawn, type Shared } from './Chart';
import type { VisualProps } from './registry';
import { shares } from './Stacked';
import { extrasOf, forecastSeries, NO_EXTRAS, readOut, trendSeries } from './trendLines';
import { fieldFormat, roleItems, useVisualData, type ReadyData } from './useVisualData';

/** How opaque an area chart's fill is (Power BI draws it light, so overlapping series stay readable). */
export const AREA_OPACITY = 0.35;
const STACKED_OPACITY = 0.7;

/**
 * Line and area charts. An area chart fills under each line and its series overlap; the two stacked ones stand on top
 * of each other, a missing value taking no room, over their categories side by side. On the others a numeric
 * category is drawn on a continuous axis (with categoryAxis start/end as its range).
 */
export function Line(props: VisualProps) {
  return <Chart props={props} data={useVisualData(props, { chart: 'filter' })} draw={drawLines} />;
}

function drawLines(props: VisualProps, data: ReadyData, shared?: Shared): Drawn | { unsupported: string } {
  // Another visual's highlight arrives as a filter (no overlay); the source keeps all points, selected ones emphasised.
  const m = chartModel(props, data, shared);
  if ('unsupported' in m) return m;

  const objs = props.visual.objects;
  const { type } = props.visual;
  const stacked = STACKED_AREAS.has(type);
  const area = type === 'areaChart' || stacked;
  const full = type === 'hundredPercentStackedAreaChart';
  const parts = full ? shares(m.series) : undefined;
  if (full && !parts) return { unsupported: 'a 100% chart with negative values' };
  const st = axisStyle(props);
  const continuous = !stacked && m.categories.length > 0 && m.categories.every((c) => typeof c === 'number');
  const extras = shared ? NO_EXTRAS : extrasOf(props, m);
  // A forecast adds its own categories to the right.
  const categories = [...m.categories, ...(extras.forecast?.categories ?? [])];
  const catFs = fieldFormat(props.project.model, roleItems(data.spec, 'Category')[0].field);
  const categoryText = [...m.categoryText, ...(extras.forecast?.categories ?? []).map((c) => valueText(c, catFs, props.grouping))];
  const categoryAxis = continuous
    ? {
      type: 'value',
      min: numProp(objs, 'categoryAxis', 'start') ?? (shared ? Math.min(...m.categories as number[]) : 'dataMin'),
      max: numProp(objs, 'categoryAxis', 'end') ?? (shared ? Math.max(...m.categories as number[]) : 'dataMax'),
      axisLabel: { ...st.categoryLabel, formatter: (v: number) => categoryText[categories.indexOf(v)] ?? String(v) },
      splitLine: { show: false },
    }
    : { type: 'category', data: categoryText, boundaryGap: false, axisLabel: { ...st.categoryLabel } };
  const showMarker = boolProp(objs, 'lineStyles', 'showMarker') ?? false;
  const point = (v: Literal, i: number) => {
    const y = v === null ? (stacked ? 0 : '-') : v;
    const value = continuous ? [m.categories[i], y] : y;
    // The highlight's source shows its selected points emphasised.
    return m.selected?.[i] ? { value, symbol: 'circle', symbolSize: 8, itemStyle: SELECTED_BORDER } : value;
  };
  /** What a point says: the value itself, and its part of the whole in a 100% chart. */
  const says = (s: ChartModel['series'][number], k: number, i: number) => {
    const part = parts?.[k][i];
    return `${s.label(s.values[i] ?? null)}${typeof part === 'number' ? ` (${percent(part)})` : ''}`;
  };
  const line = (s: ChartModel['series'][number], values: Literal[], labels: boolean, k: number) => ({
    type: 'line',
    name: s.name,
    data: values.map(point),
    color: s.color,
    lineStyle: { width: numProp(objs, 'lineStyles', 'strokeWidth') ?? (stacked ? 1.5 : 3), opacity: 1 },
    itemStyle: { opacity: 1 },
    showSymbol: showMarker || Boolean(m.selected?.some(Boolean)),
    symbolSize: (numProp(objs, 'lineStyles', 'markerSize') ?? 4) * 1.5,
    label: {
      show: labels, position: 'top', ...st.dataLabel,
      formatter: (p: { value: Literal | Literal[]; dataIndex: number }) => (parts ? percent(parts[k][p.dataIndex] ?? 0) : stacked ? s.label(s.values[p.dataIndex] ?? null) : s.label(Array.isArray(p.value) ? p.value[1] : p.value)),
    },
    tooltip: { valueFormatter: (v: Literal, i: number) => (stacked ? says(s, k, i) : s.label(v)) },
    ...(stacked ? { stack: 'all', stackStrategy: 'all' } : {}),
    ...(area ? { areaStyle: { color: s.color, opacity: stacked ? STACKED_OPACITY : AREA_OPACITY } } : {}),
  });
  const legend = shared ? undefined : chartLegend(props, m);
  const place = continuous ? (i: number) => categories[i] : undefined;
  const more = Boolean(extras.trends || extras.forecast);
  const option = {
    grid: legendGrid(props, legend, { left: 4, right: 12, top: 12, bottom: 4 }),
    tooltip: {
      trigger: 'axis',
      ...(more ? {
        formatter: (ps: { seriesType: string; dataIndex: number }[]) => {
          const at = ps.find((p) => p.seriesType === 'line');
          return at ? readOut(m, categoryText, extras, at.dataIndex) : '';
        },
      } : {}),
    },
    ...(legend ? { legend } : {}),
    xAxis: categoryAxis,
    yAxis: {
      type: 'value', show: st.showValueAxis, ...(parts ? { min: 0, max: 1, interval: shared ? 0.5 : 0.25 } : shared?.scale),
      axisLabel: { ...st.valueLabel, formatter: parts ? (v: number) => `${Math.round(v * 100)}%` : m.valueAxisLabel },
      splitLine: { show: st.gridlines, lineStyle: { color: st.gridColor } },
    },
    series: [
      ...m.series.map((s, k) => line(s, parts ? parts[k] : s.values, st.showDataLabels, k)),
      ...trendSeries(props, m, extras.trends, place),
      ...(extras.forecast ? forecastSeries(m, extras.forecast, place ?? ((i) => i), continuous) : []),
    ],
  };
  // A click on a legend chart would select a category and a legend value together, which a highlight cannot hold.
  return { option, notes: extras.notes, onClick: m.legend ? undefined : highlightOnClick(props, data.spec, m.categories) };
}
