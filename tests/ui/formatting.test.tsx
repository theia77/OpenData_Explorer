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
  init: vi.fn(() => ({ setOption: vi.fn((o: unknown) => { options.push(o); }), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));
const options = vi.hoisted(() => [] as any[]);
const exportMock = vi.hoisted(() => ({ png: vi.fn<() => Promise<void>>(async () => {}) }));
vi.mock('../../src/export/export', async (orig) => ({
  ...(await orig<typeof import('../../src/export/export')>()),
  exportNodePng: () => exportMock.png(),
}));

import { colorOf } from '../../src/builder/report';
import { formatOf } from '../../src/builder/format';
import { outspaceColor } from '../../src/ui/theme';
import { THEME_PRESETS } from '../../src/builder/format';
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
  options.length = 0;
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
const visuals = () => Array.from(document.querySelectorAll<HTMLElement>('.canvas [data-visual]'));
const visualsOf = (ds: Dataset) => ds.report.pages[0].visuals;
const fieldBox = (name: string) => data().getByRole('checkbox', { name });

/** A column chart of amount by product, split by region, with its Format tab open. */
async function chart(legend = true) {
  const ds = await open();
  for (const f of ['amount', 'product', ...(legend ? ['region'] : [])]) {
    fireEvent.click(fieldBox(f));
    await waitFor(() => expect((fieldBox(f) as HTMLInputElement).checked).toBe(true));
  }
  await waitFor(() => expect(options.length, document.querySelector('.canvas')?.textContent ?? 'no canvas').toBeGreaterThan(0), { timeout: 10_000 });
  fireEvent.click(viz().getByRole('tab', { name: 'Format' }));
  return ds;
}
const only = (ds: Dataset) => visualsOf(ds)[0];
const drawn = () => options[options.length - 1];
const input = (name: string | RegExp) => viz().getByLabelText(name) as HTMLInputElement;

test('anyColourForASingleSeries', async () => {
  const ds = await chart(false);
  fireEvent.change(input('Custom colour'), { target: { value: '#336699' } });
  await waitFor(() => expect(drawn().series[0].itemStyle.color).toBe('#336699'));
  expect(colorOf(only(ds))).toBe('#336699');
});

test('eachSeriesTakesItsOwnColourAndTheLegendMoves', async () => {
  await chart();
  fireEvent.change(await viz().findByLabelText('Colour of South'), { target: { value: '#aa3311' } });
  await waitFor(() => expect(drawn().series.find((s: any) => s.name === 'South').itemStyle.color).toBe('#aa3311'));
  fireEvent.change(input('Legend position'), { target: { value: 'Bottom' } });
  await waitFor(() => expect(drawn().legend.bottom).toBe(0));
  fireEvent.click(input('Show legend'));
  await waitFor(() => expect(drawn().legend).toBeUndefined());
});

test('frameTextAndAxisSettingsApply', async () => {
  const ds = await chart();
  fireEvent.change(input('Background colour'), { target: { value: '#fff4d6' } });
  fireEvent.change(input('Title colour'), { target: { value: '#112233' } });
  fireEvent.click(input('Show gridlines'));
  await waitFor(() => expect(drawn().yAxis.splitLine.show).toBe(false));
  const size = input('Title size');
  fireEvent.change(size, { target: { value: '18' } });
  fireEvent.blur(size);
  expect([formatOf(only(ds), 'background', 'color'), formatOf(only(ds), 'title', 'fontColor'), formatOf(only(ds), 'title', 'fontSize')])
    .toEqual(['#fff4d6', '#112233', 18]);
  expect(visuals()[0].style.background).toContain('rgb(255, 244, 214)');
});

test('designTabChangesThemeColoursAndPageSize', async () => {
  const ds = await chart();
  fireEvent.click(screen.getByRole('tab', { name: 'Design' }));
  fireEvent.click(screen.getByRole('button', { name: 'Night' }));
  expect(ds.report.theme.background).toBe('#161616');
  await waitFor(() => expect(drawn().series[0].itemStyle.color).toBe('#4EC3A5'));
  fireEvent.click(screen.getByRole('button', { name: /Page size/ }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: /4:3/ }));
  expect([ds.report.pages[0].width, ds.report.pages[0].height]).toEqual([960, 720]);
  fireEvent.click(screen.getByRole('button', { name: /Customise/ }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Palette colour 1'), { target: { value: '#123456' } });
  fireEvent.change(dialog.getByLabelText('Wallpaper'), { target: { value: '#222831' } });
  expect([ds.report.theme.dataColors[0], outspaceColor(ds.report.theme)]).toEqual(['#123456', '#222831']);
});

test('everyThemeIsShownSideBySideInItsOwnColours', async () => {
  await chart();
  fireEvent.click(screen.getByRole('tab', { name: 'Design' }));
  const themes = within(screen.getByRole('group', { name: 'Themes' }));
  const tile = (name: string) => themes.getByRole('button', { name });
  for (const t of THEME_PRESETS) expect(tile(t.name).querySelectorAll('.odx-themepic i')).toHaveLength(6);
  expect(tile('Classic').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(tile('Night'));
  await waitFor(() => expect(tile('Night').getAttribute('aria-pressed')).toBe('true'));
  expect(themes.getAllByRole('button', { pressed: true })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: /Page size/ }));
  expect(screen.getByRole('menu').style.position).toBe('fixed'); // not clipped by the ribbon
});

test('gridlinesFollowTheTheme', async () => {
  await chart();
  expect(drawn().yAxis.splitLine.lineStyle.color).toBe('#E6E6E6');
  fireEvent.click(screen.getByRole('tab', { name: 'Design' }));
  fireEvent.click(screen.getByRole('button', { name: 'Night' }));
  await waitFor(() => expect(drawn().yAxis.splitLine.lineStyle.color).toBe('#3A3A3A'));
});

test('barsAreColouredByRulesAndByAScale', async () => {
  await chart(false); // Coffee 300, Tea 300
  fireEvent.change(input('Bar colour by value'), { target: { value: 'rules' } });
  const value = input('Bar colour rule 1: value');
  fireEvent.change(input('Bar colour rule 1: compare'), { target: { value: '>=' } });
  fireEvent.change(value, { target: { value: '300' } });
  fireEvent.blur(value);
  await waitFor(() => expect(drawn().series[0].data.map((d: any) => d.itemStyle?.color)).toEqual(['#D64550', '#D64550']));
  fireEvent.change(input('Bar colour by value'), { target: { value: '' } });
  await waitFor(() => expect(drawn().series[0].data).toEqual([300, 300]));
});

test('aTablesCellsFollowTheirValuesButItsTotalDoesNot', async () => {
  const ds = await open();
  fireEvent.click(viz().getByRole('button', { name: 'Table' }));
  await waitFor(() => expect(visuals()).toHaveLength(1));
  for (const f of ['region', 'amount', 'qty']) {
    fireEvent.click(fieldBox(f));
    await waitFor(() => expect((fieldBox(f) as HTMLInputElement).checked).toBe(true));
  }
  fireEvent.click(viz().getByRole('tab', { name: 'Format' }));
  const cells = (column: number) => Array.from(visuals()[0].querySelectorAll('tr'), (tr) => tr.children[column] as HTMLElement).slice(1);
  await waitFor(() => expect(cells(1).map((c) => c.textContent)).toEqual(['400', '200', '600']));
  fireEvent.change(input('Background by value'), { target: { value: 'scale' } });
  fireEvent.change(input('Lowest'), { target: { value: '#ffffff' } });
  fireEvent.change(input('Highest'), { target: { value: '#000000' } });
  await waitFor(() => expect(cells(1).map((c) => c.style.backgroundColor)).toEqual(['rgb(0, 0, 0)', 'rgb(255, 255, 255)', '']));
  // The text turns light where the cell is dark.
  expect(cells(1).map((c) => c.style.color)).toEqual(['rgb(255, 255, 255)', 'rgb(37, 36, 35)', '']);
  expect(cells(2).every((c) => c.style.backgroundColor === '')).toBe(true);
  fireEvent.click(input('Data bars'));
  await waitFor(() => expect(visualsOf(ds)[0].objects.columnFormatting).toBeDefined());
  // Text of the first column by the numbers of the second.
  fireEvent.change(input('Text by value'), { target: { value: 'rules' } });
  fireEvent.change(input('Text based on'), { target: { value: '1' } });
  fireEvent.change(input('Text rule 1: compare'), { target: { value: '>=' } });
  const value = input('Text rule 1: value');
  fireEvent.change(value, { target: { value: '4' } });
  fireEvent.blur(value);
  await waitFor(() => expect(cells(1)[0].style.color).toBe('rgb(214, 69, 80)'));
  expect(cells(1)[1].style.color).toBe('rgb(37, 36, 35)');
});
