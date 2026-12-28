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
import { saveOdx } from '../../src/data/odx';
import { datasetProject } from '../../src/data/workspace';
import type { RoomEvents } from '../../src/sync/live';
import { saveReport } from '../../src/sync/reports';

vi.mock('echarts/core', () => ({ use: vi.fn(), init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })) }));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

import { ReportView } from '../../src/ui/ReportView';
import { AccountContext, type Account } from '../../src/ui/account/context';

const engines: Engine[] = [];
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); });
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  for (const e of engines.splice(0)) await e.close().catch(() => {});
});

async function open(role?: 'viewer', inAccount = true) {
  const me = { id: 'ann', email: 'ann@example.com' };
  const store = memoryBackend(me);
  const engine = await createWasmEngine();
  engines.push(engine);
  const ds = createDataset(engine);
  await importCsv(ds, 'shop.csv', new TextEncoder().encode('name,price\nTea,2\n'));
  const made = addVisual(ds.report, ds.report.pages[0].name, 'clusteredColumnChart');
  ds.report = made.report;
  const row = await saveReport(store.backend, role ? 'bob' : 'ann', { name: 'Shop', bytes: await saveOdx(ds, { slicers: [], filters: [] }) });
  let live: RoomEvents | undefined;
  const commented = vi.fn();
  const account = {
    user: me, backend: async () => store.backend, signIn: vi.fn(), signOut: vi.fn(async () => {}), signOutOthers: vi.fn(async () => {}),
    joinRoom: async () => (_id: string, _me: unknown, events: RoomEvents) => { live = events; return { saved: vi.fn(), commented, leave: vi.fn() }; },
  } as unknown as Account;
  const cloud = { id: row.id, version: 1, userId: 'ann', name: 'Shop', ...(role ? { role } : {}) };
  function App() {
    const [project, setProject] = useState<LoadedProject>({ ...datasetProject(ds, 'Shop'), ...(inAccount ? { cloud } : {}) });
    return <ReportView project={project} grouping="indian" onProjectChange={setProject} />;
  }
  render(<App />, { wrapper: ({ children }: { children: ReactNode }) => <AccountContext.Provider value={account}>{children}</AccountContext.Provider> });
  return { store, id: row.id, visual: made.visual, page: ds.report.pages[0].name, commented, live: () => live! };
}
const pane = () => within(screen.getByRole('complementary', { name: 'Comments' }));
const write = (label: string, text: string) => fireEvent.change(pane().getByRole('textbox', { name: label }), { target: { value: text } });
const press = (name: string | RegExp) => fireEvent.click(pane().getByRole('button', { name }));

test('writeReplyFinishAndDelete', async () => {
  const { store, visual, page, commented } = await open();
  fireEvent.click(await screen.findByRole('button', { name: 'Comments' }));
  write('Write a comment', '  Is this <b>right</b>?  ');
  press('Comment');
  await pane().findByText('Is this <b>right</b>?');
  expect(store.comments()[0]).toMatchObject({ page, about: 'Page 1', body: 'Is this <b>right</b>?' });
  expect(commented).toHaveBeenCalledTimes(1);
  expect((pane().getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  // On the selected visual.
  fireEvent.click(document.querySelector(`.odx-shell__stage [data-visual="${visual}"]`)!);
  write('Write a comment', 'Wrong year');
  fireEvent.keyDown(pane().getByRole('textbox'), { key: 'Enter', ctrlKey: true });
  await pane().findByText('Wrong year');
  expect(store.comments()[1].visual).toBe(visual);
  screen.getByRole('button', { name: 'Comments, 2 open' });
  // Newest first: the reply goes to the one about the visual.
  fireEvent.click(pane().getAllByRole('button', { name: 'Reply' })[0]);
  write('Write a reply', 'Fixed');
  fireEvent.click(within(pane().getByRole('textbox', { name: 'Write a reply' }).parentElement!).getByRole('button', { name: 'Reply' }));
  await pane().findByText('Fixed');
  expect(store.comments()[2]).toMatchObject({ reply_to: 'c2', visual });
  fireEvent.click(pane().getAllByRole('button', { name: 'Mark as done' })[0]);
  await waitFor(() => expect(pane().queryByText('Wrong year')).toBeNull());
  fireEvent.click(pane().getByLabelText('Show done (1)'));
  press('Open again');
  await waitFor(() => expect(store.comments()[1].resolved).toBe(false));
  press(/^Delete the comment "Wrong year"/);
  const ask = await screen.findByRole('dialog', { name: 'Delete this comment?' });
  expect(ask.textContent).toContain('and its reply');
  expect(store.comments()).toHaveLength(3);
  fireEvent.click(within(ask).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(store.comments().map((c) => c.id)).toEqual(['c1']));
}, 30000);

test('aViewerWritesButDoesNotFinishOrDeleteOthersAndNewWordsArriveLive', async () => {
  const { store, id, live, page } = await open('viewer');
  fireEvent.click(await screen.findByRole('button', { name: 'Comments' }));
  await pane().findByText('No comments yet.');
  await waitFor(() => expect(live()).toBeTruthy());
  store.say({ id: 'x', report_id: id, page, visual: 'gone', about: 'Old chart', body: 'Hello', user_id: 'bob', author: 'bob@example.com', created_at: '2026-01-01T00:00:00Z', resolved: false });
  live().commented!();
  await pane().findByText('Hello');
  pane().getByText('bob@example.com');
  pane().getByText(/no longer in the report/);
  expect(pane().queryByRole('button', { name: 'Mark as done' })).toBeNull();
  expect(pane().queryByRole('button', { name: /^Delete/ })).toBeNull();
  pane().getByRole('button', { name: 'Reply' });
}, 30000);

test('whatWentWrongIsSaidAndTheWordsAreKept', async () => {
  const { store } = await open();
  fireEvent.click(await screen.findByRole('button', { name: 'Comments' }));
  store.backend.addComment = async () => { throw new Error('No connection'); };
  write('Write a comment', 'Long thought');
  press('Comment');
  await pane().findByText('No connection');
  expect((pane().getByRole('textbox') as HTMLTextAreaElement).value).toBe('Long thought');
  // Closed and opened again, as when a newer version of the report loads.
  fireEvent.click(screen.getByRole('button', { name: 'Comments' }));
  fireEvent.click(screen.getByRole('button', { name: 'Comments' }));
  expect((pane().getByRole('textbox') as HTMLTextAreaElement).value).toBe('Long thought');
}, 30000);

test('aReportOnlyOnThisComputerHasNoComments', async () => {
  await open(undefined, false);
  await screen.findByRole('button', { name: 'File' });
  expect(screen.queryByRole('button', { name: /^Comments/ })).toBeNull();
}, 30000);
