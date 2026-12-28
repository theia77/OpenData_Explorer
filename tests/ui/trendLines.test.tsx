// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as echarts from 'echarts/core';
import { createNodeEngine } from '../helpers/nodeEngine';
import type { LoadedProject } from '../../src/app/loadProject';
import { addField, addVisual, type BuilderVisualType } from '../../src/builder/report';
import { setForecast, setFormat, setTrend } from '../../src/builder/format';
import { createDataset, datasetModel, importCsv } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import type { Report } from '../../src/report/types';

vi.mock('echarts/core', () => ({ use: vi.fn(), init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })) }));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));
import { ReportView } from '../../src/ui/ReportView';

const engines: { close(): Promise<void> }[] = [];
beforeEach(() => {
  vi.mocked(echarts.init).mockClear();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(async () => { cleanup(); vi.unstubAllGlobals(); while (engines.length) await engines.pop()!.close(); });

function Harness({ initial }: { initial: LoadedProject }) {
  const [project, setProject] = useState(initial);
  return <ReportView project={project} grouping="international" onProjectChange={setProject} />;
}
const CSV = `month,shop,size,sold\n${Array.from({ length: 12 }, (_, i) => `2024-${String(i + 1).padStart(2, '0')}-01,Shop ${i},${i + 1},${100 + 10 * i}`).join('\n')}\n`;
async function page(type: BuilderVisualType, wells: Record<string, string>, change: (r: Report, v: string) => Report = (r) => r) {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'sales.csv', new TextEncoder().encode(CSV));
  const a = addVisual(ds.report, 'page1', type);
  ds.report = a.report;
  for (const [role, name] of Object.entries(wells)) ds.report = addField(ds.report, a.visual, role, { kind: 'column', table: 'sales', name }, datasetModel(ds));
  ds.report = change(ds.report, a.visual);
  render(<Harness initial={datasetProject(ds, 'sales')} />);
  return a.visual;
}
const option = () => vi.mocked(echarts.init).mock.results.at(-1)?.value.setOption.mock.calls.at(-1)?.[0];
const ids = () => (option()?.series ?? []).map((s: { id?: string }) => s.id).filter(Boolean);
const notes = () => screen.queryAllByRole('note').map((n) => n.textContent);
const LINE = { Category: 'month', Y: 'sold' };

test('aForecastGoesOnPastTheLastMonthAndTheWordsSayWhatItIs', async () => {
  const v = await page('lineChart', LINE);
  await waitFor(() => expect(option()).toBeTruthy());
  expect(ids()).toEqual([]);
  fireEvent.pointerDown(document.querySelector(`.odx-shell__stage [data-visual="${v}"]`)!);
  fireEvent.click(document.querySelector(`.odx-shell__stage [data-visual="${v}"]`)!);
  fireEvent.click(await screen.findByRole('tab', { name: /format/i }));
  fireEvent.click(await screen.findByLabelText('Show trend line'));
  await waitFor(() => expect(ids()).toEqual(['trend 0']));
  fireEvent.click(screen.getByLabelText('Show forecast'));
  await waitFor(() => expect(ids()).toEqual(['trend 0', 'forecast range', 'forecast']));
  const o = option();
  expect(o.xAxis.data).toHaveLength(18);
  const ahead = o.series.find((s: { id?: string }) => s.id === 'forecast').data;
  expect(ahead.slice(0, 11).every((x: unknown) => x === '-')).toBe(true);
  expect(ahead[11]).toBe(210);
  expect(ahead[17]).toBeCloseTo(270, 2);
  expect(notes().join()).toMatch(/forecast from 12 points.*95 in 100.*rough guide/);
  const said = o.tooltip.formatter([{ seriesType: 'line', dataIndex: 12 }]);
  expect(said).toMatch(/Forecast: <b>220/);
  expect(said).toContain('Range:');
  expect(o.tooltip.formatter([{ seriesType: 'line', dataIndex: 0 }])).toMatch(/: <b>100<\/b>.*Trend: <b>100/);
  fireEvent.click(screen.getByLabelText('Show forecast'));
  await waitFor(() => expect(ids()).toEqual(['trend 0']));
  expect(notes()).toEqual([]);
});

test('columnsAndScatterTakeATrendLineOnly', async () => {
  await page('scatterChart', { Category: 'shop', X: 'size', Y: 'sold' }, (r, v) => setTrend(r, v, true));
  await waitFor(() => expect(ids()).toEqual(['trend 0']));
  expect(option().series[1].data.map((p: number[]) => p.map((n) => Math.round(n)))).toEqual([[1, 100], [12, 210]]);
  cleanup();
  await page('clusteredColumnChart', LINE, (r, v) => {
    expect(() => setForecast(r, v, true)).toThrow(/has no forecast/);
    return setTrend(r, v, true);
  });
  // Columns over dates run from the oldest to the newest.
  await waitFor(() => expect(option().series[0].type).toBe('bar'));
  await waitFor(() => expect(ids()).toEqual(['trend 0']));
  expect(option().series.at(-1).data[0]).toBeCloseTo(100, 6);
});

test('namesAlongTheBottomGetTheReasonInsteadOfALine', async () => {
  await page('lineChart', { Category: 'shop', Y: 'sold' }, (r, v) => setForecast(setTrend(r, v, true), v, true));
  await waitFor(() => expect(notes()).toHaveLength(2));
  expect(ids()).toEqual([]);
  expect(notes().every((n) => n!.includes('not names'))).toBe(true);
});

test('settingsAreCheckedAndAPowerBiForecastIsNotRedrawnAsOurs', async () => {
  await page('lineChart', LINE, (r, v) => {
    expect(() => setFormat(r, v, 'forecast', 'points', 2.5)).toThrow(/whole number between 1 and 120/);
    return setFormat(r, v, 'forecast', 'show', true);
  });
  await waitFor(() => expect(option()).toBeTruthy());
  expect(ids()).toEqual([]);
});
