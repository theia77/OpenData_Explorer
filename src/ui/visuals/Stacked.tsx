import type { Literal } from '../../report/types';
import { STACKED_CHARTS } from '../../builder/roles';
import { boolProp, strProp } from '../theme';
import {
  allNamed, axisStyle, barItem, chartLegend, chartModel, escapeHtml, highlightOnClick, legendGrid, namedAxes, type ChartModel,
} from './BarColumn';
import { Chart, hasLineAxis, type Drawn, type Shared } from './Chart';
import type { VisualProps } from './registry';
import { useVisualData, type ReadyData } from './useVisualData';

const FULL = new Set(['hundredPercentStackedBarChart', 'hundredPercentStackedColumnChart']);
const HORIZONTAL = new Set(['barChart', 'hundredPercentStackedBarChart']);

/** Text that can be read on a bar of this colour. */
export function onColour(colour: string): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colour);
  if (!m) return '#252423';
  const [r, g, b] = m.slice(1).map((h) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#252423' : '#FFFFFF';
}

/** Each series' part of its category's total, from 0 to 1; undefined when a value is negative and has no such part. */
export function shares(series: Pick<ChartModel['series'][number], 'values'>[]): (number | null)[][] | undefined {
  const at = (v: Literal) => (typeof v === 'number' ? v : 0);
  if (series.some((s) => s.values.some((v) => at(v) < 0))) return undefined;
  const totals = (series[0]?.values ?? []).map((_, i) => series.reduce((t, s) => t + at(s.values[i]), 0));
  return series.map((s) => s.values.map((v, i) => (typeof v === 'number' && totals[i] > 0 ? v / totals[i] : null)));
}

const percent = (x: number) => `${(x * 100).toFixed(1)}%`;

/**
 * Stacked and 100% stacked bars and columns, and the two line-and-column charts. Another visual's highlight filters
 * them, as it does a line chart.
 */
export function Stacked(props: VisualProps) {
  return <Chart props={props} data={useVisualData(props, { chart: 'filter' })} draw={drawStacks} />;
}

function drawStacks(props: VisualProps, data: ReadyData, shared?: Shared): Drawn | { unsupported: string } {
  const m = chartModel(props, data, shared);
  if ('unsupported' in m) return m;

  const { type, objects } = props.visual;
  const horizontal = HORIZONTAL.has(type);
  const stacked = STACKED_CHARTS.has(type);
  const parts = FULL.has(type) ? shares(m.series) : undefined;
  if (FULL.has(type) && !parts) return { unsupported: 'a 100% chart with negative values' };
  const lines = m.lines ?? [];
  const st = axisStyle(props);
  const ownLabelColour = strProp(objects, 'labels', 'color');

  const categoryAxis = {
    type: 'category', data: m.categoryText, inverse: horizontal, axisLabel: { ...st.categoryLabel, ...(shared || horizontal ? {} : allNamed(props, m)) }, axisTick: { show: false },
  };
  const valueAxis = {
    type: 'value', show: st.showValueAxis, ...(parts ? { min: 0, max: 1, interval: shared ? 0.5 : 0.25 } : shared?.scale),
    axisLabel: { ...st.valueLabel, formatter: parts ? (v: number) => `${Math.round(v * 100)}%` : m.valueAxisLabel },
    splitLine: { show: st.gridlines, lineStyle: { color: st.gridColor } },
  };
  // The line has a scale of its own unless that is turned off: a rate and an amount rarely fit one scale.
  const second = lines.length > 0 && hasLineAxis(props.visual);
  const lineAxis = {
    type: 'value', show: st.showValueAxis, position: 'right', ...shared?.lineScale,
    axisLabel: { ...st.valueLabel, formatter: m.lineAxisLabel }, splitLine: { show: false },
  };

  const bars = m.series.map((s, k) => ({
    type: 'bar',
    name: s.name,
    ...(stacked ? { stack: 'all' } : {}),
    data: s.values.map((v, i) => {
      const value = (parts ? parts[k][i] : v) ?? '-';
      const own = s.colors?.[i];
      return barItem(value, own, m.selected?.[i], stacked && own ? { label: { color: ownLabelColour ?? onColour(own) } } : {});
    }),
    itemStyle: { color: s.color },
    label: {
      show: st.showDataLabels, position: stacked ? 'inside' : 'top', ...st.dataLabel,
      ...(stacked ? { color: ownLabelColour ?? onColour(s.color) } : {}),
      formatter: (p: { dataIndex: number }) => {
        const part = parts?.[k][p.dataIndex];
        return parts ? (part ? percent(part) : '') : s.label(s.values[p.dataIndex] ?? null);
      },
    },
    // A Power BI file's label is left out where its part of the stack is lower than the text.
    labelLayout: stacked && !props.project.dataset
      ? (p: { rect: { width: number; height: number }; labelRect: { width: number; height: number } }) => ((horizontal ? p.rect.width < p.labelRect.width : p.rect.height < p.labelRect.height) ? { x: -9999 } : {})
      : { hideOverlap: true },
    tooltip: {
      valueFormatter: (v: Literal) => s.label(v),
      ...(parts ? {
        formatter: (p: { dataIndex: number }) => {
          const part = parts[k][p.dataIndex];
          return `${escapeHtml(m.categoryText[p.dataIndex])}<br/>${escapeHtml(s.name)}: <b>${escapeHtml(s.label(s.values[p.dataIndex] ?? null))}</b>${part === null ? '' : ` (${percent(part)})`}`;
        },
      } : {}),
    },
  }));
  const overlay = lines.map((s) => ({
    type: 'line',
    name: s.name,
    data: s.values.map((v) => v ?? '-'),
    color: s.color,
    lineStyle: { width: 3 },
    symbol: 'circle',
    symbolSize: 6,
    label: { show: st.showDataLabels, position: 'top', ...st.dataLabel, formatter: (p: { value: Literal }) => s.label(p.value) },
    labelLayout: { hideOverlap: true },
    tooltip: { valueFormatter: (v: Literal) => s.label(v) },
    ...(second ? { yAxisIndex: 1 } : {}),
  }));
  // What each stack adds up to, over it: a line without a line or points, which only carries the numbers.
  const sums = stacked && !parts && boolProp(objects, 'totals', 'show') === true
    ? m.categories.map((_, i) => m.series.reduce<number | null>((t, s) => (typeof s.values[i] === 'number' ? (t ?? 0) + (s.values[i] as number) : t), null)) : undefined;
  const totals = sums ? [{
    type: 'line', name: 'Total', data: sums.map((v) => v ?? '-'), silent: true, symbol: 'circle', symbolSize: 1, itemStyle: { opacity: 0 }, lineStyle: { opacity: 0 }, tooltip: { show: false },
    label: { show: true, opacity: 1, position: horizontal ? 'right' : 'top', ...st.dataLabel, formatter: (p: { dataIndex: number }) => m.series[0].label(sums[p.dataIndex]) },
    labelLayout: { hideOverlap: true },
  }] : [];
  const legend = shared ? undefined : chartLegend(props, m);
  const values = second ? [valueAxis, lineAxis] : valueAxis;
  const plain = {
    grid: legendGrid(props, legend, { left: 4, right: horizontal ? (shared ? 14 : 24) : 8, top: horizontal ? 4 : shared ? 6 : 20, bottom: 4 }),
    tooltip: { trigger: lines.length ? 'axis' : 'item' },
    ...(legend ? { legend } : {}),
    xAxis: horizontal ? valueAxis : categoryAxis,
    yAxis: horizontal ? categoryAxis : values,
    series: [...bars, ...overlay, ...totals],
  };
  const option = shared ? plain : namedAxes(props, data, m, plain, horizontal);
  // As in the other charts, a click with a legend would select two things at once.
  return { option, onClick: m.legend ? undefined : highlightOnClick(props, data.spec, m.categories) };
}
