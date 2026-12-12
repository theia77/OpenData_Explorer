import { readFile } from 'node:fs/promises';
import { autoTitle, projectionFor, titleState } from '../src/builder/report';
import { SqlEvaluator } from '../src/dax/evaluator';
import { datasetModel } from '../src/data/dataset';
import { openOdx, type SavedView } from '../src/data/odx';
import { sqlIdent, type Row } from '../src/engine/engine';
import { findMeasure } from '../src/model/load';
import type { Model } from '../src/model/types';
import { buildVisualQuery, type InteractionState, type RoleItem } from '../src/query/visualQuery';
import type { AggFn, Condition, FilterDef, Page, Report, Visual } from '../src/report/types';
import { createCliEngine } from './engine';
import type { Folder } from './folder';

export interface Calculation { column: string; fn?: AggFn; expression?: string; rowsWithValue?: number }

export interface ReadVisual {
  title: string;
  type: string;
  filters: string[];
  calculation: Calculation[];
  groupedBy: string[];
  groups?: number;
  values?: Row[];
  withheld?: string;
  unsupported?: string;
}

export interface ReadReport { pages: { name: string; visuals: ReadVisual[] }[] }

const MAX_GROUPS = 50;
/** The visuals whose values are totals or groups. Anything else (tables, slicers) lists what is in the rows. */
const SUMMARIES = new Set(['card', 'clusteredBarChart', 'clusteredColumnChart', 'lineChart', 'areaChart', 'pieChart', 'donutChart', 'scatterChart']);
const WITHHELD = 'Values are not given: these would be individual rows of your data. Open the report in the app to see them.';

function conditionText(c: Condition): string {
  switch (c.op) {
    case 'in': return `is one of ${c.values.slice(0, 10).map((v) => v ?? '(Blank)').join(', ')}${c.values.length > 10 ? ` and ${c.values.length - 10} more` : ''}`;
    case 'not': return `not (${conditionText(c.of)})`;
    case 'cmp': return `${c.cmp} ${c.value ?? '(Blank)'}`;
    case 'and': case 'or': return `${conditionText(c.left)} ${c.op} ${conditionText(c.right)}`;
    case 'topn': return `is in the ${c.dir} ${c.n} by ${c.by.name}`;
  }
}

/** The filters and slicer selections that narrow a visual, as the saved report has them. */
function appliedFilters(report: Report, page: Page, visual: Visual, view: SavedView): { text: string[]; topN: boolean } {
  const overrides = new Map(view.filters);
  let topN = false;
  const of = (f: FilterDef) => {
    const c = overrides.has(f.name) ? overrides.get(f.name)! : f.condition;
    if (!c) return [];
    topN ||= c.op === 'topn';
    return [`${f.field.name} ${conditionText(c)}`];
  };
  const text = [...report.filters, ...page.filters, ...visual.filters].flatMap(of);
  for (const [name, values] of view.slicers) {
    const slicer = page.visuals.find((v) => v.name === name);
    const field = slicer && Object.values(slicer.roles)[0]?.[0]?.field;
    if (field) text.push(`${field.name} ${conditionText({ op: 'in', values })}`);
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
    const all: InteractionState = { slicers: new Map(), filterOverrides: new Map() };

    const run = async (report: Report, page: Page, visual: Visual, s: InteractionState) => {
      try {
        const spec = buildVisualQuery(report, page, visual, model, s);
        if (spec === null) return { reason: `visual type ${visual.type} has no query` };
        if ('unsupported' in spec) return { reason: spec.reason };
        const result = await evaluator.evaluate(spec.query);
        if ('unsupported' in result) return { reason: result.reason };
        return { spec, result };
      } catch (e) {
        return { reason: e instanceof Error ? e.message : String(e) };
      }
    };

    const rowCount = async (table: string) =>
      Number((await ds.engine.query(`SELECT COUNT(*) AS n FROM ${sqlIdent(table)}`))[0].n);

    /** How many rows with a value went into a column's total, under the visual's filters. */
    const counted = async (page: Page, visual: Visual, table: string, name: string) => {
      const card: Visual = { ...visual, type: 'card', sort: [], roles: { Values: [projectionFor({ kind: 'aggregation', table, name, fn: 'count' })] } };
      const ran = await run(ds.report, page, card, state);
      if ('reason' in ran) return undefined;
      const [item] = ran.spec.roles.Values ?? [];
      return item && Number(ran.result.rows[0]?.[item.key] ?? 0);
    };

    /** Whether the grouping puts, on average, fewer than two rows in a group: over the whole table, whatever is filtered. */
    const groupsAreRows = async (page: Page, visual: Visual, table: string) => {
      const bare = await run({ ...ds.report, filters: [] }, { ...page, filters: [] }, { ...visual, filters: [] }, all);
      if ('reason' in bare) return true;
      return (await rowCount(table)) < 2 * bare.result.rows.length;
    };

    const readVisual = async (page: Page, visual: Visual): Promise<ReadVisual> => {
      const applied = appliedFilters(ds.report, page, visual, view);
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
      if (grouping.length > 0 && (await groupsAreRows(page, visual, (summed[0]?.field ?? grouping[0]).table))) {
        return { ...out, withheld: WITHHELD };
      }
      const ran = await run(ds.report, page, visual, state);
      if ('reason' in ran) return { ...out, unsupported: ran.reason };
      const items = Object.values(ran.spec.roles).flat();
      return {
        ...out,
        ...(grouping.length > 0 ? { groups: ran.result.rows.length } : {}),
        values: ran.result.rows.slice(0, MAX_GROUPS).map((row) => Object.fromEntries(items.map((i) => [i.displayName, row[i.key] ?? null]))),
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
