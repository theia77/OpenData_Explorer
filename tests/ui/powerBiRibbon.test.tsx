// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createNodeEngine } from '../helpers/nodeEngine';
import type { LoadedProject } from '../../src/app/loadProject';
import { createDataset, importCsv, type Dataset } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import { createTimedTracker } from '../../src/ui/exportState';

vi.mock('echarts/core', () => ({ use: vi.fn(), init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })) }));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));
import { ReportView } from '../../src/ui/ReportView';

const engines: { close(): Promise<void> }[] = [];
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); });
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  while (engines.length) await engines.pop()!.close();
});
function Harness({ initial }: { initial: LoadedProject }) {
  const [project, setProject] = useState(initial);
  return <ReportView project={project} grouping="indian" onProjectChange={setProject} />;
}
async function open(): Promise<Dataset> {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'shop.csv', new TextEncoder().encode('name,price\nTea,2\nTea,4\nMilk,3\n'));
  render(<Harness initial={datasetProject(ds, 'shop')} />);
  return ds;
}
const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const press = (name: string) => fireEvent.click(within(screen.getByRole('tabpanel', { name: /Home|Insert|Modeling|Design|View|Optimize|Help/ })).getByRole('button', { name }));
const visuals = () => Array.from(document.querySelectorAll<HTMLElement>('.odx-shell__stage [data-visual]'));
const field = (name: string) => fireEvent.click(within(screen.getByRole('complementary', { name: 'Data' })).getByRole('checkbox', { name: new RegExp(name) }));
const key = (k: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key: k, ctrlKey: true });

test('visualsAreCopiedCutAndPastedAlsoOntoAnotherPage', async () => {
  const ds = await open();
  field('name');
  await waitFor(() => expect(visuals()).toHaveLength(1));
  press('Copy');
  press('Paste');
  expect(visuals()).toHaveLength(2);
  key('x');
  expect(visuals()).toHaveLength(1);
  tab('Insert');
  press('New page');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Blank page' }));
  expect(visuals()).toHaveLength(0);
  key('v');
  expect(visuals()).toHaveLength(1);
  press('New page');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate this page' }));
  expect(ds.report.pages.map((p) => p.displayName)).toEqual(['Page 1', 'Page 2', 'Page 2 copy']);
  expect(visuals()).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(ds.report.pages).toHaveLength(2);
});

test('pausedVisualsSayTheyAreOutOfDateUntilRefreshed', async () => {
  await open();
  field('name');
  await screen.findByText('Milk');
  tab('Optimize');
  press('Pause visuals');
  expect(screen.getByText('Milk')).toBeTruthy(); // nothing changed yet: still right
  field('price');
  await screen.findByText('Not up to date');
  expect(screen.queryByText('Milk')).toBeNull();
  press('Refresh visuals');
  await screen.findByText('Milk');
  field('price');
  await screen.findByText('Not up to date');
  press('Pause visuals'); // off again: it catches up by itself
  await screen.findByText('Milk');
  press('Performance analyzer');
  const pane = within(screen.getByRole('complementary', { name: 'Performance analyzer' }));
  expect(within(pane.getByRole('list', { name: /slowest first/ })).getAllByRole('button')[0].textContent).toMatch(/\d (ms|s)/);
});

test('theTimerCountsFromAskingToHaving', () => {
  let t = 0;
  const tracker = createTimedTracker(() => t);
  tracker.report('v1', { status: 'loading' });
  t = 40;
  tracker.report('v1', { status: 'unsupported', reason: 'x' });
  t = 90;
  tracker.report('v1', { status: 'unsupported', reason: 'y' });
  expect([...tracker.times()]).toEqual([['v1', 40]]);
});

test('enterDataPastesABlockAndMakesATable', async () => {
  const ds = await open();
  press('Enter data');
  const d = within(screen.getByRole('dialog', { name: 'Enter data' }));
  fireEvent.paste(d.getByLabelText('Name of column 1'), { clipboardData: { getData: () => 'City\tPeople\nPune\t3\nGoa\t1' } });
  expect((d.getByLabelText('Row 2, column 1') as HTMLInputElement).value).toBe('Goa');
  fireEvent.change(d.getByLabelText('Table name'), { target: { value: 'Cities' } });
  fireEvent.click(d.getByRole('button', { name: 'Create table' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(ds.tables.find((t) => t.name === 'Cities')?.columns.map((c) => c.type)).toEqual(['string', 'int64']);
});

test('quickMeasureWritesAnOrdinaryMeasure', async () => {
  const ds = await open();
  press('Quick measure');
  const d = within(screen.getByRole('dialog', { name: 'Quick measure' }));
  expect(d.getByLabelText('Formula').textContent).toBe("AVERAGEX(VALUES('shop'[name]), CALCULATE(SUM('shop'[price])))");
  fireEvent.click(d.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(ds.measures.map((m) => m.name)).toEqual(['Sum of price average per name']));
});

test('searchFindsCommandsMenuItemsAndPages', async () => {
  await open();
  const box = screen.getByRole('combobox', { name: 'Search commands and pages' });
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: 'fit wid' } });
  expect(screen.getByRole('option').textContent).toContain('Page view: Fit to width');
  fireEvent.change(box, { target: { value: 'enter' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(screen.getByRole('dialog', { name: 'Enter data' })).toBeTruthy();
});

test('aThemeFileIsImportedAndShownFirst', async () => {
  const ds = await open();
  tab('Design');
  const file = new File(['{"name":"Tea house","dataColors":["#335544"],"background":"#FFFFFF"}'], 'tea.json');
  Object.defineProperty(file, 'text', { value: () => Promise.resolve('{"name":"Tea house","dataColors":["#335544"],"background":"#FFFFFF"}') });
  fireEvent.change(document.querySelector('input[aria-label="Theme file"]')!, { target: { files: [file] } });
  await waitFor(() => expect(within(screen.getByRole('group', { name: 'Themes' })).getAllByRole('button')[0].textContent).toContain('Tea house'));
  expect(ds.report.theme.dataColors).toEqual(['#335544']);
  press('Wallpaper');
  expect(within(screen.getByRole('dialog', { name: 'Wallpaper' })).queryByLabelText('Page background')).toBeNull();
});

test('helpShowsTheKeys', async () => {
  await open();
  tab('Help');
  press('Keyboard shortcuts');
  expect(within(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).getByText('Ctrl+V')).toBeTruthy();
});
