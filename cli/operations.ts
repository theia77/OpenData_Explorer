import { writeFile } from 'node:fs/promises';
import { aggregationsFor, addField, addVisual, ROLE_SPEC, type BuilderVisualType } from '../src/builder/report';
import { applyTemplate, fits, matchColumns, repeatedRows, TEMPLATES, type TemplateId } from '../src/builder/templates';
import { datasetModel, type ColumnProblem } from '../src/data/dataset';
import { saveOdx } from '../src/data/odx';
import type { Column, DataType, Model } from '../src/model/types';
import type { AggFn, Report } from '../src/report/types';
import type { Folder } from './folder';
import { loadData } from './load';
import { safeMessage } from './safe';

export interface Described {
  table: string;
  rows: number;
  columns: { name: string; type: DataType }[];
  problems: ColumnProblem[];
  templates: { id: TemplateId; matched: Record<string, string>; missing: string[] }[];
}

export type CustomType = Exclude<BuilderVisualType, 'slicer' | 'textbox'>;
export interface CustomVisual { type: CustomType; category?: string; values: { column: string; fn?: AggFn }[] }

export interface BuildRequest {
  file: string;
  sheet?: string;
  out: string;
  overwrite?: boolean;
  template?: TemplateId;
  /** Template role key to column name, for roles no name matches (or to override a match). */
  columns?: Record<string, string>;
  visuals?: CustomVisual[];
}

export interface Built { saved: string; page: string; leftOut: string[]; warnings: string[] }

const matched = (m: Record<string, string | undefined>) =>
  Object.fromEntries(Object.entries(m).filter((e): e is [string, string] => e[1] !== undefined));

export async function describe(folder: Folder, request: { file: string; sheet?: string }): Promise<Described> {
  const { ds, table } = await loadData(await folder.input(request.file), request.sheet);
  try {
    const [t] = datasetModel(ds).tables;
    const [{ n }] = await ds.engine.query(`SELECT COUNT(*) AS n FROM "${table.name.replace(/"/g, '""')}"`);
    return {
      table: table.name,
      rows: Number(n),
      columns: t.columns.map((c) => ({ name: c.name, type: c.dataType })),
      problems: table.problems,
      templates: TEMPLATES.map((template) => {
        const found = matched(matchColumns(template, t.columns));
        return { id: template.id, matched: found, missing: template.roles.filter((r) => r.required && !found[r.key]).map((r) => r.label) };
      }),
    };
  } finally {
    await ds.engine.close();
  }
}

const column = (columns: Column[], name: string) => {
  const c = columns.find((x) => x.name === name);
  if (!c) throw new Error(`There is no column ${name}. Columns: ${columns.map((x) => x.name).join(', ')}.`);
  return c;
};

function templateMapping(id: TemplateId, chosen: Record<string, string>, columns: Column[]) {
  const template = TEMPLATES.find((t) => t.id === id);
  if (!template) throw new Error(`Unknown template ${id}. Templates: ${TEMPLATES.map((t) => t.id).join(', ')}.`);
  for (const [key, name] of Object.entries(chosen)) {
    const role = template.roles.find((r) => r.key === key);
    if (!role) throw new Error(`The ${template.name} template has no ${key}. It takes: ${template.roles.map((r) => r.key).join(', ')}.`);
    if (!fits(role, column(columns, name))) throw new Error(`${role.label} needs a ${role.type} column, and ${name} is not one.`);
  }
  const mapping = { ...matched(matchColumns(template, columns)), ...chosen };
  const missing = template.roles.filter((r) => r.required && !mapping[r.key]);
  if (missing.length > 0) {
    throw new Error(`Choose a column for ${missing.map((r) => `${r.label} (${r.key})`).join(' and ')}. Columns: ${columns.map((c) => c.name).join(', ')}.`);
  }
  return { template, mapping };
}

/** A grid of the asked visuals, two across. */
function customPage(report: Report, model: Model, table: string, visuals: CustomVisual[]): Report {
  const page = report.pages[0].name;
  const columns = model.tables[0].columns;
  if (visuals.length === 0 || visuals.length > 6) throw new Error('Give one to six visuals.');
  const rows = Math.ceil(visuals.length / 2);
  const height = Math.floor((720 - 16 * (rows + 1)) / rows);
  return visuals.reduce((r, v, i) => {
    const specs = ROLE_SPEC[v.type];
    if (!specs || v.type === ('slicer' as string) || v.type === ('textbox' as string)) throw new Error(`Visual type ${v.type} can't be built.`);
    const made = addVisual(r, page, v.type, { x: 16 + (i % 2) * 632, y: 16 + Math.floor(i / 2) * (height + 16), width: 616, height });
    let out = made.report;
    const put = (role: string, name: string, fn?: AggFn) => {
      const c = column(columns, name);
      if (fn && !aggregationsFor(c.dataType).includes(fn)) throw new Error(`${name} can't be summarised with ${fn}.`);
      out = addField(out, made.visual, role, fn ? { table, name, kind: 'aggregation', fn } : { table, name, kind: 'column' }, model);
    };
    const valueRoles = v.type === 'scatterChart' ? ['X', 'Y'] : [v.type === 'card' || v.type === 'tableEx' ? 'Values' : 'Y'];
    const max = v.type === 'scatterChart' ? 2 : specs.find((s) => s.role === valueRoles[0])!.max;
    if (v.values.length === 0) throw new Error(`Give a value for the ${v.type}.`);
    if (max !== undefined && v.values.length > max) throw new Error(`A ${v.type} takes at most ${max} value${max === 1 ? '' : 's'}.`);
    if (v.category !== undefined) {
      if (!specs.some((s) => s.role === 'Category')) throw new Error(`A ${v.type} has no category.`);
      put('Category', v.category);
    }
    v.values.forEach((value, n) => put(valueRoles[Math.min(n, valueRoles.length - 1)], value.column, value.fn));
    return out;
  }, report);
}

export async function build(folder: Folder, request: BuildRequest): Promise<Built> {
  if (Boolean(request.template) === Boolean(request.visuals)) throw new Error('Give either a template or a list of visuals.');
  const input = await folder.input(request.file);
  const output = await folder.output(request.out, request.overwrite ?? false);
  const { ds, table } = await loadData(input, request.sheet);
  try {
    const model = datasetModel(ds);
    const leftOut: string[] = [];
    const warnings = table.problems.map((p) => `${p.column}: ${safeMessage(p.reason)}`);
    if (request.template) {
      const { template, mapping } = templateMapping(request.template, request.columns ?? {}, model.tables[0].columns);
      ds.report = applyTemplate(ds.report, ds.report.pages[0].name, model, table.name, template, mapping);
      leftOut.push(...template.roles.filter((r) => !mapping[r.key]).map((r) => r.label));
      if (await repeatedRows(ds.engine, table.name, template, mapping)) {
        warnings.unshift('This file has more than one row for some items, so totals and averages count them again.');
      }
    } else {
      ds.report = customPage(ds.report, model, table.name, request.visuals!);
    }
    await writeFile(output, await saveOdx(ds, { slicers: [], filters: [] }), { flag: request.overwrite ? 'w' : 'wx' });
    return { saved: output, page: ds.report.pages[0].displayName, leftOut, warnings };
  } finally {
    await ds.engine.close();
  }
}
