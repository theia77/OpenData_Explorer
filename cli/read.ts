import { readFile } from 'node:fs/promises';
import { autoTitle, projectionFor, titleState } from '../src/builder/report';
import { SqlEvaluator } from '../src/dax/evaluator';
import { datasetModel } from '../src/data/dataset';
import { openOdx, type SavedView } from '../src/data/odx';
import type { Row } from '../src/engine/engine';
import { findColumn, findMeasure } from '../src/model/load';
import type { Model } from '../src/model/types';
import { slicerCondition } from '../src/query/slicer';
import { buildVisualQuery, type InteractionState, type RoleItem } from '../src/query/visualQuery';
import type { AggFn, Condition, FilterDef, Page, Report, Visual } from '../src/report/types';
import { createCliEngine } from './engine';
import type { Folder } from './folder';
import { safeMessage } from './safe';

export interface Calculation { column: string; fn?: AggFn; expression?: string; rowsWithValue?: number }

export interface ReadVisual {
  title: string;
  type: string;
  filters: string[];
  calculation: Calculation[];
  groupedBy: string[];
  groups?: number;
  values?: Row[];
  /** Groups left out of `values`: they, or what could be worked out from the others, cover too few rows. */
  groupsHeldBack?: number;
  withheld?: string;
  unsupported?: string;
}

export interface ReadReport { pages: { name: string; visuals: ReadVisual[] }[] }

const MAX_GROUPS = 50;
/** The visuals whose values are totals or groups. Anything else (tables, slicers) lists what is in the rows. */
const SUMMARIES = new Set(['card', 'clusteredBarChart', 'clusteredColumnChart', 'lineChart', 'areaChart', 'pieChart', 'donutChart', 'scatterChart']);
/** A total or a group over fewer rows than this says too much about each of them. */
const MIN_ROWS = 3;
const OPEN = 'Open the report in the app to see them.';
const WITHHELD = `Values are not given: these would be individual rows of your data. ${OPEN}`;
const TOO_FEW = `Values are not given: they are worked out from fewer than ${MIN_ROWS} rows. ${OPEN}`;
const MEASURE = `Values are not given: a measure can pick out single rows. ${OPEN}`;
const SINGLE_VALUE = `Values are not given: a minimum, maximum or median is one row's value. ${OPEN}`;

/** The groups to give, holding back the small ones and enough others that they can't be found by subtraction. */
function largeEnough<T extends { rows: number }>(groups: T[]): T[] {
  const held = new Set(groups.filter((g) => g.rows < MIN_ROWS));
  if (held.size === 0) return groups;
  const rest = groups.filter((g) => !held.has(g)).sort((a, b) => a.rows - b.rows);
  const covered = () => [...held].reduce((n, g) => n + g.rows, 0);
  while (rest.length > 0 && (held.size < 2 || covered() < MIN_ROWS)) held.add(rest.shift()!);
  return groups.filter((g) => !held.has(g));
}

function conditionText(c: Condition): string {
  switch (c.op) {
    case 'in': return `is one of ${c.values.slice(0, 10).map((v) => v ?? '(Blank)').join(', ')}${c.values.length > 10 ? ` and ${c.values.length - 10} more` : ''}`;
    case 'not': return `not (${conditionText(c.of)})`;
    case 'cmp': return `${c.cmp} ${c.value ?? '(Blank)'}`;
    case 'and': case 'or': return `${conditionText(c.left)} ${c.op} ${conditionText(c.right)}`;
    case 'relative': return `is in ${c.dir === 'this' ? `this ${c.unit}` : `the ${c.dir} ${c.n} ${c.unit}s`}`;
    case 'contains': return `contains ${c.value}`;
    case 'topn': return `is in the ${c.dir} ${c.n} by ${c.by.name}`;
  }
}

/** The filters and slicer selections that narrow a visual, as the saved report has them. */
function appliedFilters(report: Report, page: Page, visual: Visual, view: SavedView, model: Model): { text: string[]; topN: boolean } {
  const overrides = new Map(view.filters);
  let topN = false;
  const of = (f: FilterDef) => {
    const c = overrides.has(f.name) ? overrides.get(f.name)! : f.condition;
    if (!c) return [];
    topN ||= c.op === 'topn';
    return [`${f.field.name} ${conditionText(c)}`];
  };
  const text = [...report.filters, ...page.filters, ...visual.filters].flatMap(of);
  const state = { slicers: new Map(view.slicers), filterOverrides: overrides };
  for (const slicer of page.visuals.filter((v) => v.type === 'slicer')) {
    const field = Object.values(slicer.roles)[0]?.[0]?.field;
    const picked = field && slicerCondition(slicer, findColumn(model, field.table, field.name)?.dataType, state);
    if (picked) text.push(`${field.name} ${conditionText(picked)}`);
  }
  return { text, topN };
}

const calculation = (item: RoleItem, model: Model): Calculation => {
  const f = item.field;
  if (f.kind === 'measure') return { column: f.name, expression: findMeasure(model, f.name, f.table)?.expression };
  return f.kind === 'aggregation' ? { column: f.name, fn: f.fn } : { column: f.name };
};

export async function read(folder: Folder, request: { file: string }): Promise<ReadReport> {
  const bytes = new Uint8Array(await readFile(await folder.input(request.file)));
  const { ds, view } = await openOdx(bytes, createCliEngine);
  try {
    const model = datasetModel(ds);
    const evaluator = new SqlEvaluator(ds.engine, model);
    const state: InteractionState = { slicers: new Map(view.slicers), filterOverrides: new Map(view.filters) };

    const run = async (report: Report, page: Page, visual: Visual, s: InteractionState) => {
      try {
        const spec = buildVisualQuery(report, page, visual, model, s);
        if (spec === null) return { reason: `visual type ${visual.type} has no query` };
        if ('unsupported' in spec) return { reason: spec.reason };
        const result = await evaluator.evaluate(spec.query);
        if ('unsupported' in result) return { reason: result.reason };
        return { spec, result };
      } catch (e) {
        return { reason: safeMessage(e) };
      }
    };

    const countOf = (table: string, name: string) => projectionFor({ kind: 'aggregation', table, name, fn: 'count' });

    /** How many rows with a value went into a column's total, under the visual's filters. */
    const counted = async (page: Page, visual: Visual, table: string, name: string) => {
      const card: Visual = { ...visual, type: 'card', sort: [], roles: { Values: [countOf(table, name)] } };
      const ran = await run(ds.report, page, card, state);
      if ('reason' in ran) return undefined;
      const [item] = ran.spec.roles.Values ?? [];
      return item && Number(ran.result.rows[0]?.[item.key] ?? 0);
    };

    const groupKey = (roles: Record<string, RoleItem[]>, row: Row) =>
      JSON.stringify([roles.Category?.[0], roles.Series?.[0]].flatMap((i) => (i ? [row[i.key] ?? null] : [])));

    /** Per group of the visual, how many rows with a value of the column it covers; undefined when that can't be told. */
    const rowsPerGroup = async (page: Page, visual: Visual, table: string, name: string) => {
      const { Category, Series } = visual.roles;
      const count = [countOf(table, name)];
      const probe: Visual = Category
        ? { ...visual, type: 'clusteredBarChart', sort: [], roles: { Category, ...(Series ? { Series } : {}), Y: count } }
        : { ...visual, type: 'card', sort: [], roles: { Values: count } };
      const ran = await run(ds.report, page, probe, state);
      if ('reason' in ran) return undefined;
      const [item] = ran.spec.roles[Category ? 'Y' : 'Values'] ?? [];
      return item && new Map(ran.result.rows.map((r) => [groupKey(ran.spec.roles, r), Number(r[item.key] ?? 0)]));
    };

    const readVisual = async (page: Page, visual: Visual): Promise<ReadVisual> => {
      const applied = appliedFilters(ds.report, page, visual, view, model);
      const fields = Object.values(visual.roles).flat().map((p) => p.field);
      const grouping = fields.filter((f) => f.kind === 'column');
      const summed = Object.values(visual.roles).flat().filter((p) => p.field.kind !== 'column')
        .map((p) => ({ key: '', field: p.field, displayName: p.field.name }));
      const out: ReadVisual = {
        title: titleState(visual).text || autoTitle(visual),
        type: visual.type,
        filters: applied.text,
        calculation: summed.map((item) => calculation(item, model)),
        groupedBy: grouping.map((f) => f.name),
      };
      if (!applied.topN) {
        for (const [i, item] of summed.entries()) {
          if (item.field.kind !== 'aggregation') continue;
          out.calculation[i].rowsWithValue = await counted(page, visual, item.field.table, item.field.name);
        }
      }
      if (!SUMMARIES.has(visual.type)) return { ...out, withheld: WITHHELD };
      const ran = await run(ds.report, page, visual, state);
      if ('reason' in ran) return { ...out, unsupported: safeMessage(ran.reason) };
      if (summed.some((i) => i.field.kind === 'measure')) return { ...out, withheld: MEASURE };
      const columns = summed.flatMap((i) => (i.field.kind === 'aggregation' ? [i.field] : []));
      if (columns.some((f) => f.fn === 'min' || f.fn === 'max' || f.fn === 'median')) return { ...out, withheld: SINGLE_VALUE };
      if (columns.length === 0 || (grouping.length > 0 && !visual.roles.Category)) return { ...out, withheld: WITHHELD };

      const counts: Map<string, number>[] = [];
      for (const f of columns) {
        const perGroup = await rowsPerGroup(page, visual, f.table, f.name);
        if (!perGroup) return { ...out, withheld: WITHHELD };
        counts.push(perGroup);
      }
      const groups = ran.result.rows.map((row) => {
        const key = groupKey(ran.spec.roles, row);
        return { row, rows: Math.min(...counts.map((c) => c.get(key) ?? 0)) };
      });
      const shown = largeEnough(groups);
      if (shown.length === 0) return { ...out, ...(grouping.length > 0 ? { groups: groups.length } : {}), withheld: TOO_FEW };
      const items = Object.values(ran.spec.roles).flat();
      return {
        ...out,
        ...(grouping.length > 0 ? { groups: groups.length } : {}),
        ...(shown.length < groups.length ? { groupsHeldBack: groups.length - shown.length } : {}),
        values: shown.slice(0, MAX_GROUPS).map(({ row }) => Object.fromEntries(items.map((i) => [i.displayName, row[i.key] ?? null]))),
      };
    };

    const pages: ReadReport['pages'] = [];
    for (const page of ds.report.pages) {
      const visuals: ReadVisual[] = [];
      for (const visual of page.visuals) {
        if (visual.type !== 'textbox') visuals.push(await readVisual(page, visual));
      }
      pages.push({ name: page.displayName, visuals });
    }
    return { pages };
  } finally {
    await ds.engine.close();
  }
}
