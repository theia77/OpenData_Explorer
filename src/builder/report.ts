import { renameFormatColumns } from '../data/formats';
import { defaultAggregation } from '../data/aggregation';
import { TYPE_LABELS } from '../data/steps';
import { findColumn, findMeasure } from '../model/load';
import type { DataType, Model } from '../model/types';
import { objectProp } from '../report/load';
import type { AggFn, Condition, FieldRef, FilterDef, Page, Projection, Report, Theme, Visual } from '../report/types';
import { drillFields } from '../query/drill';
import { friendlyName } from './names';
import { lit, propsOf, solid, withProp } from './pbir';
import { DRILL_LEVELS, FORMAT_SPEC, isBuilderType, isElement, labelOfType, LEGEND_CHARTS, ROLE_SPEC, SMALL_MULTIPLES, type BuilderVisualType, type RoleSpec } from './roles';

export * from './names';
export * from './roles';

/**
 * Pure, immutable operations on a built report (an imported dataset's report). Every operation returns a new
 * Report and leaves its input untouched; a request that cannot be honoured throws BuilderError with a reason fit to
 * show the user. Visuals are addressed by name, which is unique across the report.
 */
export class BuilderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BuilderError';
  }
}
const fail = (message: string): never => { throw new BuilderError(message); };

const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === 'object') {
    for (const v of Object.values(o)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
};

/** The theme of built reports. */
export const BUILT_THEME: Theme = deepFreeze({
  dataColors: ['#117865', '#374649', '#E8A800', '#D64550', '#7FBFB0', '#E66C37', '#8C6D46', '#8A8886'],
  background: '#FFFFFF',
  foreground: '#252423',
  textClasses: {
    label: { fontSize: 10, color: '#252423' },
    callout: { fontSize: 28, color: '#252423' },
  },
  raw: { name: 'OpenData Explorer' },
});

const CARD_BORDER = '#E1DFDD';
const PAGE_WIDTH = 1280;
const PAGE_HEIGHT = 720;
const GAP = 16;
const MIN_WIDTH = 40;
const MIN_HEIGHT = 20;

export interface Rect { x: number; y: number; width: number; height: number }

/** The size a new visual of each type gets. */
export const DEFAULT_SIZE: Record<BuilderVisualType, { width: number; height: number }> = {
  clusteredBarChart: { width: 560, height: 320 },
  clusteredColumnChart: { width: 560, height: 320 },
  barChart: { width: 560, height: 320 },
  columnChart: { width: 560, height: 320 },
  hundredPercentStackedBarChart: { width: 560, height: 320 },
  hundredPercentStackedColumnChart: { width: 560, height: 320 },
  lineClusteredColumnComboChart: { width: 560, height: 320 },
  lineStackedColumnComboChart: { width: 560, height: 320 },
  lineChart: { width: 560, height: 320 },
  areaChart: { width: 560, height: 320 },
  pieChart: { width: 400, height: 320 },
  donutChart: { width: 400, height: 320 },
  scatterChart: { width: 560, height: 320 },
  stackedAreaChart: { width: 560, height: 320 },
  hundredPercentStackedAreaChart: { width: 560, height: 320 },
  ribbonChart: { width: 560, height: 320 },
  waterfallChart: { width: 560, height: 320 },
  funnel: { width: 400, height: 320 },
  treemap: { width: 560, height: 320 },
  gauge: { width: 320, height: 240 },
  card: { width: 240, height: 128 },
  cardVisual: { width: 480, height: 128 },
  multiRowCard: { width: 400, height: 320 },
  kpi: { width: 280, height: 176 },
  tableEx: { width: 560, height: 320 },
  pivotTable: { width: 560, height: 320 },
  slicer: { width: 240, height: 280 },
  advancedSlicerVisual: { width: 400, height: 120 },
  listSlicer: { width: 240, height: 280 },
  textSlicer: { width: 280, height: 80 },
  keyDriversVisual: { width: 560, height: 400 },
  decompositionTreeVisual: { width: 720, height: 400 },
  aiNarratives: { width: 400, height: 200 },
  textbox: { width: 560, height: 64 },
  shape: { width: 200, height: 140 },
  image: { width: 320, height: 200 },
  actionButton: { width: 160, height: 44 },
};

/** Types whose title shows by default (Power BI hides it on cards, tables, slicers and text boxes). */
const TITLED = new Set<string>([...LEGEND_CHARTS, 'pieChart', 'donutChart', 'scatterChart', 'kpi', 'waterfallChart', 'funnel', 'treemap', 'gauge', 'keyDriversVisual', 'decompositionTreeVisual']);

const NUMERIC: DataType[] = ['int64', 'double', 'decimal'];
const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// ---------------------------------------------------------------------------------------------------------------
// Fields

/** Names of the aggregations, as the field wells show them ("Sum of amount"). */
export const AGG_LABELS: Record<AggFn, string> = {
  sum: 'Sum', avg: 'Average', median: 'Median', min: 'Min', max: 'Max', count: 'Count', distinctcount: 'Count (Distinct)',
};

/** The aggregations a column of the type can take, in menu order. */
export function aggregationsFor(dataType: DataType): AggFn[] {
  if (NUMERIC.includes(dataType)) return ['sum', 'avg', 'median', 'min', 'max', 'count', 'distinctcount'];
  if (dataType === 'dateTime') return ['min', 'max', 'count', 'distinctcount'];
  return ['count', 'distinctcount'];
}

/** Same field (case-insensitive names; an aggregation also by function). */
export function sameFieldRef(a: FieldRef, b: FieldRef): boolean {
  return a.kind === b.kind && eq(a.table, b.table) && eq(a.name, b.name)
    && (a.kind !== 'aggregation' || (b.kind === 'aggregation' && a.fn === b.fn));
}

const autoDisplayName = (f: FieldRef): string | undefined => {
  if (f.kind === 'measure') return undefined;
  const name = friendlyName(f.name);
  if (f.kind !== 'aggregation') return name === f.name ? undefined : name;
  // "Average of median sale price": the friendly name's capital belongs to the start of a title only.
  const inner = name === f.name ? name : name.replace(/^[A-Z](?=[a-z ])/, (c) => c.toLowerCase());
  return `${AGG_LABELS[f.fn]} of ${inner}`;
};
const queryRefOf = (f: FieldRef) =>
  (f.kind === 'aggregation' ? `${f.fn}(${f.table}.${f.name})` : `${f.table}.${f.name}`);

/** The projection a builder stores for a field: aggregations get Power BI's default name ("Sum of amount"). */
export function projectionFor(f: FieldRef): Projection {
  const displayName = autoDisplayName(f);
  return { field: f, queryRef: queryRefOf(f), ...(displayName !== undefined ? { displayName } : {}) };
}

/** The name a field shows in wells, titles and legends. */
export const projectionName = (p: Projection) => p.displayName ?? p.field.name;

/** The field in the model's casing; an unknown field, or an aggregation the column's type cannot take, is refused. */
function resolveField(model: Model, f: FieldRef): FieldRef {
  if (f.kind === 'measure') {
    const m = findMeasure(model, f.name, f.table) ?? fail(`There is no measure ${f.name} in table ${f.table}`);
    return { kind: 'measure', table: m.table, name: m.name };
  }
  const c = findColumn(model, f.table, f.name) ?? fail(`There is no column ${f.name} in table ${f.table}`);
  if (f.kind !== 'aggregation') return { kind: 'column', table: c.table, name: c.name };
  if (!aggregationsFor(c.dataType).includes(f.fn)) {
    fail(`${AGG_LABELS[f.fn]} isn't available for ${c.name} (${TYPE_LABELS[c.dataType]})`);
  }
  return { kind: 'aggregation', table: c.table, name: c.name, fn: f.fn };
}

const columnType = (model: Model, f: FieldRef) => findColumn(model, f.table, f.name)?.dataType;

/** The field as stored in the well: see RoleSpec.accepts. */
function normalizeFor(spec: RoleSpec, field: FieldRef, model: Model): FieldRef {
  const f = resolveField(model, field);
  const numeric = f.kind !== 'measure' && NUMERIC.includes(columnType(model, f)!);
  switch (spec.accepts) {
    case 'column':
      if (f.kind === 'measure') fail(`A measure can't go in ${spec.label}: it needs a column`);
      return { kind: 'column', table: f.table, name: f.name };
    case 'value':
      if (f.kind === 'column') {
        const d = numeric ? defaultAggregation(f.name) : undefined;
        const fn: AggFn = d === undefined ? 'count' : d === 'none' ? 'distinctcount' : d;
        return { kind: 'aggregation', table: f.table, name: f.name, fn };
      }
      return f;
    case 'any': {
      if (f.kind !== 'column' || !numeric) return f;
      const d = defaultAggregation(f.name);
      return d === 'none' ? f : { kind: 'aggregation', table: f.table, name: f.name, fn: d };
    }
  }
}

/** A measure, a number column or an aggregation: what a value axis shows. */
function isNumericField(model: Model, f: FieldRef): boolean {
  if (f.kind !== 'column') return true;
  const t = columnType(model, f);
  return t !== undefined && NUMERIC.includes(t);
}

// ---------------------------------------------------------------------------------------------------------------
// Lookups

export function findVisual(r: Report, name: string): { page: Page; visual: Visual } | undefined {
  for (const page of r.pages) {
    const visual = page.visuals.find((v) => v.name === name);
    if (visual) return { page, visual };
  }
  return undefined;
}

export function mapVisual(r: Report, name: string, fn: (v: Visual, page: Page) => Visual): Report {
  const hit = findVisual(r, name) ?? fail(`There is no visual ${name}`);
  return {
    ...r,
    pages: r.pages.map((p) => (p !== hit.page ? p : { ...p, visuals: p.visuals.map((v) => (v === hit.visual ? fn(v, p) : v)) })),
  };
}

export function pageOf(r: Report, name: string): Page {
  return r.pages.find((p) => p.name === name) ?? fail(`There is no page ${name}`);
}

const specsOf = (type: string): RoleSpec[] => (isBuilderType(type) ? ROLE_SPEC[type] : fail(`Visual type ${type} can't be edited`));
function roleSpec(type: string, role: string): RoleSpec {
  return specsOf(type).find((s) => s.role === role) ?? fail(`A ${typeLabel(type)} has no ${role} well`);
}
const typeLabel = (type: string) => labelOfType(type).toLowerCase();

// ---------------------------------------------------------------------------------------------------------------
// Titles

const joinNames = (xs: string[]) =>
  (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** The title Power BI would generate from the visual's fields, e.g. "Sum of amount by region and product". */
export function autoTitle(v: Visual): string {
  const names = (role: string) => (v.roles[role] ?? []).map(projectionName);
  let values: string[] = [];
  let groups: string[] = [];
  switch (v.type) {
    case 'scatterChart': values = [...names('X'), ...names('Y')]; groups = names('Category'); break;
    case 'treemap': values = names('Values'); groups = [...names('Group'), ...names('Details')]; break;
    case 'cardVisual': values = names('Data'); break;
    case 'keyDriversVisual': return names('Target').length ? `What influences ${names('Target')[0]}` : '';
    case 'decompositionTreeVisual': values = names('Analyze'); break;
    case 'multiRowCard': case 'slicer': case 'advancedSlicerVisual': case 'listSlicer': case 'textSlicer':
    case 'card': case 'tableEx': values = names('Values'); break;
    case 'pivotTable': values = names('Values'); groups = [...names('Rows'), ...names('Columns')]; break;
    case 'kpi': values = [...names('Indicator'), ...names('Goal')]; groups = names('TrendLine'); break;
    case 'textbox': break;
    default: values = [...names('Y'), ...names('Y2')]; groups = [...names('Category').slice(0, 1), ...names('Series'), ...(SMALL_MULTIPLES.has(v.type) ? names('Rows') : [])];
  }
  const head = joinNames(values);
  if (groups.length === 0) return head;
  return head ? `${head} by ${joinNames(groups)}` : joinNames(groups);
}

const titleText = (v: Visual) => {
  const t = objectProp(v.vcObjects, 'title', 'text');
  return typeof t === 'string' ? t : '';
};

/** The title as the Format pane shows it; `auto` while it follows the fields. */
export function titleState(v: Visual): { show: boolean; text: string; auto: boolean } {
  const text = titleText(v);
  return { show: objectProp(v.vcObjects, 'title', 'show') === true, text, auto: text === autoTitle(v) };
}

/** The visual with the title of the fields it shows, unless someone wrote their own (`whole` is it with all its fields). */
export function titledAs(whole: Visual, shown: Visual): Visual {
  return shown !== whole && titleState(whole).auto ? { ...shown, vcObjects: withProp(shown.vcObjects, 'title', 'text', lit(autoTitle(shown))) } : shown;
}

/** `next` with its title regenerated when `prev`'s title was the generated one. */
function followTitle(prev: Visual, next: Visual): Visual {
  if (titleText(prev) !== autoTitle(prev)) return next;
  const text = autoTitle(next);
  if (text === titleText(next)) return next;
  return { ...next, vcObjects: withProp(next.vcObjects, 'title', 'text', lit(text)) };
}

// ---------------------------------------------------------------------------------------------------------------
// Roles

/** Refuses roles the type does not have, too many fields, duplicates, and a legend with several Y values. */
function checkRoles(type: string, roles: Record<string, Projection[]>): void {
  for (const [role, ps] of Object.entries(roles)) {
    const spec = roleSpec(type, role);
    if (spec.max !== undefined && ps.length > spec.max) fail(`${spec.label} takes at most ${spec.max} field${spec.max === 1 ? '' : 's'}`);
    ps.forEach((p, i) => {
      if (ps.findIndex((q) => sameFieldRef(q.field, p.field)) !== i) fail(`${spec.label} already has ${projectionName(p)}`);
    });
  }
  if (LEGEND_CHARTS.has(type) && (roles.Series?.length ?? 0) > 0 && (roles.Y?.length ?? 0) > 1) {
    fail('A chart with a Legend takes only one Y axis value: remove the Legend field or the extra values first');
  }
  const by = SMALL_MULTIPLES.has(type) ? roles.Rows?.[0] : undefined;
  if (by && [...(roles.Category ?? []), ...(roles.Series ?? [])].some((p) => sameFieldRef(p.field, by.field))) {
    fail(`The chart already shows ${projectionName(by)}: small multiples need another field`);
  }
}

const inRole = (v: Visual, role: string, f: FieldRef) => (v.roles[role] ?? []).some((p) => sameFieldRef(p.field, f));
/** The well splits the chart's values (a Legend, or small multiples), so it is nothing to sort by. */
export const splits = (type: string, role: string) => (role === 'Series' && LEGEND_CHARTS.has(type)) || (role === 'Rows' && SMALL_MULTIPLES.has(type));
const sortable = (v: Visual, f: FieldRef) =>
  Object.keys(v.roles).some((role) => inRole(v, role, f) && !splits(v.type, role));

/** The visual with new roles (empty roles dropped), its title following and a sort on a removed field dropped. */
function withRoles(v: Visual, roles: Record<string, Projection[]>, check = true): Visual {
  const clean = Object.fromEntries(Object.entries(roles).filter(([, ps]) => ps.length > 0));
  if (check) checkRoles(v.type, clean);
  const next: Visual = { ...v, roles: clean };
  next.sort = v.sort.filter((s) => sortable(next, s.field));
  return followTitle(v, next);
}

function addToVisual(v: Visual, role: string, field: FieldRef, model: Model): Visual {
  const spec = roleSpec(v.type, role);
  const p = projectionFor(normalizeFor(spec, field, model));
  const cur = v.roles[role] ?? [];
  // Dates are picked as a range until another style is chosen, as in Power BI.
  const dates = v.type === 'slicer' && columnType(model, p.field) === 'dateTime' && objectProp(v.objects, 'data', 'mode') === undefined;
  const styled = dates ? { ...v, objects: withProp(v.objects, 'data', 'mode', lit('Between')) } : v;
  const next = withRoles(styled, { ...v.roles, [role]: spec.max === 1 ? [p] : [...cur, p] });
  // Dates on an axis run in their own order until another is chosen, not from the largest value down.
  const time = role === 'Category' && LEGEND_CHARTS.has(v.type) && cur.length === 0 && v.sort.length === 0 && columnType(model, p.field) === 'dateTime';
  return time ? { ...next, sort: [{ field: p.field, dir: 'asc' }] } : next;
}

/** Adds a field to a well (a full single-field well is replaced); see RoleSpec for how the field is stored. */
export function addField(r: Report, visual: string, role: string, field: FieldRef, model: Model): Report {
  return mapVisual(r, visual, (v) => addToVisual(v, role, field, model));
}

/** Replaces the fields of a well (e.g. reordered); fields already there keep their projection. */
export function setRoleFields(r: Report, visual: string, role: string, fields: FieldRef[], model: Model): Report {
  return mapVisual(r, visual, (v) => {
    const spec = roleSpec(v.type, role);
    const cur = v.roles[role] ?? [];
    const ps = fields.map((f) => {
      const n = normalizeFor(spec, f, model);
      return cur.find((p) => sameFieldRef(p.field, n)) ?? projectionFor(n);
    });
    return withRoles(v, { ...v.roles, [role]: ps });
  });
}

/**
 * Puts `field` in place of the field at `index` of a well (e.g. a date shown by month instead of by day); a sort on
 * the old field moves to the new one.
 */
export function replaceField(r: Report, visual: string, role: string, index: number, field: FieldRef, model: Model): Report {
  return mapVisual(r, visual, (v) => {
    const spec = roleSpec(v.type, role);
    const cur = v.roles[role] ?? [];
    const old = cur[index] ?? fail(`There is no field ${index + 1} in ${spec.label}`);
    const n = normalizeFor(spec, field, model);
    const moved = { ...v, sort: v.sort.map((s) => (sameFieldRef(s.field, old.field) ? { ...s, field: n } : s)) };
    return withRoles(moved, { ...v.roles, [role]: cur.map((p, i) => (i === index ? projectionFor(n) : p)) });
  });
}

export function removeField(r: Report, visual: string, role: string, index: number): Report {
  return mapVisual(r, visual, (v) => {
    const cur = v.roles[role] ?? [];
    if (!cur[index]) fail(`There is no field ${index + 1} in ${roleSpec(v.type, role).label}`);
    return withRoles(v, { ...v.roles, [role]: cur.filter((_, i) => i !== index) });
  });
}

/** Sets how a column in a well is aggregated; 'none' ("Don't summarize") is for table columns only. */
export function setAggregation(r: Report, visual: string, role: string, index: number, fn: AggFn | 'none', model: Model): Report {
  return mapVisual(r, visual, (v) => {
    const spec = roleSpec(v.type, role);
    const cur = v.roles[role] ?? [];
    const p = cur[index] ?? fail(`There is no field ${index + 1} in ${spec.label}`);
    if (p.field.kind === 'measure') fail(`${p.field.name} is a measure: its aggregation is part of its formula`);
    let f: FieldRef;
    if (fn === 'none') {
      if (spec.accepts !== 'any') fail(`${spec.label} needs an aggregated value`);
      f = resolveField(model, { kind: 'column', table: p.field.table, name: p.field.name });
    } else {
      if (spec.accepts === 'column') fail(`${spec.label} groups by the column: it has no aggregation`);
      f = resolveField(model, { kind: 'aggregation', table: p.field.table, name: p.field.name, fn });
    }
    return withRoles(v, { ...v.roles, [role]: cur.map((x, i) => (i === index ? projectionFor(f) : x)) });
  });
}

/**
 * The well a field goes in when it is checked in the Data pane: numbers (measures, number columns) prefer a value
 * well, other columns a grouping well; a well with room first, else a single-field well (replaced). Undefined when no
 * well of the visual takes it.
 */
export function suggestRole(visual: Visual, field: FieldRef, model: Model): string | undefined {
  if (!isBuilderType(visual.type)) return undefined;
  const numeric = isNumericField(model, field);
  const rank = (s: RoleSpec) => (s.accepts === 'any' ? 1 : (s.accepts === 'value') === numeric ? 0 : 2);
  const fits = ROLE_SPEC[visual.type].filter((s) => {
    // Splitting a chart up is asked for, never guessed.
    if (s.role === 'Rows' && SMALL_MULTIPLES.has(visual.type)) return false;
    try {
      addToVisual(visual, s.role, field, model);
      return true;
    } catch (e) {
      if (e instanceof BuilderError) return false;
      throw e;
    }
  }).sort((a, b) => rank(a) - rank(b));
  // The second number ticked in a combo chart is its line.
  const line = fits.find((s) => s.role === 'Y2');
  if (numeric && line && visual.roles.Y?.length && !visual.roles.Y2?.length) return line.role;
  // An axis is one field until every other well is taken; the next is then a level to drill to.
  const axis = (s: RoleSpec) => s.max === DRILL_LEVELS;
  const hasRoom = (s: RoleSpec) => (visual.roles[s.role]?.length ?? 0) < (axis(s) ? 1 : s.max ?? Infinity);
  return (fits.find(hasRoom) ?? fits.find((s) => s.max === 1 || axis(s)))?.role;
}

/** The visual a checked field creates when no visual is selected: a column chart for numbers, else a table. */
export function visualTypeForField(model: Model, field: FieldRef): BuilderVisualType {
  return isNumericField(model, field) ? 'clusteredColumnChart' : 'tableEx';
}

// ---------------------------------------------------------------------------------------------------------------
// Report and pages

function newPage(name: string, displayName: string): Page {
  return { name, displayName, width: PAGE_WIDTH, height: PAGE_HEIGHT, visuals: [], filters: [] };
}

/** A new built report: one page "Page 1" (1280 x 720) with the built theme. */
export function newBuiltReport(): Report {
  return { pages: [newPage('page1', 'Page 1')], filters: [], theme: BUILT_THEME };
}

export const nextNumber = (names: string[], re: RegExp) =>
  names.reduce((n, x) => Math.max(n, Number(re.exec(x)?.[1] ?? 0)), 0) + 1;

/** Adds a page at the end, named "Page N" with the first free N. */
export function addPage(r: Report): { report: Report; page: string } {
  const name = `page${nextNumber(r.pages.map((p) => p.name), /^page(\d+)$/)}`;
  let n = r.pages.length + 1;
  while (r.pages.some((p) => eq(p.displayName, `Page ${n}`))) n++;
  return { report: { ...r, pages: [...r.pages, newPage(name, `Page ${n}`)] }, page: name };
}

export function renamePage(r: Report, page: string, displayName: string): Report {
  const p = pageOf(r, page);
  const name = displayName.trim();
  if (name === '') fail("A page name can't be blank");
  if (r.pages.some((x) => x !== p && eq(x.displayName, name))) fail(`There is already a page named ${name}`);
  return { ...r, pages: r.pages.map((x) => (x === p ? { ...x, displayName: name } : x)) };
}

export function deletePage(r: Report, page: string): Report {
  const p = pageOf(r, page);
  if (r.pages.length === 1) fail("The last page can't be deleted");
  return forgetTarget(forgetVisuals({ ...r, pages: r.pages.filter((x) => x !== p) }, p.visuals.map((v) => v.name)), 'navigationSection', page);
}

// ---------------------------------------------------------------------------------------------------------------
// Visuals

/** Background, border and title of a new visual: built visuals are white cards with a bold title. */
function containerObjects(type: BuilderVisualType, theme: Theme): Record<string, unknown> {
  const raw = theme.raw as { card?: string; border?: string };
  let vc: Record<string, unknown> = {};
  const set = (obj: string, prop: string, value: unknown) => { vc = withProp(vc, obj, prop, value); };
  if (type !== 'textbox' && !isElement(type)) {
    set('background', 'show', lit(true));
    set('background', 'color', solid(raw.card ?? '#FFFFFF'));
    set('border', 'show', lit(true));
    set('border', 'color', solid(raw.border ?? CARD_BORDER));
    set('border', 'radius', lit(8));
    set('border', 'width', lit(1));
    for (const side of ['top', 'bottom', 'left', 'right']) set('padding', side, lit(side === 'top' || side === 'bottom' ? 8 : 12));
  }
  set('title', 'show', lit(TITLED.has(type)));
  set('title', 'text', lit(''));
  set('title', 'bold', lit(true));
  set('title', 'fontSize', lit(11));
  set('title', 'fontColor', solid(theme.foreground));
  return vc;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** The rectangle rounded to whole pixels, at least the minimum size, and inside the page. */
/** The page with every visual moved and shrunk, if need be, to lie on it. */
export const clampPage = (page: Page): Page => ({ ...page, visuals: page.visuals.map((v) => ({ ...v, ...clampRect(page, v) })) });

export function clampRect(page: Page, r: Rect): Rect {
  const width = clamp(Math.round(r.width), Math.min(MIN_WIDTH, page.width), page.width);
  const height = clamp(Math.round(r.height), Math.min(MIN_HEIGHT, page.height), page.height);
  return {
    width, height,
    x: clamp(Math.round(r.x), 0, page.width - width),
    y: clamp(Math.round(r.y), 0, page.height - height),
  };
}

/** The first free spot for a w x h visual, row by row with a 16px gap; else a cascade from the top left. */
function freeSpot(page: Page, w: number, h: number): { x: number; y: number } {
  const free = (x: number, y: number) => page.visuals.every((o) =>
    x + w + GAP <= o.x || o.x + o.width + GAP <= x || y + h + GAP <= o.y || o.y + o.height + GAP <= y);
  for (let y = GAP; y + h <= page.height - GAP; y += 8) {
    for (let x = GAP; x + w <= page.width - GAP; x += 8) if (free(x, y)) return { x, y };
  }
  const k = (page.visuals.length % 10) * 24;
  return { x: GAP + k, y: GAP + k };
}

const topZ = (page: Page) => page.visuals.reduce((z, v) => Math.max(z, v.z), 0) + 1;
const nextVisualName = (r: Report) => `v${nextNumber(r.pages.flatMap((p) => p.visuals.map((v) => v.name)), /^v(\d+)$/)}`;

/** Adds an empty visual on the page, in free space unless a position is given; returns its name. */
export function addVisual(r: Report, page: string, type: BuilderVisualType, at: Partial<Rect> = {}): { report: Report; visual: string } {
  if (!isBuilderType(type)) fail(`Visual type ${type} can't be added`);
  const p = pageOf(r, page);
  const width = Math.min(at.width ?? DEFAULT_SIZE[type].width, p.width);
  const height = Math.min(at.height ?? DEFAULT_SIZE[type].height, p.height);
  const spot = at.x !== undefined && at.y !== undefined ? { x: at.x, y: at.y } : freeSpot(p, width, height);
  const name = nextVisualName(r);
  const visual: Visual = {
    name, type, z: topZ(p), ...clampRect(p, { ...spot, width, height }),
    roles: {}, sort: [], filters: [],
    objects: type === 'slicer' ? withProp({}, 'general', 'selfFilterEnabled', lit(true)) : {}, vcObjects: containerObjects(type, r.theme), raw: {},
  };
  return { report: { ...r, pages: r.pages.map((x) => (x === p ? { ...x, visuals: [...x.visuals, visual] } : x)) }, visual: name };
}

/** Clears what buttons (and bookmarks) say of a page or bookmark that is gone: the next one made may get its name. */
export function forgetTarget(r: Report, target: 'navigationSection' | 'bookmark', name: string): Report {
  const points = (v: Visual) => objectProp(v.vcObjects, 'visualLink', target) === name;
  return {
    ...r,
    pages: r.pages.map((p) => (p.visuals.some(points)
      ? { ...p, visuals: p.visuals.map((v) => (points(v) ? { ...v, vcObjects: withProp(v.vcObjects, 'visualLink', target, lit('')) } : v)) } : p)),
    ...(r.bookmarks && target === 'navigationSection' ? { bookmarks: r.bookmarks.map((b) => (b.state.page === name ? { ...b, state: { ...b.state, page: '' } } : b)) } : {}),
  };
}

/** Clears what bookmarks and phone layouts hold of visuals that are gone, for the same reason. */
function forgetVisuals(r: Report, names: string[]): Report {
  const gone = (n: string) => names.includes(n);
  return {
    ...r,
    pages: r.pages.map((p) => (p.mobile && names.some((n) => p.mobile![n]) ? { ...p, mobile: Object.fromEntries(Object.entries(p.mobile).filter(([n]) => !gone(n))) } : p)),
    ...(r.bookmarks ? {
      bookmarks: r.bookmarks.map((b) => ({
        ...b, state: {
          ...b.state, visuals: b.state.visuals.filter((v) => !gone(v.name)),
          slicers: b.state.slicers.filter((v) => !gone(v.visual)), drills: b.state.drills.filter((v) => !gone(v.visual)),
        },
      })),
    } : {}),
  };
}

export function removeVisual(r: Report, visual: string): Report {
  const hit = findVisual(r, visual) ?? fail(`There is no visual ${visual}`);
  return forgetVisuals({ ...r, pages: r.pages.map((p) => (p === hit.page ? { ...p, visuals: p.visuals.filter((v) => v !== hit.visual) } : p)) }, [visual]);
}

/** A copy of the visual 20px down and right, on top; returns its name. */
export function duplicateVisual(r: Report, visual: string): { report: Report; visual: string } {
  const hit = findVisual(r, visual) ?? fail(`There is no visual ${visual}`);
  const v = hit.visual;
  const name = nextVisualName(r);
  const copy: Visual = {
    ...structuredClone(v), name, z: topZ(hit.page),
    ...clampRect(hit.page, { x: v.x + 20, y: v.y + 20, width: v.width, height: v.height }),
  };
  return { report: { ...r, pages: r.pages.map((p) => (p === hit.page ? { ...p, visuals: [...p.visuals, copy] } : p)) }, visual: name };
}

/** Hides or shows a visual (the report's own `isHidden`). */
export function setHidden(r: Report, visual: string, hidden: boolean): Report {
  const v = (findVisual(r, visual) ?? fail(`There is no visual ${visual}`)).visual;
  if (((v.raw as { isHidden?: boolean }).isHidden === true) === hidden) return r;
  return mapVisual(r, visual, (x) => {
    const { isHidden: _, ...raw } = x.raw as Record<string, unknown>;
    return { ...x, raw: hidden ? { ...raw, isHidden: true } : raw };
  });
}

/** Swaps the visual with the one in front of it or behind it; the same report when there is none. */
export function moveOrder(r: Report, visual: string, to: 'forward' | 'backward'): Report {
  const hit = findVisual(r, visual) ?? fail(`There is no visual ${visual}`);
  const order = [...hit.page.visuals].sort((a, b) => a.z - b.z);
  const i = order.indexOf(hit.visual);
  const j = to === 'forward' ? i + 1 : i - 1;
  if (j < 0 || j >= order.length) return r;
  [order[i], order[j]] = [order[j], order[i]];
  const z = new Map(order.map((v, k) => [v.name, k + 1] as const));
  return { ...r, pages: r.pages.map((p) => (p === hit.page ? { ...p, visuals: p.visuals.map((v) => ({ ...v, z: z.get(v.name)! })) } : p)) };
}

/** Moves and/or resizes a visual, kept inside its page. */
export function moveResize(r: Report, visual: string, rect: Partial<Rect>): Report {
  return mapVisual(r, visual, (v, page) => ({ ...v, ...clampRect(page, { x: v.x, y: v.y, width: v.width, height: v.height, ...rect }) }));
}

/**
 * Changes the visual's type, keeping the fields the new type can take: grouping columns fill the new type's
 * grouping wells and values its value wells, in the order they had (a table takes them all). The title follows if it
 * was generated; a sort on a dropped field is dropped.
 */
export function changeType(r: Report, visual: string, type: BuilderVisualType): Report {
  if (!isBuilderType(type)) fail(`Visual type ${type} can't be used`);
  return mapVisual(r, visual, (v) => {
    if (isElement(type) !== isElement(v.type)) fail(`A ${typeLabel(v.type)} can't become a ${typeLabel(type)}`);
    const old = isBuilderType(v.type) ? ROLE_SPEC[v.type].map((s) => s.role) : Object.keys(v.roles);
    const wasSplit = SMALL_MULTIPLES.has(v.type) && v.roles.Rows !== undefined;
    const all = old.flatMap((role) => v.roles[role] ?? []);
    const used = new Set<number>();
    const roles: Record<string, Projection[]> = {};
    // A chart stays split by the same field, and nothing else becomes one.
    const splitBy = SMALL_MULTIPLES.has(type) && wasSplit ? all.indexOf(v.roles.Rows![0]) : -1;
    if (splitBy >= 0) used.add(splitBy);
    for (const spec of ROLE_SPEC[type]) {
      if (spec.role === 'Rows' && SMALL_MULTIPLES.has(type)) {
        if (splitBy >= 0) roles.Rows = [all[splitBy]];
        continue;
      }
      // Several fields go on an axis only if they were levels of one: a table's second column is a legend.
      let room = spec.max === DRILL_LEVELS ? Math.max(1, drillFields(v).length) : spec.max ?? Infinity;
      if (spec.role === 'Series' && LEGEND_CHARTS.has(type) && (roles.Y?.length ?? 0) > 1) room = 0;
      const picked: Projection[] = [];
      all.forEach((p, i) => {
        if (used.has(i) || picked.length >= room || picked.some((q) => sameFieldRef(q.field, p.field))) return;
        const isGroup = p.field.kind === 'column';
        if (spec.accepts === 'column' ? !isGroup : spec.accepts === 'value' ? isGroup : false) return;
        picked.push(p);
        used.add(i);
      });
      if (picked.length) roles[spec.role] = picked;
    }
    let next: Visual = { ...v, type, roles };
    if (TITLED.has(v.type) !== TITLED.has(type)) next = { ...next, vcObjects: withProp(v.vcObjects, 'title', 'show', lit(TITLED.has(type))) };
    next.sort = v.sort.filter((s) => sortable(next, s.field));
    checkRoles(type, roles);
    return followTitle(v, next);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Format

function formatSpec(v: Visual) {
  return isBuilderType(v.type) ? FORMAT_SPEC[v.type] : fail(`Visual type ${v.type} can't be formatted`);
}

/** Sets the title text (null: back to the generated title) and/or whether it shows. */
export function setTitle(r: Report, visual: string, opts: { text?: string | null; show?: boolean }): Report {
  return mapVisual(r, visual, (v) => {
    if (!formatSpec(v).title) fail(`A ${typeLabel(v.type)} has no title`);
    let vc = v.vcObjects;
    if (opts.text !== undefined) vc = withProp(vc, 'title', 'text', lit(opts.text === null ? autoTitle(v) : opts.text));
    if (opts.show !== undefined) vc = withProp(vc, 'title', 'show', lit(opts.show));
    return { ...v, vcObjects: vc };
  });
}

/** Pie and donut charts show data labels unless turned off, as in Power BI; other charts only when turned on. */
const LABELS_BY_DEFAULT = new Set(['pieChart', 'donutChart', 'funnel']);

export function dataLabelsOn(v: Visual): boolean {
  const show = objectProp(v.objects, 'labels', 'show');
  return typeof show === 'boolean' ? show : LABELS_BY_DEFAULT.has(v.type);
}

export function setDataLabels(r: Report, visual: string, show: boolean): Report {
  return mapVisual(r, visual, (v) => {
    if (!formatSpec(v).dataLabels) fail(`A ${typeLabel(v.type)} has no data labels`);
    return { ...v, objects: withProp(v.objects, 'labels', 'show', lit(show)) };
  });
}

export function colorOf(v: Visual): string | undefined {
  const c = objectProp(v.objects, 'dataPoint', 'fill');
  return typeof c === 'string' ? c : undefined;
}

/** Sets the colour of a single-series chart ('#RRGGBB'), or null for the theme's first colour. */
export function setColor(r: Report, visual: string, color: string | null): Report {
  if (color !== null && !/^#[0-9a-f]{6}$/i.test(color)) fail(`${color} is not a colour like #2A78D6`);
  return mapVisual(r, visual, (v) => {
    if (!formatSpec(v).color) fail(`A ${typeLabel(v.type)} takes its colours from the theme`);
    return { ...v, objects: withProp(v.objects, 'dataPoint', 'fill', color === null ? undefined : solid(color)) };
  });
}

/** Sorts the visual by one of its fields (not a chart's Legend field), or back to the default order (null). */
export function setSort(r: Report, visual: string, sort: { field: FieldRef; dir: 'asc' | 'desc' } | null): Report {
  return mapVisual(r, visual, (v) => {
    if (!formatSpec(v).sort) fail(`A ${typeLabel(v.type)} can't be sorted`);
    if (sort === null) return { ...v, sort: [] };
    const role = Object.keys(v.roles).find((x) => inRole(v, x, sort.field)) ?? fail(`${sort.field.name} is not in the visual`);
    if (role === 'Series' && LEGEND_CHARTS.has(v.type)) fail("A chart can't be sorted by its Legend field");
    if (splits(v.type, role)) fail("A chart can't be sorted by its Small multiples field");
    const field = v.roles[role].find((p) => sameFieldRef(p.field, sort.field))!.field;
    return { ...v, sort: [{ field, dir: sort.dir }] };
  });
}

type Json = any; // paragraphs are PBIR JSON

/** Sets a text box's text: one paragraph per line. */
export function setTextboxText(r: Report, visual: string, text: string): Report {
  return mapVisual(r, visual, (v) => {
    if (v.type !== 'textbox') fail(`A ${typeLabel(v.type)} has no text`);
    const paragraphs = text.split(/\r?\n/).map((value) => ({ textRuns: [{ value }] }));
    return { ...v, objects: withProp(v.objects, 'general', 'paragraphs', paragraphs) };
  });
}

export function textboxText(v: Visual): string {
  const ps: Json[] = (propsOf(v.objects, 'general').paragraphs as Json[] | undefined) ?? [];
  return ps.map((p) => (p?.textRuns ?? []).map((t: Json) => String(t?.value ?? '')).join('')).join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Filters

/** Where a filter applies: the whole report, one page, or one visual. */
export type FilterScope = 'report' | { page: string } | { visual: string };

export const allFilters = (r: Report): FilterDef[] =>
  [...r.filters, ...r.pages.flatMap((p) => [...p.filters, ...p.visuals.flatMap((v) => v.filters)])];

/**
 * Adds a filter on a column at the scope (without a condition: all values); an aggregation filters on its column.
 * A measure, an unknown column or a second filter on the same column at the same scope is refused, but a top N filter
 * can stand beside another one.
 */
export function addFilter(
  r: Report, scope: FilterScope, field: FieldRef, model: Model, condition: Condition | null = null,
): { report: Report; name: string } {
  if (field.kind === 'measure') fail(`A filter here takes a column: ${field.name} is a measure`);
  const c = resolveField(model, { kind: 'column', table: field.table, name: field.name });
  // Never the name of a filter removed earlier: a condition picked for that one must not apply to this one.
  const n = Math.max(nextNumber(allFilters(r).map((f) => f.name), /^f(\d+)$/), (r.lastFilterNumber ?? 0) + 1);
  const name = `f${n}`;
  const add = (fs: FilterDef[]) => {
    const ranks = (x: Condition | null) => x?.op === 'topn';
    if (fs.some((f) => sameFieldRef(f.field, c) && ranks(f.condition) === ranks(condition))) fail(`This ${scope === 'report' ? 'report' : 'page' in scope ? 'page' : 'visual'} already filters on ${c.name}`);
    return [...fs, { name, field: c, condition }];
  };
  const counted = { ...r, lastFilterNumber: n };
  if (scope === 'report') return { report: { ...counted, filters: add(r.filters) }, name };
  if ('page' in scope) {
    const p = pageOf(r, scope.page);
    return { report: { ...counted, pages: r.pages.map((x) => (x === p ? { ...x, filters: add(x.filters) } : x)) }, name };
  }
  return { report: mapVisual(counted, scope.visual, (v) => ({ ...v, filters: add(v.filters) })), name };
}

/** Sets what a filter keeps, wherever it is: chosen values, or the top or bottom few by a value (visual filters only). */
export function setFilterCondition(r: Report, name: string, condition: Condition | null): Report {
  if (!allFilters(r).some((f) => f.name === name)) fail(`There is no filter ${name}`);
  if (condition?.op === 'topn') {
    if (!Number.isInteger(condition.n) || condition.n < 1) fail('Choose how many to keep: a whole number from 1');
    const own = r.pages.flatMap((p) => p.visuals).find((v) => v.filters.some((f) => f.name === name));
    if (!own) fail('Only a filter on a visual can keep the top few');
    if (own!.filters.some((f) => f.name !== name && f.condition?.op === 'topn')) fail('This visual already keeps a top or bottom few');
  }
  const set = (fs: FilterDef[]) => (fs.some((f) => f.name === name) ? fs.map((f) => (f.name === name ? { ...f, condition } : f)) : fs);
  return {
    ...r,
    filters: set(r.filters),
    pages: r.pages.map((p) => ({ ...p, filters: set(p.filters), visuals: p.visuals.map((v) => ({ ...v, filters: set(v.filters) })) })),
  };
}

/** Removes the filter with this name, wherever it is. */
export function removeFilter(r: Report, name: string): Report {
  if (!allFilters(r).some((f) => f.name === name)) fail(`There is no filter ${name}`);
  const drop = (fs: FilterDef[]) => (fs.some((f) => f.name === name) ? fs.filter((f) => f.name !== name) : fs);
  return {
    ...r,
    filters: drop(r.filters),
    pages: r.pages.map((p) => ({ ...p, filters: drop(p.filters), visuals: p.visuals.map((v) => ({ ...v, filters: drop(v.filters) })) })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Field references across the report (model changes)

/**
 * Applies `fn` to every field reference of the report (visual fields, sorts, filters at every level): a returned
 * field replaces it, null removes it. Generated names and titles follow.
 */
export function mapFieldRefs(r: Report, fn: (f: FieldRef) => FieldRef | null): Report {
  const filters = (fs: FilterDef[]) => fs.flatMap((f) => {
    const next = fn(f.field);
    if (next === null) return [];
    const moved = next === f.field ? f : { ...f, field: next };
    // A top N filter also names the value it ranks by; without that value there is nothing to rank.
    if (f.condition?.op !== 'topn') return [moved];
    const by = fn(f.condition.by);
    return by === null ? [] : [by === f.condition.by ? moved : { ...moved, condition: { ...f.condition, by } }];
  });
  const visual = (v: Visual): Visual => {
    let changed = false;
    const roles: Record<string, Projection[]> = {};
    for (const [role, ps] of Object.entries(v.roles)) {
      roles[role] = ps.flatMap((p): Projection[] => {
        if (p.unsupported) return [p];
        const f = fn(p.field);
        if (f === p.field) return [p];
        changed = true;
        if (f === null) return [];
        const { displayName: old, ...rest } = p;
        const displayName = old === autoDisplayName(p.field) ? autoDisplayName(f) : old;
        return [{ ...rest, field: f, queryRef: queryRefOf(f), ...(displayName !== undefined ? { displayName } : {}) }];
      });
    }
    const sort = v.sort.flatMap((s) => {
      const f = fn(s.field);
      if (f !== s.field) changed = true;
      return f === null ? [] : [f === s.field ? s : { ...s, field: f }];
    });
    const next: Visual = { ...v, filters: filters(v.filters), sort };
    return changed ? withRoles(next, roles, false) : { ...next, roles: v.roles };
  };
  return {
    ...r,
    filters: filters(r.filters),
    pages: r.pages.map((p) => ({ ...p, filters: filters(p.filters), visuals: p.visuals.map(visual) })),
    ...(r.bookmarks ? {
      bookmarks: r.bookmarks.map((b) => ({
        ...b, state: {
          ...b.state, filters: filters(b.state.filters),
          slicers: b.state.slicers.flatMap((s) => { const field = fn(s.field); return field ? [{ ...s, field }] : []; }),
          drills: b.state.drills.flatMap((d) => { const fields = d.fields.map(fn); return fields.every((f) => f !== null) ? [{ ...d, fields: fields as FieldRef[] }] : []; }),
        },
      })),
    } : {}),
  };
}

/** Renames columns of a table (old name → new name, all at once) wherever the report uses them. */
export function renameColumns(r: Report, table: string, renames: Map<string, string>): Report {
  if (renames.size === 0) return r;
  const lookup = new Map([...renames].map(([from, to]) => [from.toLowerCase(), to]));
  const formats = renameFormatColumns(r.formats, table, lookup);
  return mapFieldRefs(formats === r.formats ? r : { ...r, formats }, (f) => {
    if (f.kind === 'measure' || !eq(f.table, table)) return f;
    const to = lookup.get(f.name.toLowerCase());
    return to === undefined ? f : { ...f, name: to };
  });
}

/** Points the report's uses of a measure at its new name and home table. */
export function renameMeasureRefs(r: Report, from: { table: string; name: string }, to: { table: string; name: string }): Report {
  return mapFieldRefs(r, (f) => (f.kind === 'measure' && eq(f.table, from.table) && eq(f.name, from.name)
    ? { kind: 'measure', table: to.table, name: to.name } : f));
}

/** Removes every use of the matching fields from the report. */
export function removeFieldRefs(r: Report, match: (f: FieldRef) => boolean): Report {
  return mapFieldRefs(r, (f) => (match(f) ? null : f));
}
