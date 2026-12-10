import { createContext, useContext, useEffect, useState } from 'react';
import { SqlEvaluator, type Evaluator, type QueryResult } from '../../dax/evaluator';
import { findColumn, findMeasure } from '../../model/load';
import type { Model } from '../../model/types';
import { buildVisualQuery, type RoleItem, type VisualSpec } from '../../query/visualQuery';
import type { LoadedProject } from '../../app/loadProject';
import type { FieldRef, Literal } from '../../report/types';
import { objectProp } from '../../report/load';
import {
  displayUnitFromPbi, formatValue, formatWithUnits, type DisplayUnit, type Grouping as NumberGrouping,
} from '../../format/format';
import { useReportToExport } from '../exportState';
import type { VisualProps } from './registry';

/** Overrides the evaluator visuals use (tests); by default each project gets a SqlEvaluator on its engine. */
export const EvaluatorContext = createContext<Evaluator | null>(null);

const evaluators = new WeakMap<LoadedProject, Evaluator>();
function projectEvaluator(p: LoadedProject): Evaluator {
  let e = evaluators.get(p);
  if (!e) evaluators.set(p, (e = new SqlEvaluator(p.engine, p.model)));
  return e;
}

/** The evaluator for the project's queries: the context override (tests), else the project's SqlEvaluator. */
export function useEvaluator(project: LoadedProject): Evaluator {
  return useContext(EvaluatorContext) ?? projectEvaluator(project);
}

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

  useEffect(() => {
    let live = true;
    const done = (d: VisualData) => { if (live) setData(d); };
    setData({ status: 'loading' });
    (async () => {
      if (project.layoutOnly) return done({ status: 'unsupported', reason: project.layoutOnlyReason ?? 'no data loaded (layout only)' });
      const h = state.highlight;
      const onPage = h !== undefined && page.visuals.some((v) => v.name === h.source);
      const split = chart === 'split' && onPage;
      const spec = buildVisualQuery(project.report, page, visual, project.model, state, { ignoreHighlight: split });
      if (spec === null) return done({ status: 'unsupported', reason: `visual type ${visual.type} has no query` });
      if ('unsupported' in spec) return done({ status: 'unsupported', reason: spec.reason });
      const result = await evaluator.evaluate(spec.query);
      if ('unsupported' in result) return done({ status: 'unsupported', reason: result.reason });
      const cats = spec.categoryQuery && await evaluator.evaluate(spec.categoryQuery);
      if (cats && 'unsupported' in cats) return done({ status: 'unsupported', reason: cats.reason });
      const base = { status: 'ready' as const, spec, result, ...(cats ? { categories: cats } : {}) };
      if (chart && onPage && h!.source === visual.name) return done({ ...base, selected: h!.values });
      if (!split) return done(base);
      const hSpec = buildVisualQuery(project.report, page, visual, project.model, state);
      if (hSpec === null || 'unsupported' in hSpec) {
        return done({ status: 'unsupported', reason: hSpec?.reason ?? 'highlight' });
      }
      const highlighted = await evaluator.evaluate(hSpec.query);
      if ('unsupported' in highlighted) return done({ status: 'unsupported', reason: highlighted.reason });
      done({ ...base, highlighted });
    })().catch((e) => done({ status: 'unsupported', reason: message(e) }));
    return () => { live = false; };
  }, [project, page, visual, state, evaluator, chart]);

  useReportToExport(visual.name, data);
  return data;
}

/** The format string of a field shown as a value or a category (undefined for counts and unformatted fields). */
export function fieldFormat(model: Model, f: FieldRef): string | undefined {
  if (f.kind === 'measure') return findMeasure(model, f.name, f.table)?.formatString;
  if (f.kind === 'aggregation' && (f.fn === 'count' || f.fn === 'distinctcount')) return undefined;
  return findColumn(model, f.table, f.name)?.formatString;
}

export type LabelFormat = (v: Literal, formatString: string | undefined, scaleMax: number) => string;

/**
 * The formatter for data labels set by `labelDisplayUnits` / `labelPrecision` in `objects[obj]`, or the reason it
 * cannot be honoured (an unknown unit code, or a precision without a display unit, which Power BI applies to the
 * format string itself).
 */
export function labelFormat(objs: Record<string, unknown>, obj: string, grouping: NumberGrouping): LabelFormat | { unsupported: string } {
  const code = objectProp(objs, obj, 'labelDisplayUnits');
  const precision = objectProp(objs, obj, 'labelPrecision');
  // A present value that is not a number literal is not understood: falling back to Auto would guess.
  if (code !== undefined && typeof code !== 'number') return { unsupported: `${obj}.labelDisplayUnits ${String(code)}` };
  let unit: DisplayUnit;
  try {
    unit = displayUnitFromPbi(typeof code === 'number' ? code : undefined);
  } catch (e) {
    return { unsupported: message(e) };
  }
  if (precision !== undefined && (typeof precision !== 'number' || unit === 'none')) {
    return { unsupported: `${obj}.labelPrecision ${String(precision)}` };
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
