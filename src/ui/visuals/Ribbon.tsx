import type { Literal } from '../../report/types';
import { strProp } from '../theme';
import { axisStyle, chartLegend, chartModel, EChart, escapeHtml, highlightOnClick, legendGrid, type ChartModel } from './BarColumn';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { onColour } from './Stacked';
import { useVisualData } from './useVisualData';

export interface RibbonPart { from: number; to: number; rank: number }

/**
 * Where each series stands in each category's column: the largest on top, so a ribbon that rises has overtaken another.
 * Undefined where a series has no value; no picture at all when a value is negative.
 */
export function ribbonParts(series: Pick<ChartModel['series'][number], 'values'>[]): (RibbonPart | undefined)[][] | undefined {
  const at = (v: Literal) => (typeof v === 'number' ? v : 0);
  if (series.some((s) => s.values.some((v) => at(v) < 0))) return undefined;
  const out = series.map((s) => s.values.map((): RibbonPart | undefined => undefined));
  (series[0]?.values ?? []).forEach((_, c) => {
    const here = series.map((s, i) => ({ i, v: at(s.values[c]) })).filter((x) => x.v > 0).sort((a, b) => a.v - b.v || b.i - a.i);
    let y = 0;
    here.forEach((x, k) => {
      out[x.i][c] = { from: y, to: y + x.v, rank: here.length - k };
      y += x.v;
    });
  });
  return out;
}

interface Api { value(i: number): number; coord(p: [number, number]): [number, number]; size(p: [number, number]): [number, number] }

/** Stacked columns sorted by size, each value joined to its place in the next column. */
export function Ribbon(props: VisualProps) {
  const data = useVisualData(props, { chart: 'filter' });
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  const m = chartModel(props, data);
  if ('unsupported' in m) return <Placeholder reason={m.unsupported} />;
  const parts = ribbonParts(m.series);
  if (!parts) return <Placeholder reason="a ribbon chart with negative values" />;

  const st = axisStyle(props);
  const own = strProp(props.visual.objects, 'labels', 'color');
  const legend = chartLegend(props, m);
  const series = m.series.map((s, k) => ({
    type: 'custom', name: s.name, itemStyle: { color: s.color }, encode: { x: 0, y: [1, 2] },
    data: m.categories.map((_, c) => {
      const p = parts[k][c];
      return p ? [c, p.from, p.to] : [c, '-', '-'];
    }),
    renderItem: (params: { dataIndex: number }, api: Api) => {
      const c = params.dataIndex;
      const p = parts[k][c];
      if (!p) return undefined;
      const half = Math.min(60, api.size([1, 0])[0] * 0.3);
      const box = (i: number, q: RibbonPart) => ({ x: api.coord([i, 0])[0], top: api.coord([i, q.to])[1], bottom: api.coord([i, q.from])[1] });
      const a = box(c, p);
      const next = parts[k][c + 1];
      const dim = m.selected && !m.selected[c] && m.selected.some(Boolean) ? 0.4 : 1;
      const children: object[] = [];
      if (next) {
        const b = box(c + 1, next);
        const [x1, x2] = [a.x + half, b.x - half];
        const mid = (x1 + x2) / 2;
        children.push({
          type: 'path', silent: true, style: { fill: s.color, opacity: 0.3 },
          shape: { pathData: `M${x1} ${a.top}C${mid} ${a.top} ${mid} ${b.top} ${x2} ${b.top}L${x2} ${b.bottom}C${mid} ${b.bottom} ${mid} ${a.bottom} ${x1} ${a.bottom}Z` },
        });
      }
      const height = a.bottom - a.top;
      const size = st.dataLabel.fontSize ?? 13;
      children.push({
        type: 'rect', shape: { x: a.x - half, y: a.top, width: 2 * half, height }, style: { fill: s.color, opacity: dim },
        ...(st.showDataLabels && height > size + 2 ? {
          textContent: { style: { text: s.label(s.values[c]), fill: own ?? onColour(s.color), fontSize: size } }, textConfig: { position: 'inside' },
        } : {}),
      });
      return { type: 'group', children };
    },
  }));
  const option = {
    grid: legendGrid(props, legend, { left: 4, right: 8, top: 12, bottom: 4 }),
    tooltip: {
      trigger: 'item',
      formatter: (p: { seriesIndex: number; dataIndex: number }) => {
        const s = m.series[p.seriesIndex];
        return `${escapeHtml(m.categoryText[p.dataIndex])}<br/>${escapeHtml(s.name)}: <b>${escapeHtml(s.label(s.values[p.dataIndex]))}</b><br/>Rank ${parts[p.seriesIndex][p.dataIndex]?.rank ?? '–'}`;
      },
    },
    ...(legend ? { legend } : {}),
    xAxis: { type: 'category', data: m.categoryText, axisLabel: { ...st.categoryLabel }, axisTick: { show: false } },
    yAxis: { type: 'value', show: st.showValueAxis, axisLabel: { ...st.valueLabel, formatter: m.valueAxisLabel }, splitLine: { show: st.gridlines, lineStyle: { color: st.gridColor } } },
    series,
  };
  return <EChart option={option} onClick={m.legend ? undefined : highlightOnClick(props, data.spec, m.categories)} />;
}
