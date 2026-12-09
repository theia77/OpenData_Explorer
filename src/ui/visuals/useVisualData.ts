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
import type { VisualProps } from './registry';

/** Overrides the evaluator visuals use (tests); by default each project gets a SqlEvaluator on its engine. */
export const EvaluatorContext = createContext<Evaluator | null>(null);

const evaluators = new WeakMap<LoadedProject, Evaluator>();
function projectEvaluator(p: LoadedProject): Evaluator {
  let e = evaluators.get(p);
  if (!e) evaluators.set(p, (e = new SqlEvaluator(p.engine, p.model)));
  return e;
}

export type VisualData =
  | { status: 'loading' }
  | { status: 'ready'; spec: VisualSpec; result: QueryResult }
  | { status: 'unsupported'; reason: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Runs the visual's query under the interaction state; any unsupported part or engine error makes it 'unsupported'. */
export function useVisualData({ project, page, visual, state }: VisualProps): VisualData {
  const override = useContext(EvaluatorContext);
  const [data, setData] = useState<VisualData>({ status: 'loading' });

  useEffect(() => {
    let live = true;
    const done = (d: VisualData) => { if (live) setData(d); };
    setData({ status: 'loading' });
    (async () => {
      if (project.layoutOnly) return done({ status: 'unsupported', reason: 'no data loaded (layout only)' });
      const spec = buildVisualQuery(project.report, page, visual, project.model, state);
      if (spec === null) return done({ status: 'unsupported', reason: `visual type ${visual.type} has no query` });
      if ('unsupported' in spec) return done({ status: 'unsupported', reason: spec.reason });
      const result = await (override ?? projectEvaluator(project)).evaluate(spec.query);
      if ('unsupported' in result) return done({ status: 'unsupported', reason: result.reason });
      done({ status: 'ready', spec, result });
    })().catch((e) => done({ status: 'unsupported', reason: message(e) }));
    return () => { live = false; };
  }, [project, page, visual, state, override]);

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

/** The items of a role, or an empty list. */
export const roleItems = (spec: VisualSpec, role: string): RoleItem[] => spec.roles[role] ?? [];
