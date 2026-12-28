import { labelOfType } from '../../builder/roles';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { FormatTab } from './FormatTab';
import type { VisualProps } from '../visuals/registry';
import { ArrowDown, ArrowUp, ChevronDown, GripVertical, MousePointerClick, Trash2, X, Paintbrush, Rows3 } from '../icons';
import { AGG_LABELS, aggregationsFor, DRILL_LEVELS, isBuilderType, LEGEND_CHARTS, projectionName, removeField, ROLE_SPEC, setAggregation, setRoleFields, VISUAL_TYPES, type BuilderVisualType, type RoleSpec } from '../../builder/report';
import { findColumn } from '../../model/load';
import type { Model } from '../../model/types';
import type { AggFn, Projection, Report, Visual } from '../../report/types';
import { Button, IconButton, Menu, type MenuItem } from '../kit';
import { SIMPLE_VISUALS } from '../view/simple';
import type { EditOptions } from './useReportEditor';
import { draggedField, endFieldDrag, startFieldDrag, type FieldDrag } from './fieldDrag';
import { fieldIcon, VISUAL_ICONS } from './icons';
import type { DateGrain } from '../../data/dateParts';

interface Props {
  model: Model;
  /** The selected visual, if any. */
  visual?: Visual;
  /** What the selected visual is drawn from (none when nothing is selected). */
  view?: Omit<VisualProps, 'visual'>;
  /** A type button: changes the selected visual, or adds one. */
  onPickType: (type: BuilderVisualType) => void;
  edit: (op: (r: Report) => Report, opts?: EditOptions) => boolean;
  /** A field dropped on a well (moved, when it came from another well of this visual). */
  onDropOnWell: (drag: FieldDrag, role: string) => void;
  /** Dates: what a date column in a well is shown by, and showing it by another period (absent: no choice offered). */
  dates?: DateChoices;
  /** Simple mode: only the common visual types, with a button for the rest. */
  simple?: boolean;
  /** Which of the two is open below the types: the fields, or the look. */
  tab: 'build' | 'format';
  onTab: (tab: 'build' | 'format') => void;
}

/** Shows a date column by its dates, month or year (src/data/dateParts.ts). */
export interface DateChoices {
  grainOf: (table: string, column: string) => DateGrain | undefined;
  showBy: (visual: string, role: string, index: number, grain: DateGrain) => void;
}
const GRAINS: { grain: DateGrain; label: string }[] = [{ grain: 'day', label: 'Date' }, { grain: 'month', label: 'Month' }, { grain: 'year', label: 'Year' }];

const typeLabel = labelOfType;

/** The grid of visual types; the selected visual's type is pressed. Arrow keys move along the grid. */
function TypeGrid({ current, onPick, simple }: { current?: string; onPick: (t: BuilderVisualType) => void; simple?: boolean }) {
  const [all, setAll] = useState(false);
  // In simple mode the common ones, and always the selected visual's own.
  const types = simple && !all ? VISUAL_TYPES.filter((t) => SIMPLE_VISUALS.includes(t.type) || t.type === current) : VISUAL_TYPES;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const cols = 6;
    const n = types.length;
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'ArrowDown' ? i + cols : e.key === 'ArrowUp' ? i - cols : -1;
    if (e.key.startsWith('Arrow') && to >= 0 && to < n) {
      e.preventDefault();
      refs.current[to]?.focus();
    }
  };
  return (
    <>
    <div className="odx-typegrid" role="group" aria-label="Visual types">
      {types.map(({ type, label }, i) => {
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
    {simple && <Button size="sm" variant="subtle" className="odx-typegrid__more" onClick={() => setAll((a) => !a)}>{all ? 'Show fewer visuals' : 'Show all visuals'}</Button>}
    </>
  );
}

function Chip({ visual, spec, p, index, count, model, edit, dates }: {
  visual: Visual; spec: RoleSpec; p: Projection; index: number; count: number; model: Model;
  edit: Props['edit']; dates?: DateChoices;
}) {
  const name = projectionName(p);
  const f = p.field;
  const col = f.kind !== 'measure' ? findColumn(model, f.table, f.name) : undefined;
  const Icon = fieldIcon(f.kind === 'measure' ? 'measure' : 'column', col?.dataType);
  const items: MenuItem[] = [];
  const grain = f.kind === 'column' && dates ? dates.grainOf(f.table, f.name) : undefined;
  if (grain) {
    for (const g of GRAINS) {
      items.push({
        label: g.label, checked: g.grain === grain, section: g.grain === 'day' ? 'Show by' : undefined,
        onSelect: () => { if (g.grain !== grain) dates!.showBy(visual.name, spec.role, index, g.grain); },
      });
    }
  }
  const aggStart = items.length;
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
  if (aggStart > 0 && items[aggStart]) items[aggStart] = { ...items[aggStart], divider: true };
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

function Well({ visual, spec, model, edit, onDrop, dates }: {
  visual: Visual; spec: RoleSpec; model: Model; edit: Props['edit']; onDrop: (drag: FieldDrag) => void; dates?: DateChoices;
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
        {spec.max === DRILL_LEVELS && ps.length > 1 && <span className="odx-well__note">Drills down in this order</span>}
        {full && spec.max === 1 && ps.length > 0 && <span className="odx-well__note">Dropping replaces</span>}
      </div>
      {ps.length > 0 && (
        <ul className="odx-well__chips">
          {ps.map((p, i) => (
            <Chip key={`${p.queryRef}-${i}`} visual={visual} spec={spec} p={p} index={i} count={ps.length} model={model} edit={edit} dates={dates} />
          ))}
        </ul>
      )}
      {(!full || ps.length === 0) && (
        <div className="odx-well__drop" title={`Drag ${hint} here`}>Add data fields here</div>
      )}
    </div>
  );
}

/**
 * The Visualizations pane: the visual types, then for the selected visual its field wells (Build) or its format
 * options (Format).
 */
export function VisualizationsPane({ model, visual, view, onPickType, edit, onDropOnWell, dates, simple, tab, onTab: setTab }: Props) {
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
      <TypeGrid current={builder?.type} onPick={onPickType} simple={simple} />
      <div className="odx-vizpane__tabs" role="tablist" aria-label="Visual settings">
        {tabs.map((t) => (
          <button
            key={t.id} id={`${base}-${t.id}`} type="button" role="tab" className="odx-vizpane__tab"
            aria-selected={tab === t.id} aria-controls={`${base}-panel`} tabIndex={tab === t.id ? 0 : -1}
            aria-label={t.label} title={t.id === 'build' ? 'Build: the visual\u2019s fields' : 'Format: how the visual looks'}
            onClick={() => setTab(t.id)} onKeyDown={onTabKey}
          >
            <t.Icon size={18} aria-hidden="true" />
            <span>{t.label}</span>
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
              <p className="odx-pane-hint">{builder.type === 'textbox' ? 'A text box has no fields. Write its text under Format.' : `${builder.type === 'image' ? 'An' : 'A'} ${typeLabel(builder.type).toLowerCase()} has no fields. Change it under Format.`}</p>
            )}
            {ROLE_SPEC[builderType!].map((spec) => (
              <Well key={spec.role} visual={builder} spec={spec} model={model} edit={edit} onDrop={(d) => onDropOnWell(d, spec.role)} dates={dates} />
            ))}
            {LEGEND_CHARTS.has(builder.type) && (
              <p className="odx-pane-hint">A Legend splits one Y axis value into a series per value.</p>
            )}
          </div>
        ) : (
          <FormatTab key={builder.name} visual={builder} view={{ ...view!, visual: builder }} edit={edit} />
        )}
      </div>
    </div>
  );
}
