import { useCallback, useEffect, useRef, useState } from 'react';
import type { LoadedProject } from '../../app/loadProject';
import { BuilderError } from '../../builder/report';
import { datasetModel } from '../../data/dataset';
import { slicerOfKey } from '../../query/slicer';
import type { InteractionState } from '../../query/visualQuery';
import type { Model } from '../../model/types';
import type { FieldRef, Report, Visual } from '../../report/types';
import type { InteractionAction } from '../interaction';

const HISTORY = 100;

/** The slicer field (or none) and fields of a visual, to tell whether a slicer's selection still means anything. */
const fieldsKey = (v: Visual) => `${v.type}|${JSON.stringify(v.roles)}`;

const low = (x: string) => x.toLowerCase();
/** The filters of a report by name, each with its field. */
function filtersByName(r: Report): Map<string, string> {
  const all = [...r.filters, ...r.pages.flatMap((p) => [...p.filters, ...p.visuals.flatMap((v) => v.filters)])];
  return new Map(all.map((f) => [f.name, JSON.stringify(f.field)] as const));
}
/** Whether the model has the column a field reads (a measure: the measure). */
function inModel(model: Model, f: FieldRef): boolean {
  const t = model.tables.find((x) => low(x.name) === low(f.table));
  if (!t) return false;
  return f.kind === 'measure'
    ? t.measures.some((m) => low(m.name) === low(f.name))
    : t.columns.some((c) => low(c.name) === low(f.name));
}

/**
 * The interaction-state clean-up a change of the report or model needs, so that no selection or condition picked
 * for one thing ever applies to another:
 * - a slicer that is gone or whose field or type changed drops its selection (its values would filter another
 *   field), and so does one whose field is no longer in the model (its selection would block the page);
 * - the condition picked in a filter card is forgotten when that filter is gone, now filters another field, or its
 *   field is no longer in the model (a later filter or column of the same name must not inherit it);
 * - a highlight whose source changed is cleared.
 */
export function staleInteractions(prev: Report, next: Report, state: InteractionState, model?: Model): InteractionAction[] {
  const before = new Map(prev.pages.flatMap((p) => p.visuals.map((v) => [v.name, fieldsKey(v)] as const)));
  const nextVisuals = new Map(next.pages.flatMap((p) => p.visuals.map((v) => [v.name, v] as const)));
  const changed = (name: string) => {
    const v = nextVisuals.get(name);
    return v === undefined || before.get(name) !== fieldsKey(v);
  };
  const lost = (v: Visual | undefined) =>
    model !== undefined && v !== undefined && Object.values(v.roles).flat().some((p) => !p.unsupported && !inModel(model, p.field));
  const out: InteractionAction[] = [];
  for (const [name, values] of state.slicers) {
    if (values.length > 0 && (changed(name) || lost(nextVisuals.get(name)))) out.push({ type: 'slicer', visual: name, values: [] });
  }
  if (state.draft && [...state.draft.slicers.keys(), ...[...state.draft.filters.keys()].map((k) => slicerOfKey(k)!)].some((n) => changed(n) || lost(nextVisuals.get(n)))) out.push({ type: 'dropDraft' });
  const oldFilters = filtersByName(prev);
  const newFilters = filtersByName(next);
  const fieldOf = (name: string): FieldRef | undefined => {
    const key = newFilters.get(name);
    return key === undefined ? undefined : (JSON.parse(key) as FieldRef);
  };
  for (const name of state.filterOverrides.keys()) {
    const slicer = slicerOfKey(name);
    if (slicer !== undefined) {
      if (changed(slicer) || lost(nextVisuals.get(slicer))) out.push({ type: 'forgetFilter', name });
      continue;
    }
    const now = newFilters.get(name);
    const was = oldFilters.get(name);
    const field = fieldOf(name);
    if (now === undefined || (was !== undefined && was !== now) || (model !== undefined && field !== undefined && !inModel(model, field))) {
      out.push({ type: 'forgetFilter', name });
    }
  }
  for (const name of state.drill?.keys() ?? []) if (changed(name) || lost(nextVisuals.get(name))) out.push({ type: 'drill', visual: name, to: null });
  if (state.highlight && changed(state.highlight.source)) out.push({ type: 'clearHighlight' });
  return out;
}

/** `merge`: edits in a row with the same key (typing a title) are one step of undo. */
export interface EditOptions { merge?: string }

export interface ReportEditor {
  /**
   * Applies a builder operation to the imported dataset's report. A BuilderError is shown (see `error`), not thrown;
   * returns the operation's result, or undefined when it was refused.
   */
  run<T>(op: (r: Report) => { report: Report; value: T }, opts?: EditOptions): T | undefined;
  /** `run` for operations that return just the report; true when it was applied. */
  edit(op: (r: Report) => Report, opts?: EditOptions): boolean;
  undo(): void;
  redo(): void;
  canUndo: boolean;
  canRedo: boolean;
  /** The last refusal, until dismissed or the next successful edit. */
  error?: string;
  clearError(): void;
}

/**
 * Edits of a built report, with undo and redo. The dataset owns the report (`ds.report`); each edit replaces it and
 * hands the parent a project with the new report and the same model, so visuals whose queries did not change don't
 * run again. A report changed by something else (shaping, measures) starts a new history.
 */
export function useReportEditor(
  project: LoadedProject,
  onProjectChange: ((p: LoadedProject) => void) | undefined,
  state: InteractionState,
  dispatch: (a: InteractionAction) => void,
): ReportEditor {
  const latest = useRef({ project, onProjectChange, state, dispatch });
  latest.current = { project, onProjectChange, state, dispatch };
  const history = useRef<{ base?: Report; past: Report[]; future: Report[]; merge?: string }>({ past: [], future: [] });
  const [error, setError] = useState<string>();
  const [, rerender] = useState(0);

  // What holds the edited report: an imported dataset, or a project folder whose layout is edited.
  const ds = project.dataset ?? project.folder;
  if (ds && history.current.base !== ds.report) history.current = { base: ds.report, past: [], future: [] };

  // A report or model changed by something else (shaping in the Data view, measures, relationships) gets the same
  // clean-up as an edit here; an edit here does it at once (see `apply`) and is not cleaned up twice.
  const seen = useRef({ report: project.report, model: project.model });
  useEffect(() => {
    const was = seen.current;
    if (was.report === project.report && was.model === project.model) return;
    seen.current = { report: project.report, model: project.model };
    const { state: s, dispatch: d } = latest.current;
    for (const a of staleInteractions(was.report, project.report, s, project.model)) d(a);
  }, [project.report, project.model]);
  // A different kind of edit ends a merge run (see EditOptions); so does any edit without a key.

  const apply = useCallback((next: Report) => {
    const { project: p, onProjectChange: change, state: s, dispatch: d } = latest.current;
    const set = p.dataset ?? p.folder;
    if (!set) return;
    const prev = set.report;
    set.report = next;
    history.current.base = next;
    // The model carries the formats, so a change of them needs a new one.
    const model = p.dataset && prev.formats !== next.formats ? datasetModel(p.dataset) : p.model;
    for (const a of staleInteractions(prev, next, s, model)) d(a);
    seen.current = { report: next, model };
    change?.({ ...p, report: next, model });
    rerender((n) => n + 1);
  }, []);

  const run = useCallback(<T,>(op: (r: Report) => { report: Report; value: T }, opts?: EditOptions): T | undefined => {
    const set = latest.current.project.dataset ?? latest.current.project.folder;
    if (!set) return undefined;
    let out: { report: Report; value: T };
    try {
      out = op(set.report);
    } catch (e) {
      if (e instanceof BuilderError) {
        setError(e.message);
        return undefined;
      }
      throw e;
    }
    setError(undefined);
    if (out.report !== set.report) {
      const h = history.current;
      if (opts?.merge === undefined || opts.merge !== h.merge || h.past.length === 0) h.past = [...h.past.slice(-(HISTORY - 1)), set.report];
      h.future = [];
      h.merge = opts?.merge;
      apply(out.report);
    }
    return out.value;
  }, [apply]);

  const edit = useCallback(
    (op: (r: Report) => Report, opts?: EditOptions) => run((r) => ({ report: op(r), value: true }), opts) === true,
    [run],
  );

  const undo = useCallback(() => {
    const set = latest.current.project.dataset ?? latest.current.project.folder;
    const h = history.current;
    const prev = h.past[h.past.length - 1];
    if (!set || !prev) return;
    h.past = h.past.slice(0, -1);
    h.future = [set.report, ...h.future];
    h.merge = undefined;
    apply(prev);
  }, [apply]);

  const redo = useCallback(() => {
    const set = latest.current.project.dataset ?? latest.current.project.folder;
    const h = history.current;
    const next = h.future[0];
    if (!set || !next) return;
    h.future = h.future.slice(1);
    h.past = [...h.past, set.report];
    h.merge = undefined;
    apply(next);
  }, [apply]);

  return {
    run, edit, undo, redo,
    canUndo: history.current.past.length > 0,
    canRedo: history.current.future.length > 0,
    error,
    clearError: useCallback(() => setError(undefined), []),
  };
}
