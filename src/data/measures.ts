import { messageOf } from '../app/loadProject';
import { removeFieldRefs, renameMeasureRefs } from '../builder/report';
import { compileQuery } from '../dax/compile';
import { DaxSyntaxError, parseDax } from '../dax/parse';
import { formatValue } from '../format/format';
import type { Measure, Model } from '../model/types';
import type { Literal } from '../report/types';
import { datasetModel, type Dataset } from './dataset';

/** A measure change: on success, the measure's value over all the data (what a card would show unformatted). */
export type MeasureResult = { ok: true; value: Literal } | { ok: false; reason: string };

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const modelWith = (ds: Dataset, measures: Measure[]): Model => datasetModel({ ...ds, measures });

/** The SQL that evaluates measure `name` once over all the data, or why it cannot be computed. */
function compileMeasure(model: Model, name: string): { sql: string } | { reason: string } {
  const c = compileQuery(model, {
    groupBy: [], measures: [{ key: 'value', expr: { k: 'bracket', name } }], filters: [], measureFilters: [], orderBy: [],
  });
  return 'unsupported' in c ? { reason: c.reason } : { sql: c.sql };
}

/**
 * Checks a measure as it would stand among `others`: a name unique among the measures and the home table's columns,
 * a formula that parses, compiles and runs once, and a format string the app can apply.
 */
async function check(ds: Dataset, m: Measure, others: Measure[]): Promise<{ ok: true; measure: Measure; value: Literal } | { ok: false; reason: string }> {
  const no = (reason: string) => ({ ok: false as const, reason });
  const name = m.name.trim();
  if (name === '') return no('A measure needs a name');
  const table = ds.tables.find((t) => eq(t.name, m.table));
  if (!table) return no(`There is no table ${m.table}`);
  if (others.some((o) => eq(o.name, name))) return no(`There is already a measure named ${name}`);
  if (table.columns.some((c) => eq(c.name, name))) return no(`Table ${table.name} already has a column named ${name}`);
  if (m.expression.trim() === '') return no('A measure needs a formula');
  try {
    parseDax(m.expression);
  } catch (e) {
    if (e instanceof DaxSyntaxError) return no(`Syntax error: ${e.message}`);
    throw e;
  }
  // A symbol in brackets stays when the number is shortened (₹1.2 Cr); written plainly, a format can't be shortened.
  const formatString = m.formatString?.trim().replace(/^\\?([$₹€£¥])(?=[#0][#0,.]*$)/, '[$$$1]') || undefined;
  if (formatString !== undefined) {
    try {
      formatValue(1234.5, formatString, 'international');
    } catch (e) {
      return no(`The format string ${formatString} isn't supported: ${messageOf(e)}`);
    }
  }
  const measure: Measure = { table: table.name, name, expression: m.expression, ...(formatString !== undefined ? { formatString } : {}) };
  const compiled = compileMeasure(modelWith(ds, [...others, measure]), name);
  if ('reason' in compiled) return no(`This formula can't be computed: ${compiled.reason}`);
  try {
    const rows = await ds.engine.query(compiled.sql);
    return { ok: true, measure, value: rows[0]?.value ?? null };
  } catch (e) {
    return no(`This formula failed when it ran: ${messageOf(e)}`);
  }
}

/** The first other measure that computes with `before` but not with `after`, and why. */
function brokenBy(ds: Dataset, before: Measure[], after: Measure[], except: Measure): { name: string; reason: string } | undefined {
  const mb = modelWith(ds, before);
  const ma = modelWith(ds, after);
  for (const o of after) {
    if (o === except) continue;
    if ('reason' in compileMeasure(mb, o.name)) continue; // already broken: not this change's doing
    const now = compileMeasure(ma, o.name);
    if ('reason' in now) return { name: o.name, reason: now.reason };
  }
  return undefined;
}

const indexOf = (ds: Dataset, table: string, name: string) => ds.measures.findIndex((x) => eq(x.table, table) && eq(x.name, name));

const queues = new WeakMap<Dataset, Promise<unknown>>();
/** Measure changes of one dataset run one after another, so each is checked against the measures it will join. */
function serialised<T>(ds: Dataset, job: () => Promise<T>): Promise<T> {
  const run = (queues.get(ds) ?? Promise.resolve()).catch(() => {}).then(job);
  queues.set(ds, run);
  return run;
}

/** Adds a measure to the dataset once it checks out (see `check`); a bad one is refused with the reason. */
export function addMeasure(ds: Dataset, m: Measure): Promise<MeasureResult> {
  return serialised(ds, async () => {
    const r = await check(ds, m, ds.measures);
    if (!r.ok) return r;
    ds.measures = [...ds.measures, r.measure];
    return { ok: true, value: r.value };
  });
}

/**
 * Replaces measure `table`/`name` by `next` once it checks out and no other measure stops working; a rename (or new
 * home table) is followed by the report's uses of it.
 */
export function updateMeasure(ds: Dataset, table: string, name: string, next: Measure): Promise<MeasureResult> {
  return serialised(ds, async () => {
    const i = indexOf(ds, table, name);
    if (i < 0) return { ok: false, reason: `There is no measure ${name} in table ${table}` };
    const old = ds.measures[i];
    const r = await check(ds, next, ds.measures.filter((_, j) => j !== i));
    if (!r.ok) return r;
    const after = ds.measures.map((x, j) => (j === i ? r.measure : x));
    const broken = brokenBy(ds, ds.measures, after, r.measure);
    if (broken) return { ok: false, reason: `Measure ${broken.name} would stop working: ${broken.reason}` };
    ds.measures = after;
    if (old.table !== r.measure.table || old.name !== r.measure.name) ds.report = renameMeasureRefs(ds.report, old, r.measure);
    return { ok: true, value: r.value };
  });
}

/** Removes a measure that no other measure uses, and every use of it in the report. */
export function removeMeasure(ds: Dataset, table: string, name: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  return serialised(ds, async () => {
    const i = indexOf(ds, table, name);
    if (i < 0) return { ok: false, reason: `There is no measure ${name} in table ${table}` };
    const old = ds.measures[i];
    const after = ds.measures.filter((_, j) => j !== i);
    const broken = brokenBy(ds, ds.measures, after, old);
    if (broken) return { ok: false, reason: `Measure ${broken.name} uses ${old.name}: ${broken.reason}` };
    ds.measures = after;
    ds.report = removeFieldRefs(ds.report, (f) => f.kind === 'measure' && eq(f.table, old.table) && eq(f.name, old.name));
    return { ok: true };
  });
}
