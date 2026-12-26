import type { Literal } from '../../report/types';
import { boolProp, numProp, pt, strProp } from '../theme';
import { EChart, valueText } from './BarColumn';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { fieldFormat, labelFormat, roleItems, useVisualData } from './useVisualData';

/** Power BI's colours for a KPI that has met its target and one that has not. */
export const GOOD = '#1AAB40';
export const BAD = '#D64554';

export interface KpiModel { value: Literal; goal: Literal; trend: Literal[]; met?: boolean; distance?: number }

/** The last point along the trend is the KPI's value (and its target); without a trend there is one row, the total. */
export function kpiModel(values: Literal[], goals: Literal[] | undefined, lowIsGood: boolean): KpiModel {
  const value = values.at(-1) ?? null;
  const goal = goals?.at(-1) ?? null;
  if (typeof value !== 'number' || typeof goal !== 'number') return { value, goal, trend: values };
  return {
    value, goal, trend: values,
    met: lowIsGood ? value <= goal : value >= goal,
    ...(goal !== 0 ? { distance: (value - goal) / Math.abs(goal) } : {}),
  };
}

/** A value against its target, coloured by whether it is met, above a faint picture of its trend. */
export function Kpi(props: VisualProps) {
  const data = useVisualData(props);
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;

  const { project, visual, grouping } = props;
  const objs = visual.objects;
  const [indicator] = roleItems(data.spec, 'Indicator');
  const [target] = roleItems(data.spec, 'Goal');
  const [trend] = roleItems(data.spec, 'TrendLine');
  if (!indicator) return <Placeholder reason="KPI without a value" />;
  const fmt = labelFormat(objs, 'indicator', grouping, 'indicator');
  if ('unsupported' in fmt) return <Placeholder reason={fmt.unsupported} />;
  const { rows } = data.result;
  const m = kpiModel(
    rows.map((r) => r[indicator.key] ?? null), target && rows.map((r) => r[target.key] ?? null),
    strProp(objs, 'status', 'direction') === 'Negative',
  );
  const show = (v: Literal, field: typeof indicator) => (v === null ? '(Blank)' : fmt(v, fieldFormat(project.model, field.field), typeof v === 'number' ? v : 0));
  let value: string;
  let goal: string | undefined;
  try {
    value = show(m.value, indicator);
    goal = target && show(m.goal, target);
  } catch (e) {
    return <Placeholder reason={e instanceof Error ? e.message : String(e)} />;
  }

  const label = project.report.theme.textClasses.label ?? {};
  const callout = project.report.theme.textClasses.callout ?? {};
  const colour = m.met === undefined ? callout.color
    : m.met ? strProp(objs, 'status', 'goodColor') ?? GOOD : strProp(objs, 'status', 'badColor') ?? BAD;
  const at = trend && rows.length > 0 ? valueText(rows.at(-1)![trend.key] ?? null, fieldFormat(project.model, trend.field), grouping) : undefined;
  const distance = m.distance === undefined || boolProp(objs, 'goals', 'showDistance') === false ? ''
    : ` (${m.distance < 0 ? '−' : '+'}${(Math.abs(m.distance) * 100).toFixed(1)}%)`;
  const met = m.met === undefined ? '' : m.met ? ', target met' : ', target not met';
  return (
    <div className="odx-kpi" role="group" aria-label={`${indicator.displayName}: ${value}${met}`} title={at && `Latest: ${at}`}>
      <div className="odx-kpi__text">
        <div data-role="callout" className="odx-kpi__value" style={{ color: colour, fontSize: pt(numProp(objs, 'indicator', 'fontSize') ?? callout.fontSize), fontFamily: callout.fontFace }}>
          {value}
          {m.met !== undefined && <span className="odx-kpi__mark" aria-hidden="true">{m.met ? '✓' : '!'}</span>}
        </div>
        {goal !== undefined && (boolProp(objs, 'goals', 'showGoal') ?? true) && (
          <div className="odx-kpi__goal" style={{ color: label.color, fontSize: pt(label.fontSize), fontFamily: label.fontFace }}>Goal: {goal}{distance}</div>
        )}
      </div>
      {trend && m.trend.length > 1 && (boolProp(objs, 'trendline', 'show') ?? true) && (
        <div className="odx-kpi__trend" aria-hidden="true">
          <EChart option={{
            grid: { left: 0, right: 0, top: 4, bottom: 0 },
            xAxis: { type: 'category', show: false, boundaryGap: false, data: m.trend.map((_, i) => i) },
            yAxis: { type: 'value', show: false },
            series: [{
              type: 'line', data: m.trend.map((v) => v ?? '-'), showSymbol: false, silent: true,
              color: colour ?? GOOD, lineStyle: { width: 1.5, opacity: 0.55 }, areaStyle: { opacity: 0.14 },
            }],
          }} />
        </div>
      )}
    </div>
  );
}
