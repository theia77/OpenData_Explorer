// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

const CSV = 'day,amount\n2025-01-03,100\n2025-01-20,200\n2025-02-02,300\n2026-05-09,50\n';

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
const well = (label: string) => within(viz().getByRole('group', { name: label }));
const wellChips = (label: string) => Array.from(viz().getByRole('group', { name: label }).querySelectorAll('.odx-chip__name')).map((n) => n.textContent);
const visualsOf = (ds: Dataset) => ds.report.pages[0].visuals;
const fieldBox = (name: string) => data().getByRole('checkbox', { name });



const canvasText = () => document.querySelector('.canvas')!.textContent ?? '';

test('aDateInAWellCanBeShownByMonthOrYearAndBack', async () => {
  const ds = await open();
  fireEvent.click(viz().getByRole('button', { name: 'Table' }));
  await waitFor(() => expect(visualsOf(ds)).toHaveLength(1));
  fireEvent.click(fieldBox('day'));
  await waitFor(() => expect(wellChips('Columns')).toEqual(['day']));
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(wellChips('Columns')).toEqual(['day', 'Sum of amount']));

  fireEvent.click(well('Columns').getByRole('button', { name: 'Options for day' }));
  expect(screen.getByRole('menuitemradio', { name: 'Date' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Month' }));
  await waitFor(() => expect(wellChips('Columns')).toEqual(['day (Month)', 'Sum of amount']));
  // One row per month, labelled as Power BI does, with the month's total.
  await waitFor(() => expect(canvasText()).toContain('Jan 2025'));
  expect(canvasText()).toContain('Feb 2025');
  expect(canvasText()).toContain('May 2026');
  expect(canvasText()).toContain('300');
  expect(data().getByRole('checkbox', { name: 'day (Month)' })).toBeTruthy();

  // On a line chart's axis: on to years, then back to the dates; no second month column is made.
  fireEvent.click(viz().getByRole('button', { name: 'Line chart' }));
  await waitFor(() => expect(wellChips('X axis')).toEqual(['day (Month)']));
  fireEvent.click(well('X axis').getByRole('button', { name: 'Options for day (Month)' }));
  expect(screen.getByRole('menuitemradio', { name: 'Month' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Year' }));
  await waitFor(() => expect(wellChips('X axis')).toEqual(['day (Year)']));
  fireEvent.click(well('X axis').getByRole('button', { name: 'Options for day (Year)' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Date' }));
  await waitFor(() => expect(wellChips('X axis')).toEqual(['day']));
  expect(ds.tables[0].columns.map((c) => c.name)).toEqual(['day', 'amount', 'day (Month)', 'day (Year)']);
});

test('numbersAndTextHaveNoShowByChoice', async () => {
  await open();
  fireEvent.click(viz().getByRole('button', { name: 'Table' }));
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(wellChips('Columns')).toEqual(['Sum of amount']));
  fireEvent.click(well('Columns').getByRole('button', { name: 'Options for Sum of amount' }));
  expect(screen.queryByRole('menuitemradio', { name: 'Month' })).toBeNull();
});
