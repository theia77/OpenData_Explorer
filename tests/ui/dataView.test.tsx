// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { useState } from 'react';
import type { LoadedProject } from '../../src/app/loadProject';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { createNodeEngine } from '../helpers/nodeEngine';
import { findPbipProjects } from '../../src/project/pbip';
import { loadProject } from '../../src/app/loadProject';
import { createDataset, importCsv } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import type { Engine, Row } from '../../src/engine/engine';
import { cellText } from '../../src/ui/data/cell';
import { DataGrid, ROW_HEIGHT } from '../../src/ui/data/DataGrid';
import { DataView } from '../../src/ui/data/DataView';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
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
  const base = await fixtureFiles('tests/fixtures/parcel');
  const [pbip] = await findPbipProjects(base);
  const engine = await createNodeEngine();
  engines.push(engine);
  const bytes = new Uint8Array(await fs.readFile('tests/fixtures/parcel_sample.csv'));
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
  fireEvent.click(screen.getByRole('button', { name: 'Data' })); // datasets open in the Report view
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
  fireEvent.click(screen.getByRole('button', { name: 'Data' })); // datasets open in the Report view
  const region = await screen.findByRole('region', { name: 'big data' });
  await waitFor(() => expect(screen.getByText('big: 1,000 rows, 1 column')).toBeTruthy());
  await act(async () => {
    region.scrollTop = 17000;
    fireEvent.scroll(region);
  });
  await waitFor(() => expect(within(region).getByText('501')).toBeTruthy());
  expect(seen.some((s) => s.includes('OFFSET 400'))).toBe(true);
  await waitFor(() => expect(within(region).getAllByText('501').length).toBe(2)); // row number and its value
  expect(ROW_HEIGHT).toBe(34);
});

test('unsupportedTableBanner', async () => {
  const ds = await newDataset();
  await importCsv(ds, 'shop.csv', enc('id,name\n1,Tea\n'));
  const project = datasetProject(ds, 'shop');
  project.model.unsupported = [{ where: 'table shop', reason: 'Column name had values that could not be read' }];
  render(<ReportView project={project} grouping="indian" />);
  fireEvent.click(screen.getByRole('button', { name: 'Data' })); // datasets open in the Report view
  const banner = await screen.findAllByText('Column name had values that could not be read');
  expect(banner.length).toBeGreaterThan(0);
  expect(document.querySelector('.odx-dataview__banner .odx-banner--warning')).toBeTruthy();
  expect(within(screen.getByRole('navigation', { name: 'Tables' })).getByLabelText('Has a warning')).toBeTruthy();
});

test('emptyReportState', async () => {
  const ds = await newDataset();
  await importCsv(ds, 'shop.csv', enc('id\n1\n'));
  render(<ReportView project={datasetProject(ds, 'shop')} grouping="indian" />);
  // A dataset opens in the Report view, on an empty page with guidance.
  expect(screen.getByRole('heading', { name: 'Build your first visual' })).toBeTruthy();
  expect(screen.queryByText(/next update|coming soon|No report yet/i)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Data' }));
  expect(screen.getByRole('navigation', { name: 'Tables' })).toBeTruthy();
});

test('exportDisabledOnData', async () => {
  const ds = await newDataset();
  await importCsv(ds, 'shop.csv', enc('id\n1\n'));
  render(<ReportView project={datasetProject(ds, 'shop')} grouping="indian" />);
  fireEvent.click(screen.getByRole('button', { name: 'Data' })); // datasets open in the Report view
  expect(exportButton().disabled).toBe(true);
  expect(exportButton().title).toBe('Export is available in the Report view');
});

async function twoTables() {
  const ds = await newDataset();
  await importCsv(ds, 'a.csv', enc('x\n1\n2\n3\n'));
  await importCsv(ds, 'b.csv', enc('y\n1\n'));
  return ds;
}
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test('switchingTablesNeverShowsPreviousCount', async () => {
  const ds = await twoTables();
  const statuses: string[] = [];
  render(<DataView project={datasetProject(ds, 'p')} onStatus={(t) => statuses.push(t)} />);
  await waitFor(() => expect(statuses).toContain('a: 3 rows, 1 column'));
  fireEvent.click(screen.getByRole('button', { name: 'b' }));
  await waitFor(() => expect(statuses).toContain('b: 1 row, 1 column'));
  const forB = statuses.filter((t) => t.startsWith('b'));
  expect(forB.every((t) => t === 'b' || t === 'b: 1 row, 1 column')).toBe(true);
});

test('staleCountIsIgnoredAfterSwitching', async () => {
  const ds = await twoTables();
  const held = deferred<Row[]>();
  const engine: Engine = {
    ...ds.engine,
    query: (sql) => (sql.includes('COUNT(*)') && sql.includes('"a"') ? held.promise : ds.engine.query(sql)),
  };
  const statuses: string[] = [];
  render(<DataView project={{ ...datasetProject(ds, 'p'), engine }} onStatus={(t) => statuses.push(t)} />);
  fireEvent.click(screen.getByRole('button', { name: 'b' }));
  await waitFor(() => expect(statuses).toContain('b: 1 row, 1 column'));
  await act(async () => { held.resolve([{ n: 99 }]); await held.promise; });
  expect(statuses.some((t) => t.includes('99'))).toBe(false);
  expect(statuses[statuses.length - 1]).toBe('b: 1 row, 1 column');
});

test('gridRemeasuresWhenItsContainerResizes', async () => {
  const ds = await newDataset();
  await importCsv(ds, 'big.csv', enc('id\n' + Array.from({ length: 300 }, (_, i) => i + 1).join('\n') + '\n'));
  let callback: () => void = () => {};
  const observed: Element[] = [];
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: () => void) { callback = cb; }
    observe(el: Element) { observed.push(el); }
    disconnect() { disconnect(); }
  });
  let height = 56;
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => height);
  const view = render(<DataGrid engine={ds.engine} table="big" columns={[{ name: 'id', type: 'int64' }]} />);
  const region = await screen.findByRole('region', { name: 'big data' });
  expect(observed).toEqual([region]);
  await waitFor(() => expect(region.querySelectorAll('.odx-grid__row').length).toBeGreaterThan(0));
  const before = region.querySelectorAll('.odx-grid__row').length;
  height = 2800;
  await act(async () => { callback(); });
  expect(region.querySelectorAll('.odx-grid__row').length).toBeGreaterThan(before + 50);
  view.unmount();
  expect(disconnect).toHaveBeenCalled();
});

test('dataViewWithoutTables', async () => {
  const ds = await newDataset();
  render(<ReportView project={datasetProject(ds, 'empty')} grouping="indian" />);
  expect(screen.getByText('This dataset has no tables yet.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Data' }));
  expect(screen.getByText('This project has no tables.')).toBeTruthy();
});

/** A shop dataset whose first page read is held; renames through the UI keep the held engine wrapper. */
async function heldPageShop() {
  const base = await newDataset();
  // Shaping statements wait on `gate` while it is closed, so a test can act mid-rebuild.
  const gate = { closed: false, waiting: [] as (() => void)[] };
  const gated: Engine = {
    ...base.engine,
    query: async (sql) => {
      if (gate.closed) await new Promise<void>((r) => gate.waiting.push(r));
      return base.engine.query(sql);
    },
    exec: async (sql) => {
      if (gate.closed) await new Promise<void>((r) => gate.waiting.push(r));
      return base.engine.exec(sql);
    },
  };
  const ds = { ...base, engine: gated };
  await importCsv(ds, 'shop.csv', enc('id,name\n1,Tea\n'));
  const held = deferred<Row[]>();
  let first = true;
  const engine: Engine = {
    ...gated,
    query: (sql) => {
      if (first && sql.includes('LIMIT')) { first = false; return held.promise; }
      return gated.query(sql);
    },
  };
  function Harness() {
    const [p, setP] = useState<LoadedProject>({ ...datasetProject(ds, 'shop'), engine });
    return <ReportView project={p} grouping="indian" onProjectChange={(n) => setP({ ...n, engine })} />;
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Data' })); // datasets open in the Report view
  await screen.findByRole('region', { name: 'shop data' });
  await waitFor(() => expect(first).toBe(false));
  const rename = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Column options for name' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'Product' } });
    gate.closed = true;
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Rename' }));
  };
  const release = () => { gate.closed = false; gate.waiting.splice(0).forEach((r) => r()); };
  return { held, rename, release };
}

test('stalePageIsIgnoredAfterARebuild', async () => {
  const { held, rename, release } = await heldPageShop();
  rename();
  release();
  await waitFor(() => expect(document.querySelector('.odx-grid__headcell:nth-child(3) .odx-grid__name')?.textContent).toBe('Product'));
  await waitFor(() => expect(screen.getAllByText('Tea').length).toBeGreaterThan(0)); // the rebuilt table has loaded
  await act(async () => { held.resolve([{ id: 'STALE', name: 'STALE', Product: 'STALE' }]); await held.promise; });
  expect(screen.queryByText('STALE')).toBeNull();
  expect(screen.getAllByText('Tea').length).toBeGreaterThan(0);
});

test('readErrorDuringARebuildIsIgnored', async () => {
  const { held, rename, release } = await heldPageShop();
  rename(); // the rebuild is now waiting on the gate
  await act(async () => { held.reject(new Error('Table shop does not exist')); await held.promise.catch(() => {}); });
  expect(screen.queryByText('Could not read this table')).toBeNull();
  release();
  await waitFor(() => expect(document.querySelector('.odx-grid__headcell:nth-child(3) .odx-grid__name')?.textContent).toBe('Product'));
  expect(screen.queryByText('Could not read this table')).toBeNull();
});

test('numberColumnsAreRightAligned', async () => {
  const ds = await newDataset();
  await importCsv(ds, 'mixed.csv', enc('name,amount\nTea,12.5\nCoffee,3\n'));
  mockHeight(280);
  render(<ReportView project={datasetProject(ds, 'mixed')} grouping="indian" />);
  fireEvent.click(screen.getByRole('button', { name: 'Data' }));
  const region = await screen.findByRole('region', { name: 'mixed data' });
  await waitFor(() => expect(within(region).getByText('12.5')).toBeTruthy());
  expect(within(region).getByText('12.5').classList.contains('odx-grid__cell--num')).toBe(true);
  expect(within(region).getByText('Tea').classList.contains('odx-grid__cell--num')).toBe(false);
  const heads = within(region).getAllByRole('columnheader');
  expect(heads.find((h) => h.textContent?.startsWith('amount'))!.classList.contains('odx-grid__cell--num')).toBe(true);
});
