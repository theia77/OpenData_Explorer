/** Draws what `query/trend.ts` works out: trend lines, a forecast with its range, and the words under the chart. */
import type { ReactNode } from 'react';
import { FORECAST_POINTS, takes } from '../../builder/format';
import { forecastOf, trendOf, type Forecast } from '../../query/trend';
import { boolProp, numProp, strProp } from '../theme';
import { escapeHtml, type ChartModel } from './BarColumn';
import type { VisualProps } from './registry';

export interface Extras {
  /** The trend line of each series, by category. */
  trends?: (number | null)[][];
  forecast?: Forecast;
  /** What the chart says under itself: what the forecast is, or why something asked for isn't there. */
  notes: string[];
}

export const NO_EXTRAS: Extras = { notes: [] };

export const trendWanted = ({ visual }: VisualProps, series: number) => takes(visual.type, 'trend')
  && boolProp(visual.objects, 'trend', 'show') === true && (series < 2 || boolProp(visual.objects, 'trend', 'combineSeries') === false);

/** The trend lines and forecast a chart asks for. */
export function extrasOf(props: VisualProps, m: ChartModel): Extras {
  const { type, objects } = props.visual;
  const notes = new Set<string>();
  const out: Extras = { notes: [] };
  if (trendWanted(props, m.series.length) && m.series.length > 0) {
    out.trends = m.series.map((s) => {
      const t = trendOf(m.categories, s.values);
      if (Array.isArray(t)) return t;
      notes.add(m.series.length > 1 && t.reason.startsWith('A trend line needs at least') ? `${t.reason}, and ${s.name} has fewer` : t.reason);
      return [];
    });
  }
  const points = numProp(objects, 'forecast', 'points');
  if (takes(type, 'forecast') && boolProp(objects, 'forecast', 'show') === true && points !== undefined) {
    if (m.legend || m.series.length > 1) notes.add('A forecast needs a chart with one line');
    else {
      const confidence = Number(strProp(objects, 'forecast', 'confidence') ?? 95);
      const f = forecastOf(m.categories, m.series[0].values, {
        length: points || FORECAST_POINTS, ignoreLast: numProp(objects, 'forecast', 'ignoreLast') ?? 0,
        seasonality: numProp(objects, 'forecast', 'seasonality') ?? 0, confidence,
      });
      if ('reason' in f) notes.add(f.reason);
      else {
        out.forecast = f;
        notes.add(`Dashed: forecast from ${f.used} points${f.period ? `, with a pattern that repeats every ${f.period}` : ''}. If things go on as before, about ${confidence} in 100 land in the shaded range${f.used < 24 ? '; with this few points, take it as a rough guide' : ''}`);
      }
    }
  }
  out.notes = [...notes];
  return out;
}

/** The trend lines as chart series; `x` places a category on a number axis. */
export function trendSeries(props: VisualProps, m: ChartModel, trends: (number | null)[][] | undefined, x?: (i: number) => unknown) {
  const own = strProp(props.visual.objects, 'trend', 'lineColor');
  return (trends ?? []).flatMap((t, k) => (t.length === 0 ? [] : [{
    type: 'line', id: `trend ${k}`, name: `Trend of ${m.series[k].name}`, data: t.map((v, i) => (x ? [x(i), v ?? '-'] : v ?? '-')),
    showSymbol: false, silent: true, z: 5, color: own ?? m.series[k].color,
    lineStyle: { width: 2, type: [2, 4], cap: 'round', opacity: 1, color: own ?? m.series[k].color },
    tooltip: { show: false },
  }]));
}

/** A chart with the words that belong under it. */
export function WithNotes({ notes, children }: { notes: string[]; children: ReactNode }) {
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 1, minHeight: 0 }}>{children}</div>
      {notes.map((n) => <div key={n} role="note" className="odx-chartnote">{n}</div>)}
    </div>
  );
}

interface CustomApi { coord: (p: [unknown, number]) => [number, number] }

/** A forecast as chart series: its shaded range, and a dashed line that starts at the last value it was worked out from. */
export function forecastSeries(m: ChartModel, f: Forecast, x: (i: number) => unknown, onNumbers: boolean) {
  const { color, values } = m.series[0];
  const last = values[f.from] as number;
  const all = [{ value: last, low: last, high: last }, ...f.points];
  const data: unknown[] = Array.from({ length: f.from + all.length }, (_, i) => {
    const y = all[i - f.from]?.value ?? '-';
    return onNumbers ? [x(i), y] : y;
  });
  return [
    {
      type: 'custom', id: 'forecast range', name: 'Range', silent: true, z: 1, clip: true, tooltip: { show: false }, encode: { x: 0, y: [1, 2] },
      data: all.map((p, i) => [x(f.from + i), p.low, p.high]),
      renderItem: (p: { dataIndex: number }, api: CustomApi) => {
        const i = p.dataIndex;
        if (i === 0) return null;
        const at = (k: number, y: number) => api.coord([x(f.from + k), y]);
        return {
          type: 'polygon', style: { fill: color, opacity: 0.18 },
          shape: { points: [at(i - 1, all[i - 1].high), at(i, all[i].high), at(i, all[i].low), at(i - 1, all[i - 1].low)] },
        };
      },
    },
    {
      type: 'line', id: 'forecast', name: 'Forecast', data, color, showSymbol: false, silent: true, z: 4,
      lineStyle: { width: 2.5, type: [6, 5], opacity: 1, color },
    },
  ];
}

/** What the pointer reads at a category: each value, its trend, and the forecast with its range. */
export function readOut(m: ChartModel, text: string[], extras: Extras, i: number): string {
  const row = (color: string, name: string, value: string) => `<span style="color:${escapeHtml(color)}">●</span> ${escapeHtml(name)}: <b>${escapeHtml(value)}</b>`;
  const lines = m.series.flatMap((s, k) => {
    const t = extras.trends?.[k]?.[i];
    return [
      ...(i < s.values.length && s.values[i] !== null ? [row(s.color, s.name, s.label(s.values[i]))] : []),
      ...(typeof t === 'number' ? [row(s.color, m.series.length > 1 ? `Trend of ${s.name}` : 'Trend', s.label(t))] : []),
    ];
  });
  const p = extras.forecast?.points[i - extras.forecast.from - 1];
  if (p) {
    const s = m.series[0];
    lines.push(row(s.color, 'Forecast', s.label(p.value)), `Range: ${escapeHtml(s.label(p.low))} to ${escapeHtml(s.label(p.high))}`);
  }
  return [escapeHtml(text[i] ?? ''), ...lines].join('<br/>');
}
