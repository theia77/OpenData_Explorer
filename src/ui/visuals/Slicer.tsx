import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { formatValue } from '../../format/format';
import { findColumn } from '../../model/load';
import {
  bounds, dayNumber, dayOf, rangeCondition, rangeOf, relativeDays, slicerCondition, slicerKey, slicerStyle, todayIso,
  type Range as Ends, type Relative,
} from '../../query/slicer';
import type { Literal } from '../../report/types';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Eraser } from '../icons';
import { frameColours } from '../../builder/format';
import { boolProp, numProp, pt, strProp, themeColor, withTransparency } from '../theme';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { sameLiteral } from '../interaction';
import { onColour } from './Stacked';
import { capNote, fieldFormat, MAX_RENDERED, roleItems, useVisualData } from './useVisualData';

/** A search box over fewer values than this would only take their place. */
const SEARCH_FROM = 8;

/** The state with what waits for an Apply button: a slicer shows what is picked in it. */
const pickedState = (s: VisualProps['state']): VisualProps['state'] => (s.draft
  ? { ...s, slicers: new Map([...s.slicers, ...s.draft.slicers]), filterOverrides: new Map([...s.filterOverrides, ...s.draft.filters]) } : s);

/** Picks what the page shows: from a list or dropdown of the field's values, a range, or a period counted from today. */
export function Slicer(props: VisualProps) {
  const data = useVisualData(props);
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;

  const { project, visual, dispatch, grouping } = props;
  const state = pickedState(props.state);
  const objs = visual.objects;
  const [item] = roleItems(data.spec, 'Values');
  if (!item) return <Placeholder reason="slicer without a field" />;
  const values: Literal[] = data.result.rows.map((r) => r[item.key] ?? null);
  const type = findColumn(project.model, item.field.table, item.field.name)?.dataType;
  const kind = slicerStyle(visual, type);
  const current = slicerCondition(visual, type, state);
  const pick = (condition: typeof current) => dispatch({ type: 'filter', name: slicerKey(visual.name), condition });

  const theme = project.report.theme.textClasses.label ?? {};
  const itemStyle: CSSProperties = {
    color: strProp(objs, 'items', 'fontColor') ?? theme.color,
    fontSize: pt(numProp(objs, 'items', 'textSize') ?? theme.fontSize),
    fontFamily: strProp(objs, 'items', 'fontFamily') ?? theme.fontFace,
  };
  const paper = strProp(visual.vcObjects, 'background', 'color') ?? frameColours(project.report.theme).card;
  // The browser's own parts of a date box (its calendar button) follow this.
  const scheme: CSSProperties = { colorScheme: onColour(paper) === '#FFFFFF' ? 'dark' : 'light' };
  const checklist = <Checklist {...props} state={state} values={values} format={fieldFormat(project.model, item.field)} />;
  // The tiles of a Power BI file have no header: its visual has a title instead.
  const tiles = !project.dataset && visual.type === 'advancedSlicerVisual';
  const ranged = kind === 'range' || kind === 'relative' || kind === 'text';
  if (kind === 'text' && type !== 'string') return <Placeholder reason="a text slicer on a column that isn't text" />;
  return (
    <div className="odx-slicer" style={scheme}>
      {(boolProp(objs, 'header', 'show') ?? !tiles) && (
        <div
          className="odx-slicer__header"
          style={{
            color: strProp(objs, 'header', 'fontColor') ?? theme.color,
            fontSize: pt(numProp(objs, 'header', 'textSize') ?? theme.fontSize),
            fontFamily: strProp(objs, 'header', 'fontFamily') ?? theme.fontFace,
          }}
        >
          <span>{item.displayName}</span>
          {ranged && current && (
            <button type="button" className="odx-slicer__clear" aria-label={`Clear ${item.displayName}`} title="Show everything" onClick={() => pick(null)}>
              <Eraser size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      <div className="odx-slicer__body" style={itemStyle}>
        {kind === 'range' && (
          <RangePicker
            name={item.displayName} date={type === 'dateTime'} whole={type === 'int64'} limits={bounds(values)}
            ends={rangeOf(current)} onPick={(e) => pick(rangeCondition(e))}
          />
        )}
        {kind === 'relative' && <RelativePicker name={item.displayName} current={current?.op === 'relative' ? current : undefined} today={state.today ?? todayIso()} onPick={pick} />}
        {kind === 'dropdown' && (
          <Dropdown box={project.dataset ? undefined : strProp(objs, 'items', 'background')} name={item.displayName} text={summary(state.slicers.get(visual.name) ?? [], fieldFormat(project.model, item.field), grouping)} style={{ ...itemStyle, ...scheme, background: (!project.dataset && strProp(objs, 'items', 'background')) || paper }}>
            {checklist}
          </Dropdown>
        )}
        {kind === 'list' && checklist}
        {kind === 'buttons' && tiles && <PowerBiTiles {...props} state={state} values={values} format={fieldFormat(project.model, item.field)} />}
        {kind === 'buttons' && !tiles && <Buttons {...props} state={state} values={values} format={fieldFormat(project.model, item.field)} />}
        {kind === 'text' && <TextSearch key={current?.op === 'contains' ? current.value : ''} name={item.displayName} current={current?.op === 'contains' ? current.value : ''} onPick={(value) => pick(value === '' ? null : { op: 'contains', value })} />}
      </div>
    </div>
  );
}

const textOf = (v: Literal, fs: string | undefined, grouping: VisualProps['grouping']) => (v === null ? '(Blank)' : formatValue(v, fs, grouping));
const summary = (selected: Literal[], fs: string | undefined, grouping: VisualProps['grouping']) =>
  (selected.length === 0 ? 'All' : selected.length === 1 ? textOf(selected[0], fs, grouping) : 'Multiple selections');

/** The values with "All" above them. A click picks one; its box, or Ctrl and a click, adds or takes away. */
function Checklist({ visual, state, dispatch, grouping, values, format }: VisualProps & { values: Literal[]; format: string | undefined }) {
  const [search, setSearch] = useState('');
  const selected = state.slicers.get(visual.name) ?? [];
  const isSelected = (v: Literal) => selected.some((s) => sameLiteral(s, v));
  const choose = (v: Literal | 'all', e: MouseEvent) => {
    // A list slicer's rows are switches; the plain slicer's pick one unless its box is what was clicked.
    const adds = visual.type === 'listSlicer' || e.ctrlKey || e.metaKey || e.target instanceof HTMLInputElement;
    let next: Literal[];
    if (v === 'all') next = [];
    else if (adds) next = isSelected(v) ? selected.filter((s) => !sameLiteral(s, v)) : [...selected, v];
    else next = selected.length === 1 && isSelected(v) ? [] : [v];
    dispatch({ type: 'slicer', visual: visual.name, values: next });
  };
  const searchable = boolProp(visual.objects, 'general', 'selfFilterEnabled') === true && values.length >= SEARCH_FROM;
  const needle = searchable ? search.trim().toLowerCase() : '';
  const all = values.map((v) => ({ v, text: textOf(v, format, grouping) }));
  const found = needle ? all.filter((o) => o.text.toLowerCase().includes(needle)) : all;
  const options = [
    ...(needle ? [] : [{ key: 'all', v: 'all' as const, text: 'All', on: selected.length === 0 }]),
    ...found.slice(0, MAX_RENDERED).map((o, i) => ({ key: String(i), ...o, on: isSelected(o.v) })),
  ];
  return (
    <>
      {searchable && (
        <input type="search" className="odx-slicer__box odx-slicer__search" aria-label="Search values" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
      )}
      <ul role="listbox" aria-multiselectable="true" className="odx-slicer__list">
        {options.map((o) => (
          <li key={o.key} role="option" aria-selected={o.on} onClick={(e) => choose(o.v, e)}>
            <input type="checkbox" checked={o.on} readOnly tabIndex={-1} />
            {o.text}
          </li>
        ))}
        {needle && found.length === 0 && <li className="odx-slicer__note" role="presentation">No values match</li>}
        {found.length > MAX_RENDERED && <li className="odx-slicer__note" role="presentation">{capNote(found.length, 'items', grouping)}</li>}
      </ul>
    </>
  );
}

type TileProps = VisualProps & { values: Literal[]; format: string | undefined };

/** A click picks one, and again lets it go; Ctrl and a click adds. */
function picking({ visual, state, dispatch }: VisualProps) {
  const selected = state.slicers.get(visual.name) ?? [];
  const isSelected = (v: Literal) => selected.some((s) => sameLiteral(s, v));
  const choose = (v: Literal, adds: boolean) => dispatch({
    type: 'slicer', visual: visual.name,
    values: adds ? (isSelected(v) ? selected.filter((s) => !sameLiteral(s, v)) : [...selected, v]) : selected.length === 1 && isSelected(v) ? [] : [v],
  });
  return { isSelected, choose };
}

/** The tiles of a Power BI file: as many in view as it says, in its colours; an arrow brings the next ones. */
function PowerBiTiles(props: TileProps) {
  const { visual, grouping, values, format, project } = props;
  const { isSelected, choose } = picking(props);
  const strip = useRef<HTMLDivElement>(null);
  const objs = visual.objects;
  const num = (obj: string, prop: string, usual: number) => numProp(objs, obj, prop) ?? usual;
  // Three rows in a strip of one row's height are three side by side.
  const fits = visual.height / num('layout', 'rowCount', 1) >= 24;
  const rows = fits ? num('layout', 'rowCount', 1) : 1;
  const across = Math.max(1, num('layout', 'columnCount', 3) * (fits ? 1 : num('layout', 'rowCount', 1)));
  const gap = num('layout', 'cellPadding', 6);
  const whenPicked = Object.fromEntries(Object.entries(objs).map(([k, list]) => [k, (Array.isArray(list) ? list : []).filter((e) => e?.selector?.id === 'selection:selected')]));
  const colour = (obj: string, prop: string, on: boolean) => (on ? strProp(whenPicked, obj, prop) : undefined) ?? strProp(objs, obj, prop);
  const label = project.report.theme.textClasses.label ?? {};
  const look = (on: boolean): CSSProperties => {
    const fill = colour('fillCustom', 'fillColor', on) ?? (on ? themeColor(project.report.theme, 0) : undefined);
    return {
      borderRadius: num('shapeCustomRectangle', 'rectangleRoundedCurve', 4),
      borderColor: (boolProp(objs, 'outline', 'show') ?? true) ? colour('outline', 'lineColor', on) : 'transparent',
      background: fill && withTransparency(fill, on ? numProp(whenPicked, 'fillCustom', 'transparency') ?? num('fillCustom', 'transparency', 0) : num('fillCustom', 'transparency', 0)),
      color: colour('value', 'fontColor', on) ?? label.color, fontSize: pt(num('value', 'fontSize', label.fontSize ?? 10)),
      fontFamily: strProp(objs, 'value', 'fontFamily'), textAlign: (strProp(objs, 'value', 'horizontalAlignment') ?? 'left') as CSSProperties['textAlign'],
    };
  };
  const size = num('value', 'fontSize', label.fontSize ?? 10);
  // Several in view may be too many for their words: then fewer are.
  const longest = across > 1 ? Math.max(...values.slice(0, MAX_RENDERED).map((v) => textOf(v, format, grouping).length), 0) : 0;
  const more = Math.min(values.length, MAX_RENDERED) > rows * across;
  const turn = (by: number) => strip.current?.scrollBy({ left: by * strip.current.clientWidth, behavior: 'smooth' });
  return (
    <div className="odx-pbi-tiles">
      {more && <button type="button" aria-label="Show fewer" title="Back" onClick={() => turn(-1)}><ChevronLeft size={14} aria-hidden="true" /></button>}
      <div ref={strip} className="odx-pbi-tiles__strip" style={{ gap, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`, fontSize: pt(size), gridAutoColumns: `max(calc((100% - ${gap * (across - 1)}px) / ${across}), calc(${longest}ch + 16px))` }}>
        {values.slice(0, MAX_RENDERED).map((v, i) => (
          <button key={i} type="button" className="odx-slicer__tile" aria-pressed={isSelected(v)} style={look(isSelected(v))} onClick={(e) => choose(v, e.ctrlKey || e.metaKey)}>{textOf(v, format, grouping)}</button>
        ))}
      </div>
      {more && <button type="button" aria-label="Show more" title="More" onClick={() => turn(1)}><ChevronRight size={14} aria-hidden="true" /></button>}
    </div>
  );
}

/** The values as tiles. */
function Buttons(props: TileProps) {
  const { grouping, values, format } = props;
  const { isSelected, choose } = picking(props);
  return (
    <>
      <div className="odx-slicer__tiles">
        {values.slice(0, MAX_RENDERED).map((v, i) => (
          <button key={i} type="button" className="odx-slicer__tile" aria-pressed={isSelected(v)} onClick={(e) => choose(v, e.ctrlKey || e.metaKey)}>{textOf(v, format, grouping)}</button>
        ))}
      </div>
      {values.length > MAX_RENDERED && <div className="odx-slicer__note">{capNote(values.length, 'items', grouping)}</div>}
    </>
  );
}

/** Keeps the rows whose text has these words in it. Nothing changes until Enter or the button. */
function TextSearch({ name, current, onPick }: { name: string; current: string; onPick: (text: string) => void }) {
  const [text, setText] = useState(current);
  return (
    <form className="odx-slicer__find" onSubmit={(e) => { e.preventDefault(); onPick(text.trim()); }}>
      <input className="odx-slicer__box" aria-label={`${name} contains`} placeholder="Contains…" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="submit" className="odx-slicer__tile" aria-label={`Apply to ${name}`} title="Apply" disabled={text.trim() === current}><Check size={14} aria-hidden="true" /></button>
    </form>
  );
}

/** A button that opens its content over the page, where no other visual can cover it. */
function Dropdown({ box, name, text, style, children }: { box?: string; name: string; text: string; style: CSSProperties; children: ReactNode }) {
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<CSSProperties>({});
  const id = useId();
  useLayoutEffect(() => {
    if (!open) return;
    const r = button.current!.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const up = below < 200 && r.top > below;
    const width = Math.max(180, r.width);
    setAt({
      width, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), maxHeight: Math.min(320, (up ? r.top : below) - 12),
      ...(up ? { bottom: window.innerHeight - r.top + 2 } : { top: r.bottom + 2 }),
    });
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const inside = (t: EventTarget | null) => t instanceof Node && Boolean(panel.current?.contains(t) || button.current?.contains(t));
    const away = (e: Event) => { if (!inside(e.target)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    // Scrolling or resizing moves the button away from under its list.
    const moved = () => setOpen(false);
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('scroll', away, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', moved);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('scroll', away, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', moved);
    };
  }, [open]);
  return (
    <>
      <button
        ref={button} type="button" className="odx-slicer__box odx-slicer__drop" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined}
        aria-label={`${name}: ${text}`} onClick={() => setOpen(!open)} style={box ? { background: box } : undefined}
      >
        <span>{text}</span><ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && createPortal(
        // React hands these on to the visual behind, which would take them for a drag or a click on itself.
        <div
          ref={panel} id={id} className="odx-slicer odx-slicer__panel" style={{ ...style, ...at }}
          onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
        >
          {children}
        </div>,
        document.body,
      )}
    </>
  );
}

/** Two boxes and a slider with two handles. A handle at its end sets no limit. */
function RangePicker({ name, date, whole, limits, ends, onPick }: {
  name: string; date: boolean; whole: boolean; limits: ReturnType<typeof bounds>; ends: Ends; onPick: (e: Ends) => void;
}) {
  // What is being dragged or typed; it filters when let go or finished.
  const [draft, setDraft] = useState<Ends>();
  const shown = draft ?? ends;
  if (!limits) return <div className="odx-slicer__note">No {date ? 'dates' : 'numbers'} to choose from</div>;

  const num = (v: string | number) => (typeof v === 'string' ? dayNumber(v) : v);
  const min = num(limits.min);
  const max = num(limits.max);
  const steps = date || whole ? max - min : 200;
  const at = (v: string | number) => Math.max(0, Math.min(steps, Math.round(((num(v) - min) / (max - min || 1)) * steps)));
  const valueAt = (n: number) => {
    if (date) return dayOf(min + n);
    return whole ? min + n : Number((min + (n / steps) * (max - min)).toPrecision(6));
  };
  const low = shown.from === undefined ? 0 : at(shown.from);
  const high = shown.to === undefined ? steps : at(shown.to);
  const commit = (next: Ends) => {
    setDraft(undefined);
    const { from, to } = next;
    if (from !== ends.from || to !== ends.to) onPick(next);
  };
  const slide = (end: 'from' | 'to', n: number) => {
    const stop = end === 'from' ? Math.min(n, high) : Math.max(n, low);
    const edge = end === 'from' ? stop <= 0 : stop >= steps;
    setDraft({ ...shown, [end]: edge ? undefined : valueAt(stop) });
  };
  const type = (end: 'from' | 'to', text: string) => {
    if (text === '') return commit({ ...shown, [end]: undefined });
    const v = date ? text : Number(text);
    // A date box gives the years 0002, 0020 and 0202 on the way to 2025.
    if (date ? !(text >= '1000') : !Number.isFinite(v)) return setDraft(undefined);
    const next: Ends = { ...shown, [end]: v };
    // One end moved past the other takes it along.
    if (next.from !== undefined && next.to !== undefined && num(next.from) > num(next.to)) next[end === 'from' ? 'to' : 'from'] = v;
    return commit(next);
  };
  const label = (end: 'from' | 'to') => `${name} ${end}`;
  const slider = (end: 'from' | 'to', n: number) => (
    <input
      type="range" className="odx-slicer__slide" aria-label={`${label(end)}, slider`} min={0} max={steps} step={1} value={n}
      aria-valuetext={String(shown[end] ?? limits[end === 'from' ? 'min' : 'max'])}
      onChange={(e) => slide(end, Number(e.target.value))}
      onPointerUp={() => draft && commit(draft)} onKeyUp={() => draft && commit(draft)} onBlur={() => draft && commit(draft)}
      // Both at the right end: the lower handle has to be on top, or neither could move.
      style={end === 'from' && low > steps / 2 ? { zIndex: 1 } : undefined}
    />
  );
  return (
    <div className="odx-slicer__range">
      <div className="odx-slicer__ends">
        {(['from', 'to'] as const).map((end) => (
          <EndBox key={end} label={label(end)} date={date} value={shown[end] ?? limits[end === 'from' ? 'min' : 'max']} limits={limits} onDone={(t) => type(end, t)} />
        ))}
      </div>
      {max > min && (
        <div className="odx-slicer__track">
          <span className="odx-slicer__line" />
          <span className="odx-slicer__line odx-slicer__line--on" style={{ left: `${(low / steps) * 100}%`, right: `${100 - (high / steps) * 100}%` }} />
          {slider('from', low)}{slider('to', high)}
        </div>
      )}
    </div>
  );
}

function EndBox({ label, date, value, limits, onDone }: {
  label: string; date: boolean; value: string | number; limits: { min: string | number; max: string | number }; onDone: (text: string) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  const done = () => {
    if (text === String(value)) return;
    onDone(text);
    setText(String(value)); // what comes back from a refused value; an accepted one arrives as `value`
  };
  return (
    <input
      type={date ? 'date' : 'text'} inputMode={date ? undefined : 'decimal'} className="odx-slicer__box" aria-label={label} value={text}
      {...(date ? { min: limits.min, max: limits.max } : {})}
      onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); }}
    />
  );
}

const UNITS: [Relative['unit'], string][] = [['day', 'days'], ['week', 'weeks'], ['month', 'months'], ['year', 'years']];

/** "Last 30 days" and the like, with the days it means today. */
function RelativePicker({ name, current, today, onPick }: { name: string; current?: Relative; today: string; onPick: (c: Relative | null) => void }) {
  const [n, setN] = useState(String(current?.n ?? 30));
  useEffect(() => { if (current && current.dir !== 'this') setN(String(current.n)); }, [current]);
  const count = /^\d{1,4}$/.test(n.trim()) && Number(n) > 0 ? Number(n) : undefined;
  const unit = current?.unit ?? 'day';
  const set = (change: Partial<Relative>) => {
    const next: Relative = { op: 'relative', dir: current?.dir ?? 'last', n: count ?? 1, unit, ...change };
    onPick(next.dir === 'this' ? { ...next, n: 1 } : next);
  };
  const days = current && relativeDays(current, today);
  return (
    <div className="odx-slicer__range">
      <div className="odx-slicer__ends">
        <select
          className="odx-slicer__box" aria-label={`${name} period`} value={current?.dir ?? ''}
          onChange={(e) => (e.target.value === '' ? onPick(null) : set({ dir: e.target.value as Relative['dir'] }))}
        >
          <option value="">All</option>
          <option value="last">Last</option>
          <option value="this">This</option>
          <option value="next">Next</option>
        </select>
        {current && current.dir !== 'this' && (
          <input
            className="odx-slicer__box odx-slicer__count" inputMode="numeric" aria-label={`${name} how many`} aria-invalid={count === undefined} value={n}
            onChange={(e) => setN(e.target.value)} onBlur={() => (count === undefined ? setN(String(current.n)) : count !== current.n && set({}))}
            onKeyDown={(e) => { if (e.key === 'Enter' && count !== undefined) set({}); }}
          />
        )}
        {current && (
          <select className="odx-slicer__box" aria-label={`${name} unit`} value={unit} onChange={(e) => set({ unit: e.target.value as Relative['unit'] })}>
            {UNITS.map(([u, many]) => <option key={u} value={u}>{current.dir === 'this' ? u : many}</option>)}
          </select>
        )}
      </div>
      {days && <div className="odx-slicer__note">{days.from === days.to ? days.from : `${days.from} to ${days.to}`}</div>}
    </div>
  );
}
