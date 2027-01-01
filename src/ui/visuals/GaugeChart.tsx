import type { Literal } from '../../report/types';
import { boolProp, pt, ruleColour, strProp, themeColor } from '../theme';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { fieldFormat, labelFormat, roleItems, useVisualData } from './useVisualData';

/** The scale of a gauge: from zero to twice the value unless the report says otherwise, as in Power BI. */
export function gaugeScale(value: number, min: number | undefined, max: number | undefined): { min: number; max: number } | undefined {
  const from = min ?? (max === undefined && value < 0 ? value * 2 : 0);
  const to = max ?? (value > 0 ? value * 2 : value < 0 ? 0 : 1);
  return to > from ? { min: from, max: to } : undefined;
}

const R = 80;
const W = 26;
/** A point on the half circle; `at` runs from 0 on the left to 1 on the right. */
const point = (at: number, r: number) => `${(100 - r * Math.cos(Math.PI * at)).toFixed(3)} ${(100 - r * Math.sin(Math.PI * at)).toFixed(3)}`;
const arc = (to: number) => `M${point(0, R)}A${R} ${R} 0 0 1 ${point(to, R)}`;

/** A value on a half circle between a smallest and a largest value, with a mark at its target. */
export function GaugeChart(props: VisualProps) {
  const data = useVisualData(props);
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  const { project, visual, grouping } = props;
  const { theme } = project.report;
  const fmt = labelFormat(visual.objects, 'labels', grouping);
  if ('unsupported' in fmt) return <Placeholder reason={fmt.unsupported} />;
  const row = data.result.rows[0] ?? {};
  const read = (role: string) => {
    const [item] = roleItems(data.spec, role);
    const v: Literal = item ? row[item.key] ?? null : null;
    return item && { name: item.displayName, v, n: typeof v === 'number' ? v : undefined, fs: fieldFormat(project.model, item.field) };
  };
  const value = read('Y');
  if (!value) return <Placeholder reason="gauge without a value" />;
  const [least, most, target] = [read('MinValue'), read('MaxValue'), read('TargetValue')];
  if ([value, least, most, target].some((x) => x && x.v !== null && x.n === undefined)) return <Placeholder reason="gauge values that are not numbers" />;
  const scale = gaugeScale(value.n ?? 0, least?.n, most?.n);
  if (!scale) return <Placeholder reason="a gauge whose largest value is not above its smallest" />;
  const text = (v: Literal, fs = value.fs) => (v === null ? '(Blank)' : fmt(v, fs, typeof v === 'number' ? v : 0));
  let words: { value: string; min: string; max: string; target?: string };
  try {
    words = { value: text(value.v), min: text(scale.min, least?.fs ?? value.fs), max: text(scale.max, most?.fs ?? value.fs), ...(target ? { target: text(target.v, target.fs) } : {}) };
  } catch (e) {
    return <Placeholder reason={e instanceof Error ? e.message : String(e)} />;
  }
  const at = (n: number) => Math.min(1, Math.max(0, (n - scale.min) / (scale.max - scale.min)));
  const label = theme.textClasses.label ?? {};
  const callout = theme.textClasses.callout ?? {};
  const colour = strProp(visual.objects, 'dataPoint', 'fill') ?? themeColor(theme, 0);
  const outside = value.n !== undefined && (value.n < scale.min || value.n > scale.max);
  return (
    <div className="odx-gauge" role="group" aria-label={`${value.name}: ${words.value}, from ${words.min} to ${words.max}${words.target ? `, target ${words.target}` : ''}`} style={{ color: label.color, fontSize: pt(label.fontSize), fontFamily: label.fontFace }}>
      <svg viewBox="0 0 200 104" className="odx-gauge__dial" aria-hidden="true">
        <path d={arc(1)} fill="none" stroke={ruleColour(theme)} strokeWidth={W} />
        {value.n !== undefined && at(value.n) > 0 && <path d={arc(at(value.n))} fill="none" stroke={colour} strokeWidth={W} data-role="gauge-value" />}
        {target?.n !== undefined && (boolProp(visual.objects, 'target', 'show') ?? true) && <path d={`M${point(at(target.n), R - W / 2 - 3)}L${point(at(target.n), R + W / 2 + 3)}`} stroke={label.color} strokeWidth={2} data-role="gauge-target" />}
        {(boolProp(visual.objects, 'calloutValue', 'show') ?? true) && <text x={100} y={98} textAnchor="middle" fill={callout.color} fontSize={words.value.length > 7 ? 15 : 22} fontWeight={600} data-role="callout">{words.value}</text>}
      </svg>
      {(boolProp(visual.objects, 'labels', 'show') ?? true) && (
        <div className="odx-gauge__ends"><span>{words.min}</span>{words.target && <span>Target {words.target}</span>}<span>{words.max}</span></div>
      )}
      {outside && <div role="note" className="odx-gauge__note">The value is outside the scale</div>}
    </div>
  );
}
