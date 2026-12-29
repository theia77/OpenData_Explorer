import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { SqlEvaluator, type Evaluator, type QueryResult } from '../../dax/evaluator';
import { findColumn, findMeasure } from '../../model/load';
import type { Model } from '../../model/types';
import { buildVisualQuery, type RoleItem, type VisualSpec } from '../../query/visualQuery';
import type { LoadedProject } from '../../app/loadProject';
import type { FieldRef, Literal, Visual } from '../../report/types';
import { objectProp } from '../../report/load';
import {
  displayUnitFromPbi, formatValue, formatWithUnits, GROUPED, type DisplayUnit, type Grouping as NumberGrouping,
} from '../../format/format';
import { useReportToExport, type CsvSource } from '../exportState';
import { PAUSED_MESSAGE } from './paused';
import type { VisualProps } from './registry';

/** Overrides the evaluator visuals use (tests); by default each project gets a SqlEvaluator on its engine. */
export const EvaluatorContext = createContext<Evaluator | null>(null);

/** One evaluator per model and engine: a project rebuilt with only its report changed keeps its evaluator. */
const evaluators = new WeakMap<Model, { engine: LoadedProject['engine']; evaluator: Evaluator }>();
function projectEvaluator(p: LoadedProject): Evaluator {
  const hit = evaluators.get(p.model);
  if (hit && hit.engine === p.engine) return hit.evaluator;
  const evaluator = new SqlEvaluator(p.engine, p.model);
  evaluators.set(p.model, { engine: p.engine, evaluator });
  return evaluator;
}

/** The evaluator for the project's queries: the context override (tests), else the project's SqlEvaluator. */
export function useEvaluator(project: LoadedProject): Evaluator {
  return useContext(EvaluatorContext) ?? projectEvaluator(project);
}

/**
 * The Optimize tab's switches. `paused`: a visual whose query changes says so and does not run. `refresh`: another number
 * runs every query again, paused or not.
 */
export const QueryRunContext = createContext<{ paused: boolean; refresh: number }>({ paused: false, refresh: 0 });

export type ReadyData = Extract<VisualData, { status: 'ready' }>;

export type VisualData =
  | { status: 'loading' }
  | {
    status: 'ready'; spec: VisualSpec; result: QueryResult;
    /** Charts under a highlight from another visual: the highlighted query, drawn over `result` (its base). */
    highlighted?: QueryResult;
    /** Charts that are the highlight's source: their selected category values, drawn emphasised. */
    selected?: Literal[];
    /** Charts with a legend: the result of spec.categoryQuery (the categories in display order). */
    categories?: QueryResult;
    /** A line and column chart with a legend and small multiples: the result of spec.lineQuery. */
    lines?: QueryResult;
    /** A matrix: the results of spec.matrix.levels, in that order. */
    levels?: QueryResult[];
  }
  | { status: 'unsupported'; reason: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Runs the visual's query under the interaction state; any unsupported part or engine error makes it 'unsupported'.
 * `chart: 'split'` (bar and column charts): a highlight on the page gives the base series (ignoring the highlight)
 * plus, when another visual is the source, the highlighted series to overlay. `chart: 'filter'` (line charts): another
 * visual's highlight filters the query. Either way a chart that is the highlight's source gets its `selected` values.
 */
export function useVisualData({ project, page, visual, state }: VisualProps, opts?: { chart?: 'split' | 'filter' }): VisualData {
  const evaluator = useEvaluator(project);
  const [data, setData] = useState<VisualData>({ status: 'loading' });
  const chart = opts?.chart;

  // The queries, worked out synchronously: an edit elsewhere on the page (another visual moved, a title changed)
  // leaves them as they were, and then nothing runs again.
  const plan = useMemo(
    () => planQueries({ project, page, visual, state }, chart),
    [project.layoutOnly, project.layoutOnlyReason, project.report, project.model, page, visual, state, chart],
  );
  const now = planKey(plan);
  // What was last let through to the engine: while paused, that stays as it is until a refresh.
  const { paused, refresh } = useContext(QueryRunContext);
  const ran = useRef<{ key: string; plan: Plan; evaluator: Evaluator; refresh: number }>();
  if (!paused || !ran.current || ran.current.refresh !== refresh) {
    if (!ran.current || ran.current.key !== now || ran.current.evaluator !== evaluator || ran.current.refresh !== refresh) {
      ran.current = { key: now, plan, evaluator, refresh };
    }
  }
  const run = ran.current;
  const held = run.key !== now || run.evaluator !== evaluator;

  useEffect(() => {
    let live = true;
    const done = (d: VisualData) => { if (live) setData(d); };
    setData({ status: 'loading' });
    const { plan, evaluator } = run;
    (async () => {
      if ('reason' in plan) return done({ status: 'unsupported', reason: plan.reason });
      const { spec } = plan;
      const result = await evaluator.evaluate(spec.query);
      if ('unsupported' in result) return done({ status: 'unsupported', reason: result.reason });
      const cats = spec.categoryQuery && await evaluator.evaluate(spec.categoryQuery);
      if (cats && 'unsupported' in cats) return done({ status: 'unsupported', reason: cats.reason });
      const lines = spec.lineQuery && await evaluator.evaluate(spec.lineQuery);
      if (lines && 'unsupported' in lines) return done({ status: 'unsupported', reason: lines.reason });
      const levels: QueryResult[] = [];
      for (const l of spec.matrix?.levels ?? []) {
        const r = await evaluator.evaluate(l.query);
        if ('unsupported' in r) return done({ status: 'unsupported', reason: r.reason });
        levels.push(r);
      }
      const base = { status: 'ready' as const, spec, result, ...(cats ? { categories: cats } : {}), ...(lines ? { lines } : {}), ...(spec.matrix ? { levels } : {}) };
      if (plan.selected) return done({ ...base, selected: plan.selected });
      if (plan.highlightReason !== undefined) return done({ status: 'unsupported', reason: plan.highlightReason });
      if (!plan.hSpec) return done(base);
      const highlighted = await evaluator.evaluate(plan.hSpec.query);
      if ('unsupported' in highlighted) return done({ status: 'unsupported', reason: highlighted.reason });
      done({ ...base, highlighted });
    })().catch((e) => done({ status: 'unsupported', reason: message(e) }));
    return () => { live = false; };
  }, [run]);

  const shown = held ? PAUSED : data;
  useReportToExport(visual.name, shown, project.model);
  return shown;
}

export type ManyVisualData = { status: 'loading' } | { status: 'unsupported'; reason: string } | { status: 'ready'; all: ReadyData[] };

/**
 * Runs several queries for one visual, each described as a visual of its own (a decomposition tree's columns). Nothing
 * shows until all are in, and one that can't run stops the lot. "Export data" writes what `exported` makes of them all.
 */
export function useManyVisualData({ project, page, visual, state }: VisualProps, visuals: Visual[], exported: (all: ReadyData[]) => CsvSource): ManyVisualData {
  const evaluator = useEvaluator(project);
  const [data, setData] = useState<{ of: string; is: ManyVisualData }>({ of: '', is: { status: 'loading' } });
  const plans = useMemo(
    () => visuals.map((v) => planQueries({ project, page, visual: v, state })),
    [project.layoutOnly, project.layoutOnlyReason, project.report, project.model, page, visuals, state],
  );
  const now = planKey(plans);
  const { paused, refresh } = useContext(QueryRunContext);
  const ran = useRef<{ key: string; plans: Plan[]; evaluator: Evaluator; refresh: number }>();
  if (!ran.current || ran.current.refresh !== refresh || (!paused && (ran.current.key !== now || ran.current.evaluator !== evaluator))) {
    ran.current = { key: now, plans, evaluator, refresh };
  }
  const run = ran.current;
  useEffect(() => {
    let live = true;
    const done = (is: ManyVisualData) => { if (live) setData({ of: run.key, is }); };
    setData({ of: run.key, is: { status: 'loading' } });
    (async () => {
      const all: ReadyData[] = [];
      for (const plan of run.plans) {
        if ('reason' in plan) return done({ status: 'unsupported', reason: plan.reason });
        const result = await run.evaluator.evaluate(plan.spec.query);
        if (!live) return undefined;
        if ('unsupported' in result) return done({ status: 'unsupported', reason: result.reason });
        all.push({ status: 'ready', spec: plan.spec, result });
      }
      return done({ status: 'ready', all });
    })().catch((e) => done({ status: 'unsupported', reason: message(e) }));
    return () => { live = false; };
  }, [run]);
  const held = run.key !== now || run.evaluator !== evaluator;
  // An answer to other questions than the ones asked now is no answer.
  const shown: ManyVisualData = held ? PAUSED as ManyVisualData : data.of === run.key ? data.is : LOADING;
  const reported = useMemo<VisualData>(() => (shown.status === 'ready' ? shown.all[shown.all.length - 1] ?? LOADING : shown), [shown]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const csv = useMemo(() => (shown.status === 'ready' && shown.all.length > 0 ? exported(shown.all) : undefined), [shown]);
  useReportToExport(visual.name, reported, project.model, csv);
  return shown;
}

const LOADING = { status: 'loading' as const };
const PAUSED: VisualData = { status: 'unsupported', reason: PAUSED_MESSAGE };

type Plan =
  | { reason: string }
  | { spec: VisualSpec; selected?: Literal[]; hSpec?: VisualSpec; highlightReason?: string };

/**
 * Equal exactly when two plans run the same queries. A filter's SQL is a function of its column, which JSON would leave
 * out: it is written with a stand-in for the column, or another slicer value would look like no change at all.
 */
export const planKey = (plan: unknown) => JSON.stringify(plan, (_, v: unknown) => (typeof v === 'function' ? (v as (x: string) => string)('x') : v));

/** The queries a visual runs under the interaction state (see useVisualData), or why it can't run. */
function planQueries({ project, page, visual, state }: Pick<VisualProps, 'project' | 'page' | 'visual' | 'state'>, chart?: 'split' | 'filter'): Plan {
  try {
    if (project.layoutOnly) return { reason: project.layoutOnlyReason ?? 'no data loaded (layout only)' };
    const h = state.highlight;
    const onPage = h !== undefined && page.visuals.some((v) => v.name === h.source);
    const split = chart === 'split' && onPage;
    const spec = buildVisualQuery(project.report, page, visual, project.model, state, { ignoreHighlight: split });
    if (spec === null) return { reason: `visual type ${visual.type} has no query` };
    if ('unsupported' in spec) return { reason: spec.reason };
    if (chart && onPage && h!.source === visual.name) return { spec, selected: h!.values };
    if (!split) return { spec };
    const hSpec = buildVisualQuery(project.report, page, visual, project.model, state);
    if (hSpec === null || 'unsupported' in hSpec) return { spec, highlightReason: hSpec?.reason ?? 'highlight' };
    return { spec, hSpec };
  } catch (e) {
    return { reason: message(e) };
  }
}

/** The format string of a field shown as a value or a category (undefined for counts and unformatted fields). */
export function fieldFormat(model: Model, f: FieldRef): string | undefined {
  const total = model.groupTotals ? GROUPED : undefined;
  if (f.kind === 'measure') return findMeasure(model, f.name, f.table)?.formatString ?? total;
  if (f.kind === 'aggregation' && (f.fn === 'count' || f.fn === 'distinctcount')) return total;
  const c = findColumn(model, f.table, f.name);
  // The highest year stays 2025, not 2,025: only what adds up counts as a total.
  const adds = f.kind === 'aggregation' && f.fn !== 'min' && f.fn !== 'max' && c?.summarizeBy !== 'none';
  return c?.formatString ?? (adds ? total : undefined);
}

export type LabelFormat = (v: Literal, formatString: string | undefined, scaleMax: number) => string;

/**
 * The formatter for data labels set by `labelDisplayUnits` / `labelPrecision` (or another prefix) in `objects[obj]`, or the reason it
 * cannot be honoured (an unknown unit code, or a precision without a display unit, which Power BI applies to the
 * format string itself).
 */
export function labelFormat(objs: Record<string, unknown>, obj: string, grouping: NumberGrouping, prefix = 'label'): LabelFormat | { unsupported: string } {
  const code = objectProp(objs, obj, `${prefix}DisplayUnits`);
  const precision = objectProp(objs, obj, `${prefix}Precision`);
  // A present value that is not a number literal is not understood: falling back to Auto would guess.
  if (code !== undefined && typeof code !== 'number') return { unsupported: `${obj}.${prefix}DisplayUnits ${String(code)}` };
  let unit: DisplayUnit;
  try {
    unit = displayUnitFromPbi(typeof code === 'number' ? code : undefined);
  } catch (e) {
    return { unsupported: message(e) };
  }
  if (precision !== undefined && (typeof precision !== 'number' || unit === 'none')) {
    return { unsupported: `${obj}.${prefix}Precision ${String(precision)}` };
  }
  const decimals = typeof precision === 'number' ? precision : undefined;
  return (v, fs, scaleMax) => (typeof v === 'number'
    ? formatWithUnits(v, fs, unit, decimals, grouping, scaleMax)
    : formatValue(v, fs, grouping));
}

/** The largest |value| of a series, for display-unit scaling. */
export const scaleMaxOf = (values: Literal[]) =>
  values.reduce<number>((m, v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(m, Math.abs(v)) : m), 0);

/** The most table rows or slicer items drawn: more would freeze the tab. Totals still come from the query. */
export const MAX_RENDERED = 1000;

/** The note under a capped table or slicer, e.g. "Showing first 1,000 of 4,80,000 rows". */
export const capNote = (total: number, noun: string, grouping: NumberGrouping) =>
  `Showing first ${formatValue(MAX_RENDERED, '#,0', grouping)} of ${formatValue(total, '#,0', grouping)} ${noun}`;

/** The items of a role, or an empty list. */
export const roleItems = (spec: VisualSpec, role: string): RoleItem[] => spec.roles[role] ?? [];
