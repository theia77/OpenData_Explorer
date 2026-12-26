// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createNodeEngine } from '../helpers/nodeEngine';
import type { LoadedProject } from '../../src/app/loadProject';
import { addField, addPage, addVisual } from '../../src/builder/report';
import { arrangeMobile } from '../../src/builder/mobile';
import { createDataset, datasetModel, importCsv, type Dataset } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';

vi.mock('echarts/core', () => ({ use: vi.fn(), init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })) }));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));
import { ReportView } from '../../src/ui/ReportView';

const engines: { close(): Promise<void> }[] = [];
let narrow = false;
beforeEach(() => {
  narrow = false;
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('matchMedia', () => ({ matches: narrow, addEventListener() {}, removeEventListener() {} }));
});
afterEach(async () => { cleanup(); vi.unstubAllGlobals(); while (engines.length) await engines.pop()!.close(); });
function Harness({ initial }: { initial: LoadedProject }) {
  const [project, setProject] = useState(initial);
  return <ReportView project={project} grouping="indian" onProjectChange={setProject} />;
}
/** A page with a slicer on name and a card of the rows' total price; then an empty page. */
async function shop(): Promise<{ ds: Dataset; slicer: string; card: string }> {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'shop.csv', new TextEncoder().encode('name,price\nTea,2\nMilk,3\n'));
  const model = datasetModel(ds);
  const s = addVisual(ds.report, 'page1', 'slicer');
  const c = addVisual(addField(s.report, s.visual, 'Values', { kind: 'column', table: 'shop', name: 'name' }, model), 'page1', 'card');
  ds.report = addPage(addField(c.report, c.visual, 'Values', { kind: 'column', table: 'shop', name: 'price' }, model)).report;
  return { ds, slicer: s.visual, card: c.visual };
}
const tab = (name: string) => fireEvent.click(within(screen.getByRole('tablist', { name: 'Ribbon' })).getByRole('tab', { name }));
const press = (name: string) => fireEvent.click(within(document.querySelector<HTMLElement>('.odx-ribbon__panel')!).getByRole('button', { name }));
const onCanvas = (v: string) => document.querySelector<HTMLElement>(`.odx-shell__stage [data-visual="${v}"]`);
const pick = async (v: string, name: string) => fireEvent.click(await waitFor(() => within(onCanvas(v)!).getByRole('option', { name })));
const pane = (name: string) => within(screen.getByRole('complementary', { name }));

test('slicersWaitForTheApplyButton', async () => {
  const { ds, slicer, card } = await shop();
  render(<Harness initial={datasetProject(ds, 'shop')} />);
  await waitFor(() => expect(onCanvas(card)!.textContent).toMatch(/^2.5/));
  tab('Optimize');
  press('Apply all slicers');
  await pick(slicer, 'Tea');
  expect(within(onCanvas(slicer)!).getByRole('option', { name: 'Tea' }).getAttribute('aria-selected')).toBe('true');
  await new Promise((r) => setTimeout(r, 100));
  expect(onCanvas(card)!.textContent).toMatch(/^2.5/);
  fireEvent.click(document.querySelector('.odx-shell__stage .odx-element')!, { ctrlKey: true });
  await waitFor(() => expect(onCanvas(card)!.textContent).toMatch(/^2A/));
  // A second one would do the same.
  press('Apply all slicers');
  expect(document.querySelectorAll('.odx-shell__stage .odx-element').length).toBe(1);
});

test('aBookmarkComesBack', async () => {
  const { ds, slicer, card } = await shop();
  render(<Harness initial={datasetProject(ds, 'shop')} />);
  await pick(slicer, 'Tea');
  await waitFor(() => expect(onCanvas(card)!.textContent).toMatch(/^2A/));
  tab('View');
  press('Bookmarks');
  fireEvent.click(pane('Bookmarks').getByRole('button', { name: 'Add bookmark' }));
  await pick(slicer, 'Milk');
  await waitFor(() => expect(onCanvas(card)!.textContent).toMatch(/^3A/));
  fireEvent.click(pane('Bookmarks').getByRole('button', { name: 'Bookmark 1' }));
  await waitFor(() => expect(onCanvas(card)!.textContent).toMatch(/^2A/));
  fireEvent.click(pane('Bookmarks').getByRole('button', { name: 'Change Bookmark 1' }));
  const name = pane('Bookmarks').getByRole('textbox', { name: 'Bookmark name' });
  fireEvent.change(name, { target: { value: 'Only tea' } });
  fireEvent.blur(name);
  expect(ds.report.bookmarks![0].displayName).toBe('Only tea');
  fireEvent.click(pane('Bookmarks').getByRole('button', { name: 'Delete' }));
  expect(ds.report.bookmarks).toEqual([]);
});

test('theSyncPanePutsTheSlicerOnAnotherPage', async () => {
  const { ds, slicer } = await shop();
  render(<Harness initial={datasetProject(ds, 'shop')} />);
  tab('View');
  press('Sync slicers');
  expect(pane('Sync slicers').getByText(/Select a slicer/)).toBeTruthy();
  fireEvent.click(onCanvas(slicer)!);
  fireEvent.click(pane('Sync slicers').getByRole('checkbox', { name: 'Sync Page 2' }));
  expect(ds.report.pages[1].visuals.map((v) => v.type)).toEqual(['slicer']);
  const visible = pane('Sync slicers').getByRole('checkbox', { name: 'Visible on Page 2' }) as HTMLInputElement;
  expect(visible.checked).toBe(false);
  fireEvent.click(visible);
  await pick(slicer, 'Tea');
  fireEvent.click(screen.getByRole('tab', { name: 'Page 2' }));
  await waitFor(() => expect(within(onCanvas(ds.report.pages[1].visuals[0].name)!).getByRole('option', { name: 'Tea' }).getAttribute('aria-selected')).toBe('true'));
});

test('thePhoneLayoutIsArrangedOnAComputerAndOpensOnAPhone', async () => {
  const { ds, slicer, card } = await shop();
  const { unmount } = render(<Harness initial={datasetProject(ds, 'shop')} />);
  tab('View');
  press('Mobile layout');
  expect(onCanvas(card)).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Visualizations' })).toBeNull();
  fireEvent.click(pane('Page visuals').getByRole('button', { name: 'Arrange automatically' }));
  expect(onCanvas(card)).not.toBeNull();
  expect(Object.keys(ds.report.pages[0].mobile!).sort()).toEqual([slicer, card].sort());
  const desk = ds.report.pages[0].visuals.map((v) => v.x);
  fireEvent.keyDown(onCanvas(card)!, { key: 'Delete' });
  expect(Object.keys(ds.report.pages[0].mobile!)).toEqual([slicer]);
  expect(ds.report.pages[0].visuals.map((v) => v.x)).toEqual(desk); // only taken off the phone layout
  unmount();
  ds.report = arrangeMobile(ds.report, 'page1');
  narrow = true;
  render(<Harness initial={datasetProject(ds, 'shop')} />);
  expect(document.querySelector<HTMLElement>('.odx-shell__stage .canvas')!.style.width).toBe('360px');
  expect(onCanvas(card)!.getAttribute('tabindex')).toBeNull(); // not edited there
});

test('columnsAndTablesFromFormulas', async () => {
  const { ds } = await shop();
  render(<Harness initial={datasetProject(ds, 'shop')} />);
  tab('Modeling');
  press('New column');
  const dialog = () => within(screen.getByRole('dialog'));
  fireEvent.change(dialog().getByRole('textbox', { name: 'Name' }), { target: { value: 'Twice' } });
  fireEvent.change(dialog().getByRole('textbox', { name: 'Formula' }), { target: { value: 'SUM(shop[price])' } });
  fireEvent.click(dialog().getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(dialog().getByRole('alert').textContent).toMatch(/Make a measure/));
  fireEvent.change(dialog().getByRole('textbox', { name: 'Formula' }), { target: { value: '[price] * 2' } });
  fireEvent.click(dialog().getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(ds.tables[0].columns.map((c) => c.name)).toEqual(['name', 'price', 'Twice']);
  press('New table');
  fireEvent.change(dialog().getByRole('textbox', { name: 'Formula' }), { target: { value: 'VALUES(shop[name])' } });
  fireEvent.click(dialog().getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(ds.tables.map((t) => t.name)).toEqual(['shop', 'Table']));
  // The Data view opens on it; there the first table's column can be changed.
  fireEvent.click(await screen.findByRole('button', { name: 'shop' }));
  fireEvent.click(await screen.findByRole('button', { name: /^Edit step Added Twice/ }));
  fireEvent.change(dialog().getByRole('textbox', { name: 'Formula' }), { target: { value: '[price] * 3' } });
  fireEvent.click(dialog().getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect((await ds.engine.query('SELECT "Twice" AS v FROM "shop"')).map((r) => Number(r.v))).toEqual([6, 9]);
});
