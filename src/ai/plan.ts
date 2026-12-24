import { addField, addFilter, addPage, addVisual, BuilderError, findVisual, newBuiltReport, ROLE_SPEC, setSort, type BuilderVisualType, type Rect } from '../builder/report';
import { DATE_PARTS, type DatePart } from '../data/steps';
import { findColumn } from '../model/load';
import type { Model } from '../model/types';
import type { AggFn, FieldRef, Report } from '../report/types';
import { readFilters, type ColumnFilter } from './filters';

/** What the AI is told about the data: names and types, never a value. */
export interface TableInfo { name: string; columns: { name: string; type: string }[]; measures: string[] }

export function describeModel(model: Model): TableInfo[] {
  return model.tables.map((t) => ({
    name: t.name,
    columns: t.columns.filter((c) => !c.isHidden).map((c) => ({ name: c.name, type: c.dataType })),
    measures: t.measures.map((m) => m.name),
  }));
}

export interface Applied {
  report: Report;
  /** The page the new visuals are on. */
  page: string;
  visuals: string[];
  /** Why each visual that was asked for is not there. */
  skipped: string[];
  /** The AI's own words for any part of the request it could not express. */
  notDone?: string;
}

const TYPES: Record<string, BuilderVisualType> = {
  bar: 'clusteredBarChart', column: 'clusteredColumnChart', line: 'lineChart', area: 'areaChart', pie: 'pieChart',
  donut: 'donutChart', scatter: 'scatterChart', card: 'card', table: 'tableEx', slicer: 'slicer',
};
const AGGS: string[] = ['sum', 'avg', 'median', 'min', 'max', 'count', 'distinctcount'];
export const MOST = 6;
const GAP = 16;
const WIDTH = 1280;
const HEIGHT = 720;

type Loose = Record<string, unknown>;
const object = (x: unknown): x is Loose => typeof x === 'object' && x !== null && !Array.isArray(x);
const text = (x: unknown) => (typeof x === 'string' && x.trim() !== '' ? x.trim() : undefined);
const refuse = (why: string): never => { throw new BuilderError(why); };
export const visualsOf = (plan: unknown): unknown[] => (object(plan) && Array.isArray(plan.visuals) ? plan.visuals : []);

/** The fields of one asked-for visual, by well. Anything that doesn't add up refuses the whole visual. */
function fieldsOf(type: BuilderVisualType, spec: Loose, model: Model): [string, FieldRef][] {
  const table = text(spec.table) ?? model.tables[0]?.name ?? '';
  const column = (name: string): FieldRef => ({ kind: 'column', table, name });
  const value = (v: unknown): FieldRef => {
    if (!object(v)) return refuse('A value was not understood');
    const measure = text(v.measure);
    if (measure) return { kind: 'measure', table, name: measure };
    const name = text(v.column) ?? refuse('A value names no column');
    const agg = text(v.agg);
    if (agg === undefined) return column(name);
    // An unknown word must not fall back to another summary: the number would not be the one asked for.
    if (!AGGS.includes(agg)) return refuse(`“${agg}” is not a way to summarise ${name}`);
    return { kind: 'aggregation', table, name, fn: agg as AggFn };
  };
  const category = text(spec.category);
  const legend = text(spec.legend);
  const values = Array.isArray(spec.values) ? spec.values.map(value) : [];
  const roles = ROLE_SPEC[type].map((r) => r.role);

  if (type === 'tableEx') {
    const fields = [...(category ? [column(category)] : []), ...values];
    if (fields.length === 0) refuse('A table needs columns');
    return fields.map((f) => ['Values', f]);
  }
  if (type === 'slicer') {
    return [['Values', column(category ?? refuse('A slicer needs a column'))]];
  }
  if (legend && !roles.includes('Series')) refuse(`This visual can’t be split by ${legend}`);
  if (values.length === 0) refuse('There is nothing to measure');
  if (type === 'card') {
    if (category) refuse(`A card can’t be split by ${category}`);
    if (values.length > 1) refuse('A card shows one value');
    return [['Values', values[0]]];
  }
  if (type === 'scatterChart') {
    if (values.length !== 2) refuse('A scatter chart needs two values');
    return [['X', values[0]], ['Y', values[1]], ...(category ? [['Category', column(category)] as [string, FieldRef]] : [])];
  }
  if (!category) refuse('A chart needs something to group by');
  if ((type === 'pieChart' || type === 'donutChart') && values.length > 1) refuse('A pie chart shows one value');
  return [
    ['Category', column(category!)],
    ...values.map((f): [string, FieldRef] => ['Y', f]),
    ...(legend ? [['Series', column(legend)] as [string, FieldRef]] : []),
  ];
}

interface Top { n: number; dir: 'top' | 'bottom' }
export interface Wanted {
  type: BuilderVisualType;
  fields: [string, FieldRef][];
  /** The column the visual is grouped by. */
  category?: FieldRef;
  /** The period the category still has to be grouped by: a column made for it takes its place first (see prepare.ts). */
  by?: DatePart;
  top?: Top;
  filters: ColumnFilter[];
}

const isDate = (model: Model, f: FieldRef) => findColumn(model, f.table, f.name)?.dataType === 'dateTime';
const RANKED: BuilderVisualType[] = ['clusteredBarChart', 'clusteredColumnChart', 'lineChart', 'areaChart', 'pieChart', 'donutChart', 'tableEx'];

function topOf(x: unknown, type: BuilderVisualType, category: FieldRef | undefined): Top | undefined {
  if (x === undefined || x === null) return undefined;
  if (!object(x) || (x.dir !== 'top' && x.dir !== 'bottom') || !Number.isInteger(x.n) || (x.n as number) < 1 || (x.n as number) > 1000) {
    return refuse('How many to keep was not understood');
  }
  if (!category || !RANKED.includes(type)) return refuse(`This visual can’t keep only the ${x.dir} ${x.n}`);
  return { n: x.n as number, dir: x.dir };
}

function put(report: Report, page: string, wanted: Wanted, model: Model, at?: Partial<Rect>) {
  const { visual, report: empty } = addVisual(report, page, wanted.type, at);
  let out = wanted.fields.reduce((r, [role, f]) => addField(r, visual, role, f, model), empty);
  for (const f of wanted.filters) out = addFilter(out, { visual }, f.field, model, f.condition).report;
  const { category, top } = wanted;
  const upright = wanted.type === 'clusteredBarChart' || wanted.type === 'clusteredColumnChart';
  if (category && top) {
    const by = Object.values(findVisual(out, visual)!.visual.roles).flat().find((p) => p.field.kind !== 'column')?.field
      ?? refuse(`There is no value to rank ${category.name} by`);
    out = addFilter(out, { visual }, category, model, { op: 'topn', n: top.n, by, dir: top.dir }).report;
    // Best (or worst) first, except where the order of the categories is the point.
    if (upright || wanted.type === 'tableEx') out = setSort(out, visual, { field: by, dir: top.dir === 'top' ? 'desc' : 'asc' });
  } else if (category && upright && isDate(model, category)) {
    out = setSort(out, visual, { field: category, dir: 'asc' }); // dates in order, not by value
  }
  return { visual, report: out };
}

/** "By month" without saying of what: the table's date column, when it has just one. */
export function withDate(spec: Record<string, unknown>, model: Model): Record<string, unknown> {
  if (text(spec.by) === undefined || text(spec.category) !== undefined) return spec;
  const table = (text(spec.table) ?? model.tables[0]?.name ?? '').toLowerCase();
  const dates = model.tables.find((t) => t.name.toLowerCase() === table)?.columns.filter((c) => c.dataType === 'dateTime' && !c.isHidden) ?? [];
  return dates.length === 1 ? { ...spec, category: dates[0].name } : spec;
}

/** One visual the AI asked for, checked against the model. Throws a BuilderError that says why it can't be made. */
export function readVisual(asked: Record<string, unknown>, model: Model): Wanted {
  const spec = withDate(asked, model);
  const type = TYPES[text(spec.type) ?? ''] ?? refuse(`There is no “${String(spec.type)}” visual`);
  const fields = fieldsOf(type, spec, model);
  const table = text(spec.table) ?? model.tables[0]?.name ?? '';
  const name = text(spec.category);
  const category: FieldRef | undefined = name ? { kind: 'column', table, name } : undefined;
  const wanted: Wanted = { type, fields, category, top: topOf(spec.top, type, category), filters: readFilters(spec.filters, table, model) };
  const by = text(spec.by);
  if (by !== undefined) {
    if (!(DATE_PARTS as readonly string[]).includes(by)) refuse(`Dates can’t be grouped by ${by}`);
    if (!category || !isDate(model, category)) refuse(`${name ?? 'Nothing'} can’t be grouped by ${by}: it isn’t a date column`);
    wanted.by = by as DatePart;
  }
  const scratch = newBuiltReport();
  put(scratch, scratch.pages[0].name, wanted, model);
  return wanted;
}

/** Headline cards in a row at the top, the rest in two columns under them. */
function layout(wanted: Wanted[]): (Rect | undefined)[] {
  if (wanted.length < 2) return [undefined];
  const cards = wanted.filter((w) => w.type === 'card');
  const rest = wanted.length - cards.length;
  const across = (n: number) => Math.floor((WIDTH - GAP * (n + 1)) / n);
  const top = cards.length > 0 ? GAP + 128 + GAP : GAP;
  const perRow = rest === 1 ? 1 : 2;
  const rows = Math.ceil(rest / perRow);
  const height = rows ? Math.floor((HEIGHT - top - GAP * rows) / rows) : 0;
  let card = 0;
  let other = 0;
  return wanted.map((w) => {
    if (w.type === 'card') return { x: GAP + card++ * (across(cards.length) + GAP), y: GAP, width: across(cards.length), height: 128 };
    const i = other++;
    return { x: GAP + (i % perRow) * (across(perRow) + GAP), y: top + Math.floor(i / perRow) * (height + GAP), width: across(perRow), height };
  });
}

const overlaps = (a: Rect, b: Rect) => !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);

/** Adds what the AI asked for: on the given page where there is room, else on a new page. Nothing already there moves. */
export function applyPlan(report: Report, page: string, model: Model, plan: unknown): Applied {
  const asked = visualsOf(plan);
  const notDone = object(plan) ? text(plan.notDone)?.slice(0, 300) : undefined;
  const skipped: string[] = [];
  const wanted: Wanted[] = [];
  for (const spec of asked) {
    if (!object(spec)) continue;
    try {
      const one = readVisual(spec, model);
      // Never drawn by day as if that was what was asked.
      if (one.by) refuse(`${one.category!.name} could not be grouped by ${one.by}`);
      if (wanted.length === MOST) refuse(`Only ${MOST} visuals are added at a time`);
      wanted.push(one);
    } catch (e) {
      if (!(e instanceof BuilderError)) throw e;
      skipped.push(e.message);
    }
  }
  if (wanted.length === 0) return { report, page, visuals: [], skipped, notDone };

  const current = report.pages.find((p) => p.name === page);
  let target = page;
  let out = report;
  const fits = () => {
    if (!current) return false;
    if (current.visuals.length === 0) return true;
    if (wanted.length > 1) return false;
    const made = put(report, page, wanted[0], model);
    const added = made.report.pages.find((p) => p.name === page)!.visuals.find((v) => v.name === made.visual)!;
    return current.visuals.every((v) => !overlaps(v, added));
  };
  if (!fits()) {
    const made = addPage(report);
    out = made.report;
    target = made.page;
  }
  const places = layout(wanted);
  const visuals = wanted.map((w, i) => {
    const made = put(out, target, w, model, places[i]);
    out = made.report;
    return made.visual;
  });
  return { report: out, page: target, visuals, skipped, notDone };
}
