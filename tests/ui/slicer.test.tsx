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

const CITIES = ['Agra', 'Bhopal', 'Chennai', 'Delhi', 'Erode', 'Goa', 'Hubli', 'Indore', 'Jaipur'];
// One row a power of two, so that a sum names its rows.
const CSV = `day,city,amount\n${CITIES.map((c, i) => `2025-01-${String(i + 1).padStart(2, '0')},${c},${2 ** i}`).join('\n')}\n`;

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

/** A card with the sum of amount, then a slicer on the field; its Format tab is open. */
async function slicerOn(field: string) {
  const ds = await open();
  fireEvent.click(viz().getByRole('button', { name: 'Card' }));
  await waitFor(() => expect(visualsOf(ds)).toHaveLength(1));
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(card()).toContain('511'));
  fireEvent.click(document.querySelector('.canvas')!);
  fireEvent.click(viz().getByRole('button', { name: 'Slicer' }));
  await waitFor(() => expect(visualsOf(ds)).toHaveLength(2));
  fireEvent.click(fieldBox(field));
  await waitFor(() => expect(wellChips('Field')).toEqual([field]));
  fireEvent.click(viz().getByRole('tab', { name: 'Format' }));
  return ds;
}
const card = () => document.querySelectorAll('.visual')[0]?.textContent ?? '';
const setStyle = (value: string) => fireEvent.change(viz().getByLabelText('Slicer style'), { target: { value } });

test('aDateRangeFiltersThePageAndClears', async () => {
  await slicerOn('day');
  const from = await screen.findByLabelText<HTMLInputElement>('day from');
  const to = screen.getByLabelText<HTMLInputElement>('day to');
  expect([from.value, to.value]).toEqual(['2025-01-01', '2025-01-09']);
  fireEvent.change(from, { target: { value: '2025-01-03' } });
  fireEvent.blur(from);
  await waitFor(() => expect(card()).toContain('508')); // all but 1 and 2
  // The slider's right handle: two days back.
  const slider = screen.getByLabelText<HTMLInputElement>('day to, slider');
  fireEvent.change(slider, { target: { value: '6' } });
  expect(screen.getByLabelText<HTMLInputElement>('day to').value).toBe('2025-01-07');
  expect(card()).toContain('508'); // not until it is let go
  fireEvent.pointerUp(slider);
  await waitFor(() => expect(card()).toContain('124')); // 4 + 8 + 16 + 32 + 64
  // An end past the other takes it along.
  fireEvent.change(screen.getByLabelText('day from'), { target: { value: '2025-01-09' } });
  fireEvent.blur(screen.getByLabelText('day from'));
  await waitFor(() => expect(card()).toContain('256'));
  expect(screen.getByLabelText<HTMLInputElement>('day to').value).toBe('2025-01-09');
  fireEvent.click(screen.getByRole('button', { name: 'Clear day' }));
  await waitFor(() => expect(card()).toContain('511'));
});

test('aStyleChangeNeverKeepsAHiddenFilter', async () => {
  await slicerOn('day');
  const from = await screen.findByLabelText('day from');
  fireEvent.change(from, { target: { value: '2025-01-09' } });
  fireEvent.blur(from);
  await waitFor(() => expect(card()).toContain('256'));
  setStyle('Relative');
  await waitFor(() => expect(card()).toContain('511'));
  fireEvent.change(await screen.findByLabelText('day period'), { target: { value: 'last' } });
  expect(await screen.findByLabelText('day how many')).toBeTruthy();
  await waitFor(() => expect(card()).not.toContain('511')); // the rows are from 2025
  setStyle('Basic');
  await waitFor(() => expect(card()).toContain('511'));
});

// Going from one value to another changes only a value inside a filter; the other visuals must still run again.
test('anotherSlicerValueRecalculatesThePage', async () => {
  await slicerOn('city');
  fireEvent.click(await screen.findByRole('option', { name: 'Goa' }));
  await waitFor(() => expect(card()).toContain('32'));
  fireEvent.click(screen.getByRole('option', { name: 'Delhi' }));
  await waitFor(() => expect(card()).toContain('8Sum'));
  fireEvent.click(screen.getByRole('option', { name: 'Agra' }), { ctrlKey: true });
  await waitFor(() => expect(card()).toContain('9Sum'));
});

test('aDropdownSearchesPicksAndClosesOverThePage', async () => {
  await slicerOn('city');
  setStyle('Dropdown');
  fireEvent.click(await screen.findByRole('button', { name: 'city: All' }));
  const list = screen.getByRole('listbox');
  expect(list.closest('.canvas')).toBeNull(); // on the page body: the report page would clip it
  fireEvent.change(screen.getByLabelText('Search values'), { target: { value: 'go' } });
  expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(['Goa']);
  fireEvent.click(within(list).getByRole('option', { name: 'Goa' }));
  await waitFor(() => expect(card()).toContain('32'));
  // A box adds to the choice without Ctrl.
  fireEvent.change(screen.getByLabelText('Search values'), { target: { value: 'agra' } });
  fireEvent.click(within(screen.getByRole('option', { name: 'Agra' })).getByRole('checkbox'));
  await waitFor(() => expect(card()).toContain('33'));
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(screen.getByRole('button', { name: 'city: Multiple selections' })).toBeTruthy();
});

test('topNIsSetByHandInTheFiltersPane', async () => {
  const ds = await open();
  fireEvent.click(viz().getByRole('button', { name: 'Table' }));
  await waitFor(() => expect(visualsOf(ds)).toHaveLength(1));
  fireEvent.click(fieldBox('city'));
  await waitFor(() => expect(wellChips('Columns')).toEqual(['city']));
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(card()).toContain('Agra'));
  fireEvent.click(data().getByRole('button', { name: 'More options for city' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add to visual filters' }));
  fireEvent.change(await screen.findByLabelText('Filter type for city'), { target: { value: 'topn' } });
  const n = screen.getByLabelText<HTMLInputElement>('How many');
  fireEvent.change(n, { target: { value: '0' } });
  expect(within(n.closest('form')!).getByRole<HTMLButtonElement>('button', { name: 'Apply' }).disabled).toBe(true);
  fireEvent.change(n, { target: { value: '2' } });
  fireEvent.submit(n.closest('form')!);
  await waitFor(() => expect(card()).not.toContain('Agra'));
  await waitFor(() => expect(card()).toContain('Jaipur'));
  expect(card()).toContain('Indore');
  expect(pane('Filters').getByText('top 2 by SUM(amount)')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Filter type for city'), { target: { value: 'values' } });
  await waitFor(() => expect(card()).toContain('Agra'));
});
