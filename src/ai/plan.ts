import { addField, addPage, addVisual, BuilderError, newBuiltReport, ROLE_SPEC, type BuilderVisualType, type Rect } from '../builder/report';
import type { Model } from '../model/types';
import type { AggFn, FieldRef, Report } from '../report/types';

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
const MOST = 6;
const GAP = 16;
const WIDTH = 1280;
const HEIGHT = 720;

type Loose = Record<string, unknown>;
const object = (x: unknown): x is Loose => typeof x === 'object' && x !== null && !Array.isArray(x);
const text = (x: unknown) => (typeof x === 'string' && x.trim() !== '' ? x.trim() : undefined);
const refuse = (why: string): never => { throw new BuilderError(why); };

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

interface Wanted { type: BuilderVisualType; fields: [string, FieldRef][] }

function put(report: Report, page: string, wanted: Wanted, model: Model, at?: Partial<Rect>) {
  const made = addVisual(report, page, wanted.type, at);
  return { visual: made.visual, report: wanted.fields.reduce((r, [role, f]) => addField(r, made.visual, role, f, model), made.report) };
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
  const asked = object(plan) && Array.isArray(plan.visuals) ? plan.visuals : [];
  const notDone = object(plan) ? text(plan.notDone)?.slice(0, 300) : undefined;
  const skipped: string[] = [];
  const wanted: Wanted[] = [];
  const scratch = newBuiltReport();
  for (const spec of asked) {
    if (!object(spec)) continue;
    try {
      const type = TYPES[text(spec.type) ?? ''] ?? refuse(`There is no “${String(spec.type)}” visual`);
      const one = { type, fields: fieldsOf(type, spec, model) };
      put(scratch, scratch.pages[0].name, one, model);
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
