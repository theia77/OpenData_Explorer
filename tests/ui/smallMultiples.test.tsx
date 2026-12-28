// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as echarts from 'echarts/core';
import { createNodeEngine } from '../helpers/nodeEngine';
import type { LoadedProject } from '../../src/app/loadProject';
import { addField, addVisual, autoTitle, changeType, setSort, suggestRole, type BuilderVisualType } from '../../src/builder/report';
import { setFormat, setTrend } from '../../src/builder/format';
import { createDataset, datasetModel, importCsv } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import type { Report } from '../../src/report/types';

const h = vi.hoisted(() => ({ exportData: vi.fn() }));
vi.mock('../../src/export/export', async (orig) => ({ ...(await orig<object>()), exportData: h.exportData }));
vi.mock('echarts/core', () => ({ use: vi.fn(), init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })) }));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));
import { ReportView } from '../../src/ui/ReportView';

const engines: { close(): Promise<void> }[] = [];
beforeEach(() => {
  vi.mocked(echarts.init).mockClear();
  h.exportData.mockClear();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(async () => { cleanup(); vi.unstubAllGlobals(); while (engines.length) await engines.pop()!.close(); });

function Harness({ initial }: { initial: LoadedProject }) {
  const [project, setProject] = useState(initial);
  return <ReportView project={project} grouping="international" onProjectChange={setProject} />;
}
const column = (name: string) => ({ kind: 'column', table: 'sales', name }) as const;
const CSV = 'item,region,size,sold\nTea,North,S,100\nTea,South,L,10\nCoffee,North,S,40\nCoffee,South,S,20\nCoffee,East,L,5\n';
async function data(csv: string, type: BuilderVisualType, wells: Record<string, string>, change: (r: Report, v: string) => Report = (r) => r) {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'sales.csv', new TextEncoder().encode(csv));
  const a = addVisual(ds.report, 'page1', type);
  ds.report = a.report;
  for (const [role, name] of Object.entries(wells)) ds.report = addField(ds.report, a.visual, role, column(name), datasetModel(ds));
  ds.report = change(ds.report, a.visual);
  return { ds, v: a.visual };
}
const show = async (...args: Parameters<typeof data>) => {
  const { ds, v } = await data(...args);
  render(<Harness initial={datasetProject(ds, 'sales')} />);
  return () => document.querySelector<HTMLElement>(`.odx-shell__stage [data-visual="${v}"]`)!;
};
/** The small charts as drawn now: name and chart options. */
const small = (on: () => HTMLElement) => within(on()).queryAllByRole('group').filter((g) => g.classList.contains('odx-multiples__one'));
const names = (on: () => HTMLElement) => small(on).map((g) => g.querySelector('.odx-multiples__name')!.textContent);
const options = () => vi.mocked(echarts.init).mock.results.map((r) => r.value.setOption.mock.calls.at(-1)?.[0]);
const lastOptions = (n: number) => options().slice(-n);
/** The options of the last charts, once drawn: a chart is drawn just after its name is on the page. */
const drawnOptions = (n: number) => waitFor(() => {
  const last = lastOptions(n);
  expect(last).toHaveLength(n);
  for (const o of last) expect(o).toBeTruthy();
  return last;
});
const BARS = { Category: 'item', Y: 'sold', Rows: 'region' };

test('oneSmallChartPerRegionOnOneScale', async () => {
  const on = await show(CSV, 'clusteredColumnChart', BARS);
  await waitFor(() => expect(names(on)).toEqual(['East', 'North', 'South']));
  const [east, north, south] = await drawnOptions(3);
  for (const o of [east, north, south]) {
    expect(o.xAxis.data).toEqual(['Tea', 'Coffee']);
    expect(o.yAxis).toMatchObject({ min: 0, max: 100, interval: 50 });
  }
  expect([east, north, south].map((o) => o.series[0].data)).toEqual([['-', 5], [100, 40], [10, 20]]);
  expect(within(on()).queryAllByRole('note')).toEqual([]);

  // A scale of its own for each is said, not left to be missed.
  fireEvent.pointerDown(on());
  fireEvent.click(on());
  fireEvent.click(await screen.findByRole('tab', { name: 'Format' }));
  fireEvent.click(await screen.findByLabelText('Same scale on every small chart'));
  await waitFor(() => expect(within(on()).getByRole('note').textContent).toMatch(/its own scale/));
  await waitFor(() => expect(lastOptions(3)[0].yAxis.max).toBeUndefined());
  fireEvent.change(screen.getByLabelText('Columns of small charts'), { target: { value: '1' } });
  await waitFor(() => expect(on().querySelector<HTMLElement>('.odx-multiples__grid')!.style.gridTemplateColumns).toContain('repeat(1,'));
  expect(screen.queryByLabelText('Show trend line')).toBeNull();
});

test('theLegendIsShownOnceAndItsColoursMeanTheSameEverywhere', async () => {
  const on = await show(CSV, 'columnChart', { ...BARS, Series: 'size' });
  await waitFor(() => expect(names(on)).toHaveLength(3));
  expect(within(on()).getAllByRole('list', { name: 'Legend' })).toHaveLength(1);
  expect(within(within(on()).getByRole('list', { name: 'Legend' })).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['L', 'S']);
  const drawn = await drawnOptions(3);
  for (const o of drawn) {
    expect(o.legend).toBeUndefined();
    expect(o.series.map((s: { name: string; itemStyle: { color: string } }) => [s.name, s.itemStyle.color])).toEqual(drawn[0].series.map((s: { name: string; itemStyle: { color: string } }) => [s.name, s.itemStyle.color]));
  }
});

test('aChartWithALegendCanBeSplitAndPutBackWhileItIsShown', async () => {
  const on = await show(CSV, 'columnChart', { Category: 'item', Y: 'sold', Series: 'size' });
  await waitFor(() => expect(options().at(-1)?.series).toHaveLength(2));
  fireEvent.pointerDown(on());
  fireEvent.click(on());
  fireEvent.click(await screen.findByRole('button', { name: 'More options for region' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add to Small multiples' }));
  // The data still shown for a moment is that of the chart before the change.
  await waitFor(() => expect(names(on)).toEqual(['East', 'North', 'South']));
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(small(on)).toHaveLength(0));
  await waitFor(() => expect(options().at(-1)?.legend).toBeTruthy());
});

test('whatIsNotDrawnIsSaid', async () => {
  const many = `item,region,sold\n${Array.from({ length: 40 }, (_, i) => `Tea,R${String(i).padStart(2, '0')},${i + 1}`).join('\n')}\n`;
  const on = await show(many, 'clusteredColumnChart', BARS, (r, v) => setTrend(r, v, true));
  await waitFor(() => expect(small(on).length).toBeGreaterThan(3));
  const notes = within(on()).getAllByRole('note').map((n) => n.textContent).join(' ');
  expect(notes).toContain(`Showing the first ${small(on).length} of 40`);
  expect(notes).toMatch(/Trend lines and forecasts aren\u2019t drawn/);
});

const RATED = 'item,region,size,sold,rate\nTea,North,S,100,4\nTea,North,L,20,1\nTea,South,L,10,3\nCoffee,North,S,40,2\nCoffee,South,S,20,5\nCoffee,East,L,5,1\n';
const COMBO = { Category: 'item', Y: 'sold', Y2: 'rate', Rows: 'region' };

test('theLinesOfALineAndColumnChartShareAScaleOfTheirOwn', async () => {
  const on = await show(RATED, 'lineClusteredColumnComboChart', COMBO);
  await waitFor(() => expect(names(on)).toEqual(['East', 'North', 'South']));
  const drawn = await drawnOptions(3);
  for (const o of drawn) {
    expect(o.yAxis[0]).toMatchObject({ min: 0, max: 150, interval: 50 });
    expect(o.yAxis[1]).toMatchObject({ min: 0, max: 6, interval: 2, position: 'right' });
    expect(o.series[1]).toMatchObject({ type: 'line', yAxisIndex: 1 });
  }
  expect(drawn.map((o) => o.series.map((s: { data: unknown }) => s.data))).toEqual([[['-', 5], ['-', 1]], [[120, 40], [2.5, 2]], [[10, 20], [3, 5]]]);
  expect(within(within(on()).getByRole('list', { name: 'Legend' })).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Sum of sold', 'Average of rate']);
});

test('onOneAxisTheLinesCountForTheScaleToo', async () => {
  const on = await show(RATED, 'lineClusteredColumnComboChart', { ...COMBO, Y: 'rate', Y2: 'sold' }, (r, v) => setFormat(r, v, 'valueAxis', 'secShow', false));
  await waitFor(() => expect(names(on)).toHaveLength(3));
  for (const o of await drawnOptions(3)) {
    expect(o.yAxis).toMatchObject({ min: 0, max: 150, interval: 50 });
    expect(o.series[1].yAxisIndex).toBeUndefined();
  }
});

test('withALegendTheLineOfEachSmallChartIsThatRegionsTotal', async () => {
  const on = await show(RATED, 'lineStackedColumnComboChart', { ...COMBO, Series: 'size' });
  await waitFor(() => expect(names(on)).toHaveLength(3));
  const drawn = await drawnOptions(3);
  // Large, small, and the line, in every one of them and in the same colours.
  for (const o of drawn) {
    expect(o.series.map((s: { name: string }) => s.name)).toEqual(['L', 'S', 'Average of rate']);
    expect(o.series.map((s: { color?: string; itemStyle?: { color: string } }) => s.color ?? s.itemStyle!.color)).toEqual(drawn[0].series.map((s: { color?: string; itemStyle?: { color: string } }) => s.color ?? s.itemStyle!.color));
  }
  expect(drawn.map((o) => o.series[2].data)).toEqual([['-', 1], [2.5, 2], [3, 5]]);
});

test('exportingWritesEveryRegionWithItsNameFirst', async () => {
  const on = await show(CSV, 'clusteredColumnChart', BARS);
  await waitFor(() => expect(names(on)).toHaveLength(3));
  fireEvent.click(within(on()).getByRole('button', { name: /^More options/ }));
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Export data (Excel)' })); });
  const [, columns, rows] = h.exportData.mock.calls.at(-1) as [string, { key: string; header: string }[], Record<string, unknown>[]];
  expect(columns.map((c) => c.header)).toEqual(['region', 'item', 'Sum of sold']);
  expect(rows.map((r) => columns.map((c) => r[c.key]))).toEqual([['East', 'Coffee', 5], ['North', 'Coffee', 40], ['North', 'Tea', 100], ['South', 'Coffee', 20], ['South', 'Tea', 10]]);
});

test('theBuilderKeepsTheFieldAndNeverGuessesOne', async () => {
  const { ds, v } = await data(CSV, 'clusteredColumnChart', BARS);
  const model = datasetModel(ds);
  const at = (r: Report) => r.pages[0].visuals.find((x) => x.name === v)!;
  const fields = (r: Report, role: string) => (at(r).roles[role] ?? []).map((p) => p.field.name);
  expect(autoTitle(at(ds.report))).toBe('Sum of sold by item and region');
  const line = changeType(ds.report, v, 'lineChart');
  expect([fields(line, 'Category'), fields(line, 'Series'), fields(line, 'Rows')]).toEqual([['item'], [], ['region']]);
  expect(at(changeType(ds.report, v, 'pieChart')).roles.Rows).toBeUndefined();
  expect(() => addField(ds.report, v, 'Rows', column('item'), model)).toThrow(/already shows item/);
  expect(() => setSort(ds.report, v, { field: column('region'), dir: 'asc' })).toThrow(/Small multiples/);
  expect(() => setFormat(ds.report, v, 'smallMultiplesLayout', 'columnCount', 9)).toThrow(/between 1 and 6/);
  // Ticking columns fills the axis and the legend, and never splits the chart.
  const plain = await data(CSV, 'clusteredColumnChart', { Category: 'item', Y: 'sold', Series: 'size' });
  expect(suggestRole(plain.ds.report.pages[0].visuals[0], column('region'), model)).not.toBe('Rows');
});
