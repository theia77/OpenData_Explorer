// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createNodeEngine } from '../helpers/nodeEngine';
import type { LoadedProject } from '../../src/app/loadProject';
import { createDataset, importCsv, type Dataset } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import { relateColumns } from '../../src/data/relationships';
import { addMeasure } from '../../src/data/measures';
import { layoutTables, relationshipLine } from '../../src/ui/model/layout';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

import { ReportView } from '../../src/ui/ReportView';
import { ModelView } from '../../src/ui/model/ModelView';

const engines: { close(): Promise<void> }[] = [];
const enc = (s: string) => new TextEncoder().encode(s);

beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); });
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  while (engines.length) await engines.pop()!.close();
});

function Harness({ initial }: { initial: LoadedProject }) {
  const [project, setProject] = useState(initial);
  return <ReportView project={project} grouping="international" onProjectChange={setProject} />;
}

async function open(prepare?: (ds: Dataset) => Promise<void>): Promise<Dataset> {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'sales.csv', enc('region,product,amount\nNorth,Tea,100\nSouth,Tea,200\nNorth,Coffee,300\n'));
  await importCsv(ds, 'regions.csv', enc('region,manager\nNorth,Ann\nSouth,Bob\nEast,Cy\n'));
  await prepare?.(ds);
  render(<Harness initial={datasetProject(ds, 'sales')} />);
  await screen.findByRole('region', { name: 'Get started' });
  fireEvent.click(screen.getByRole('button', { name: 'Model' }));
  await screen.findByRole('region', { name: 'Table sales' });
  return ds;
}
const column = (table: string, col: string) =>
  within(screen.getByRole('region', { name: `Table ${table}` })).getByRole('button', { name: new RegExp(`^${table}\\[${col}\\]`) });
const pane = () => within(screen.getByRole('complementary', { name: 'Relationships' }));
const lines = () => Array.from(document.querySelectorAll('[data-relationship]'));

test('theModelViewShowsTablesAndCreatesARelationshipInTheDialog', async () => {
  const ds = await open();
  expect(screen.getByRole('button', { name: 'Model' }).getAttribute('aria-current')).toBe('page');
  expect(column('sales', 'amount').getAttribute('aria-label')).toBe('sales[amount], Whole number: new relationship from this column');
  expect(pane().getByText('No relationships yet.')).toBeTruthy();
  expect(screen.getByText('2 tables, 0 relationships')).toBeTruthy();

  // A refusal first: the one side must be unique.
  fireEvent.click(screen.getByRole('button', { name: 'New relationship' }));
  const d = within(screen.getByRole('dialog', { name: 'New relationship' }));
  fireEvent.change(d.getByLabelText('Many side table'), { target: { value: 'regions' } });
  fireEvent.change(d.getByLabelText('One side table'), { target: { value: 'sales' } });
  expect((d.getByLabelText('One side column') as HTMLSelectElement).value).toBe('region');
  fireEvent.click(d.getByRole('button', { name: 'Create' }));
  expect((await d.findByRole('alert')).textContent).toMatch(/^sales\[region\] can't be the "one" side: its values are not unique/);

  // Then the right way round; the one side's column is guessed from the name.
  fireEvent.change(d.getByLabelText('Many side table'), { target: { value: 'sales' } });
  fireEvent.change(d.getByLabelText('One side table'), { target: { value: 'regions' } });
  fireEvent.change(d.getByLabelText('One side column'), { target: { value: 'region' } });
  fireEvent.click(d.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('status').textContent).toMatch(/Relationship sales\[region\] to regions\[region\] created/);
  expect(ds.relationships).toHaveLength(1);
  expect(lines()).toHaveLength(1);
  expect(pane().getByRole('button', { name: /sales\[region\] many regions\[region\] one/ }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('2 tables, 1 relationship')).toBeTruthy();
  expect(column('sales', 'region').getAttribute('aria-label')).toBe('sales[region], Text, related: new relationship from this column');

  // Delete it from the pane.
  fireEvent.click(pane().getByRole('button', { name: 'Delete relationship sales[region] to regions[region]' }));
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'Delete this relationship?' })).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(ds.relationships).toEqual([]));
  expect(lines()).toHaveLength(0);
  expect(pane().getByText('No relationships yet.')).toBeTruthy();
});

test('pressingAColumnOpensTheDialogFromItAndDraggingRelatesColumns', async () => {
  const ds = await open();
  fireEvent.click(column('sales', 'region'));
  const d = within(screen.getByRole('dialog', { name: 'New relationship' }));
  expect((d.getByLabelText('Many side table') as HTMLSelectElement).value).toBe('sales');
  expect((d.getByLabelText('Many side column') as HTMLSelectElement).value).toBe('region');
  expect((d.getByLabelText('One side table') as HTMLSelectElement).value).toBe('regions');
  expect((d.getByLabelText('One side column') as HTMLSelectElement).value).toBe('region');
  fireEvent.click(d.getByRole('button', { name: 'Cancel' }));

  // Drag regions[region] onto sales[region]: sales[region] repeats, so regions is the one side.
  const data = new Map<string, string>();
  const dataTransfer = {
    setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '',
    get types() { return [...data.keys()]; }, effectAllowed: '', dropEffect: '',
  };
  fireEvent.dragStart(column('regions', 'region'), { dataTransfer });
  fireEvent.dragOver(column('sales', 'region'), { dataTransfer });
  fireEvent.drop(column('sales', 'region'), { dataTransfer });
  await waitFor(() => expect(ds.relationships).toHaveLength(1));
  expect(ds.relationships[0]).toMatchObject({ fromTable: 'sales', fromColumn: 'region', toTable: 'regions', toColumn: 'region' });
  await waitFor(() => expect(lines()).toHaveLength(1));

  // A refused drop says why.
  fireEvent.dragStart(column('sales', 'product'), { dataTransfer });
  fireEvent.drop(column('regions', 'manager'), { dataTransfer });
  expect((await screen.findByRole('alert')).textContent).toMatch(/sales and regions are already connected by sales\[region\] to regions\[region\]/);
});

test('renamingARelatedColumnInTheDataViewSaysTheRelationshipWasRemoved', async () => {
  const ds = await open();
  fireEvent.click(column('sales', 'region'));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(ds.relationships).toHaveLength(1));
  fireEvent.click(screen.getByRole('button', { name: 'Data' }));
  await screen.findByRole('region', { name: 'sales data' });
  fireEvent.click(screen.getByRole('button', { name: 'Column options for region' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
  const input = within(screen.getByRole('dialog')).getByLabelText('New name');
  fireEvent.change(input, { target: { value: 'area' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect((await screen.findByText(/^The relationship sales\[region\] to regions\[region\] was removed/)).textContent)
    .toBe('The relationship sales[region] to regions[region] was removed because sales[region] was renamed to area.');
  expect(ds.relationships).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Model' }));
  expect(await screen.findByText('2 tables, 0 relationships')).toBeTruthy();
});

test('layoutLinesLeaveEachBoxOnTheSideFacingTheOther', () => {
  const model = {
    culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic', unsupported: [], docs: [],
    tables: ['a', 'b', 'c', 'd', 'e'].map((name) => ({
      name, measures: [], partitions: [],
      columns: ['k', 'x'].map((c) => ({ table: name, name: c, dataType: 'string' as const, summarizeBy: 'none', isHidden: false })),
    })),
    relationships: [],
  };
  const { boxes, width, height } = layoutTables(model);
  // Five tables: three a row.
  expect([...boxes.values()].map((b) => [b.x, b.y])).toEqual([[24, 24], [364, 24], [704, 24], [24, 178], [364, 178]]);
  expect([width, height]).toEqual([964, 308]);
  const rel = (from: string, to: string) => ({ name: 'r', fromTable: from, fromColumn: 'x', toTable: to, toColumn: 'k', crossFilter: 'single' as const, isActive: true });
  const right = relationshipLine(model, boxes, rel('a', 'b'))!;
  expect([right.many, right.one, right.manyDir, right.oneDir]).toEqual([{ x: 260, y: 109 }, { x: 364, y: 79 }, 1, -1]);
  const left = relationshipLine(model, boxes, rel('b', 'a'))!;
  expect([left.many.x, left.one.x, left.manyDir, left.oneDir]).toEqual([364, 260, -1, 1]);
  const stacked = relationshipLine(model, boxes, rel('d', 'a'))!;
  expect([stacked.many.x, stacked.one.x, stacked.manyDir, stacked.oneDir]).toEqual([260, 260, 1, 1]);
  expect(relationshipLine(model, boxes, rel('a', 'nope'))).toBeUndefined();
});

test('theModelingRibbonOpensNewRelationshipInTheModelView', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Report' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Modeling' }));
  fireEvent.click(screen.getByRole('button', { name: 'New relationship' }));
  expect(await screen.findByRole('dialog', { name: 'New relationship' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Model' }).getAttribute('aria-current')).toBe('page');
});

test('aPbipModelIsShownReadOnly', () => {
  const t = (name: string, cols: string[]) => ({
    name, measures: [], partitions: [],
    columns: cols.map((c) => ({ table: name, name: c, dataType: 'int64' as const, summarizeBy: 'none', isHidden: c === 'secret' })),
  });
  const project = {
    project: { name: 'p', pbipPath: 'p.pbip', reportDir: '', modelDir: '' },
    model: {
      culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic', docs: [],
      tables: [t('fact', ['k', 'v']), t('dim', ['k', 'secret'])],
      relationships: [{ name: 'r1', fromTable: 'fact', fromColumn: 'k', toTable: 'dim', toColumn: 'k', crossFilter: 'both' as const, isActive: false }],
      unsupported: [],
    },
  } as unknown as LoadedProject;
  render(<ModelView project={project} />);
  expect(screen.getByText('This model comes from the project and is read-only.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'New relationship' })).toBeNull();
  expect(within(screen.getByRole('region', { name: 'Table dim' })).queryAllByRole('button')).toHaveLength(0);
  expect(pane().getByText('inactive, filters both ways')).toBeTruthy();
  expect(pane().queryByRole('button', { name: /^Delete/ })).toBeNull();
  expect(document.querySelector('.odx-model__line--inactive')).not.toBeNull();
});

test('deletingARelationshipAsksFirstAndNamesTheMeasuresThatMayChange', async () => {
  const ds = await open(async (ds) => {
    expect((await relateColumns(ds, { table: 'sales', column: 'region' }, { table: 'regions', column: 'region' })).ok).toBe(true);
    expect((await addMeasure(ds, { table: 'sales', name: 'Ann sales', expression: 'CALCULATE(SUM(sales[amount]), regions[manager] = "Ann")' })).ok).toBe(true);
    expect((await addMeasure(ds, { table: 'sales', name: 'Total', expression: 'SUM(sales[amount])' })).ok).toBe(true);
    expect((await addMeasure(ds, { table: 'regions', name: 'Via', expression: 'CALCULATE([Total], regions[manager] = "Bob")' })).ok).toBe(true);
    expect((await addMeasure(ds, { table: 'regions', name: 'Managers', expression: 'COUNTROWS(regions)' })).ok).toBe(true);
  });
  const del = await pane().findByRole('button', { name: 'Delete relationship sales[region] to regions[region]' });

  fireEvent.click(del);
  const dialog = await screen.findByRole('dialog', { name: 'Delete this relationship?' });
  expect(dialog.textContent).toMatch(/visuals/i);
  expect(dialog.textContent).toMatch(/measures/i);
  expect(dialog.textContent).toMatch(/Ann sales, Via/); // they use both tables; Total and Managers use one
  expect(dialog.textContent).not.toMatch(/Total|Managers/);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(ds.relationships).toHaveLength(1);

  fireEvent.click(del);
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'Delete this relationship?' })).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(ds.relationships).toEqual([]));
  expect(pane().getByText('No relationships yet.')).toBeTruthy();
});
