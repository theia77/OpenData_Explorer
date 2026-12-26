// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { Engine } from '../../src/engine/engine';
import { createDataset } from '../../src/data/dataset';
import { datasetProject } from '../../src/data/workspace';
import { saveReport } from '../../src/sync/reports';
import { memoryBackend } from '../helpers/memoryBackend';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  init: vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), on: vi.fn() })),
}));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {}, ScatterChart: {}, CustomChart: {} }));
vi.mock('echarts/components', () => ({ GridComponent: {}, TooltipComponent: {}, LegendComponent: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

const odx = vi.hoisted(() => ({ saveOdx: vi.fn(async () => new Uint8Array([1, 2, 3])), openOdx: vi.fn() }));
vi.mock('../../src/data/odx', async (orig) => ({ ...(await orig<typeof import('../../src/data/odx')>()), ...odx }));
const target = vi.hoisted(() => ({ write: vi.fn(async () => {}), pick: vi.fn() }));
vi.mock('../../src/app/saveFile', () => ({ pickSaveTarget: target.pick }));

import { ReportView } from '../../src/ui/ReportView';
import { OpenScreen } from '../../src/ui/OpenScreen';
import { AccountContext, type Account } from '../../src/ui/account/context';

const engine: Engine = {
  exec: () => new Promise(() => {}),
  query: () => new Promise(() => {}),
  registerFile: async () => {},
  close: async () => {},
};
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const store = memoryBackend();
const account = (user?: string): Account => ({
  user: user ? { id: user, email: `${user}@example.com` } : undefined,
  backend: async () => store.backend,
  signIn: vi.fn(),
  signOut: vi.fn(async () => {}),
  signOutOthers: vi.fn(async () => {}),
});
const within_ = (a: Account) => ({ wrapper: ({ children }: { children: ReactNode }) => <AccountContext.Provider value={a}>{children}</AccountContext.Provider> });
const project = () => datasetProject(createDataset(engine), 'sales');
const badge = () => document.querySelector('.odx-appheader__badge')!.textContent;
const click = (name: string | RegExp, role = 'button') => act(async () => { fireEvent.click(screen.getByRole(role, { name })); });
const answer = async (title: string | RegExp, button: string) => {
  const dialog = await screen.findByRole('dialog', { name: title });
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: button })); });
};
const reset = () => { store.rows.clear(); store.files.clear(); };

test('signedOutOffersSignInAndListsNothing', async () => {
  reset();
  const a = account();
  render(<OpenScreen createEngine={async () => engine} onLoaded={() => {}} />, within_(a));
  await click('Sign in');
  expect(a.signIn).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('In your account')).toBeNull();
});

test('savingToTheAccountAsksOnceThenSaveUpdatesIt', async () => {
  reset();
  render(<ReportView project={project()} grouping="indian" />, within_(account('ann')));
  await click('Save to account');
  expect(store.rows.size).toBe(0);
  await answer('Save to your account?', 'Upload');
  await waitFor(() => expect(badge()).toBe('Saved to account'));
  const [first] = [...store.rows.values()];
  expect([first.name, first.version]).toEqual(['sales', 1]);

  await click('Save');
  await waitFor(() => expect([...store.rows.values()][0].version).toBe(2));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(target.pick).not.toHaveBeenCalled();
});

test('decliningTheUploadSendsNothing', async () => {
  reset();
  render(<ReportView project={project()} grouping="indian" />, within_(account('ann')));
  await click('Save to account');
  await answer('Save to your account?', 'Cancel');
  expect(store.files.size).toBe(0);
  expect(badge()).toBe('Not saved');
});

test('signedOutSaveToAccountAsksToSignIn', async () => {
  reset();
  const a = account();
  render(<ReportView project={project()} grouping="indian" />, within_(a));
  await click('Save to account');
  expect(a.signIn).toHaveBeenCalledTimes(1);
  expect(store.files.size).toBe(0);
});

test('aNewerCopyIsKeptAndThisOneSavedBesideIt', async () => {
  reset();
  const first = await saveReport(store.backend, 'ann', { name: 'sales', bytes: new Uint8Array([7]) });
  const newer = await saveReport(store.backend, 'ann', { name: 'sales', bytes: new Uint8Array([8]), ref: first });
  render(<ReportView project={{ ...project(), cloud: { id: first.id, version: 1, userId: 'ann', name: 'sales' } }} grouping="indian" />, within_(account('ann')));
  await click('Save');
  await answer('Changed on another device', 'Save as a copy');
  await waitFor(() => expect(store.rows.size).toBe(2));
  expect(store.files.get(newer.path)).toEqual(new Uint8Array([8]));
  expect([...store.rows.values()].map((r) => r.name).sort()).toEqual(['sales', 'sales (copy)']);
});

test('anotherPersonOnTheSameTabIsAskedBeforeAnythingIsUploaded', async () => {
  reset();
  render(<ReportView project={{ ...project(), cloud: { id: 'x', version: 1, userId: 'ann', name: 'sales' } }} grouping="indian" />, within_(account('bob')));
  await click('Save to account');
  await screen.findByRole('dialog', { name: 'Save to your account?' });
  expect(store.files.size).toBe(0);
});

test('theStartPageOpensAndDeletesAccountReports', async () => {
  reset();
  const row = await saveReport(store.backend, 'ann', { name: 'sales', bytes: new Uint8Array([7]) });
  const ds = createDataset(engine);
  odx.openOdx.mockResolvedValue({ ds, view: { slicers: [], filters: [] } });
  const onLoaded = vi.fn();
  render(<OpenScreen createEngine={async () => engine} onLoaded={onLoaded} />, within_(account('ann')));
  const open = await screen.findByRole('button', { name: /^Open sales/ }, { timeout: 10000 });
  await act(async () => { fireEvent.click(open); });
  await waitFor(() => expect(onLoaded).toHaveBeenCalled());
  expect(odx.openOdx.mock.calls[0][0]).toEqual(new Uint8Array([7]));
  expect(onLoaded.mock.calls[0][0].cloud).toEqual({ id: row.id, version: 1, userId: 'ann', name: 'sales' });

  await click('Delete sales from your account');
  await answer('Delete sales?', 'Delete');
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Open sales/ })).toBeNull());
  expect([store.rows.size, store.files.size]).toEqual([0, 0]);
});
