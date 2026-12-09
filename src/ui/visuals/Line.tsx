import type { Literal } from '../../report/types';
import { boolProp, numProp } from '../theme';
import { axisStyle, chartModel, DIMMED, EChart, highlightOnClick, SELECTED_BORDER, type ChartModel } from './BarColumn';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { useVisualData } from './useVisualData';

/** Line chart; a numeric category is drawn on a continuous axis (with categoryAxis start/end as its range). */
export function Line(props: VisualProps) {
  const data = useVisualData(props, { chart: true });
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  const m = chartModel(props, data.spec, data.result, data.highlighted, data.selected);
  if ('unsupported' in m) return <Placeholder reason={m.unsupported} />;

  const objs = props.visual.objects;
  const st = axisStyle(props);
  const continuous = m.categories.length > 0 && m.categories.every((c) => typeof c === 'number');
  const categoryAxis = continuous
    ? {
      type: 'value',
      min: numProp(objs, 'categoryAxis', 'start') ?? 'dataMin',
      max: numProp(objs, 'categoryAxis', 'end') ?? 'dataMax',
      axisLabel: { ...st.categoryLabel, formatter: (v: number) => m.categoryText[m.categories.indexOf(v)] ?? String(v) },
      splitLine: { show: false },
    }
    : { type: 'category', data: m.categoryText, boundaryGap: false, axisLabel: { ...st.categoryLabel } };
  const showMarker = boolProp(objs, 'lineStyles', 'showMarker') ?? false;
  const point = (v: Literal, i: number) => {
    const y = v === null ? '-' : v;
    const value = continuous ? [m.categories[i], y] : y;
    // The highlight's source shows its selected points emphasised.
    return m.selected?.[i] ? { value, symbol: 'circle', symbolSize: 8, itemStyle: SELECTED_BORDER } : value;
  };
  const overlay = m.series.some((s) => s.highlighted);
  const line = (s: ChartModel['series'][number], values: Literal[], opacity: number, labels: boolean) => ({
    type: 'line',
    name: s.name,
    data: values.map(point),
    color: s.color,
    lineStyle: { width: numProp(objs, 'lineStyles', 'strokeWidth') ?? 3, opacity },
    itemStyle: { opacity },
    showSymbol: showMarker || Boolean(m.selected?.some(Boolean)),
    symbolSize: (numProp(objs, 'lineStyles', 'markerSize') ?? 4) * 1.5,
    label: {
      show: labels, position: 'top', ...st.dataLabel,
      formatter: (p: { value: Literal | Literal[] }) => s.label(Array.isArray(p.value) ? p.value[1] : p.value),
    },
    tooltip: { valueFormatter: (v: Literal) => s.label(v) },
  });
  const option = {
    animation: false,
    grid: { left: 4, right: 12, top: 12, bottom: 4, containLabel: true },
    tooltip: { trigger: 'axis' },
    xAxis: categoryAxis,
    yAxis: {
      type: 'value', show: st.showValueAxis,
      axisLabel: { ...st.valueLabel, formatter: m.valueAxisLabel },
      splitLine: { show: st.gridlines, lineStyle: { color: st.gridColor } },
    },
    series: [
      ...m.series.map((s) => line(s, s.values, overlay ? DIMMED : 1, st.showDataLabels && !overlay)),
      ...m.series.filter((s) => s.highlighted).map((s) => line(s, s.highlighted!, 1, st.showDataLabels)),
    ],
  };
  return <EChart option={option} onClick={highlightOnClick(props, data.spec, m.categories)} />;
}
