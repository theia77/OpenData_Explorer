import { defaultAggregation } from '../data/aggregation';
import { sqlIdent, type Engine } from '../engine/engine';
import type { Column, DataType, Model } from '../model/types';
import type { AggFn, Report } from '../report/types';
import { addField, addVisual, renamePage, setSort, type BuilderVisualType, type Rect } from './report';

export type TemplateId = 'sales' | 'hr' | 'inventory';

interface TemplateRole {
  key: string;
  label: string;
  /** `any`: a name or an id, text or number. */
  type: 'text' | 'number' | 'date' | 'any';
  required?: boolean;
  /** Column names that mean this, best first (lower case, words separated by spaces). */
  names: string[];
}

/** A role of the template, with how it is summarised. */
interface Use { key: string; fn?: AggFn }
interface ChartSpec { type: BuilderVisualType; by: Use; value: Use }

export interface Template {
  id: TemplateId;
  name: string;
  summary: string;
  roles: TemplateRole[];
  cards: Use[];
  charts: ChartSpec[];
  table: Use[];
  /** One row should hold one of these; when rows repeat, totals and averages count them again. */
  onePerRow?: string[];
}

export type Mapping = Record<string, string | undefined>;

export const TEMPLATES: Template[] = [
  {
    id: 'sales', name: 'Sales', summary: 'Revenue by product, region and over time',
    roles: [
      { key: 'product', label: 'Product', type: 'text', required: true, names: ['product', 'product name', 'item', 'item name', 'sku', 'category', 'product category'] },
      { key: 'revenue', label: 'Revenue', type: 'number', required: true, names: ['revenue', 'total revenue', 'sales', 'total sales', 'sales amount', 'amount', 'total', 'net sales'] },
      { key: 'date', label: 'Order date', type: 'date', names: ['order date', 'date', 'sale date', 'invoice date'] },
      { key: 'region', label: 'Region', type: 'text', names: ['region', 'country', 'state', 'city', 'territory', 'market'] },
      { key: 'quantity', label: 'Units sold', type: 'number', names: ['quantity', 'qty', 'units', 'units sold'] },
    ],
    cards: [{ key: 'revenue', fn: 'sum' }, { key: 'quantity', fn: 'sum' }, { key: 'product', fn: 'distinctcount' }],
    charts: [
      { type: 'clusteredBarChart', by: { key: 'product' }, value: { key: 'revenue', fn: 'sum' } },
      { type: 'lineChart', by: { key: 'date' }, value: { key: 'revenue', fn: 'sum' } },
      { type: 'donutChart', by: { key: 'region' }, value: { key: 'revenue', fn: 'sum' } },
    ],
    table: [{ key: 'product' }, { key: 'region' }, { key: 'quantity', fn: 'sum' }, { key: 'revenue', fn: 'sum' }],
  },
  {
    id: 'hr', name: 'HR', summary: 'Headcount and pay by department',
    roles: [
      { key: 'employee', label: 'Employee', type: 'any', required: true, names: ['employee id', 'emp id', 'employee number', 'staff id', 'employee', 'employee name', 'name'] },
      { key: 'department', label: 'Department', type: 'text', required: true, names: ['department', 'dept', 'team', 'function', 'division'] },
      { key: 'salary', label: 'Salary', type: 'number', names: ['salary', 'annual salary', 'base salary', 'pay', 'ctc', 'compensation'] },
      { key: 'hired', label: 'Hire date', type: 'date', names: ['hire date', 'hired', 'joining date', 'date of joining', 'start date', 'join date'] },
      { key: 'status', label: 'Status', type: 'text', names: ['status', 'employment status', 'employment type', 'location', 'gender'] },
    ],
    cards: [{ key: 'employee', fn: 'distinctcount' }, { key: 'department', fn: 'distinctcount' }, { key: 'salary', fn: 'avg' }],
    charts: [
      { type: 'clusteredBarChart', by: { key: 'department' }, value: { key: 'employee', fn: 'distinctcount' } },
      { type: 'clusteredColumnChart', by: { key: 'department' }, value: { key: 'salary', fn: 'avg' } },
      { type: 'donutChart', by: { key: 'status' }, value: { key: 'employee', fn: 'distinctcount' } },
      { type: 'lineChart', by: { key: 'hired' }, value: { key: 'employee', fn: 'distinctcount' } },
    ],
    table: [{ key: 'employee' }, { key: 'department' }, { key: 'status' }, { key: 'salary', fn: 'avg' }],
    onePerRow: ['employee'],
  },
  {
    id: 'inventory', name: 'Inventory', summary: 'Stock on hand by product and warehouse',
    roles: [
      { key: 'product', label: 'Product', type: 'text', required: true, names: ['product', 'product name', 'item', 'item name', 'sku', 'material'] },
      { key: 'stock', label: 'Stock on hand', type: 'number', required: true, names: ['stock on hand', 'stock', 'on hand', 'quantity on hand', 'stock quantity', 'current stock', 'quantity', 'qty', 'units'] },
      { key: 'category', label: 'Category', type: 'text', names: ['category', 'product category', 'group', 'type'] },
      { key: 'warehouse', label: 'Warehouse', type: 'text', names: ['warehouse', 'location', 'store', 'site', 'branch'] },
      { key: 'reorder', label: 'Reorder level', type: 'number', names: ['reorder level', 'reorder point', 'min stock', 'minimum stock', 'safety stock'] },
      { key: 'cost', label: 'Unit cost', type: 'number', names: ['unit cost', 'cost', 'unit price', 'price'] },
    ],
    cards: [{ key: 'stock', fn: 'sum' }, { key: 'product', fn: 'distinctcount' }, { key: 'warehouse', fn: 'distinctcount' }],
    charts: [
      { type: 'clusteredBarChart', by: { key: 'product' }, value: { key: 'stock', fn: 'sum' } },
      { type: 'clusteredColumnChart', by: { key: 'category' }, value: { key: 'stock', fn: 'sum' } },
      { type: 'donutChart', by: { key: 'warehouse' }, value: { key: 'stock', fn: 'sum' } },
    ],
    table: [{ key: 'product' }, { key: 'warehouse' }, { key: 'stock', fn: 'sum' }, { key: 'reorder', fn: 'max' }, { key: 'cost', fn: 'avg' }],
    onePerRow: ['product', 'warehouse'],
  },
];

const NUMERIC: DataType[] = ['int64', 'double', 'decimal'];
const words = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function fits(role: { type: TemplateRole['type'] }, c: Column): boolean {
  if (role.type === 'number') return NUMERIC.includes(c.dataType);
  if (role.type === 'date') return c.dataType === 'dateTime';
  if (role.type === 'text') return c.dataType === 'string';
  return c.dataType === 'string' || NUMERIC.includes(c.dataType);
}

/**
 * The columns that fill the template's roles, by name. A role no name matches stays unset, to be chosen by the person:
 * a guessed number would be totalled as if it were right. The exception is a date when the table has only one.
 */
export function matchColumns(template: Template, columns: Column[]): Mapping {
  const free = columns.filter((c) => !c.isHidden);
  const out: Mapping = {};
  const taken = new Set<string>();
  const take = (key: string, c: Column) => {
    out[key] = c.name;
    taken.add(c.name);
  };
  for (const role of template.roles) {
    const usable = free.filter((c) => !taken.has(c.name) && fits(role, c) && !(role.type === 'number' && defaultAggregation(c.name) === 'none' && !role.names.includes(words(c.name))));
    const named = role.names.map((n) => usable.find((c) => words(c.name) === n)).find(Boolean);
    const dates = free.filter((c) => c.dataType === 'dateTime');
    const found = named ?? (role.type === 'date' && dates.length === 1 && usable.includes(dates[0]) ? dates[0] : undefined);
    if (found) take(role.key, found);
  }
  return out;
}

const GAP = 16;
const WIDTH = 1248;

/** Fills an empty page from the mapped columns; visuals whose columns are unset are left out. */
export function applyTemplate(report: Report, page: string, model: Model, table: string, template: Template, mapping: Mapping): Report {
  const missing = template.roles.filter((r) => r.required && !mapping[r.key]).map((r) => r.label);
  if (missing.length > 0) throw new Error(`Choose a column for ${missing.join(' and ')}`);
  const has = (u: Use) => Boolean(mapping[u.key]);
  const ref = (u: Use) => ({ table, name: mapping[u.key]!, ...(u.fn ? { kind: 'aggregation' as const, fn: u.fn } : { kind: 'column' as const }) });

  let out = renamePage(report, page, `${template.name} overview`);
  const add = (type: BuilderVisualType, rect: Rect, fields: [string, Use][]) => {
    const made = addVisual(out, page, type, rect);
    out = fields.reduce((r, [role, u]) => addField(r, made.visual, role, ref(u), model), made.report);
    return made.visual;
  };
  const row = <T>(items: T[], y: number, height: number, place: (item: T, rect: Rect) => void) => {
    const width = Math.floor((WIDTH - GAP * (items.length - 1)) / items.length);
    items.forEach((item, i) => place(item, { x: GAP + i * (width + GAP), y, width, height }));
  };

  let top = GAP;
  const cards = template.cards.filter(has);
  if (cards.length > 0) {
    row(cards, top, 112, (u, rect) => add('card', rect, [['Values', u]]));
    top += 112 + GAP;
  }
  const charts = template.charts.filter((c) => has(c.by) && has(c.value)).slice(0, 3);
  if (charts.length > 0) {
    row(charts, top, 272, (c, rect) => {
      const visual = add(c.type, rect, [['Category', c.by], ['Y', c.value]]);
      // Biggest first, except over time.
      if (c.type === 'clusteredBarChart') out = setSort(out, visual, { field: ref(c.value), dir: 'desc' });
    });
    top += 272 + GAP;
  }
  add('tableEx', { x: GAP, y: top, width: WIDTH, height: 720 - GAP - top }, template.table.filter(has).map((u): [string, Use] => ['Values', u]));
  return out;
}

/** Whether rows repeat where the template expects one each (so a total would count something twice). */
export async function repeatedRows(engine: Engine, table: string, template: Template, mapping: Mapping): Promise<boolean> {
  const columns = (template.onePerRow ?? []).map((key) => mapping[key]).filter((c): c is string => Boolean(c));
  if (columns.length === 0) return false;
  const list = columns.map(sqlIdent).join(', ');
  const [row] = await engine.query(
    `SELECT (SELECT COUNT(*) FROM ${sqlIdent(table)}) AS n, (SELECT COUNT(*) FROM (SELECT DISTINCT ${list} FROM ${sqlIdent(table)})) AS d`);
  return Number(row.n) > Number(row.d);
}

/** The header row of a file to fill in for the template. */
export const blankCsv = (template: Template) =>
  `${[...template.roles].sort((a, b) => Number(b.required ?? false) - Number(a.required ?? false)).map((r) => r.label).join(',')}\n`;
