// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createNodeEngine } from '../helpers/nodeEngine';
import type { LoadedProject } from '../../src/app/loadProject';
import { createDataset, importCsv } from '../../src/data/dataset';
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
/** Queries still running. Closing the database under one crashes the test process, so the end of a test waits. */
const running = new Set<Promise<unknown>>();
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); });
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  while (running.size) await Promise.allSettled([...running]);
  while (engines.length) await engines.pop()!.close();
});

function Harness({ initial }: { initial: LoadedProject }) {
  const [project, setProject] = useState(initial);
  return <ReportView project={project} grouping="indian" onProjectChange={setProject} />;
}

async function open(csv?: string) {
  const e = await createNodeEngine();
  engines.push(e);
  const query = e.query.bind(e);
  e.query = (sql) => {
    const made = query(sql);
    const done = made.catch(() => {}).finally(() => running.delete(done));
    running.add(done);
    return made;
  };
  const ds = createDataset(e);
  if (csv) await importCsv(ds, 'stock.csv', new TextEncoder().encode(csv));
  render(<Harness initial={datasetProject(ds, 'stock')} />);
}
const visuals = () => document.querySelectorAll('.odx-shell__stage [data-visual]').length;
const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;

test('aTemplateFillsThePageFromMatchedColumnsAndWarnsAboutRepeats', async () => {
  await open('item,stock,warehouse\nTea,5,A\nTea,4,A\nRice,2,B\n');
  fireEvent.click(screen.getByRole('button', { name: 'Inventory' }));
  expect(select('Product').value).toBe('item');
  expect(select('Stock on hand').value).toBe('stock');
  expect(select('Unit cost').value).toBe('');
  await screen.findByText(/more than one row/);
  fireEvent.click(screen.getByRole('button', { name: 'Create dashboard' }));
  await waitFor(() => expect(visuals()).toBeGreaterThan(3));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('createWaitsForTheRequiredColumns', async () => {
  await open('thing,height\nTea,5\n');
  fireEvent.click(screen.getByRole('button', { name: 'Inventory' }));
  const create = screen.getByRole('button', { name: 'Create dashboard' }) as HTMLButtonElement;
  expect(create.disabled).toBe(true);
  fireEvent.change(select('Product'), { target: { value: 'thing' } });
  fireEvent.change(select('Stock on hand'), { target: { value: 'height' } });
  expect(create.disabled).toBe(false);
});

test('withoutDataItListsWhatTheFileNeedsAndOffersABlankOne', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'HR' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('Department')).toBeTruthy();
  const link = dialog.getByRole('link', { name: 'Download a blank CSV' });
  expect(link.getAttribute('download')).toBe('hr-template.csv');
  expect(decodeURIComponent(link.getAttribute('href')!)).toContain('Employee,Department,Salary');
  expect(dialog.getByRole('button', { name: 'Add data' })).toBeTruthy();
});

test('creatingADashboardFromTheDataViewOpensTheReport', async () => {
  await open('item,stock\nTea,5\nCoffee,3\n');
  fireEvent.click(screen.getByRole('button', { name: 'Inventory' }));
  // Adding a file moves to the Data view while the dialog is open; creating the dashboard must come back.
  fireEvent.click(screen.getByRole('button', { name: 'Data' }));
  expect(document.querySelector('.odx-shell__stage [data-visual]')).toBeNull();
  fireEvent.change(select('Product'), { target: { value: 'item' } });
  fireEvent.change(select('Stock on hand'), { target: { value: 'stock' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create dashboard' }));
  await waitFor(() => expect(visuals()).toBeGreaterThan(1));
  expect(screen.getByRole('button', { name: 'Report' }).getAttribute('aria-current')).toBe('page');
});
