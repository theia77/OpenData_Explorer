import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, CircleHelp, Filter, MoreHorizontal, Pencil, Plus, Search, Sheet, Trash2, X } from '../icons';
import { isBuilderType, ROLE_SPEC } from '../../builder/report';
import type { Measure, Model } from '../../model/types';
import type { FieldRef, Visual } from '../../report/types';
import { IconButton, Menu, type MenuItem } from '../kit';
import { endFieldDrag, startFieldDrag } from './fieldDrag';
import { fieldIcon } from './icons';

export type FilterTarget = 'visual' | 'page' | 'report';

interface Props {
  model: Model;
  /** The selected visual: its fields are checked, and field menus offer its wells. */
  visual?: Visual;
  onToggle: (field: FieldRef, checked: boolean) => void;
  onAddToRole: (field: FieldRef, role: string) => void;
  onAddFilter: (field: FieldRef, target: FilterTarget) => void;
  onNewMeasure: (table: string) => void;
  onExplainMeasure: (m: Measure) => void;
  onEditMeasure: (m: Measure) => void;
  onDeleteMeasure: (m: Measure) => void;
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const TYPE_NAMES: Record<string, string> = {
  int64: 'Whole number', double: 'Decimal number', decimal: 'Fixed decimal number', string: 'Text', boolean: 'True/false', dateTime: 'Date and time',
};

/** Whether the visual uses the field (a column also through an aggregation of it). */
function uses(visual: Visual | undefined, f: FieldRef): boolean {
  if (!visual) return false;
  return Object.values(visual.roles).some((ps) => ps.some((p) => eq(p.field.table, f.table) && eq(p.field.name, f.name)
    && (p.field.kind === 'measure') === (f.kind === 'measure')));
}

function FieldRow({ field, label, typeName, Icon, checked, menu, onToggle }: {
  field: FieldRef; label: string; typeName: string; Icon: ReturnType<typeof fieldIcon>; checked: boolean;
  menu: MenuItem[]; onToggle: (checked: boolean) => void;
}) {
  return (
    <li
      className={checked ? 'odx-field odx-field--checked' : 'odx-field'} draggable="true"
      data-field={`${field.table}.${field.name}`}
      onDragStart={(e) => startFieldDrag(e, { field, label })}
      onDragEnd={endFieldDrag}
    >
      <label className="odx-field__label" title={`${label} (${typeName}). Drag it to a well or the canvas.`}>
        <input type="checkbox" className="odx-field__check" checked={checked} onChange={(e) => onToggle(e.target.checked)} />
        <Icon size={14} aria-hidden="true" className={field.kind === 'measure' ? 'odx-field__icon odx-field__icon--measure' : 'odx-field__icon'} />
        <span className="odx-field__name">{label}</span>
      </label>
      <Menu
        fixed align="end" items={menu}
        trigger={({ open, toggle, ref }) => (
          <IconButton
            ref={ref} className="odx-field__more" label={`More options for ${label}`} aria-haspopup="menu" aria-expanded={open}
            icon={<MoreHorizontal size={14} aria-hidden="true" />} onClick={toggle}
          />
        )}
      />
    </li>
  );
}

/**
 * The Data pane: the dataset's tables, each opening to its fields (type icons; measures marked fx), with a search box.
 * Checking a field adds it to the selected visual (or a new one); a field can be dragged to a well, a visual, the
 * canvas or the Filters pane, and its menu offers the same without dragging.
 */
export function DataPane({ model, visual, onToggle, onAddToRole, onAddFilter, onNewMeasure, onExplainMeasure, onEditMeasure, onDeleteMeasure }: Props) {
  const [search, setSearch] = useState('');
  const [closed, setClosed] = useState<Set<string>>(() => new Set(model.tables.slice(1).map((t) => t.name)));
  const needle = search.trim().toLowerCase();
  const tables = useMemo(() => model.tables.map((t) => {
    const match = (n: string) => needle === '' || n.toLowerCase().includes(needle);
    return {
      name: t.name,
      measures: t.measures.filter((m) => match(m.name)).sort((a, b) => a.name.localeCompare(b.name)),
      columns: t.columns.filter((c) => !c.isHidden && match(c.name)),
      total: t.columns.filter((c) => !c.isHidden).length + t.measures.length,
    };
  }).filter((t) => needle === '' || t.measures.length + t.columns.length > 0), [model, needle]);

  const builder = visual && isBuilderType(visual.type) ? visual : undefined;
  const fieldMenu = (f: FieldRef, measure?: Measure): MenuItem[] => {
    const items: MenuItem[] = [];
    for (const spec of builder ? ROLE_SPEC[builder.type as keyof typeof ROLE_SPEC] : []) {
      if (f.kind === 'measure' && spec.accepts === 'column') continue;
      items.push({ label: `Add to ${spec.label}`, icon: <Plus size={16} aria-hidden="true" />, onSelect: () => onAddToRole(f, spec.role) });
    }
    if (f.kind === 'column') {
      const filters: [FilterTarget, string][] = [...(builder ? [['visual', 'Add to visual filters'] as [FilterTarget, string]] : []),
        ['page', 'Add to page filters'], ['report', 'Add to report filters']];
      filters.forEach(([target, label], i) => items.push({
        label, icon: <Filter size={16} aria-hidden="true" />, onSelect: () => onAddFilter(f, target), divider: i === 0 && items.length > 0,
      }));
    }
    if (measure) {
      items.push({ label: 'Explain measure', icon: <CircleHelp size={16} aria-hidden="true" />, onSelect: () => onExplainMeasure(measure), divider: items.length > 0 });
      items.push({ label: 'Edit measure', icon: <Pencil size={16} aria-hidden="true" />, onSelect: () => onEditMeasure(measure) });
      items.push({ label: 'Delete measure', icon: <Trash2 size={16} aria-hidden="true" />, onSelect: () => onDeleteMeasure(measure) });
    }
    return items;
  };

  return (
    <div className="odx-datapane">
      <div className="odx-datapane__search">
        <Search size={14} aria-hidden="true" className="odx-datapane__search-icon" />
        <input
          type="search" className="odx-input odx-datapane__search-input" placeholder="Search" aria-label="Search fields"
          value={search} onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape' && search) { e.stopPropagation(); setSearch(''); } }}
        />
        {search && <IconButton className="odx-datapane__clear" label="Clear search" icon={<X size={14} aria-hidden="true" />} onClick={() => setSearch('')} />}
      </div>
      {tables.length === 0 && <p className="odx-pane-hint">{needle ? `No fields match "${search.trim()}".` : 'This dataset has no tables yet.'}</p>}
      <ul className="odx-datapane__tables">
        {tables.map((t) => {
          const open = needle !== '' || !closed.has(t.name);
          const toggle = () => setClosed((s) => {
            const n = new Set(s);
            if (n.has(t.name)) n.delete(t.name); else n.add(t.name);
            return n;
          });
          return (
            <li key={t.name} className="odx-datapane__table">
              <div className="odx-datapane__tablehead">
                <button type="button" className="odx-datapane__tablebtn" aria-expanded={open} onClick={toggle} title={t.name}>
                  {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                  <Sheet size={15} aria-hidden="true" className="odx-datapane__tableicon" />
                  <span className="odx-datapane__tablename">{t.name}</span>
                  <span className="odx-datapane__count" aria-label={`${t.total} fields`}>{t.total}</span>
                </button>
                <Menu
                  fixed align="end"
                  items={[{ label: 'New measure', icon: <Plus size={16} aria-hidden="true" />, onSelect: () => onNewMeasure(t.name) }]}
                  trigger={({ open: o, toggle: tg, ref }) => (
                    <IconButton
                      ref={ref} className="odx-field__more" label={`More options for table ${t.name}`} aria-haspopup="menu" aria-expanded={o}
                      icon={<MoreHorizontal size={14} aria-hidden="true" />} onClick={tg}
                    />
                  )}
                />
              </div>
              {open && (
                <ul className="odx-datapane__fields" aria-label={`Fields of ${t.name}`}>
                  {t.measures.map((m) => {
                    const f: FieldRef = { kind: 'measure', table: m.table, name: m.name };
                    return (
                      <FieldRow
                        key={`m:${m.name}`} field={f} label={m.name} typeName="Measure" Icon={fieldIcon('measure')}
                        checked={uses(visual, f)} menu={fieldMenu(f, m)} onToggle={(c) => onToggle(f, c)}
                      />
                    );
                  })}
                  {t.columns.map((c) => {
                    const f: FieldRef = { kind: 'column', table: c.table, name: c.name };
                    return (
                      <FieldRow
                        key={`c:${c.name}`} field={f} label={c.name} typeName={TYPE_NAMES[c.dataType] ?? c.dataType}
                        Icon={fieldIcon('column', c.dataType)} checked={uses(visual, f)} menu={fieldMenu(f)} onToggle={(ch) => onToggle(f, ch)}
                      />
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
