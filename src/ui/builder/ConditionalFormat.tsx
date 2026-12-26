/** The part of the Format tab that colours a visual by its values. */
import { useEffect, useState } from 'react';
import {
  barsOf, mix, paintOf, paintsBars, setBars, setPaint, TABLES, type Paint, type Painted, type Rule, type Stop, type Target,
} from '../../builder/conditional';
import { frameColours } from '../../builder/format';
import { projectionName, sameFieldRef } from '../../builder/report';
import { findColumn } from '../../model/load';
import type { Model } from '../../model/types';
import type { Condition, Projection, Theme, Visual } from '../../report/types';
import { Plus, X } from '../icons';
import { Button, IconButton } from '../kit';
import { themeColor } from '../theme';
import { fieldFormat } from '../visuals/useVisualData';
import { Colour, type Edit } from './FormatTab';

const RED = '#D64550';

/** The fields of a visual that hold numbers: a colour can follow them. */
function numberFields(visual: Visual, model: Model): Projection[] {
  const all = visual.type === 'tableEx' || visual.type === 'pivotTable' ? visual.roles.Values ?? [] : [...visual.roles.Y ?? [], ...visual.roles.Y2 ?? []];
  return all.filter((p) => !p.unsupported && (p.field.kind !== 'column'
    || ['int64', 'double', 'decimal'].includes(findColumn(model, p.field.table, p.field.name)?.dataType ?? '')));
}

/** A number, or nothing where `placeholder` says what nothing means. */
function NumberBox({ label, value, placeholder, onCommit }: { label: string; value: number | undefined; placeholder?: string; onCommit: (n: number | undefined) => void }) {
  const shown = value === undefined ? '' : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => { setText(shown); }, [shown]);
  const commit = () => {
    const t = text.replace(/,/g, '').trim();
    const n = t === '' ? undefined : Number(t);
    if ((n === undefined && !placeholder) || Number.isNaN(n) || n === Infinity || n === -Infinity) setText(shown);
    else if (n !== value) onCommit(n);
  };
  return (
    <input
      className="odx-input odx-fmt__grow" inputMode="decimal" aria-label={label} title={label} placeholder={placeholder} value={text}
      onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
    />
  );
}

const OPS = [['>=', 'is at least'], ['>', 'is more than'], ['<=', 'is at most'], ['<', 'is less than'], ['=', 'is'], ['between', 'is between']] as const;

/** A rule as the pane shows it; undefined for one made elsewhere that has another shape. */
function readRule(c: Condition): { op: string; a: number; b?: number } | undefined {
  if (c.op === 'cmp') return { op: c.cmp, a: Number(c.value) };
  if (c.op !== 'and' || c.left.op !== 'cmp' || c.right.op !== 'cmp') return undefined;
  if (!c.left.cmp.startsWith('>') || !c.right.cmp.startsWith('<')) return undefined;
  return { op: 'between', a: Number(c.left.value), b: Number(c.right.value) };
}
/** The condition with an operator and numbers; a "between" keeps whether its ends count (Power BI's upper end does not). */
function writeRule(op: string, a: number, b: number | undefined, old: Condition): Condition {
  if (op !== 'between') return { op: 'cmp', cmp: op as '=', value: a };
  const ends = old.op === 'and' && old.left.op === 'cmp' && old.right.op === 'cmp' ? [old.left.cmp, old.right.cmp] as const : ['>=', '<='] as const;
  return { op: 'and', left: { op: 'cmp', cmp: ends[0], value: a }, right: { op: 'cmp', cmp: ends[1], value: b ?? Math.max(a, 100) } };
}

function RuleRow({ rule, n, label, onChange, onRemove }: { rule: Rule; n: number; label: string; onChange: (r: Rule) => void; onRemove?: () => void }) {
  const r = readRule(rule.when);
  const name = `${label} rule ${n}`;
  return (
    <div className="odx-fmt__rule" role="group" aria-label={name}>
      <div className="odx-fmt__row">
        <input type="color" aria-label={`${name}: colour`} value={rule.color.toLowerCase()} onChange={(e) => onChange({ ...rule, color: e.target.value })} />
        {r ? (
          <select className="odx-input odx-fmt__grow" aria-label={`${name}: compare`} value={r.op} onChange={(e) => onChange({ ...rule, when: writeRule(e.target.value, r.a, r.b, rule.when) })}>
            {OPS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
          </select>
        ) : <span className="odx-fmt__grow">A rule made in Power BI</span>}
        {onRemove && <IconButton label={`Remove ${name.toLowerCase()}`} icon={<X size={14} aria-hidden="true" />} onClick={onRemove} />}
      </div>
      {r && (
        <div className="odx-fmt__row">
          <NumberBox label={`${name}: value`} value={r.a} onCommit={(a) => onChange({ ...rule, when: writeRule(r.op, a!, r.b, rule.when) })} />
          {r.b !== undefined && (
            <>
              <span>and</span>
              <NumberBox label={`${name}: upper value`} value={r.b} onCommit={(b) => onChange({ ...rule, when: writeRule(r.op, r.a, b, rule.when) })} />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function PaintEditor({ label, visual, target, own, fields, model, theme, edit }: {
  label: string; visual: Visual; target: Target; own: Projection; fields: Projection[]; model: Model; theme: Theme; edit: Edit;
}) {
  const ref = target === 'fill' ? undefined : own.queryRef;
  const painted = paintOf(visual, target, ref);
  const by = painted?.by ?? own.field;
  const set = (next: Painted | null, merge?: string) => edit((r) => setPaint(r, visual.name, target, next, ref), merge ? { merge: `${merge}:${target}:${ref}:${visual.name}` } : undefined);
  const paint = painted?.paint;
  const accent = themeColor(theme, 0);
  const text = target === 'fontColor';
  // Text starts from the text's own colour, so that a low value can still be read.
  const low = text ? theme.foreground : mix(frameColours(theme).card, accent, target === 'fill' ? 0.35 : 0.1);
  const start = (kind: string) => {
    if (kind === '') return set(null);
    const next: Paint = kind === 'rules' ? { kind: 'rules', rules: [{ when: { op: 'cmp', cmp: '<', value: 0 }, color: RED }] }
      : { kind: 'scale', min: { color: low }, max: { color: accent } };
    return set({ paint: next, by });
  };
  const percent = fieldFormat(model, by)?.includes('%');
  const stops: { key: 'min' | 'mid' | 'max'; name: string; auto: string }[] = [
    { key: 'min', name: 'Lowest', auto: 'Lowest value' },
    ...(paint?.kind === 'scale' && paint.mid ? [{ key: 'mid' as const, name: 'Middle', auto: 'Halfway' }] : []),
    { key: 'max', name: 'Highest', auto: 'Highest value' },
  ];
  return (
    <>
      <label className="odx-fmt__row">
        <span className="odx-fmt__name">{label}</span>
        <select className="odx-input odx-fmt__grow" aria-label={`${label} by value`} value={paint?.kind ?? ''} onChange={(e) => start(e.target.value)}>
          <option value="">Off</option>
          <option value="scale">Colour scale</option>
          <option value="rules">Rules</option>
        </select>
      </label>
      {paint && (
        <div className="odx-fmt__sub">
          {fields.length > 1 && (
            <label className="odx-fmt__row">
              <span className="odx-fmt__name">Based on</span>
              <select
                className="odx-input odx-fmt__grow" aria-label={`${label} based on`} value={fields.findIndex((f) => sameFieldRef(f.field, by))}
                onChange={(e) => set({ paint, by: fields[Number(e.target.value)].field })}
              >
                {fields.map((f, i) => <option key={i} value={i}>{projectionName(f)}</option>)}
              </select>
            </label>
          )}
          {paint.kind === 'scale' && (
            <>
              {stops.map(({ key, name, auto }) => {
                const stop: Stop = paint[key]!;
                const put = (s: Stop, merge?: string) => set({ by, paint: { ...paint, [key]: s } }, merge);
                return (
                  <div key={key} className="odx-fmt__row">
                    <Colour label={name} value={stop.color} onChange={(color) => put({ ...stop, color }, `paint.${key}`)} />
                    <NumberBox label={`${name} at`} value={stop.value} placeholder={auto} onCommit={(value) => put({ color: stop.color, ...(value !== undefined ? { value } : {}) })} />
                  </div>
                );
              })}
              <label className="odx-fmt__check">
                <input
                  type="checkbox" checked={paint.mid !== undefined}
                  onChange={(e) => {
                    const { mid: _gone, ...two } = paint;
                    set({ by, paint: e.target.checked ? { ...two, mid: { color: mix(paint.min.color, paint.max.color, 0.5) } } : two });
                  }}
                />
                Middle colour
              </label>
            </>
          )}
          {paint.kind === 'rules' && (
            <>
              {paint.rules.map((rule, i) => (
                <RuleRow
                  key={i} rule={rule} n={i + 1} label={label}
                  onChange={(next) => set({ by, paint: { kind: 'rules', rules: paint.rules.map((x, k) => (k === i ? next : x)) } }, next.color !== rule.color ? `rule.${i}` : undefined)}
                  onRemove={paint.rules.length > 1 ? () => set({ by, paint: { kind: 'rules', rules: paint.rules.filter((_, k) => k !== i) } }) : undefined}
                />
              ))}
              <Button
                size="sm" icon={<Plus size={14} aria-hidden="true" />}
                onClick={() => set({ by, paint: { kind: 'rules', rules: [...paint.rules, { when: { op: 'cmp', cmp: '>=', value: 0 }, color: accent }] } })}
              >
                Add rule
              </Button>
              {paint.rules.length > 1 && <p className="odx-pane-hint">The first rule that fits is used.</p>}
            </>
          )}
          {percent && <p className="odx-pane-hint">Write 10% as 0.1.</p>}
        </div>
      )}
    </>
  );
}

/** Nothing for a visual without numbers to follow. */
export function ConditionalFormat({ visual, model, theme, edit }: { visual: Visual; model: Model; theme: Theme; edit: Edit }) {
  const fields = numberFields(visual, model);
  const [picked, setPicked] = useState('');
  const table = TABLES.has(visual.type);
  if (fields.length === 0 || !(table || paintsBars(visual))) return null;
  const own = fields.find((f) => f.queryRef === picked) ?? fields[0];
  const shared = { visual, own, fields, model, theme, edit };
  const bars = table ? barsOf(visual, own.queryRef) : undefined;
  const put = (next: typeof bars | null, merge?: string) => edit((r) => setBars(r, visual.name, own.queryRef, next ?? null), merge ? { merge: `${merge}:${own.queryRef}:${visual.name}` } : undefined);
  return (
    <section className="odx-fmt">
      <h3 className="odx-fmt__title">Conditional formatting</h3>
      <div className="odx-fmt__body">
        {!table && <PaintEditor label="Bar colour" target="fill" {...shared} />}
        {table && (
          <>
            {fields.length > 1 && (
              <label className="odx-fmt__row">
                <span className="odx-fmt__name">Column</span>
                <select className="odx-input odx-fmt__grow" aria-label="Column to format" value={own.queryRef} onChange={(e) => setPicked(e.target.value)}>
                  {fields.map((f) => <option key={f.queryRef} value={f.queryRef}>{projectionName(f)}</option>)}
                </select>
              </label>
            )}
            <PaintEditor key={`b${own.queryRef}`} label="Background" target="backColor" {...shared} />
            <PaintEditor key={`f${own.queryRef}`} label="Text" target="fontColor" {...shared} />
            <label className="odx-fmt__check">
              <input type="checkbox" checked={bars !== undefined} onChange={(e) => put(e.target.checked ? { positive: themeColor(theme, 0), negative: RED } : null)} />
              Data bars
            </label>
            {bars && (
              <div className="odx-fmt__sub">
                <Colour label="Bars above zero" value={bars.positive} onChange={(positive) => put({ ...bars, positive }, 'bars+')} />
                <Colour label="Bars below zero" value={bars.negative} onChange={(negative) => put({ ...bars, negative }, 'bars-')} />
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
