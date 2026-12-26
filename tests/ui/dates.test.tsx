// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createNodeEngine } from '../helpers/nodeEngine';
import type { LoadedProject } from '../../src/app/loadProject';
import { createDataset, importCsv, type Dataset } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';

const chart = vi.hoisted(() => ({ click: undefined as ((e: unknown) => void) | undefined }));
vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(() => { chart.click = undefined; }), on: vi.fn((name: string, fn: (e: unknown) => void) => { if (name === 'click') chart.click = fn; }) })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));
const exportMock = vi.hoisted(() => ({ png: vi.fn<() => Promise<void>>(async () => {}) }));
vi.mock('../../src/export/export', async (orig) => ({
  ...(await orig<typeof import('../../src/export/export')>()),
  exportNodePng: () => exportMock.png(),
}));

import { ReportView } from '../../src/ui/ReportView';

const engines: { close(): Promise<void> }[] = [];
const enc = (s: string) => new TextEncoder().encode(s);

// jsdom has no PointerEvent: without one, fireEvent.pointer* events carry no coordinates.
class FakePointerEvent extends MouseEvent {
  pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
  }
}
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  (window as unknown as { PointerEvent: unknown }).PointerEvent = FakePointerEvent;
});
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  delete (window as unknown as { PointerEvent?: unknown }).PointerEvent;
  while (engines.length) await engines.pop()!.close();
});

function Harness({ initial }: { initial: LoadedProject }) {
  const [project, setProject] = useState(initial);
  return <ReportView project={project} grouping="international" onProjectChange={setProject} />;
}

const CSV = 'day,amount\n2024-01-05,1\n2024-08-20,2\n2025-02-02,4\n2025-02-20,8\n2025-11-09,16\n';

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
  await importCsv(ds, 'sales.csv', enc(CSV));
  render(<Harness initial={datasetProject(ds, 'sales')} />);
  await screen.findByRole('region', { name: 'Get started' });
  return ds;
}

const pane = (name: string) => within(screen.getByRole('complementary', { name }));
const viz = () => pane('Visualizations');
const data = () => pane('Data');
const wellChips = (label: string) => Array.from(viz().getByRole('group', { name: label }).querySelectorAll('.odx-chip__name')).map((n) => n.textContent);
const visualsOf = (ds: Dataset) => ds.report.pages[0].visuals;
const fieldBox = (name: string) => data().getByRole('checkbox', { name });


const command = (name: string) => {
  fireEvent.click(screen.getByRole('tab', { name: 'Modeling' }));
  fireEvent.click(within(screen.getByRole('tabpanel', { name: 'Modeling' })).getByRole('button', { name }));
};
const text = () => document.querySelector('.canvas')!.textContent ?? '';

test('timeComparisonOffersTheDateTableAndMakesMeasures', async () => {
  const ds = await open();
  command('Time comparison');
  fireEvent.click(screen.getByRole('button', { name: 'Make a date table' }));
  expect(screen.getByLabelText<HTMLSelectElement>('Date of sales').value).toBe('day');
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(ds.relationships).toHaveLength(1));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  command('Time comparison');
  expect(screen.getByLabelText<HTMLSelectElement>('Value').selectedOptions[0].textContent).toBe('Sum of amount (sales)');
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(ds.measures.map((m) => m.name)).toEqual(['amount year to date', 'amount last year', 'amount % change from last year']));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(viz().getByRole('button', { name: 'Table' }));
  await waitFor(() => expect(visualsOf(ds)).toHaveLength(1));
  fireEvent.click(fieldBox('amount last year'));
  await waitFor(() => expect(text()).toContain('amount last year'));
  expect(text()).not.toContain('Not supported');
});

test('aChartDrillsByItsButtonsAndByAClick', async () => {
  const ds = await open();
  command('Date table');
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(viz().getByRole('button', { name: 'Column chart' }));
  await waitFor(() => expect(visualsOf(ds)).toHaveLength(1));
  fireEvent.click(fieldBox('Year'));
  await waitFor(() => expect(wellChips('X axis')).toEqual(['Year']));
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(wellChips('Y axis')).toEqual(['Sum of amount']));
  expect(screen.queryByRole('group', { name: 'Drill' })).toBeNull();
  fireEvent.click(data().getByRole('button', { name: 'More options for Quarter' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add to X axis' }));
  await waitFor(() => expect(wellChips('X axis')).toEqual(['Year', 'Quarter']));

  const drill = () => within(screen.getByRole('group', { name: 'Drill' }));
  expect(text()).toContain('Sum of amount by Year');
  expect(drill().getByRole<HTMLButtonElement>('button', { name: 'Drill up' }).disabled).toBe(true);
  fireEvent.click(drill().getByRole('button', { name: 'Show all by Quarter' }));
  await waitFor(() => expect(text()).toContain('Sum of amount by Quarter'));
  expect(document.querySelector('.odx-drillpath')).toBeNull(); // nothing picked: all years are in
  fireEvent.click(drill().getByRole('button', { name: 'Drill up to Year' }));
  await waitFor(() => expect(text()).toContain('Sum of amount by Year'));

  // By a click on the second column: 2025, in time order.
  fireEvent.click(drill().getByRole('button', { name: 'Drill down by clicking' }));
  // A chart that is loading is gone from the page: wait for the one that takes its place.
  await waitFor(() => expect(chart.click).toBeDefined());
  await act(async () => { chart.click!({ dataIndex: 1, seriesIndex: 0, event: { event: {} } }); });
  await waitFor(() => expect(document.querySelector('.odx-drillpath')?.textContent).toBe('2025'));
  expect(text()).toContain('Sum of amount by Quarter');
  // Another field on the axis: where it stood no longer means anything.
  fireEvent.click(viz().getByRole('button', { name: 'Remove Year' }));
  await waitFor(() => expect(document.querySelector('.odx-drillpath')).toBeNull());
});
