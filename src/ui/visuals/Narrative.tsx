import { findColumn } from '../../model/load';
import type { Literal } from '../../report/types';
import { formatValue } from '../../format/format';
import { pt } from '../theme';
import { addsUp, percent } from './additive';
import { valueText } from './BarColumn';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { fieldFormat, labelFormat, roleItems, useVisualData } from './useVisualData';

interface Point { name: string; value: number; text: string }
interface Facts {
  what: string; by: string; total?: { text: string; value: number };
  /** Largest first; `inOrder` is the same points by date, when they have one. */
  points: Point[]; inOrder?: Point[]; adds: boolean; count: string;
}

/** What the figures say, in sentences that each state only what is in them. */
export function narrate({ what, by, total, points, inOrder, adds, count }: Facts): string[] {
  const out: string[] = [];
  if (total) out.push(`${what} is ${total.text}${adds ? ' in total' : ' overall'}, across ${count} ${points.length === 1 ? 'value' : 'values'} of ${by}.`);
  if (points.length < 2) return out;
  const [first, second] = points;
  const last = points[points.length - 1];
  const share = (p: Point) => (adds && total && total.value > 0 && last.value >= 0 ? ` (${percent(p.value / total.value)} of the total)` : '');
  if (first.value === last.value) return [...out, `Every ${by} has the same value, ${first.text}.`];
  const level = points.filter((p) => p.value === first.value).length;
  out.push(level > 1 ? `${level} share the highest value, ${first.text}.`
    : `${first.name} is highest at ${first.text}${share(first)}${points.length > 2 ? `, followed by ${second.name} at ${second.text}${share(second)}` : ''}.`);
  const low = points.filter((p) => p.value === last.value).length;
  out.push(low > 1 ? `${low} share the lowest value, ${last.text}.` : `${last.name} is lowest at ${last.text}${share(last)}.`);
  if (inOrder && inOrder.length > 1) {
    const [from, to] = [inOrder[0], inOrder[inOrder.length - 1]];
    const change = from.value > 0 ? ` (${percent(Math.abs(to.value - from.value) / from.value)})` : '';
    out.push(from.value === to.value ? `It ends where it began: ${from.text} at ${from.name} and at ${to.name}.`
      : `From ${from.name} to ${to.name} it ${to.value > from.value ? 'rose' : 'fell'} from ${from.text} to ${to.text}${change}.`);
  }
  return out;
}

/** The main points of a value by a category, written out and kept up to date with the filters. */
export function Narrative(props: VisualProps) {
  const data = useVisualData(props);
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  const { project, visual, grouping } = props;
  const [cat] = roleItems(data.spec, 'Category');
  const [y] = roleItems(data.spec, 'Y');
  if (!cat || !y) return <Placeholder reason="narrative without a category and a value" />;
  const fmt = labelFormat(visual.objects, 'labels', grouping);
  if ('unsupported' in fmt) return <Placeholder reason={fmt.unsupported} />;
  const fs = fieldFormat(project.model, y.field);
  const catFs = fieldFormat(project.model, cat.field);
  const rows = data.result.rows.filter((r) => typeof r[y.key] === 'number');
  let lines: string[];
  try {
    const point = (r: Record<string, unknown>): Point => {
      const v = r[y.key] as number;
      return { name: valueText((r[cat.key] ?? null) as Literal, catFs, grouping), value: v, text: fmt(v, fs, v) };
    };
    const dated = findColumn(project.model, cat.field.table, cat.field.name)?.dataType === 'dateTime';
    const t = data.result.totals?.[y.key];
    lines = narrate({
      what: y.displayName, by: cat.displayName, adds: addsUp(y.field), count: formatValue(rows.length, '#,0', grouping),
      ...(typeof t === 'number' ? { total: { value: t, text: fmt(t, fs, t) } } : {}),
      points: rows.map(point).sort((a, b) => b.value - a.value),
      ...(dated ? { inOrder: rows.filter((r) => r[cat.key] !== null).sort((a, b) => String(a[cat.key]).localeCompare(String(b[cat.key]))).map(point) } : {}),
    });
  } catch (e) {
    return <Placeholder reason={e instanceof Error ? e.message : String(e)} />;
  }
  const label = project.report.theme.textClasses.label ?? {};
  return (
    <div className="odx-narrative" style={{ color: label.color, fontSize: pt((label.fontSize ?? 10) + 1), fontFamily: label.fontFace }}>
      {lines.length ? lines.map((l) => <p key={l}>{l}</p>) : <p>There is no data to describe.</p>}
    </div>
  );
}
