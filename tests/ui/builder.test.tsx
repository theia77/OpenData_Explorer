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

const CSV = 'region,product,amount,qty\nNorth,Tea,100,1\nSouth,Tea,200,2\nNorth,Coffee,300,3\n';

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
const visuals = () => Array.from(document.querySelectorAll<HTMLElement>('.canvas [data-visual]'));
const visualsOf = (ds: Dataset) => ds.report.pages[0].visuals;
const fieldBox = (name: string) => data().getByRole('checkbox', { name });

function dataTransfer() {
  const store = new Map<string, string>();
  return {
    setData: (t: string, v: string) => { store.set(t, v); },
    getData: (t: string) => store.get(t) ?? '',
    get types() { return [...store.keys()]; },
    effectAllowed: 'all', dropEffect: 'none', setDragImage: () => {},
  };
}
function drag(from: Element, to: Element) {
  const dt = dataTransfer();
  fireEvent.dragStart(from, { dataTransfer: dt });
  fireEvent.dragEnter(to, { dataTransfer: dt });
  fireEvent.dragOver(to, { dataTransfer: dt });
  fireEvent.drop(to, { dataTransfer: dt });
  fireEvent.dragEnd(from, { dataTransfer: dt });
}
const fieldRow = (name: string) => fieldBox(name).closest('[draggable="true"]')!;

test('opensInReportViewWithGuidanceAndPanes', async () => {
  await open();
  expect(screen.getByRole('button', { name: 'Report' }).getAttribute('aria-current')).toBe('page');
  const start = within(screen.getByRole('region', { name: 'Get started' }));
  expect(start.getByRole('heading', { name: 'Build your first visual' })).toBeTruthy();
  for (const name of ['Card', 'Column chart', 'Table']) expect(start.getByRole('button', { name })).toBeTruthy();
  expect(screen.getByRole('complementary', { name: 'Filters' })).toBeTruthy();
  expect(viz().getByRole('button', { name: 'Column chart' })).toBeTruthy();
  // Fields with their types; the first table is open.
  expect(fieldBox('amount')).toBeTruthy();
  expect(data().getByRole('button', { name: /^sales/ }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.queryByText(/next update/i)).toBeNull();
});

test('quickStartCardThenCheckAField', async () => {
  const ds = await open();
  fireEvent.click(within(screen.getByRole('region', { name: 'Get started' })).getByRole('button', { name: 'Card' }));
  await waitFor(() => expect(visuals()).toHaveLength(1));
  expect(screen.queryByRole('region', { name: 'Get started' })).toBeNull();
  expect(visuals()[0].classList.contains('visual--selected')).toBe(true);
  expect(viz().getByRole('button', { name: 'Card' }).getAttribute('aria-pressed')).toBe('true');
  expect(well('Value').getByText('Add data fields here')).toBeTruthy();
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(wellChips('Value')).toEqual(['Sum of amount']));
  expect((fieldBox('amount') as HTMLInputElement).checked).toBe(true);
  expect(visualsOf(ds)[0].roles.Values[0].field).toEqual({ kind: 'aggregation', table: 'sales', name: 'amount', fn: 'sum' });
  await waitFor(() => expect(visuals()[0].querySelector('[data-role="callout"]')?.textContent).toBe('600'));
  // Unchecking takes it out again.
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(wellChips('Value')).toEqual([]));
});

test('checkingFieldsBuildsAChartWithALegend', async () => {
  const ds = await open();
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(visuals()).toHaveLength(1));
  expect(visualsOf(ds)[0].type).toBe('clusteredColumnChart');
  expect(wellChips('Y axis')).toEqual(['Sum of amount']);
  fireEvent.click(fieldBox('region'));
  await waitFor(() => expect(wellChips('X axis')).toEqual(['region']));
  fireEvent.click(fieldBox('product'));
  await waitFor(() => expect(wellChips('Legend')).toEqual(['product']));
});

test('visualTypeButtonsAddOrChange', async () => {
  const ds = await open();
  fireEvent.click(viz().getByRole('button', { name: 'Column chart' }));
  await waitFor(() => expect(visuals()).toHaveLength(1));
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(wellChips('Y axis')).toEqual(['Sum of amount']));
  // With a visual selected, a type button changes it and keeps its fields.
  fireEvent.click(viz().getByRole('button', { name: 'Line chart' }));
  await waitFor(() => expect(visualsOf(ds)[0].type).toBe('lineChart'));
  expect(wellChips('Y axis')).toEqual(['Sum of amount']);
  // Nothing selected: a type button adds a visual.
  fireEvent.keyDown(visuals()[0], { key: 'Escape' });
  await waitFor(() => expect(document.querySelector('.visual--selected')).toBeNull());
  fireEvent.click(viz().getByRole('button', { name: 'Slicer' }));
  await waitFor(() => expect(visualsOf(ds).map((v) => v.type)).toEqual(['lineChart', 'slicer']));
});

test('chipAggregationAndRemove', async () => {
  const ds = await open();
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(wellChips('Y axis')).toEqual(['Sum of amount']));
  fireEvent.click(well('Y axis').getByRole('button', { name: 'Options for Sum of amount' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Average' }));
  await waitFor(() => expect(wellChips('Y axis')).toEqual(['Average of amount']));
  expect(visualsOf(ds)[0].roles.Y[0].field).toMatchObject({ fn: 'avg' });
  fireEvent.click(well('Y axis').getByRole('button', { name: 'Remove Average of amount' }));
  await waitFor(() => expect(wellChips('Y axis')).toEqual([]));
});

test('dragFieldsOntoAWellAndOntoTheCanvas', async () => {
  const ds = await open();
  // Onto the empty canvas: a new visual where it was dropped.
  drag(fieldRow('amount'), document.querySelector('.canvas')!);
  await waitFor(() => expect(visuals()).toHaveLength(1));
  expect(visualsOf(ds)[0].type).toBe('clusteredColumnChart');
  // Onto a well of the selected visual.
  drag(fieldRow('product'), viz().getByRole('group', { name: 'Legend' }));
  await waitFor(() => expect(wellChips('Legend')).toEqual(['product']));
  // A chip dragged to another well moves there.
  const chip = viz().getByRole('group', { name: 'Legend' }).querySelector('[draggable="true"]')!;
  drag(chip, viz().getByRole('group', { name: 'X axis' }));
  await waitFor(() => expect(wellChips('X axis')).toEqual(['product']));
  expect(wellChips('Legend')).toEqual([]);
});

test('fieldMenuIsTheClickAlternativeToDragging', async () => {
  await open();
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(wellChips('Y axis')).toEqual(['Sum of amount']));
  fireEvent.click(data().getByRole('button', { name: 'More options for product' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add to Legend' }));
  await waitFor(() => expect(wellChips('Legend')).toEqual(['product']));
});

test('keyboardMoveDuplicateDeleteAndUndo', async () => {
  const ds = await open();
  fireEvent.click(viz().getByRole('button', { name: 'Card' }));
  await waitFor(() => expect(visuals()).toHaveLength(1));
  const v = visuals()[0];
  const { x, y } = visualsOf(ds)[0];
  fireEvent.keyDown(v, { key: 'ArrowRight' });
  fireEvent.keyDown(v, { key: 'ArrowDown', shiftKey: true });
  await waitFor(() => expect(visualsOf(ds)[0]).toMatchObject({ x: x + 1, y: y + 10 }));
  fireEvent.keyDown(v, { key: 'd', ctrlKey: true });
  await waitFor(() => expect(visuals()).toHaveLength(2));
  fireEvent.keyDown(document.querySelector('.visual--selected')!, { key: 'Delete' });
  await waitFor(() => expect(visuals()).toHaveLength(1));
  fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
  await waitFor(() => expect(visuals()).toHaveLength(2));
  fireEvent.keyDown(document.body, { key: 'y', ctrlKey: true });
  await waitFor(() => expect(visuals()).toHaveLength(1));
});

test('pointerMoveAndResize', async () => {
  const ds = await open();
  fireEvent.click(viz().getByRole('button', { name: 'Table' }));
  await waitFor(() => expect(visuals()).toHaveLength(1));
  const start = { ...visualsOf(ds)[0] };
  const v = visuals()[0];
  fireEvent.pointerDown(v, { clientX: 200, clientY: 200, button: 0, pointerId: 1 });
  fireEvent.pointerMove(v, { clientX: 240, clientY: 230, pointerId: 1 });
  fireEvent.pointerUp(v, { clientX: 240, clientY: 230, pointerId: 1 });
  await waitFor(() => expect(visualsOf(ds)[0]).toMatchObject({ x: start.x + 40, y: start.y + 30 }));
  const handle = v.querySelector('[data-handle="se"]')!;
  fireEvent.pointerDown(handle, { clientX: 0, clientY: 0, button: 0, pointerId: 2 });
  fireEvent.pointerMove(handle, { clientX: 50, clientY: 20, pointerId: 2 });
  fireEvent.pointerUp(handle, { clientX: 50, clientY: 20, pointerId: 2 });
  await waitFor(() => expect(visualsOf(ds)[0]).toMatchObject({ width: start.width + 50, height: start.height + 20 }));
});

test('pagesAddRenameDelete', async () => {
  const ds = await open();
  fireEvent.click(screen.getByRole('button', { name: 'New page' }));
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Page 2' }).getAttribute('aria-selected')).toBe('true'));
  fireEvent.doubleClick(screen.getByRole('tab', { name: 'Page 2' }));
  const input = screen.getByRole('textbox', { name: 'Page name' });
  fireEvent.change(input, { target: { value: 'Summary' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Summary' })).toBeTruthy());
  expect(ds.report.pages.map((p) => p.displayName)).toEqual(['Page 1', 'Summary']);
  fireEvent.click(screen.getByRole('button', { name: 'Page options' }));
  // At the bottom of the window: placed against the window, so that it can open upwards.
  expect(screen.getByRole('menu').style.position).toBe('fixed');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete page' }));
  // An empty page goes without asking.
  await waitFor(() => expect(ds.report.pages.map((p) => p.displayName)).toEqual(['Page 1']));
  expect(screen.getByRole('tab', { name: 'Page 1' }).getAttribute('aria-selected')).toBe('true');
});

test('newMeasureDialogShowsTheErrorThenCreates', async () => {
  const ds = await open();
  fireEvent.click(screen.getByRole('tab', { name: 'Modeling' }));
  fireEvent.click(within(screen.getByRole('tabpanel', { name: 'Modeling' })).getByRole('button', { name: 'New measure' }));
  const d = within(screen.getByRole('dialog', { name: 'New measure' }));
  fireEvent.change(d.getByLabelText('Name'), { target: { value: 'Revenue' } });
  fireEvent.change(d.getByLabelText('Formula'), { target: { value: 'SUM(sales[nope])' } });
  fireEvent.click(d.getByRole('button', { name: 'Create' }));
  expect((await d.findByRole('alert')).textContent).toMatch(/nope/);
  fireEvent.change(d.getByLabelText('Formula'), { target: { value: 'SUM(sales[amount])' } });
  fireEvent.click(d.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(ds.measures).toEqual([{ table: 'sales', name: 'Revenue', expression: 'SUM(sales[amount])' }]);
  // The measure is in the Data pane and goes in a card's value.
  fireEvent.click(viz().getByRole('button', { name: 'Card' }));
  await waitFor(() => expect(visuals()).toHaveLength(1));
  fireEvent.click(fieldBox('Revenue'));
  await waitFor(() => expect(wellChips('Value')).toEqual(['Revenue']));
  await waitFor(() => expect(visuals()[0].querySelector('[data-role="callout"]')?.textContent).toBe('600'));
});

test('insertTabAddsATextBoxWithEditableText', async () => {
  const ds = await open();
  fireEvent.click(screen.getByRole('tab', { name: 'Insert' }));
  fireEvent.click(within(screen.getByRole('tabpanel', { name: 'Insert' })).getByRole('button', { name: 'Text box' }));
  await waitFor(() => expect(visualsOf(ds).map((v) => v.type)).toEqual(['textbox']));
  fireEvent.click(viz().getByRole('tab', { name: 'Format' }));
  fireEvent.change(viz().getByLabelText('Text'), { target: { value: 'Sales overview' } });
  await waitFor(() => expect(visuals()[0].textContent).toContain('Sales overview'));
});

test('aVisualsOwnMenuOpensItsFormatOptions', async () => {
  await open();
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(visuals()).toHaveLength(1));
  expect(viz().getByRole('tab', { name: 'Format' }).textContent).toBe('Format'); // in words, not only a picture
  fireEvent.click(screen.getByRole('button', { name: 'Collapse Visualizations' }));
  fireEvent.click(within(visuals()[0].closest<HTMLElement>('.odx-shell__stage')!).getByRole('button', { name: /^More options/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Format' }));
  expect(viz().getByRole('tab', { name: 'Format' }).getAttribute('aria-selected')).toBe('true');
  expect(viz().getByLabelText('Title text')).toBeTruthy();
});

test('formatTitleAndSize', async () => {
  const ds = await open();
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(visuals()).toHaveLength(1));
  fireEvent.click(viz().getByRole('tab', { name: 'Format' }));
  const title = viz().getByLabelText('Title text') as HTMLInputElement;
  expect(title.value).toBe('Sum of amount');
  fireEvent.change(title, { target: { value: 'Revenue' } });
  await waitFor(() => expect(visuals()[0].textContent).toContain('Revenue'));
  fireEvent.change(viz().getByLabelText('Width'), { target: { value: '400' } });
  fireEvent.blur(viz().getByLabelText('Width'));
  await waitFor(() => expect(visualsOf(ds)[0].width).toBe(400));
});

test('builderErrorsAreShownNotThrown', async () => {
  const ds = await open();
  fireEvent.click(fieldBox('amount'));
  await waitFor(() => expect(wellChips('Y axis')).toEqual(['Sum of amount']));
  fireEvent.click(fieldBox('product'));
  fireEvent.click(fieldBox('region'));
  await waitFor(() => expect(wellChips('Legend')).toEqual(['region']));
  // A second Y value with a Legend is refused, with the reason.
  fireEvent.click(data().getByRole('button', { name: 'More options for qty' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add to Y axis' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/only one Y axis value/);
  expect(visualsOf(ds)[0].roles.Y).toHaveLength(1);
});

test('pageFilterFromTheFieldMenu', async () => {
  const ds = await open();
  fireEvent.click(data().getByRole('button', { name: 'More options for region' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add to page filters' }));
  await waitFor(() => expect(ds.report.pages[0].filters).toHaveLength(1));
  const filters = pane('Filters');
  await filters.findByRole('checkbox', { name: 'North' });
  fireEvent.click(filters.getByRole('button', { name: 'Remove filter on region' }));
  await waitFor(() => expect(ds.report.pages[0].filters).toHaveLength(0));
});

test('exportWorksForABuiltReport', async () => {
  await open();
  fireEvent.click(viz().getByRole('button', { name: 'Card' }));
  await waitFor(() => expect(visuals()).toHaveLength(1));
  const exportBtn = screen.getByRole('button', { name: 'Export' });
  expect((exportBtn as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(exportBtn);
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'This page as PNG' })); });
  await waitFor(() => expect(exportMock.png).toHaveBeenCalled());
});
