import type { Literal } from '../../report/types';
import { themeColor } from '../theme';
import { addsUp } from './additive';
import { axisStyle, chartModel, EChart, escapeHtml, highlightOnClick, legendGrid, legendOption } from './BarColumn';
import { BAD, GOOD } from './Kpi';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { roleItems, useVisualData } from './useVisualData';

export interface Step { from: number; to: number; kind: 0 | 1 | 2 }

/** Each value starts where the one before it ended; the last bar is where they end up, from zero. */
export function waterfallSteps(values: Literal[]): Step[] {
  let at = 0;
  const steps = values.map((v): Step => {
    const from = at;
    at += typeof v === 'number' ? v : 0;
    return { from, to: at, kind: at >= from ? 0 : 1 };
  });
  return [...steps, { from: 0, to: at, kind: 2 }];
}

interface Api { coord(p: [number, number]): [number, number]; size(p: [number, number]): [number, number] }
const NAMES = ['Increase', 'Decrease', 'Total'];

export function Waterfall(props: VisualProps) {
  const data = useVisualData(props, { chart: 'filter' });
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  const m = chartModel(props, data);
  if ('unsupported' in m) return <Placeholder reason={m.unsupported} />;
  const [y] = roleItems(data.spec, 'Y');
  if (!addsUp(y.field)) return <Placeholder reason="a waterfall of a value that doesn't add up, such as an average: use a sum or a count" />;

  const [s] = m.series;
  const steps = waterfallSteps(s.values);
  const st = axisStyle(props);
  const colours = [GOOD, BAD, themeColor(props.project.report.theme, 0)];
  const names = [...m.categoryText, 'Total'];
  const amount = (i: number) => s.label(steps[i].kind === 2 ? steps[i].to : s.values[i]);
  const picked = m.selected?.some(Boolean);
  const legend = legendOption(props, NAMES);
  const option = {
    grid: legendGrid(props, legend, { left: 4, right: 8, top: 20, bottom: 4 }),
    tooltip: { trigger: 'item', formatter: (p: { dataIndex: number }) => `${escapeHtml(names[p.dataIndex])}<br/>${NAMES[steps[p.dataIndex].kind]}: <b>${escapeHtml(amount(p.dataIndex))}</b>` },
    ...(legend ? { legend } : {}),
    xAxis: { type: 'category', data: names, axisLabel: { ...st.categoryLabel }, axisTick: { show: false }, axisLine: { onZero: true } },
    yAxis: { type: 'value', show: st.showValueAxis, axisLabel: { ...st.valueLabel, formatter: m.valueAxisLabel }, splitLine: { show: st.gridlines, lineStyle: { color: st.gridColor } } },
    // One series per kind, for the legend; each holds every step and draws its own.
    series: NAMES.map((name, kind) => ({
      type: 'custom', name, itemStyle: { color: colours[kind] }, encode: { x: 0, y: [1, 2] },
      data: steps.map((p, i) => [i, p.from, p.to]),
      renderItem: ({ dataIndex: i }: { dataIndex: number }, api: Api) => {
        const p = steps[i];
        if (p.kind !== kind) return undefined;
        const half = Math.min(60, api.size([1, 0])[0] * 0.35);
        const [x, a] = api.coord([i, p.from]);
        const b = api.coord([i, p.to])[1];
        const top = Math.min(a, b);
        const label = st.showDataLabels
          ? { textContent: { style: { text: amount(i), fill: st.dataLabel.color, fontSize: st.dataLabel.fontSize } }, textConfig: { position: p.to < p.from ? 'bottom' : 'top' } } : {};
        const children: object[] = [{
          type: 'rect', shape: { x: x - half, y: top, width: 2 * half, height: Math.max(1, Math.abs(a - b)) },
          style: { fill: colours[kind], opacity: picked && !m.selected![i] ? 0.4 : 1 }, ...label,
        }];
        if (i < steps.length - 1) {
          children.push({ type: 'line', silent: true, shape: { x1: x + half, y1: b, x2: api.coord([i + 1, 0])[0] - half, y2: b }, style: { stroke: st.valueLabel.color, opacity: 0.5, lineWidth: 1 } });
        }
        return { type: 'group', children };
      },
    })),
  };
  const click = highlightOnClick(props, data.spec, m.categories);
  return <EChart option={option} onClick={(i, additive) => { if (i < m.categories.length) click(i, additive); }} />;
}
