import { useEffect, useId, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Eraser, X } from './icons';
import type { LoadedProject } from '../app/loadProject';
import { formatValue, type Grouping } from '../format/format';
import { projectionName, sameFieldRef } from '../builder/report';
import { findColumn } from '../model/load';
import type { InteractionState } from '../query/visualQuery';
import type { Condition, FieldRef, FilterDef, Literal, Page, Visual } from '../report/types';
import { sameLiteral as sameLit, type InteractionAction } from './interaction';
import { IconButton } from './kit';
import { draggedField, endFieldDrag, type FieldDrag } from './builder/fieldDrag';
import { fieldFormat, useEvaluator } from './visuals/useVisualData';

interface Props {
  project: LoadedProject;
  page: Page;
  /** The selected visual, whose own filters are listed first. */
  visual?: Visual;
  state: InteractionState;
  dispatch: (a: InteractionAction) => void;
  grouping: Grouping;
  /** A built report's filters: each section takes dropped fields, and each filter can be removed. */
  editing?: FilterEditing;
}

export interface FilterEditing {
  onRemove: (name: string) => void;
  onDrop: (drag: FieldDrag, scope: 'visual' | 'page' | 'report') => void;
  /** Changes what the report's filter itself keeps (a top few); see setFilterCondition. */
  onCondition: (name: string, condition: Condition | null) => void;
}

type Cmp = Extract<Condition, { op: 'cmp' }>['cmp'];
const CMP_TEXT: Record<Cmp, string> = {
  '=': 'is', '>': 'is greater than', '>=': 'is greater than or equal to', '<': 'is less than', '<=': 'is less than or equal to',
};

const lit = (v: Literal) => (v === null ? '(Blank)' : typeof v === 'string' ? `"${v}"` : String(v));
export const fieldName = (f: FieldRef) => (f.kind === 'aggregation' ? `${f.fn.toUpperCase()}(${f.name})` : f.name);

/** A condition as the filter card's summary text. */
export function describeCondition(c: Condition | null): string {
  if (c === null) return 'is (All)';
  switch (c.op) {
    case 'in': return `is ${c.values.map(lit).join(', ')}`;
    case 'not': return c.of.op === 'in' ? `is not ${c.of.values.map(lit).join(', ')}` : `not (${describeCondition(c.of)})`;
    case 'cmp': return `${CMP_TEXT[c.cmp]} ${lit(c.value)}`;
    case 'and':
    case 'or': return `(${describeCondition(c.left)}) ${c.op} (${describeCondition(c.right)})`;
    case 'relative': return c.dir === 'this' ? `is in this ${c.unit}` : `is in the ${c.dir} ${c.n} ${c.unit}s`;
    case 'contains': return `contains "${c.value}"`;
    case 'topn': return `${c.dir === 'top' ? 'top' : 'bottom'} ${c.n} by ${fieldName(c.by)}`;
  }
}

type Editor =
  | { kind: 'list'; inverted: boolean }
  | { kind: 'cmp'; valueType: 'number' | 'string' }
  | { kind: 'readOnly' };

/**
 * How a filter can be edited, from the form the report gave it: a basic list (`in`, or `not in`, or an empty filter on
 * a column) or an advanced comparison with a number or text value. Anything else is shown read-only.
 */
function editorFor(f: FilterDef): Editor {
  if (f.unsupported) return { kind: 'readOnly' };
  const c = f.condition;
  if (c === null) return f.field.kind === 'column' ? { kind: 'list', inverted: false } : { kind: 'readOnly' };
  if (c.op === 'in') return { kind: 'list', inverted: false };
  if (c.op === 'not' && c.of.op === 'in') return { kind: 'list', inverted: true };
  if (c.op === 'cmp' && (typeof c.value === 'number' || typeof c.value === 'string')) {
    return { kind: 'cmp', valueType: typeof c.value === 'number' ? 'number' : 'string' };
  }
  return { kind: 'readOnly' };
}


/** The distinct values of a column, ascending with BLANK first, as a basic filter card lists them. */
function useColumnValues(project: LoadedProject, field: FieldRef): Literal[] | { error: string } | undefined {
  const evaluator = useEvaluator(project);
  const [values, setValues] = useState<Literal[] | { error: string }>();
  useEffect(() => {
    let live = true;
    // A layout-only project (e.g. a .pbix) has no data, and possibly an empty model: say so, not "unknown column".
    if (project.layoutOnly) {
      setValues({ error: project.layoutOnlyReason ?? 'no data loaded' });
      return undefined;
    }
    const c = findColumn(project.model, field.table, field.name);
    if (!c) {
      setValues({ error: `unknown column ${field.table}[${field.name}]` });
      return undefined;
    }
    evaluator.evaluate({
      groupBy: [{ table: c.table, column: c.name }], measures: [], filters: [], measureFilters: [],
      orderBy: [{ key: 'g0', dir: 'asc', nulls: 'first' }],
    }).then(
      (r) => { if (live) setValues('unsupported' in r ? { error: r.reason } : r.rows.map((row) => row.g0 ?? null)); },
      (e) => { if (live) setValues({ error: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { live = false; };
  }, [project, evaluator, field]);
  return values;
}

function ListEditor({ project, filter, current, inverted, dispatch, grouping }: {
  project: LoadedProject; filter: FilterDef; current: Condition | null; inverted: boolean;
  dispatch: Props['dispatch']; grouping: Grouping;
}) {
  const loaded = useColumnValues(project, filter.field);
  const [search, setSearch] = useState('');
  if (loaded === undefined) return <div className="odx-muted">Loading values…</div>;
  if ('error' in loaded) return <div className="odx-muted">Values unavailable: {loaded.error}</div>;
  // The values the condition names: selected ones for `in`, excluded ones for `not in`.
  const named = current === null ? [] : current.op === 'in' ? current.values : current.op === 'not' && current.of.op === 'in' ? current.of.values : [];
  const values = [...loaded, ...named.filter((n) => !loaded.some((v) => sameLit(v, n)))];
  const isNamed = (v: Literal) => named.some((n) => sameLit(n, v));
  const fs = fieldFormat(project.model, filter.field);
  const toggle = (v: Literal) => {
    const next = isNamed(v) ? named.filter((n) => !sameLit(n, v)) : [...named, v];
    const inCond: Condition = { op: 'in', values: next };
    dispatch({ type: 'filter', name: filter.name, condition: next.length === 0 ? null : inverted ? { op: 'not', of: inCond } : inCond });
  };
  const rows = values.map((v) => ({ v, text: v === null ? '(Blank)' : formatValue(v, fs, grouping) }));
  const needle = search.trim().toLowerCase();
  const shown = needle === '' ? rows : rows.filter((r) => r.text.toLowerCase().includes(needle));
  return (
    <div className="odx-filter__editor">
      {values.length > 10 && (
        <input
          type="search" className="odx-input" aria-label="Search values" placeholder="Search"
          value={search} onChange={(e) => setSearch(e.target.value)}
        />
      )}
      <ul className="odx-filter__values">
        {shown.map(({ v, text }, i) => (
          <li key={i}>
            <label className="odx-filter__value">
              <input type="checkbox" checked={inverted ? !isNamed(v) : isNamed(v)} onChange={() => toggle(v)} />
              {text}
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CmpEditor({ filter, current, valueType, dispatch }: {
  filter: FilterDef; current: Condition | null; valueType: 'number' | 'string'; dispatch: Props['dispatch'];
}) {
  const cur = current?.op === 'cmp' ? current : undefined;
  const [cmp, setCmp] = useState<Cmp>(cur?.cmp ?? '=');
  const [text, setText] = useState(cur ? String(cur.value) : '');
  const value: Literal | undefined = valueType === 'number'
    ? (text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : undefined)
    : text;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (value !== undefined) dispatch({ type: 'filter', name: filter.name, condition: { op: 'cmp', cmp, value } });
      }}
      className="odx-filter__cmp"
    >
      <select className="odx-input" aria-label="Comparison" value={cmp} onChange={(e) => setCmp(e.target.value as Cmp)}>
        {(Object.keys(CMP_TEXT) as Cmp[]).map((c) => <option key={c} value={c}>{CMP_TEXT[c]}</option>)}
      </select>
      <input className="odx-input" aria-label="Value" value={text} onChange={(e) => setText(e.target.value)} size={8} aria-invalid={value === undefined} />
      <button type="submit" className="odx-btn odx-btn--primary odx-btn--sm" disabled={value === undefined}>Apply</button>
    </form>
  );
}

type TopN = Extract<Condition, { op: 'topn' }>;

/** Keeps a visual's highest or lowest few by one of its values or by a measure. */
function TopNEditor({ visual, project, current, onApply }: { visual: Visual; project: LoadedProject; current?: TopN; onApply: (c: TopN) => void }) {
  const own = Object.values(visual.roles).flat().filter((p) => p.field.kind !== 'column' && !p.unsupported).map((p) => ({ field: p.field, name: projectionName(p) }));
  const options = [...own];
  const add = (field: FieldRef, name: string) => { if (!options.some((o) => sameFieldRef(o.field, field))) options.push({ field, name }); };
  if (current) add(current.by, fieldName(current.by));
  for (const t of project.model.tables) for (const m of t.measures) add({ kind: 'measure', table: t.name, name: m.name }, m.name);
  const at = current ? options.findIndex((o) => sameFieldRef(o.field, current.by)) : 0;
  const [dir, setDir] = useState(current?.dir ?? 'top');
  const [n, setN] = useState(String(current?.n ?? 5));
  const [by, setBy] = useState(at);
  if (options.length === 0) return <div className="odx-muted">Add a value to the visual first: there is nothing to rank by.</div>;
  const count = /^\d{1,6}$/.test(n.trim()) && Number(n) > 0 ? Number(n) : undefined;
  return (
    <form className="odx-filter__cmp" onSubmit={(e) => { e.preventDefault(); if (count !== undefined) onApply({ op: 'topn', n: count, dir, by: options[by].field }); }}>
      <select className="odx-input" aria-label="Top or bottom" value={dir} onChange={(e) => setDir(e.target.value as TopN['dir'])}>
        <option value="top">Top</option>
        <option value="bottom">Bottom</option>
      </select>
      <input className="odx-input" aria-label="How many" inputMode="numeric" size={4} value={n} aria-invalid={count === undefined} onChange={(e) => setN(e.target.value)} />
      <select className="odx-input" aria-label="By value" value={by} onChange={(e) => setBy(Number(e.target.value))}>
        {options.map((o, i) => <option key={i} value={i}>by {o.name}</option>)}
      </select>
      <button type="submit" className="odx-btn odx-btn--primary odx-btn--sm" disabled={count === undefined}>Apply</button>
    </form>
  );
}

function FilterCard({ filter, visual, ...props }: Omit<Props, 'page'> & { filter: FilterDef }) {
  const { editing } = props;
  const { state } = props;
  const current = state.filterOverrides.has(filter.name) ? state.filterOverrides.get(filter.name)! : filter.condition;
  // A visual's own filter on a column can keep the top few instead of chosen values.
  const ranks = editing && visual && filter.field.kind === 'column' && !filter.unsupported ? visual : undefined;
  const top = current?.op === 'topn' ? current : undefined;
  const [kind, setKind] = useState<'values' | 'topn'>(top ? 'topn' : 'values');
  const topKey = JSON.stringify(top);
  useEffect(() => { setKind(topKey ? 'topn' : 'values'); }, [topKey]);
  const editor: Editor = ranks && filter.condition?.op === 'topn' ? { kind: 'list', inverted: false } : editorFor(filter);
  const [collapsed, setCollapsed] = useState(false);
  const bodyId = `odx-filter-body-${useId().replace(/:/g, '')}`; // filter names can repeat and contain spaces
  return (
    <li className="filter-card odx-filter" data-filter={filter.name}>
      <div className="odx-filter__header">
        <button
          type="button" className="odx-filter__toggle" aria-expanded={!collapsed} aria-controls={bodyId}
          title={collapsed ? 'Expand filter' : 'Collapse filter'} onClick={() => setCollapsed((c) => !c)}
        >
          {collapsed ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
          <span className="odx-filter__name">{fieldName(filter.field)}</span>
        </button>
        <IconButton
          label="Clear filter" icon={<Eraser size={16} aria-hidden="true" />}
          onClick={() => props.dispatch({ type: 'filter', name: filter.name, condition: null })}
        />
        {editing && (
          <IconButton
            label={`Remove filter on ${fieldName(filter.field)}`} icon={<X size={16} aria-hidden="true" />}
            onClick={() => editing.onRemove(filter.name)}
          />
        )}
      </div>
      <div id={bodyId} className="odx-filter__body" hidden={collapsed}>
        <div data-role="condition" className="odx-filter__condition">
          {filter.unsupported ? `Not supported yet: ${filter.unsupported}` : describeCondition(current)}
        </div>
        {ranks && (
          <select
            className="odx-input" aria-label={`Filter type for ${fieldName(filter.field)}`} value={kind}
            onChange={(e) => {
              const next = e.target.value as 'values' | 'topn';
              setKind(next);
              if (next === 'values' && top) editing!.onCondition(filter.name, null);
            }}
          >
            <option value="values">Chosen values</option>
            <option value="topn">Top N</option>
          </select>
        )}
        {ranks && kind === 'topn' && (
          <TopNEditor key={topKey} visual={ranks} project={props.project} current={top} onApply={(c) => editing!.onCondition(filter.name, c)} />
        )}
        {editor.kind === 'list' && kind === 'values' && !top && (
          <ListEditor project={props.project} filter={filter} current={current} inverted={editor.inverted} dispatch={props.dispatch} grouping={props.grouping} />
        )}
        {editor.kind === 'cmp' && (
          <CmpEditor key={JSON.stringify(current)} filter={filter} current={current} valueType={editor.valueType} dispatch={props.dispatch} />
        )}
      </div>
    </li>
  );
}

/** The filter pane: the selected visual's filters, then the page's, then the report's, each with its current condition. */
export function FilterPane({ page, visual, ...props }: Props) {
  const sections: [string, FilterDef[], 'visual' | 'page' | 'report'][] = [
    ...(visual ? [['Filters on this visual', visual.filters, 'visual'] as [string, FilterDef[], 'visual']] : []),
    ['Filters on this page', page.filters, 'page'],
    ['Filters on all pages', props.project.report.filters, 'report'],
  ];
  return (
    <div className="filter-pane">
      {sections.map(([title, filters, scope]) => (
        <FilterSection key={title} title={title} scope={scope} editing={props.editing}>
          {filters.length === 0 ? (!props.editing && <div className="odx-muted">None</div>) : (
            <ul className="odx-filter-list">
              {filters.map((f) => <FilterCard key={f.name} filter={f} visual={scope === 'visual' ? visual : undefined} {...props} />)}
            </ul>
          )}
        </FilterSection>
      ))}
    </div>
  );
}

function FilterSection({ title, scope, editing, children }: {
  title: string; scope: 'visual' | 'page' | 'report'; editing?: FilterEditing; children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={over ? 'odx-filter-section odx-filter-section--over' : 'odx-filter-section'}
      onDragOver={editing ? (e) => {
        if (!draggedField(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setOver(true);
      } : undefined}
      onDragLeave={editing ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); } : undefined}
      onDrop={editing ? (e) => {
        const drag = draggedField(e);
        setOver(false);
        if (!drag) return;
        e.preventDefault();
        endFieldDrag();
        editing.onDrop(drag, scope);
      } : undefined}
    >
      <h3 className="odx-filter-section__title">{title}</h3>
      {children}
      {editing && <div className="odx-well__drop odx-filter-section__drop">Add data fields here</div>}
    </div>
  );
}
