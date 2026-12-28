// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Engine } from '../../src/engine/engine';
import type { LoadedProject } from '../../src/app/loadProject';
import type { Person, RoomEvents } from '../../src/sync/live';
import { createDataset } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import { saveReport, type ReportRow } from '../../src/sync/reports';
import { memoryBackend } from '../helpers/memoryBackend';

vi.mock('echarts/core', () => ({ use: vi.fn(), init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })) }));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));
const odx = vi.hoisted(() => ({ saveOdx: vi.fn(async () => new Uint8Array([1, 2, 3])), openOdx: vi.fn() }));
vi.mock('../../src/data/odx', async (orig) => ({ ...(await orig<typeof import('../../src/data/odx')>()), ...odx }));

import { ReportView } from '../../src/ui/ReportView';
import { AccountContext, type Account } from '../../src/ui/account/context';

const close = vi.fn(async () => {});
const engine: Engine = { exec: () => new Promise(() => {}), query: () => new Promise(() => {}), registerFile: async () => {}, close };
const store = memoryBackend();
let room: { me: Person; events: RoomEvents } | undefined;
const told = vi.fn();
const left = vi.fn();
const account = (id: string): Account => ({
  user: { id, email: `${id}@x.com` }, backend: async () => store.backend,
  signIn: vi.fn(), signOut: vi.fn(async () => {}), signOutOthers: vi.fn(async () => {}),
  joinRoom: async () => (_id, me, events) => { room = { me, events }; return { saved: told, commented: vi.fn(), leave: left }; },
});
const saved = { slicers: [], filters: [] };
const project = () => datasetProject(createDataset(engine), 'sales');
const onReload = vi.fn();
let row: ReportRow;
const show = async (extra: Partial<LoadedProject> = {}) => {
  const a = account('ann');
  const p = { ...project(), saved, cloud: { id: row.id, version: 1, userId: 'ann', name: 'sales' }, ...extra };
  await act(async () => { render(<AccountContext.Provider value={a}><ReportView project={p} grouping="indian" onReload={onReload} createEngine={async () => engine} /></AccountContext.Provider>); });
};
/** Someone else saves, and the room says so. */
const someoneSaves = async (size = 1) => {
  await saveReport(store.backend, 'ann', { name: 'sales', bytes: new Uint8Array(size), ref: row });
  await act(async () => { room!.events.changed(); });
};
beforeEach(async () => {
  row = await saveReport(store.backend, 'ann', { name: 'sales', bytes: new Uint8Array([7]) });
  odx.openOdx.mockImplementation(async () => ({ ds: createDataset(engine), view: saved }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); store.clear(); room = undefined; });

test('theHeaderShowsWhoElseIsHere', async () => {
  await show();
  expect(room!.me).toEqual({ id: 'ann', name: 'ann@x.com', role: 'owner' });
  expect(screen.queryByRole('button', { name: /report open/ })).toBeNull();
  await act(async () => { room!.events.people([{ id: 'b', name: 'Bob', role: 'editor' }]); });
  screen.getByRole('button', { name: 'Bob also has this report open' });
  const nine = Array.from({ length: 9 }, (_, i): Person => ({ id: `p${i}`, name: `Person ${i}`, role: 'viewer' }));
  await act(async () => { room!.events.people(nine); });
  const button = screen.getByRole('button', { name: '9 other people have this report open' });
  expect(button.textContent).toContain('+6');
  fireEvent.click(button);
  expect(within(screen.getByRole('dialog', { name: 'Also here now' })).getAllByRole('listitem')).toHaveLength(9);
  cleanup();
  expect(left).toHaveBeenCalled();
});

test('aNewerVersionComesInByItselfWhereThePersonWas', async () => {
  await show();
  fireEvent.click(screen.getByRole('button', { name: 'Model' }));
  await someoneSaves();
  await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
  const next = onReload.mock.calls[0][0] as LoadedProject;
  expect([next.cloud!.version, next.resume!.view]).toEqual([2, 'model']);
  expect(screen.queryByRole('button', { name: 'Load it' })).toBeNull();
  cleanup();

  // The reopened screen is where it was, counts as saved, and so never saves (and so never sets the others off).
  store.rows.get(row.id)!.version = 2;
  await show(next);
  expect(screen.getByText('Updated to the newest version')).toBeTruthy();
  expect(document.querySelector('.odx-appheader__badge')!.textContent).toBe('Saved to account');
  await new Promise((r) => setTimeout(r, 4500));
  expect([odx.saveOdx.mock.calls.length, told.mock.calls.length]).toEqual([0, 0]);
}, 20000);

test('unsavedChangesAreNeverReplacedWithoutAsking', async () => {
  await show({ saved: undefined }); // nothing saved from here yet: unsaved
  await someoneSaves();
  await screen.findByRole('button', { name: 'Load it' });
  screen.getByRole('button', { name: 'Keep mine as a copy' });
  expect(onReload).not.toHaveBeenCalled();
});

test('aBigReportIsOfferedNotFetched', async () => {
  await show();
  await someoneSaves(10 * 1024 * 1024 + 1);
  fireEvent.click(await screen.findByRole('button', { name: 'Load it' }));
  await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
  expect(onReload.mock.calls[0][0].resume).toBeUndefined();
});

test('itWaitsForAnOpenDialogThenOffersAButton', async () => {
  await show();
  await act(async () => { room!.events.people([{ id: 'b', name: 'Bob', role: 'editor' }]); });
  fireEvent.click(screen.getByRole('button', { name: /report open/ }));
  vi.useFakeTimers();
  await saveReport(store.backend, 'ann', { name: 'sales', bytes: new Uint8Array([9]), ref: row });
  await act(async () => { room!.events.changed(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
  expect([onReload.mock.calls.length, screen.queryByRole('button', { name: 'Load it' })]).toEqual([0, null]);
  await act(async () => { await vi.advanceTimersByTimeAsync(7000); });
  screen.getByRole('button', { name: 'Load it' });
  expect(onReload).not.toHaveBeenCalled();
});

test('somethingStartedWhileItLoadsKeepsThePersonsScreen', async () => {
  await show();
  let finish = () => {};
  odx.openOdx.mockImplementation(() => new Promise((r) => { finish = () => r({ ds: createDataset(engine), view: saved }); }));
  await someoneSaves();
  await waitFor(() => expect(odx.openOdx).toHaveBeenCalled());
  await act(async () => { fireEvent.pointerDown(document.body); finish(); });
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1)); // the copy it loaded is let go
  expect(onReload).not.toHaveBeenCalled();
  fireEvent.pointerUp(document.body);
});

test('savingTellsTheOthers', async () => {
  await show({ saved: undefined });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
  await waitFor(() => expect(told).toHaveBeenCalledTimes(1));
  expect(store.rows.get(row.id)!.version).toBe(2);
});
