import { useMemo, useState } from 'react';
import { sameFieldRef } from '../../builder/report';
import type { Model } from '../../model/types';
import type { FieldRef, FilterDef, Literal, Visual } from '../../report/types';
import { columnKind, type CsvSource } from '../exportState';
import { sameLiteral } from '../interaction';
import { X } from '../icons';
import { pt, ruleColour, themeColor } from '../theme';
import { valueText } from './BarColumn';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { capNote, fieldFormat, labelFormat, MAX_RENDERED, scaleMaxOf, useManyVisualData, type ReadyData } from './useVisualData';

/** A column of the tree: the field it splits by, and which of its values the next column splits (none: not yet chosen). */
export interface Split { field: FieldRef; picked?: { value: Literal } }
/** How far each tree is opened, kept while the report is open. */
const opened = new WeakMap<Model, Map<string, Split[]>>();

/** Splitting `at` (0: the total; else the chosen value of that column) by a field; what stood further right goes. */
export const splitBy = (splits: Split[], at: number, field: FieldRef): Split[] => [...splits.slice(0, at), { field }];
/** Choosing a value: the columns to its right stay and now show that value's parts, with nothing chosen in them. */
export const choose = (splits: Split[], column: number, value: Literal): Split[] => splits.map((s, i) => (
  i < column ? s : i === column ? { ...s, picked: { value } } : { field: s.field }))
  .slice(0, splits.length > column + 1 ? column + 2 : column + 1);

/** Every value the tree shows: the total, then the parts of each split under what was chosen before it. */
function treeRows(all: ReadyData[], splits: Split[], model: Model): CsvSource {
  const [total, ...levels] = all;
  const value = total.spec.roles.Values[0];
  const plain = (v: Literal | undefined) => (v === null || v === undefined ? '(Blank)' : String(v));
  const rows: CsvSource['rows'] = [{ under: null, field: null, part: 'Total', value: total.result.rows[0]?.[value.key] ?? null }];
  const chosen: string[] = [];
  levels.forEach((d, i) => {
    const [c, y] = [d.spec.roles.Category[0], d.spec.roles.Y[0]];
    for (const r of d.result.rows) rows.push({ under: chosen.join(' > ') || null, field: c.displayName, part: plain(r[c.key]), value: r[y.key] ?? null });
    const next = splits[i]?.picked;
    if (next) chosen.push(`${c.displayName}: ${plain(next.value)}`);
  });
  return { columns: [{ key: 'under', header: 'Part of' }, { key: 'field', header: 'Split by' }, { key: 'part', header: 'Name' }, { key: 'value', header: value.displayName, ...columnKind(model, value.field) }], rows };
}

/** One value split step by step: by a field, then one part of that by another, as far as there are fields. */
export function DecompositionTree(props: VisualProps) {
  const { project, visual, grouping } = props;
  const { model } = project;
  const value = visual.roles.Analyze?.[0];
  const fields = visual.roles.ExplainBy ?? [];
  const [stored, setStored] = useState<Split[]>(() => opened.get(model)?.get(visual.name) ?? []);
  // A field taken out of the well takes its column, and those after it, along.
  const gone = stored.findIndex((s) => !fields.some((f) => sameFieldRef(f.field, s.field)));
  const splits = gone < 0 ? stored : stored.slice(0, gone);
  const change = (next: Split[]) => {
    setStored(next);
    const kept = opened.get(model) ?? new Map<string, Split[]>();
    opened.set(model, kept.set(visual.name, next));
  };

  const plan = JSON.stringify(splits);
  const visuals = useMemo<Visual[]>(() => (!value ? [] : [
    { ...visual, type: 'card', sort: [], roles: { Values: [value] } },
    ...splits.map((s, i): Visual => ({
      ...visual, type: 'funnel', sort: [], roles: { Category: [fields.find((f) => sameFieldRef(f.field, s.field))!], Y: [value] },
      filters: [...visual.filters, ...splits.slice(0, i).map((p, k): FilterDef => ({ name: `split:${visual.name}:${k}`, field: p.field, condition: { op: 'in', values: [p.picked!.value] } }))],
    })),
  ]), [visual, plan]);
  const data = useManyVisualData(props, visuals, (all) => treeRows(all, splits, model));
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  if (!value) return null;

  const theme = project.report.theme;
  const label = theme.textClasses.label ?? {};
  const fmt = labelFormat(visual.objects, 'labels', grouping);
  if ('unsupported' in fmt) return <Placeholder reason={fmt.unsupported} />;
  const fs = fieldFormat(model, value.field);
  const nameOf = (f: FieldRef) => { const p = fields.find((x) => sameFieldRef(x.field, f)); return p?.displayName ?? f.name; };
  const left = fields.filter((f) => !splits.some((s) => sameFieldRef(s.field, f.field)));
  const text = (v: Literal, max: number) => (v === null ? '(Blank)' : fmt(v, fs, max));
  const [total, ...levels] = data.all;
  const totalValue = total.result.rows[0]?.[total.spec.roles.Values[0].key] ?? null;
  const totalName = value.displayName ?? value.field.name;

  /** The "+" of a node: which field to split it by. */
  const Opener = ({ at, of }: { at: number; of: string }) => (left.length === 0 && !splits[at] ? null : (
    <select
      className="odx-tree__open" aria-label={`Split ${of} by`} title={`Split ${of} by`} value=""
      onChange={(e) => change(splitBy(splits, at, fields[Number(e.target.value)].field))}
    >
      <option value="" disabled>+</option>
      {fields.map((f, i) => (splits.slice(0, at).some((s) => sameFieldRef(s.field, f.field)) ? null : <option key={i} value={i}>{nameOf(f.field)}</option>))}
    </select>
  ));
  let drawn: JSX.Element[];
  try {
    drawn = levels.map((d, i) => {
      const [c, y] = [d.spec.roles.Category[0], d.spec.roles.Y[0]];
      const { rows } = d.result;
      const max = scaleMaxOf(rows.map((r) => r[y.key] ?? null));
      const format = fieldFormat(model, c.field);
      return (
        <section key={i} className="odx-tree__column" aria-label={nameOf(c.field)}>
          <header>
            <span>{nameOf(c.field)}</span>
            <button type="button" className="odx-slicer__clear" aria-label={`Close ${nameOf(c.field)}`} title="Close this split" onClick={() => change(splits.slice(0, i).map((s, k) => (k === i - 1 ? { field: s.field } : s)))}><X size={12} aria-hidden="true" /></button>
          </header>
          <ul>
            {rows.slice(0, MAX_RENDERED).map((r, k) => {
              const v = r[c.key] ?? null;
              const amount = r[y.key] ?? null;
              const on = splits[i].picked !== undefined && sameLiteral(splits[i].picked!.value, v);
              const name = valueText(v, format, grouping);
              const size = typeof amount === 'number' && max > 0 ? (Math.abs(amount) / max) * 100 : 0;
              return (
                <li key={k} className={on ? 'odx-tree__node odx-tree__node--on' : 'odx-tree__node'}>
                  <button type="button" aria-pressed={on} title={`${name}: ${text(amount, max)}`} onClick={() => change(choose(splits, i, v))}>
                    <span className="odx-tree__name">{name}</span>
                    <span>{text(amount, max)}</span>
                    <span className="odx-tree__track" style={{ background: ruleColour(theme) }}><span style={{ width: `${size}%`, background: themeColor(theme, typeof amount === 'number' && amount < 0 ? 3 : 0) }} /></span>
                  </button>
                  {on && <Opener at={i + 1} of={name} />}
                </li>
              );
            })}
          </ul>
          {rows.length > MAX_RENDERED && <div className="odx-matrix__note">{capNote(rows.length, 'values', grouping)}</div>}
        </section>
      );
    });
  } catch (e) {
    return <Placeholder reason={e instanceof Error ? e.message : String(e)} />;
  }
  return (
    <div className="odx-tree" style={{ color: label.color, fontSize: pt(label.fontSize), fontFamily: label.fontFace }}>
      <section className="odx-tree__column odx-tree__column--total" aria-label="Total">
        <div className="odx-tree__node odx-tree__node--on">
          <div className="odx-tree__total">
            <span className="odx-tree__name">{totalName}</span>
            <span>{text(totalValue, typeof totalValue === 'number' ? totalValue : 0)}</span>
            <span className="odx-tree__track" style={{ background: themeColor(theme, 0) }} />
          </div>
          <Opener at={0} of={totalName} />
        </div>
      </section>
      {drawn}
    </div>
  );
}
