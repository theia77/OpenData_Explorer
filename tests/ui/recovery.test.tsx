// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createWasmEngine } from '../helpers/wasmEngine';
import { memoryShelf } from '../helpers/memoryShelf';
import type { Engine } from '../../src/engine/engine';
import type { LoadedProject } from '../../src/app/loadProject';
import { createDataset, importCsv } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import { useShelf } from '../../src/app/recovery';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));
vi.mock('../../src/app/saveFile', () => ({ pickSaveTarget: async () => ({ write: async () => {} }) }));

import { ReportView } from '../../src/ui/ReportView';
import { OpenScreen } from '../../src/ui/OpenScreen';

const engines: Engine[] = [];
const createEngine = async () => { const e = await createWasmEngine(); engines.push(e); return e; };
let kept: ReturnType<typeof memoryShelf>;
beforeEach(() => {
  kept = memoryShelf();
  useShelf(kept.shelf);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
});
afterEach(async () => {
  cleanup();
  useShelf(undefined);
  vi.unstubAllGlobals();
  for (const e of engines.splice(0)) await e.close().catch(() => {});
});

function App({ initial }: { initial?: LoadedProject }) {
  const [project, setProject] = useState<LoadedProject | null>(initial ?? null);
  return project
    ? <ReportView project={project} grouping="indian" onProjectChange={setProject} onHome={() => setProject(null)} />
    : <OpenScreen createEngine={createEngine} onLoaded={setProject} />;
}
async function shop() {
  const ds = createDataset(await createEngine());
  await importCsv(ds, 'shop.csv', new TextEncoder().encode('name,price\nTea,2\nCake,3\n'));
  return datasetProject(ds, 'My shop');
}
const copied = () => waitFor(() => expect(kept.copies.size).toBe(1), { timeout: 8000 });

test('workThatWasNotSavedIsOfferedAndComesBackNotSaved', async () => {
  const { unmount } = render(<App initial={await shop()} />);
  await copied();
  unmount(); // the app stops
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Recover My shop' }));
  await waitFor(() => expect(document.querySelector('.odx-appheader__badge')?.textContent).toBe('Not saved'), { timeout: 8000 });
  expect(screen.getAllByText('My shop').length).toBeGreaterThan(0);
  expect(kept.copies.size).toBe(1); // still there until it is saved
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(kept.copies.size).toBe(0), { timeout: 8000 });
}, 30000);

test('leavingOnPurposeDropsTheCopy', async () => {
  render(<App initial={await shop()} />);
  await copied();
  fireEvent.click(document.querySelector<HTMLElement>('.odx-appheader button[aria-label="Home"]') ?? screen.getAllByRole('button', { name: 'Home' })[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Leave' }));
  await waitFor(() => expect(kept.copies.size + kept.rows.size).toBe(0));
}, 30000);

test('aCopyIsDiscardedOnlyAfterAsking', async () => {
  const { unmount } = render(<App initial={await shop()} />);
  await copied();
  unmount();
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Discard My shop' }));
  const ask = await screen.findByRole('dialog', { name: 'Discard unsaved work?' });
  expect(kept.copies.size).toBe(1);
  fireEvent.click(within(ask).getByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(screen.queryByText('Recover unsaved work')).toBeNull());
  expect(kept.copies.size).toBe(0);
}, 30000);

test('aReportThatCannotBeCopiedSaysSoOnce', async () => {
  kept.shelf.put = async () => { throw new Error('full'); };
  render(<App initial={await shop()} />);
  await screen.findByText(/recovery copy could not be kept/, {}, { timeout: 8000 });
}, 30000);
