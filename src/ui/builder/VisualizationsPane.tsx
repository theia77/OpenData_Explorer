import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, GripVertical, MousePointerClick, RotateCcw, Trash2, X, Paintbrush, Rows3 } from 'lucide-react';
import {
  AGG_LABELS, aggregationsFor, autoTitle, colorOf, dataLabelsOn, FORMAT_SPEC, isBuilderType, LEGEND_CHARTS, moveResize,
  projectionName, removeField, ROLE_SPEC, setAggregation, setColor, setDataLabels, setRoleFields, setSort, setTextboxText,
  setTitle, textboxText, titleState, VISUAL_TYPES, type BuilderVisualType, type RoleSpec,
} from '../../builder/report';
import { findColumn } from '../../model/load';
import type { Model } from '../../model/types';
import type { AggFn, Projection, Report, Visual } from '../../report/types';
import { IconButton, Menu, type MenuItem } from '../kit';
import type { EditOptions } from './useReportEditor';
import { draggedField, endFieldDrag, startFieldDrag, type FieldDrag } from './fieldDrag';
import { fieldIcon, VISUAL_ICONS } from './icons';

interface Props {
  model: Model;
  /** The selected visual, if any. */
  visual?: Visual;
  themeColors: string[];
  /** A type button: changes the selected visual, or adds one. */
  onPickType: (type: BuilderVisualType) => void;
  edit: (op: (r: Report) => Report, opts?: EditOptions) => boolean;
  /** A field dropped on a well (moved, when it came from another well of this visual). */
  onDropOnWell: (drag: FieldDrag, role: string) => void;
}

const typeLabel = (t: string) => VISUAL_TYPES.find((x) => x.type === t)?.label ?? t;

/** The grid of visual types; the selected visual's type is pressed. Arrow keys move along the grid. */
function TypeGrid({ current, onPick }: { current?: string; onPick: (t: BuilderVisualType) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const cols = 6;
    const n = VISUAL_TYPES.length;
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'ArrowDown' ? i + cols : e.key === 'ArrowUp' ? i - cols : -1;
    if (e.key.startsWith('Arrow') && to >= 0 && to < n) {
      e.preventDefault();
      refs.current[to]?.focus();
    }
  };
  return (
    <div className="odx-typegrid" role="group" aria-label="Visual types">
      {VISUAL_TYPES.map(({ type, label }, i) => {
        const Icon = VISUAL_ICONS[type];
        return (
          <button
            key={type} ref={(el) => { refs.current[i] = el; }} type="button" className="odx-typegrid__btn"
            aria-label={label} title={current ? `${label}: change the selected visual` : `${label}: add to the page`}
            aria-pressed={current !== undefined ? current === type : undefined}
            onClick={() => onPick(type)} onKeyDown={(e) => onKeyDown(e, i)}
          >
            <Icon size={18} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

function Chip({ visual, spec, p, index, count, model, edit }: {
  visual: Visual; spec: RoleSpec; p: Projection; index: number; count: number; model: Model;
  edit: Props['edit'];
}) {
  const name = projectionName(p);
  const f = p.field;
  const col = f.kind !== 'measure' ? findColumn(model, f.table, f.name) : undefined;
  const Icon = fieldIcon(f.kind === 'measure' ? 'measure' : 'column', col?.dataType);
  const items: MenuItem[] = [];
  if (col && spec.accepts !== 'column') {
    if (spec.accepts === 'any') {
      items.push({ label: "Don't summarize", checked: f.kind === 'column', onSelect: () => edit((r) => setAggregation(r, visual.name, spec.role, index, 'none', model)) });
    }
    for (const fn of aggregationsFor(col.dataType)) {
      items.push({
        label: AGG_LABELS[fn], checked: f.kind === 'aggregation' && f.fn === fn,
        onSelect: () => edit((r) => setAggregation(r, visual.name, spec.role, index, fn as AggFn, model)),
      });
    }
  }
  const move = (to: number) => edit((r) => {
    const fields = (visual.roles[spec.role] ?? []).map((x) => x.field);
    const [it] = fields.splice(index, 1);
    fields.splice(to, 0, it);
    return setRoleFields(r, visual.name, spec.role, fields, model);
  });
  if (count > 1 && index > 0) items.push({ label: 'Move up', icon: <ArrowUp size={16} aria-hidden="true" />, onSelect: () => move(index - 1), divider: items.length > 0 });
  if (count > 1 && index < count - 1) items.push({ label: 'Move down', icon: <ArrowDown size={16} aria-hidden="true" />, onSelect: () => move(index + 1), divider: items.length > 0 && index === 0 });
  const remove = () => edit((r) => removeField(r, visual.name, spec.role, index));
  items.push({ label: 'Remove field', icon: <Trash2 size={16} aria-hidden="true" />, onSelect: remove, divider: items.length > 0 });
  return (
    <li
      className="odx-chip" draggable="true" title={`${name}. Drag it to another well to move it.`}
      onDragStart={(e) => startFieldDrag(e, { field: f, label: name, from: { visual: visual.name, role: spec.role, index } })}
      onDragEnd={endFieldDrag}
    >
      <GripVertical size={12} aria-hidden="true" className="odx-chip__grip" />
      <Icon size={13} aria-hidden="true" className={f.kind === 'measure' ? 'odx-chip__icon odx-chip__icon--measure' : 'odx-chip__icon'} />
      <span className="odx-chip__name">{name}</span>
      <Menu
        fixed align="end" items={items}
        trigger={({ open, toggle, ref }) => (
          <IconButton
            ref={ref} className="odx-chip__btn" label={`Options for ${name}`} aria-haspopup="menu" aria-expanded={open}
            icon={<ChevronDown size={14} aria-hidden="true" />} onClick={toggle}
          />
        )}
      />
      <IconButton className="odx-chip__btn" label={`Remove ${name}`} icon={<X size={14} aria-hidden="true" />} onClick={remove} />
    </li>
  );
}

function Well({ visual, spec, model, edit, onDrop }: {
  visual: Visual; spec: RoleSpec; model: Model; edit: Props['edit']; onDrop: (drag: FieldDrag) => void;
}) {
  const [over, setOver] = useState(false);
  const ps = visual.roles[spec.role] ?? [];
  const labelId = useId();
  const hint = spec.accepts === 'column' ? 'a column' : spec.accepts === 'value' ? 'a number or measure' : 'any field';
  const full = spec.max !== undefined && ps.length >= spec.max;
  return (
    <div
      className={over ? 'odx-well odx-well--over' : 'odx-well'} role="group" aria-labelledby={labelId}
      onDragOver={(e) => {
        if (!draggedField(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = draggedField(e)?.from ? 'move' : 'copy';
        setOver(true);
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => {
        const drag = draggedField(e);
        setOver(false);
        if (!drag) return;
        e.preventDefault();
        endFieldDrag();
        onDrop(drag);
      }}
    >
      <div className="odx-well__head">
        <span id={labelId} className="odx-well__label">{spec.label}</span>
        {full && spec.max === 1 && ps.length > 0 && <span className="odx-well__note">Dropping replaces</span>}
      </div>
      {ps.length > 0 && (
        <ul className="odx-well__chips">
          {ps.map((p, i) => (
            <Chip key={`${p.queryRef}-${i}`} visual={visual} spec={spec} p={p} index={i} count={ps.length} model={model} edit={edit} />
          ))}
        </ul>
      )}
      {(!full || ps.length === 0) && (
        <div className="odx-well__drop" title={`Drag ${hint} here`}>Add data fields here</div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="odx-fmt">
      <h3 className="odx-fmt__title">{title}</h3>
      <div className="odx-fmt__body">{children}</div>
    </section>
  );
}

/** A number box that commits on Enter or when it loses focus. */
function NumberField({ label, value, onCommit }: { label: string; value: number; onCommit: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  const commit = () => {
    const n = Number(text);
    if (text.trim() !== '' && Number.isFinite(n) && n !== value) onCommit(n);
    else setText(String(value));
  };
  return (
    <label className="odx-fmt__num">
      <span>{label}</span>
      <input
        className="odx-input" inputMode="numeric" value={text} aria-label={label}
        onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
      />
    </label>
  );
}

function FormatTab({ visual, themeColors, edit }: { visual: Visual; themeColors: string[]; edit: Props['edit'] }) {
  if (!isBuilderType(visual.type)) return null;
  const spec = FORMAT_SPEC[visual.type];
  const t = titleState(visual);
  const color = colorOf(visual);
  const sortable = Object.entries(visual.roles)
    .filter(([role]) => !(role === 'Series' && LEGEND_CHARTS.has(visual.type)))
    .flatMap(([, ps]) => ps);
  const sort = visual.sort[0];
  const sortIndex = sort ? sortable.findIndex((p) => JSON.stringify(p.field) === JSON.stringify(sort.field)) : -1;
  const v = visual.name;
  return (
    <div className="odx-fmtlist">
      {visual.type === 'textbox' && (
        <Section title="Text">
          <label className="odx-fmt__field">
            <span className="odx-sr-only">Text</span>
            <textarea
              className="odx-input odx-fmt__textarea" aria-label="Text" rows={4} value={textboxText(visual)}
              placeholder="Type the text to show"
              onChange={(e) => edit((r) => setTextboxText(r, v, e.target.value), { merge: `text:${v}` })}
            />
          </label>
        </Section>
      )}
      {spec.title && (
        <Section title="Title">
          <label className="odx-fmt__check">
            <input type="checkbox" checked={t.show} onChange={(e) => edit((r) => setTitle(r, v, { show: e.target.checked }))} />
            Show title
          </label>
          <div className="odx-fmt__row">
            <input
              className="odx-input odx-fmt__grow" aria-label="Title text" value={t.text} placeholder={autoTitle(visual) || 'Title'}
              onChange={(e) => edit((r) => setTitle(r, v, { text: e.target.value, ...(t.show ? {} : { show: true }) }), { merge: `title:${v}` })}
            />
            <IconButton
              label="Use the automatic title" icon={<RotateCcw size={14} aria-hidden="true" />} disabled={t.auto}
              onClick={() => edit((r) => setTitle(r, v, { text: null }))}
            />
          </div>
        </Section>
      )}
      {spec.dataLabels && (
        <Section title="Data labels">
          <label className="odx-fmt__check">
            <input type="checkbox" checked={dataLabelsOn(visual)} onChange={(e) => edit((r) => setDataLabels(r, v, e.target.checked))} />
            Show data labels
          </label>
        </Section>
      )}
      {spec.color && (
        <Section title="Colour">
          <div className="odx-swatches" role="group" aria-label="Colour">
            {themeColors.map((c, i) => {
              const chosen = color ? color.toLowerCase() === c.toLowerCase() : i === 0;
              return (
                <button
                  key={c} type="button" className="odx-swatch" aria-pressed={chosen} aria-label={`Colour ${c}${i === 0 ? ' (default)' : ''}`}
                  title={c} style={{ background: c }} onClick={() => edit((r) => setColor(r, v, i === 0 ? null : c))}
                />
              );
            })}
          </div>
          {visual.roles.Series && <p className="odx-pane-hint">With a Legend, each series takes a theme colour.</p>}
        </Section>
      )}
      {spec.sort && (
        <Section title="Sort">
          <div className="odx-fmt__row">
            <select
              className="odx-input odx-fmt__grow" aria-label="Sort by" value={sortIndex}
              onChange={(e) => {
                const i = Number(e.target.value);
                edit((r) => setSort(r, v, i < 0 ? null : { field: sortable[i].field, dir: sort?.dir ?? 'desc' }));
              }}
            >
              <option value={-1}>Default order</option>
              {sortable.map((p, i) => <option key={i} value={i}>{projectionName(p)}</option>)}
            </select>
            <select
              className="odx-input" aria-label="Sort direction" value={sort?.dir ?? 'desc'} disabled={!sort}
              onChange={(e) => sort && edit((r) => setSort(r, v, { field: sort.field, dir: e.target.value as 'asc' | 'desc' }))}
            >
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </select>
          </div>
        </Section>
      )}
      <Section title="Size and position">
        <div className="odx-fmt__grid">
          <NumberField label="X" value={visual.x} onCommit={(n) => edit((r) => moveResize(r, v, { x: n }))} />
          <NumberField label="Y" value={visual.y} onCommit={(n) => edit((r) => moveResize(r, v, { y: n }))} />
          <NumberField label="Width" value={visual.width} onCommit={(n) => edit((r) => moveResize(r, v, { width: n }))} />
          <NumberField label="Height" value={visual.height} onCommit={(n) => edit((r) => moveResize(r, v, { height: n }))} />
        </div>
      </Section>
    </div>
  );
}

/**
 * The Visualizations pane: the visual types, then for the selected visual its field wells (Build) or its format
 * options (Format).
 */
export function VisualizationsPane({ model, visual, themeColors, onPickType, edit, onDropOnWell }: Props) {
  const [tab, setTab] = useState<'build' | 'format'>('build');
  const base = useId();
  const tabs = [{ id: 'build' as const, label: 'Build', Icon: Rows3 }, { id: 'format' as const, label: 'Format', Icon: Paintbrush }];
  const builderType = visual && isBuilderType(visual.type) ? visual.type : undefined;
  const builder = builderType ? visual : undefined;
  const onTabKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = tab === 'build' ? 'format' : 'build';
    setTab(next);
    document.getElementById(`${base}-${next}`)?.focus();
  };
  return (
    <div className="odx-vizpane">
      <TypeGrid current={builder?.type} onPick={onPickType} />
      <div className="odx-vizpane__tabs" role="tablist" aria-label="Visual settings">
        {tabs.map((t) => (
          <button
            key={t.id} id={`${base}-${t.id}`} type="button" role="tab" className="odx-vizpane__tab"
            aria-selected={tab === t.id} aria-controls={`${base}-panel`} tabIndex={tab === t.id ? 0 : -1}
            aria-label={t.label} title={t.id === 'build' ? 'Build: the visual\u2019s fields' : 'Format: how the visual looks'}
            onClick={() => setTab(t.id)} onKeyDown={onTabKey}
          >
            <t.Icon size={18} aria-hidden="true" />
          </button>
        ))}
      </div>
      <div id={`${base}-panel`} role="tabpanel" aria-labelledby={`${base}-${tab}`} className="odx-vizpane__panel">
        {!builder ? (
          <div className="odx-pane-empty">
            <MousePointerClick size={22} aria-hidden="true" />
            <p>{tab === 'build'
              ? 'Select a visual on the page to see its fields, or pick a type above to add one.'
              : 'Select a visual on the page to format it.'}</p>
          </div>
        ) : tab === 'build' ? (
          <div className="odx-wells">
            <p className="odx-vizpane__current">{typeLabel(builder.type)}</p>
            {ROLE_SPEC[builderType!].length === 0 && (
              <p className="odx-pane-hint">A text box has no fields. Write its text under Format.</p>
            )}
            {ROLE_SPEC[builderType!].map((spec) => (
              <Well key={spec.role} visual={builder} spec={spec} model={model} edit={edit} onDrop={(d) => onDropOnWell(d, spec.role)} />
            ))}
            {LEGEND_CHARTS.has(builder.type) && (
              <p className="odx-pane-hint">A Legend splits one Y axis value into a series per value.</p>
            )}
          </div>
        ) : (
          <FormatTab visual={builder} themeColors={themeColors} edit={edit} />
        )}
      </div>
    </div>
  );
}
