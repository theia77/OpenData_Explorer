// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createNodeEngine } from '../helpers/nodeEngine';
import { addField, addVisual, type BuilderVisualType } from '../../src/builder/report';
import { createDataset, datasetModel, importCsv } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';

const h = vi.hoisted(() => ({ exportData: vi.fn(async () => {}) }));
vi.mock('../../src/export/export', async (orig) => ({ ...(await orig<object>()), ...h }));
import { ReportView } from '../../src/ui/ReportView';

const engines: { close(): Promise<void> }[] = [];
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  if (!globalThis.CSS?.escape) vi.stubGlobal('CSS', { escape: (s: string) => s });
});
afterEach(async () => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); while (engines.length) await engines.pop()!.close(); });

async function open(type: BuilderVisualType, wells: Record<string, string[]>, csv = 'region,product,sold\nNorth,Tea,50\nNorth,Milk,10\nSouth,Tea,20\n') {
  const e = await createNodeEngine();
  engines.push(e);
  const ds = createDataset(e);
  await importCsv(ds, 'sales.csv', new TextEncoder().encode(csv));
  const a = addVisual(ds.report, 'page1', type);
  ds.report = a.report;
  for (const [role, names] of Object.entries(wells)) for (const name of names) ds.report = addField(ds.report, a.visual, role, { kind: 'column', table: 'sales', name }, datasetModel(ds));
  render(<ReportView project={datasetProject(ds, 'sales')} grouping="international" onProjectChange={() => {}} />);
  return () => document.querySelector<HTMLElement>(`.odx-shell__stage [data-visual="${a.visual}"]`)!;
}
type Call = ['xlsx' | 'csv', { header: string }[], Record<string, unknown>[], string];
const written = () => {
  const [kind, columns, rows] = h.exportData.mock.calls.at(-1) as unknown as Call;
  return { kind, headers: columns.map((c) => c.header), rows: rows.map((r) => columns.map((c) => r[(c as unknown as { key: string }).key])) };
};
async function fromMenu(on: () => HTMLElement, label = 'Export data (Excel)') {
  const z = on().style.zIndex;
  fireEvent.click(within(on()).getByRole('button', { name: /^More options/ }));
  expect(Number(on().style.zIndex)).toBeGreaterThan(Number(z)); // over its neighbours while open
  const item = screen.getByRole('menuitem', { name: label });
  expect(item.closest('.canvas')).toBeNull(); // or a page drawn small, as on a phone, would make the menu too small to read
  await act(async () => { fireEvent.click(item); });
}

test('home export writes the data of the selected visual', async () => {
  const on = await open('tableEx', { Values: ['region', 'sold'] });
  await waitFor(() => expect(on().textContent).toContain('North'));
  const menu = () => fireEvent.click(screen.getByRole('button', { name: 'Export' }));
  menu();
  expect(screen.getByRole('menuitem', { name: "Selected visual's data (Excel)" })).toHaveProperty('disabled', true);
  menu();
  fireEvent.click(on());
  menu();
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: "Selected visual's data (Excel)" })); });
  expect(written()).toEqual({ kind: 'xlsx', headers: ['region', 'Sum of sold'], rows: [['North', 60], ['South', 20]] });
});

test('rows past those drawn are exported too', async () => {
  const on = await open('tableEx', { Values: ['region', 'sold'] }, `region,product,sold\n${Array.from({ length: 1500 }, (_, i) => `R${i},Tea,1`).join('\n')}\n`);
  await waitFor(() => expect(on().textContent).toContain('R1'));
  await fromMenu(on, 'Export data (CSV)');
  expect(written().rows).toHaveLength(1500);
});

test('a decomposition tree exports its total and every split', async () => {
  const on = await open('decompositionTreeVisual', { Analyze: ['sold'], ExplainBy: ['region', 'product'] });
  const s = await waitFor(() => within(on()).getByRole('combobox', { name: 'Split Sum of sold by' }));
  fireEvent.change(s, { target: { value: '0' } });
  await waitFor(() => expect(within(on()).getByTitle('North: 60')).toBeTruthy());
  fireEvent.click(within(on()).getByTitle('North: 60'));
  fireEvent.change(await waitFor(() => within(on()).getByRole('combobox', { name: 'Split North by' })), { target: { value: '1' } });
  await waitFor(() => expect(within(on()).getByTitle('Tea: 50')).toBeTruthy());
  await fromMenu(on);
  expect(written()).toMatchObject({
    headers: ['Part of', 'Split by', 'Name', 'Sum of sold'],
    rows: [[null, null, 'Total', 80], [null, 'region', 'North', 60], [null, 'region', 'South', 20], ['region: North', 'product', 'Tea', 50], ['region: North', 'product', 'Milk', 10]],
  });
});

test('key influencers export the groups of every field, not only the last', async () => {
  const on = await open('keyDriversVisual', { Target: ['sold'], ExplainBy: ['region', 'product'] });
  await waitFor(() => expect(within(on()).getByRole('combobox')).toBeTruthy());
  await fromMenu(on);
  expect(new Set(written().rows.map((r) => r[0]))).toEqual(new Set(['region', 'product']));
});
