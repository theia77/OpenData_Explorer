import { useCallback, useRef, useState } from 'react';
import type { LoadedProject } from '../../app/loadProject';
import { BuilderError } from '../../builder/report';
import type { InteractionState } from '../../query/visualQuery';
import type { Report, Visual } from '../../report/types';
import type { InteractionAction } from '../interaction';

const HISTORY = 100;

/** The slicer field (or none) and fields of a visual, to tell whether a slicer's selection still means anything. */
const fieldsKey = (v: Visual) => `${v.type}|${JSON.stringify(v.roles)}`;

/**
 * The interaction-state clean-up an edit needs: a slicer that is gone or whose field or type changed drops its
 * selection (its values would filter another field), and a highlight whose source changed is cleared.
 */
export function staleInteractions(prev: Report, next: Report, state: InteractionState): InteractionAction[] {
  const before = new Map(prev.pages.flatMap((p) => p.visuals.map((v) => [v.name, fieldsKey(v)] as const)));
  const after = new Map(next.pages.flatMap((p) => p.visuals.map((v) => [v.name, fieldsKey(v)] as const)));
  const changed = (name: string) => before.get(name) !== after.get(name);
  const out: InteractionAction[] = [];
  for (const [name, values] of state.slicers) if (values.length > 0 && changed(name)) out.push({ type: 'slicer', visual: name, values: [] });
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

  const ds = project.dataset;
  if (ds && history.current.base !== ds.report) history.current = { base: ds.report, past: [], future: [] };
  // A different kind of edit ends a merge run (see EditOptions); so does any edit without a key.

  const apply = useCallback((next: Report) => {
    const { project: p, onProjectChange: change, state: s, dispatch: d } = latest.current;
    const set = p.dataset;
    if (!set) return;
    const prev = set.report;
    set.report = next;
    history.current.base = next;
    for (const a of staleInteractions(prev, next, s)) d(a);
    change?.({ ...p, report: next });
    rerender((n) => n + 1);
  }, []);

  const run = useCallback(<T,>(op: (r: Report) => { report: Report; value: T }, opts?: EditOptions): T | undefined => {
    const set = latest.current.project.dataset;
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
    const set = latest.current.project.dataset;
    const h = history.current;
    const prev = h.past[h.past.length - 1];
    if (!set || !prev) return;
    h.past = h.past.slice(0, -1);
    h.future = [set.report, ...h.future];
    h.merge = undefined;
    apply(prev);
  }, [apply]);

  const redo = useCallback(() => {
    const set = latest.current.project.dataset;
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
