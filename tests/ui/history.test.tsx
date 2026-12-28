// @vitest-environment jsdom
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createWasmEngine } from '../helpers/wasmEngine';
import { memoryBackend } from '../helpers/memoryBackend';
import type { Engine } from '../../src/engine/engine';
import type { LoadedProject } from '../../src/app/loadProject';
import { addVisual } from '../../src/builder/report';
import { createDataset, importCsv } from '../../src/data/dataset';
import { openOdx, saveOdx } from '../../src/data/odx';
import { datasetProject } from '../../src/data/workspace';
import { saveReport } from '../../src/sync/reports';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

import { ReportView } from '../../src/ui/ReportView';
import { AccountContext, type Account } from '../../src/ui/account/context';

const engines: Engine[] = [];
const createEngine = async () => { const e = await createWasmEngine(); engines.push(e); return e; };
const NO_VIEW = { slicers: [], filters: [] };
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); });
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  for (const e of engines.splice(0)) await e.close().catch(() => {});
});

/** A report saved twice: first with one table, now with two. The open one has a visual that is not saved. */
async function open(role?: 'viewer') {
  const store = memoryBackend();
  const ds = createDataset(await createEngine());
  const enc = (s: string) => new TextEncoder().encode(s);
  await importCsv(ds, 'shop.csv', enc('name,price\nTea,2\n'));
  const first = await saveReport(store.backend, 'ann', { name: 'Shop', bytes: await saveOdx(ds, NO_VIEW) });
  await importCsv(ds, 'city.csv', enc('city\nPune\n'));
  const second = await saveReport(store.backend, 'ann', { name: 'Shop', bytes: await saveOdx(ds, NO_VIEW), ref: first, keep: true });
  ds.report = addVisual(ds.report, ds.report.pages[0].name, 'clusteredColumnChart').report;
  const account = {
    user: { id: 'ann', email: 'ann@example.com' }, backend: async () => store.backend,
    signIn: vi.fn(), signOut: vi.fn(async () => {}), signOutOthers: vi.fn(async () => {}),
  } as Account;
  const cloud = { id: first.id, version: second.version, userId: 'ann', name: 'Shop', ...(role ? { role } : {}) };
  function App() {
    const [p, setP] = useState<{ n: number; project: LoadedProject }>({ n: 0, project: { ...datasetProject(ds, 'Shop'), cloud } });
    return (
      <ReportView
        key={p.n} project={p.project} grouping="indian" createEngine={createEngine}
        onProjectChange={(project) => setP({ n: p.n, project })} onReload={(project) => setP({ n: p.n + 1, project })}
      />
    );
  }
  render(<App />, { wrapper: ({ children }: { children: ReactNode }) => <AccountContext.Provider value={account}>{children}</AccountContext.Provider> });
  return { store, id: first.id, old: first.path };
}
const menu = () => fireEvent.click(screen.getByRole('button', { name: 'File' }));

test('anEarlierVersionComesBackAndWhatWasThereIsKept', async () => {
  const { store, id, old } = await open();
  menu();
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Version history' }));
  const dialog = await screen.findByRole('dialog', { name: 'Version history of Shop' });
  await within(dialog).findByText(/ann@example.com/);
  const before = store.files.get(old);
  fireEvent.click(within(dialog).getByRole('button', { name: /^Restore the version of/ }));
  const ask = await screen.findByRole('dialog', { name: 'Restore this version?' });
  expect(store.rows.get(id)!.version).toBe(2);
  fireEvent.click(within(ask).getByRole('button', { name: 'Restore' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 15000 });
  const row = store.rows.get(id)!;
  expect(row.version).toBe(4); // the unsaved change was saved, then replaced
  expect(store.files.get(row.path)).toEqual(before);
  expect(document.querySelector('.odx-appheader__badge')!.textContent).toBe('Saved to account');
  // The visual that was not saved is in the history.
  const newest = [...store.versions.values()].at(-1)!;
  const { ds } = await openOdx(store.files.get(newest.path)!, createEngine);
  expect([ds.tables.length, ds.report.pages[0].visuals.length]).toEqual([2, 1]);
}, 40000);

test('aDamagedVersionChangesNothing', async () => {
  const { store, id, old } = await open();
  store.files.set(old, new Uint8Array([1]));
  menu();
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Version history' }));
  fireEvent.click(await screen.findByRole('button', { name: /^Restore the version of/ }));
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'Restore this version?' })).getByRole('button', { name: 'Restore' }));
  await screen.findByText(/damaged/);
  expect(store.rows.get(id)!.version).toBe(2);
}, 40000);

test('aViewerSeesNoHistory', async () => {
  await open('viewer');
  menu();
  await screen.findByRole('menuitem', { name: 'Save' });
  expect(screen.queryByRole('menuitem', { name: 'Version history' })).toBeNull();
}, 40000);
