import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createCliEngine } from '../../cli/engine';
import { openFolder, type Folder } from '../../cli/folder';
import { build } from '../../cli/operations';
import { read } from '../../cli/read';
import { addField, addFilter, addVisual } from '../../src/builder/report';
import { datasetModel } from '../../src/data/dataset';
import { openOdx, saveOdx, type SavedView } from '../../src/data/odx';

let root: string;
let folder: Folder;

const PRODUCTS = Array.from({ length: 180 }, (_, i) => `P${String(i % 60).padStart(2, '0')},${i % 2 ? 'North' : 'South'},${i + 1},${1000 + i}`);
const TOTAL = (180 * 181) / 2;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'odx-read-'));
  folder = openFolder(root);
  await writeFile(join(root, 'many.csv'), `product,region,revenue,quantity\n${PRODUCTS.join('\n')}\n`);
  await writeFile(join(root, 'hr.csv'), 'employee,department,salary\nAsha,Ops,91000\nRavi,Ops,72000\nMeena,IT,83000\nJohn,IT,64000\n');
  await build(folder, { file: 'many.csv', template: 'sales', out: 'many.odx' });
  await build(folder, { file: 'hr.csv', template: 'hr', out: 'hr.odx' });
});
afterAll(() => rm(root, { recursive: true, force: true }));

const visuals = async (file: string) => (await read(folder, { file })).pages[0].visuals;

/** Opens a built report, changes it, and saves it under a new name. */
async function edit(from: string, to: string, change: (ds: Awaited<ReturnType<typeof openOdx>>['ds']) => SavedView) {
  const { ds } = await openOdx(await readFile(join(root, from)), createCliEngine);
  const view = change(ds);
  await writeFile(join(root, to), await saveOdx(ds, view));
  await ds.engine.close();
}

test('numbersMatchADirectSum', async () => {
  const card = (await visuals('many.odx')).find((v) => v.type === 'card' && v.calculation[0].column === 'revenue')!;
  expect(Object.values(card.values![0])).toEqual([TOTAL]);
  expect(card.calculation[0]).toMatchObject({ column: 'revenue', fn: 'sum', rowsWithValue: 180 });
});

test('groupedValuesAreCappedAt50', async () => {
  const bar = (await visuals('many.odx')).find((v) => v.type === 'clusteredBarChart')!;
  expect(bar.values).toHaveLength(50);
  expect(bar.groups).toBe(60);
  expect(bar.groupedBy).toEqual(['product']);
});

test('tablesNeverReturnRows', async () => {
  const table = (await visuals('many.odx')).find((v) => v.type === 'tableEx')!;
  expect(table.values).toBeUndefined();
  expect(table.withheld).toContain('individual rows');
});

test('singleRowGroupsAreWithheld', async () => {
  const out = JSON.stringify(await read(folder, { file: 'hr.odx' }));
  expect(out).not.toContain('Asha');
  expect(out).not.toContain('91000');
  // Two rows per department: the grouped averages are given.
  expect(out).toContain('81500');
});

test('savedFiltersApply', async () => {
  await edit('many.odx', 'north.odx', (ds) => {
    const made = addFilter(ds.report, 'report', { kind: 'column', table: 'many', name: 'region' }, datasetModel(ds));
    ds.report = made.report;
    return { slicers: [], filters: [[made.name, { op: 'in', values: ['North'] }]] };
  });
  const card = (await visuals('north.odx')).find((v) => v.type === 'card' && v.calculation[0].column === 'revenue')!;
  expect(Object.values(card.values![0])).toEqual([PRODUCTS.map((l) => l.split(',')).filter((c) => c[1] === 'North').reduce((n, c) => n + Number(c[2]), 0)]);
  expect(card.calculation[0].rowsWithValue).toBe(90);
  expect(card.filters).toEqual(['region is one of North']);
});

test('uncomputableVisualSaysWhy', async () => {
  await edit('many.odx', 'bad.odx', (ds) => {
    ds.measures = [{ table: 'many', name: 'Odd', expression: 'PATHITEM("a", 1)' }];
    const model = datasetModel(ds);
    const made = addVisual(ds.report, ds.report.pages[0].name, 'card');
    ds.report = addField(made.report, made.visual, 'Values', { kind: 'measure', table: 'many', name: 'Odd' }, model);
    return { slicers: [], filters: [] };
  });
  const odd = (await visuals('bad.odx')).find((v) => v.calculation[0]?.column === 'Odd')!;
  expect(odd.unsupported).toBeTruthy();
  expect(odd.values).toBeUndefined();
  expect(odd.calculation[0].expression).toBe('PATHITEM("a", 1)');
});
