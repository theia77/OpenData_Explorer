// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { createNodeEngine } from '../helpers/nodeEngine';
import { findPbipProjects } from '../../src/project/pbip';
import { loadProject } from '../../src/app/loadProject';
import { createDataset, importCsv } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import type { Engine } from '../../src/engine/engine';
import { cellText } from '../../src/ui/data/cell';
import { ROW_HEIGHT } from '../../src/ui/data/DataGrid';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

import { ReportView } from '../../src/ui/ReportView';

const engines: { close(): Promise<void> }[] = [];
const enc = (s: string) => new TextEncoder().encode(s);
async function newDataset() {
  const e = await createNodeEngine();
  engines.push(e);
  return createDataset(e);
}

beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); });
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as { matchMedia?: unknown }).matchMedia;
  while (engines.length) await engines.pop()!.close();
});

/** Gives every element a fixed client height (jsdom has no layout). */
function mockHeight(h: number) {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(h);
}
const exportButton = () => screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement;

test('cellTextRules', () => {
  expect(cellText(null)).toBe('');
  expect(cellText(true)).toBe('True');
  expect(cellText(false)).toBe('False');
  expect(cellText(12.5)).toBe('12.5');
  expect(cellText('2020-03-04T00:00:00')).toBe('2020-03-04');
  expect(cellText('2020-03-04T05:06:07')).toBe('2020-03-04 05:06:07');
  expect(cellText('2020-03-04T05:06:07.5')).toBe('2020-03-04 05:06:07.5');
  expect(cellText('Tea')).toBe('Tea');
});

test('pbipDataViewReadOnly', async () => {
  const base = await fixtureFiles('tests/fixtures/flight');
  const [pbip] = await findPbipProjects(base);
  const engine = await createNodeEngine();
  engines.push(engine);
  const bytes = new Uint8Array(await fs.readFile('tests/fixtures/flight_sample.csv'));
  const project = await loadProject(base, pbip, engine, async () => bytes, () => {});
  render(<ReportView project={project} grouping="indian" />);
  expect(screen.getByRole('navigation', { name: 'Pages' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Data' }));
  const tables = within(screen.getByRole('navigation', { name: 'Tables' }));
  const buttons = tables.getAllByRole('button');
  expect(buttons).toHaveLength(project.model.tables.length);
  expect(buttons[0].getAttribute('aria-current')).toBe('true');
  const first = project.model.tables[0];
  const region = screen.getByRole('region', { name: `${first.name} data` });
  const headers = within(region).getAllByRole('columnheader');
  expect(headers.map((h) => h.querySelector('.odx-grid__name')?.textContent).filter(Boolean)).toEqual(first.columns.map((c) => c.name));
  expect(within(region).getAllByText(/Text|Whole number|Decimal number|Date\/time|True\/False|Fixed decimal number/).length).toBeGreaterThan(0);
  await waitFor(() => expect(region.querySelectorAll('.odx-grid__row').length).toBeGreaterThan(0));
  await waitFor(() => expect(region.querySelector('.odx-grid__row .odx-grid__cell:nth-child(2)')?.textContent).not.toBe(''));
  expect(screen.queryByText(/Rename/)).toBeNull();
});

test('statusCounts', async () => {
  const ds = await newDataset();
  await importCsv(ds, 'shop.csv', enc('id,name,price\n1,Tea,2.5\n2,Café,3\n'));
  render(<ReportView project={datasetProject(ds, 'shop')} grouping="indian" />);
  await waitFor(() => expect(screen.getByText('shop: 2 rows, 3 columns')).toBeTruthy());
  expect(screen.getByRole('region', { name: 'shop data' })).toBeTruthy();
});

test('virtualPages', async () => {
  const ds = await newDataset();
  const csv = 'id\n' + Array.from({ length: 1000 }, (_, i) => i + 1).join('\n') + '\n';
  await importCsv(ds, 'big.csv', enc(csv));
  const seen: string[] = [];
  const engine: Engine = { ...ds.engine, query: (sql) => { seen.push(sql); return ds.engine.query(sql); } };
  const project = { ...datasetProject(ds, 'big'), engine };
  mockHeight(280);
  render(<ReportView project={project} grouping="indian" />);
  const region = await screen.findByRole('region', { name: 'big data' });
  await waitFor(() => expect(screen.getByText('big: 1,000 rows, 1 column')).toBeTruthy());
  await act(async () => {
    region.scrollTop = 14000;
    fireEvent.scroll(region);
  });
  await waitFor(() => expect(within(region).getByText('501')).toBeTruthy());
  expect(seen.some((s) => s.includes('OFFSET 400'))).toBe(true);
  await waitFor(() => expect(within(region).getAllByText('501').length).toBe(2)); // row number and its value
  expect(ROW_HEIGHT).toBe(28);
});

test('unsupportedTableBanner', async () => {
  const ds = await newDataset();
  await importCsv(ds, 'shop.csv', enc('id,name\n1,Tea\n'));
  const project = datasetProject(ds, 'shop');
  project.model.unsupported = [{ where: 'table shop', reason: 'Column name had values that could not be read' }];
  render(<ReportView project={project} grouping="indian" />);
  const banner = await screen.findAllByText('Column name had values that could not be read');
  expect(banner.length).toBeGreaterThan(0);
  expect(document.querySelector('.odx-dataview__banner .odx-banner--warning')).toBeTruthy();
  expect(within(screen.getByRole('navigation', { name: 'Tables' })).getByLabelText('Has a warning')).toBeTruthy();
});

test('emptyReportState', async () => {
  const ds = await newDataset();
  await importCsv(ds, 'shop.csv', enc('id\n1\n'));
  render(<ReportView project={datasetProject(ds, 'shop')} grouping="indian" />);
  fireEvent.click(screen.getByRole('button', { name: 'Report' }));
  expect(screen.getByText('No report yet')).toBeTruthy();
  expect(screen.getByText('Your data is loaded. Building reports from it arrives in the next update; for now, explore it in the Data view.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Go to Data view' }));
  expect(screen.getByRole('navigation', { name: 'Tables' })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'shop' }));
});

test('exportDisabledOnData', async () => {
  const ds = await newDataset();
  await importCsv(ds, 'shop.csv', enc('id\n1\n'));
  render(<ReportView project={datasetProject(ds, 'shop')} grouping="indian" />);
  expect(exportButton().disabled).toBe(true);
  expect(exportButton().title).toBe('Export is available in the Report view');
});
