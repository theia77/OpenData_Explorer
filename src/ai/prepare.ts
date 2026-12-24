import { BuilderError } from '../builder/report';
import { datasetModel, type Dataset } from '../data/dataset';
import { columnForGrain } from '../data/dateParts';
import { sqlIdent } from '../engine/engine';
import { findColumn } from '../model/load';
import { conditionToSql } from '../query/visualQuery';
import type { Condition, FieldRef } from '../report/types';
import { MOST, readVisual, visualsOf, type Wanted } from './plan';

/** Why the filters of a visual would leave it empty or wrong: the AI never sees the data, so it can name a value that isn't there. */
async function filterProblem(ds: Dataset, w: Wanted): Promise<string | undefined> {
  if (w.filters.length === 0) return undefined;
  const model = datasetModel(ds);
  const sql = (field: FieldRef, c: Condition) => {
    const col = findColumn(model, field.table, field.name)!;
    return conditionToSql(c, col.dataType)(sqlIdent(col.name));
  };
  const table = findColumn(model, w.filters[0].field.table, w.filters[0].field.name)!.table;
  const empty = async (where: string) => (await ds.engine.query(`SELECT 1 AS hit FROM ${sqlIdent(table)} WHERE ${where} LIMIT 1`)).length === 0;
  for (const f of w.filters) for (const c of f.checks) if (await empty(sql(f.field, c.condition))) return c.none;
  if (await empty(w.filters.map((f) => sql(f.field, f.condition)).join(' AND '))) {
    return `No rows match the filter on ${w.filters.map((f) => f.field.name).join(' and ')}`;
  }
  return undefined;
}

/**
 * The parts of the AI's plan that need the data itself, done before applyPlan draws it: filters are tried on the rows,
 * and a date grouped by month or year gets its column. `added` tells whether the dataset got new columns.
 */
export async function preparePlan(ds: Dataset, plan: unknown): Promise<{ plan: unknown; skipped: string[]; added: boolean }> {
  const skipped: string[] = [];
  const visuals: unknown[] = [];
  let added = false;
  let good = 0;
  for (const spec of visualsOf(plan) as Record<string, unknown>[]) {
    let wanted: Wanted | undefined;
    try {
      if (good < MOST) wanted = readVisual(spec ?? {}, datasetModel(ds));
    } catch (e) {
      if (!(e instanceof BuilderError)) throw e;
    }
    if (!wanted) { visuals.push(spec); continue; } // applyPlan says why it is left out
    const problem = await filterProblem(ds, wanted);
    if (problem) { skipped.push(problem); continue; }
    good++;
    if (!wanted.by) { visuals.push(spec); continue; }
    const steps = ds.tables.reduce((n, t) => n + t.steps.length, 0);
    const r = await columnForGrain(ds, wanted.category!.table, wanted.category!.name, wanted.by);
    if (!r.ok) { skipped.push(r.reason); continue; }
    added ||= ds.tables.reduce((n, t) => n + t.steps.length, 0) !== steps;
    visuals.push({ ...spec, category: r.column, by: null });
  }
  return { plan: { ...(plan as object | null), visuals }, skipped, added };
}
