// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createNodeEngine } from '../helpers/nodeEngine';
import type { LoadedProject } from '../../src/app/loadProject';
import { createDataset, importCsv, type Dataset } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

import { ReportView } from '../../src/ui/ReportView';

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

/** The node engine, closed only once no query is running (closing DuckDB mid-query crashes the worker). */
async function trackedEngine() {
  const e = await createNodeEngine();
  const pending = new Set<Promise<unknown>>();
  const track = <T,>(p: Promise<T>): Promise<T> => {
    pending.add(p);
    p.then(() => pending.delete(p), () => pending.delete(p));
    return p;
  };
  return {
    ...e,
    query: (sql: string) => track(e.query(sql)),
    exec: (sql: string) => track(e.exec(sql)),
    async close() {
      while (pending.size) await Promise.allSettled([...pending]);
      await e.close();
    },
  };
}

async function open(): Promise<Dataset> {
  const e = await trackedEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'sales.csv', enc('region,product,amount\nNorth,Tea,100\nSouth,Tea,200\nNorth,Coffee,300\n'));
  await importCsv(ds, 'regions.csv', enc('region,manager\nNorth,Ann\nSouth,Bob\nEast,Cy\n'));
  render(<Harness initial={datasetProject(ds, 'sales')} />);
  await screen.findByRole('region', { name: 'Get started' });
  return ds;
}

const editor = () => screen.getByRole('textbox', { name: 'SQL query' }) as HTMLTextAreaElement;
const results = () => screen.getByRole('region', { name: 'Query results' });
const typeSql = (sql: string) => fireEvent.change(editor(), { target: { value: sql } });
async function openSql() {
  fireEvent.click(screen.getByRole('button', { name: 'SQL' }));
  await screen.findByRole('textbox', { name: 'SQL query' });
}
const headers = () => within(results()).getAllByRole('columnheader').map((h) => h.querySelector('.odx-sql__colname')?.textContent ?? h.textContent);
const bodyRows = () => within(results()).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));

test('theSqlViewRunsAQueryAndShowsItsResult', async () => {
  await open();
  await openSql();
  expect(screen.getByRole('button', { name: 'SQL' }).getAttribute('aria-current')).toBe('page');
  expect(editor().value).toMatch(/FROM sales/);
  typeSql('SELECT region, SUM(amount) AS total\nFROM sales\nGROUP BY region\nORDER BY region');
  expect(screen.getByTestId('sql-gutter').textContent).toBe('1234');
  fireEvent.click(screen.getByRole('button', { name: 'Run' }));
  await waitFor(() => expect(headers()).toEqual(['#', 'region', 'total']));
  expect(bodyRows()).toEqual([['North', '400'], ['South', '200']]);
  expect(screen.getByText('2 rows')).toBeTruthy();
});

test('ctrlEnterRunsAndErrorsAndRefusalsAreShown', async () => {
  const ds = await open();
  await openSql();
  typeSql('SELECT * FROM nope');
  fireEvent.keyDown(editor(), { key: 'Enter', ctrlKey: true });
  expect((await screen.findByRole('alert')).textContent).toMatch(/Catalog Error: Table with name nope does not exist!/);
  typeSql('DROP TABLE sales');
  fireEvent.keyDown(editor(), { key: 'Enter', ctrlKey: true });
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Only a single SELECT query runs here/));
  typeSql("SELECT * FROM read_csv('https://example.com/a.csv')");
  fireEvent.keyDown(editor(), { key: 'Enter', ctrlKey: true });
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/web address/));
  expect(ds.tables.map((t) => t.name)).toEqual(['sales', 'regions']);
});

test('showsOnlyTheFirst1000RowsAndSaysSo', async () => {
  await open();
  await openSql();
  typeSql('SELECT range AS i FROM range(1500)');
  fireEvent.click(screen.getByRole('button', { name: 'Run' }));
  await screen.findByText('Showing the first 1,000 rows');
  expect(within(results()).getAllByRole('row')).toHaveLength(1001);
});

test('tableAndColumnNamesAreInsertedAtTheCursor', async () => {
  await open();
  await openSql();
  typeSql('SELECT  FROM ');
  editor().setSelectionRange(7, 7);
  const list = within(screen.getByRole('navigation', { name: 'Tables and columns' }));
  fireEvent.click(list.getByRole('button', { name: 'Show columns of sales' }));
  fireEvent.click(list.getByRole('button', { name: 'Insert column amount' }));
  expect(editor().value).toBe('SELECT amount FROM ');
  editor().setSelectionRange(19, 19);
  fireEvent.click(list.getByRole('button', { name: 'Insert table regions' }));
  expect(editor().value).toBe('SELECT amount FROM regions');
});

test('aResultIsSavedAsANewTable', async () => {
  const ds = await open();
  await openSql();
  typeSql('SELECT range AS i FROM range(1200)');
  fireEvent.click(screen.getByRole('button', { name: 'Run' }));
  await screen.findByText('Showing the first 1,000 rows');
  fireEvent.click(screen.getByRole('button', { name: 'Save as table' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Save result as table' }));
  fireEvent.change(dialog.getByRole('textbox', { name: 'Table name' }), { target: { value: 'sales' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  expect((await dialog.findByRole('alert')).textContent).toMatch(/already exists/);
  fireEvent.change(dialog.getByRole('textbox', { name: 'Table name' }), { target: { value: 'Numbers' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(ds.tables.map((t) => t.name)).toEqual(['sales', 'regions', 'Numbers']);
  expect(Number((await ds.engine.query('SELECT COUNT(*) AS n FROM "Numbers"'))[0].n)).toBe(1200);
  expect(screen.getByRole('status').textContent).toMatch(/Numbers/);
  expect(within(screen.getByRole('navigation', { name: 'Tables and columns' })).getByRole('button', { name: 'Insert table Numbers' })).toBeTruthy();
  // The query and its result are still there after a trip to another view.
  fireEvent.click(screen.getByRole('button', { name: 'Report' }));
  await openSql();
  expect(editor().value).toBe('SELECT range AS i FROM range(1200)');
  expect(screen.getByText('Showing the first 1,000 rows')).toBeTruthy();
});

test('mergeQueriesMakesANewTableFromTheRibbon', async () => {
  const ds = await open();
  fireEvent.click(screen.getByRole('button', { name: 'Merge queries' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Merge queries' }));
  expect((dialog.getByRole('combobox', { name: 'First table' }) as HTMLSelectElement).value).toBe('sales');
  fireEvent.change(dialog.getByRole('combobox', { name: 'Second table' }), { target: { value: 'regions' } });
  expect((dialog.getByRole('combobox', { name: 'Key column 1 in sales' }) as HTMLSelectElement).value).toBe('region');
  expect((dialog.getByRole('combobox', { name: 'Key column 1 in regions' }) as HTMLSelectElement).value).toBe('region');
  await waitFor(() => expect(dialog.getByText(/3 rows\. 3 of 3 rows in sales have a match\./)).toBeTruthy());
  fireEvent.change(dialog.getByRole('combobox', { name: 'Join kind' }), { target: { value: 'rightAnti' } });
  await waitFor(() => expect(dialog.getByText(/^1 row\./)).toBeTruthy());
  fireEvent.change(dialog.getByRole('combobox', { name: 'Join kind' }), { target: { value: 'leftOuter' } });
  fireEvent.change(dialog.getByRole('textbox', { name: 'New table name' }), { target: { value: 'Sales with managers' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Merge' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(ds.tables.map((t) => t.name)).toContain('Sales with managers');
  expect(await ds.engine.query('SELECT region, manager, "regions.region" AS r FROM "Sales with managers" ORDER BY rowid')).toEqual([
    { region: 'North', manager: 'Ann', r: 'North' }, { region: 'South', manager: 'Bob', r: 'South' }, { region: 'North', manager: 'Ann', r: 'North' },
  ]);
  // It opens in the Data view.
  expect(screen.getByRole('button', { name: 'Data' }).getAttribute('aria-current')).toBe('page');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Sales with managers' }).getAttribute('aria-current')).toBe('true'));
});

test('mergeShowsWhyItCantRun', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Merge queries' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Merge queries' }));
  fireEvent.change(dialog.getByRole('combobox', { name: 'Second table' }), { target: { value: 'regions' } });
  fireEvent.change(dialog.getByRole('combobox', { name: 'Key column 1 in sales' }), { target: { value: 'amount' } });
  await waitFor(() => expect(dialog.getByText(/sales\[amount\] is Whole number but regions\[region\] is Text/)).toBeTruthy());
  fireEvent.click(dialog.getByRole('button', { name: 'Merge' }));
  expect((await dialog.findByRole('alert')).textContent).toMatch(/matching types/);
  fireEvent.click(dialog.getByRole('button', { name: 'Add key column' }));
  expect(dialog.getByRole('combobox', { name: 'Key column 2 in regions' })).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'Remove key column 2' }));
  expect(dialog.queryByRole('combobox', { name: 'Key column 2 in regions' })).toBeNull();
});

test('appendQueriesStacksTheChosenTables', async () => {
  const ds = await open();
  fireEvent.click(screen.getByRole('button', { name: 'Append queries' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Append queries' }));
  expect((dialog.getByRole('checkbox', { name: 'sales' }) as HTMLInputElement).checked).toBe(true);
  expect((dialog.getByRole('checkbox', { name: 'regions' }) as HTMLInputElement).checked).toBe(true);
  await waitFor(() => expect(dialog.getByText(/4 columns: region, product, amount, manager/)).toBeTruthy());
  fireEvent.click(dialog.getByRole('button', { name: 'Append' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const t = ds.tables[ds.tables.length - 1];
  expect(t.name).toBe('Append1');
  expect(Number((await ds.engine.query('SELECT COUNT(*) AS n FROM "Append1"'))[0].n)).toBe(6);
  await act(async () => {});
  expect(screen.getByRole('button', { name: 'Data' }).getAttribute('aria-current')).toBe('page');
});

test('appendNeedsTwoTables', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Append queries' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Append queries' }));
  fireEvent.click(dialog.getByRole('checkbox', { name: 'regions' }));
  await waitFor(() => expect(dialog.getByText(/two or more tables/)).toBeTruthy());
  expect((dialog.getByRole('button', { name: 'Append' }) as HTMLButtonElement).disabled).toBe(true);
});

test('theStarterQueryMovesToTheFirstTableWhenDataArrivesLater', async () => {
  const e = await trackedEngine();
  engines.push(e);
  const ds = createDataset(e);
  let setProject!: (p: LoadedProject) => void;
  function Outer() {
    const [project, set] = useState(datasetProject(ds, 'blank'));
    setProject = set;
    return <ReportView project={project} grouping="international" onProjectChange={set} />;
  }
  render(<Outer />);
  await openSql();
  expect(editor().value).toBe('SELECT 42 AS answer');
  await importCsv(ds, 'sales.csv', enc('region,amount\nNorth,100\n'));
  act(() => setProject(datasetProject(ds, 'blank')));
  await waitFor(() => expect(editor().value).toMatch(/FROM sales\nLIMIT 100/));
  // Something typed is never replaced.
  typeSql('SELECT 1');
  act(() => setProject(datasetProject(ds, 'blank')));
  expect(editor().value).toBe('SELECT 1');
});
