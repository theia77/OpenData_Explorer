import { useMemo, useState } from 'react';
import { findColumn } from '../../model/load';
import type { Model } from '../../model/types';
import { averageInfluences, MIN_ROWS, shareInfluences, type Influence } from '../../query/influencers';
import { projectionFor } from '../../builder/report';
import type { FieldRef, Literal, Visual } from '../../report/types';
import { formatValue, tidyDecimal } from '../../format/format';
import { columnKind, type CsvSource } from '../exportState';
import { sameLiteral } from '../interaction';
import { pt, themeColor } from '../theme';
import { percent } from './additive';
import { valueText } from './BarColumn';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { fieldFormat, useManyVisualData, type ReadyData } from './useVisualData';

const NUMBERS = ['int64', 'double', 'decimal'];
const SHOWN = 10;
/** The target's value (or direction) each visual was last set to, kept while the report is open. */
const chosen = new WeakMap<Model, Map<string, string>>();

/** What the comparison is worked out from: the rows of every group, with the target's value or its average. */
function groupRows(all: ReadyData[], names: string[], model: Model): CsvSource {
  const [, target] = all[0].spec.roles.Values;
  const plain = (v: Literal | undefined) => (v === null || v === undefined ? '(Blank)' : String(v));
  const rows = all.flatMap((d, i) => {
    const [group, value, count] = d.spec.roles.Values;
    return d.result.rows.map((r) => ({ field: names[i], group: plain(r[group.key]), value: r[value.key] ?? null, count: r[count.key] ?? null }));
  });
  return { columns: [{ key: 'field', header: 'Field' }, { key: 'group', header: 'Group' }, { key: 'value', header: target.displayName, ...columnKind(model, target.field) }, { key: 'count', header: 'Rows' }], rows };
}

/** Which values of other columns go together with a target: a text value being more likely, or a number being higher or lower. */
export function KeyInfluencers(props: VisualProps) {
  const { project, visual, grouping } = props;
  const { model } = project;
  const target = visual.roles.Target?.[0];
  const factors = (visual.roles.ExplainBy ?? []).filter((f) => target && JSON.stringify(f.field) !== JSON.stringify(target.field));
  const type = target && findColumn(model, target.field.table, target.field.name)?.dataType;
  const numeric = type !== undefined && NUMBERS.includes(type);
  const memory = `${visual.name}|${JSON.stringify(target?.field)}`;
  const [choice, setChoice] = useState<string | undefined>(() => chosen.get(model)?.get(memory));

  const visuals = useMemo<Visual[]>(() => {
    if (!target) return [];
    const { table, name } = target.field;
    const agg = (fn: 'avg' | 'count') => projectionFor({ kind: 'aggregation', table, name, fn } as FieldRef);
    return factors.map((f) => ({ ...visual, type: 'tableEx', sort: [], objects: {}, roles: { Values: [f, ...(numeric ? [agg('avg')] : [target]), agg('count')] } }));
  }, [visual, numeric]);
  const data = useManyVisualData(props, visuals, (all) => groupRows(all, factors.map((f) => f.displayName ?? f.field.name), model));
  if (visuals.length === 0) return <Placeholder reason="key influencers whose only field to explain by is the target itself" />;
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;

  const theme = project.report.theme;
  const label = theme.textClasses.label ?? {};
  const targetFormat = fieldFormat(model, target!.field);
  const show = (v: Literal) => valueText(v, targetFormat, grouping);
  const options: { key: string; text: string; value?: Literal }[] = [];
  if (numeric) options.push({ key: 'up', text: 'increase' }, { key: 'down', text: 'decrease' });
  else {
    for (const r of data.all[0].result.rows) {
      const v = r.g1 ?? null;
      if (!options.some((o) => sameLiteral(o.value!, v))) options.push({ key: JSON.stringify(v), text: show(v), value: v });
    }
    options.sort((a, b) => a.text.localeCompare(b.text));
  }
  const now = options.find((o) => o.key === choice) ?? options[0];
  const name = target!.displayName ?? target!.field.name;
  let found: Influence[] = [];
  data.all.forEach((d, i) => {
    const items = d.spec.roles.Values;
    const field = factors[i].displayName ?? factors[i].field.name;
    const count = items[items.length - 1].key;
    const n = (r: Record<string, Literal>) => Number(r[count] ?? 0);
    const rows = d.result.rows as Record<string, Literal>[];
    found.push(...(numeric
      ? averageInfluences(field, rows.filter((r) => typeof r[items[1].key] === 'number').map((r) => ({ group: r.g0 ?? null, mean: r[items[1].key] as number, n: n(r) })))
      : shareInfluences(field, rows.map((r) => ({ group: r.g0 ?? null, hit: now !== undefined && sameLiteral(r.g1 ?? null, now.value!), n: n(r) })))));
  });
  if (numeric) found = found.filter((f) => (now.key === 'up' ? f.effect > 0 : f.effect < 0));
  found.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect) || b.rows - a.rows);
  const top = found.slice(0, SHOWN);
  const most = Math.max(0, ...top.map((f) => (Number.isFinite(f.effect) ? Math.abs(f.effect) : 0)));
  const number = (v: number) => formatValue(targetFormat ? v : tidyDecimal(v), targetFormat, grouping);
  const effectText = (f: Influence) => (numeric ? number(Math.abs(f.effect)) : Number.isFinite(f.effect) ? `${f.effect.toFixed(2)}x` : 'Only here');
  const formatOf = (field: string) => {
    const p = factors.find((x) => (x.displayName ?? x.field.name) === field);
    return p && fieldFormat(model, p.field);
  };
  const pick = (key: string) => {
    setChoice(key);
    const kept = chosen.get(model) ?? new Map<string, string>();
    chosen.set(model, kept.set(memory, key));
  };
  return (
    <div className="odx-influence" style={{ color: label.color, fontSize: pt(label.fontSize), fontFamily: label.fontFace }}>
      <label className="odx-influence__ask">
        <span>What goes with <b>{name}</b> {numeric ? 'to' : 'being'}</span>
        <select className="odx-slicer__box" aria-label={`${name} to explain`} value={now?.key ?? ''} onChange={(e) => pick(e.target.value)}>
          {options.map((o) => <option key={o.key} value={o.key}>{o.text}</option>)}
        </select>
      </label>
      {top.length === 0 && <p className="odx-influence__none">None of these fields stands out.</p>}
      {top.length > 0 && (
        <table>
          <thead><tr><th scope="col">When</th><th scope="col">{numeric ? `The average is ${now.key === 'up' ? 'higher' : 'lower'} by` : 'It is more likely by'}</th></tr></thead>
          <tbody>
            {top.map((f, i) => {
              const says = numeric
                ? `Average ${number(f.inside)} in ${formatValue(f.rows, '#,0', grouping)} rows, ${number(f.outside)} in the others`
                : `${percent(f.inside)} of ${formatValue(f.rows, '#,0', grouping)} rows, ${percent(f.outside)} of the others`;
              return (
                <tr key={i} title={says}>
                  <td>{f.field} is <b>{valueText(f.value, formatOf(f.field), grouping)}</b><small>{says}</small></td>
                  <td>
                    <span className="odx-influence__bar" style={{ width: `${Number.isFinite(f.effect) && most > 0 ? (Math.abs(f.effect) / most) * 60 : 60}%`, background: themeColor(theme, 0) }} />
                    <span>{effectText(f)}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="odx-influence__note">
        Each group is compared with all other rows, one field at a time. Groups under {MIN_ROWS} rows are left out{numeric ? '' : ', and so are differences chance could explain'}. It shows what goes together, not what causes it.
      </p>
    </div>
  );
}
