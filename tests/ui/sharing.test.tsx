// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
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
import { AccountButton } from '../../src/ui/account/AccountButton';
import { HowToUse } from '../../src/ui/shell/HowToUse';
import chapters from '../../src/ui/shell/demoChapters.json';
import { AccountContext, type Account } from '../../src/ui/account/context';

const engine: Engine = { exec: () => new Promise(() => {}), query: () => new Promise(() => {}), registerFile: async () => {}, close: async () => {} };
const store = memoryBackend();
const account = (id: string): Account => ({
  user: { id, email: `${id}@x.com`, name: 'Ann Lee', joined: '2026-12-01T00:00:00Z' },
  backend: async () => store.backend, signIn: vi.fn(), signOut: vi.fn(async () => {}), signOutOthers: vi.fn(async () => {}),
});
const as = (a: Account) => ({ wrapper: ({ children }: { children: ReactNode }) => <AccountContext.Provider value={a}>{children}</AccountContext.Provider> });
const saved = { slicers: [], filters: [] };
const project = () => datasetProject(createDataset(engine), 'sales');
const badge = () => document.querySelector('.odx-appheader__badge')!.textContent;
const click = (name: string | RegExp, role = 'button') => act(async () => { fireEvent.click(screen.getByRole(role, { name })); });
const upload = () => saveReport(store.backend, 'ann', { name: 'sales', bytes: new Uint8Array([7]) });

beforeEach(() => vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'odx-device' ? 'here' : null), setItem: () => {} }));
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); store.clear(); });

test('theProfileShowsWhoAndWhereAndSignsOutOtherDevices', async () => {
  await store.backend.saveDevice({ id: 'here', label: 'Chrome on Windows', last_seen: '2026-12-13T05:00:00Z' });
  await store.backend.saveDevice({ id: 'phone', label: 'Safari on iPhone', last_seen: '2026-12-12T05:00:00Z' });
  const a = account('ann');
  render(<AccountButton />, as(a));
  await click('Account ann@x.com');
  await click('Profile', 'menuitem');
  const dialog = await screen.findByRole('dialog', { name: 'Your profile' });
  await within(dialog).findByText('Safari on iPhone');
  expect(dialog.textContent).toContain('Ann Lee');
  expect(dialog.textContent).toContain('ann@x.com');
  expect(within(dialog).getByText('Chrome on Windows').closest('li')!.textContent).toContain('This device');
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out all other devices' })); });
  const ask = await screen.findByRole('dialog', { name: 'Sign out other devices?' });
  await act(async () => { fireEvent.click(within(ask).getByRole('button', { name: 'Sign out' })); });
  await waitFor(() => expect([...store.devices.keys()]).toEqual(['here']));
  expect(a.signOutOthers).toHaveBeenCalledTimes(1);
});

test('theOwnerSharesByEmailAndCanTakeItBack', async () => {
  const row = await upload();
  const cloud = { id: row.id, version: 1, userId: 'ann', name: 'sales' };
  render(<ReportView project={{ ...project(), cloud, saved }} grouping="indian" />, as(account('ann')));
  await click('Share');
  const dialog = await screen.findByRole('dialog', { name: 'Share sales' });
  fireEvent.change(within(dialog).getByLabelText('Google email'), { target: { value: ' Ed@X.com ' } });
  fireEvent.change(within(dialog).getByLabelText('Can'), { target: { value: 'editor' } });
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Add' })); });
  await waitFor(() => expect(store.shares()).toEqual([{ report_id: row.id, email: 'ed@x.com', role: 'editor' }]));
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Stop sharing with ed@x.com' })); });
  await waitFor(() => expect(store.shares()).toEqual([]));
});

test('aSharedReportIsListedApartAndAViewerCannotSaveIntoIt', async () => {
  const row = await upload();
  await store.backend.addShare({ report_id: row.id, email: 'bob@x.com', role: 'viewer' });
  odx.openOdx.mockResolvedValue({ ds: createDataset(engine), view: saved });
  const onLoaded = vi.fn();
  render(<OpenScreen createEngine={async () => engine} onLoaded={onLoaded} />, as(account('bob')));
  await screen.findByText('Shared with me', {}, { timeout: 10000 });
  await click(/^Open sales/);
  await waitFor(() => expect(onLoaded).toHaveBeenCalled());
  const loaded = onLoaded.mock.calls[0][0];
  expect(loaded.cloud.role).toBe('viewer');
  cleanup();

  target.pick.mockResolvedValue({ write: target.write });
  render(<ReportView project={loaded} grouping="indian" />, as(account('bob')));
  expect(badge()).toBe('View only');
  expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  await click('Save');
  expect(target.pick).toHaveBeenCalled();
  expect(store.rows.get(row.id)!.version).toBe(1);
});

test('anAccountReportSavesItselfAfterAChange', async () => {
  const row = await upload();
  const cloud = { id: row.id, version: 1, userId: 'ann', name: 'sales' };
  render(<ReportView project={{ ...project(), cloud }} grouping="indian" />, as(account('ann')));
  await waitFor(() => expect(store.rows.get(row.id)!.version).toBe(2), { timeout: 12000 });
  await waitFor(() => expect(badge()).toBe('Saved to account'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('howToUsePlaysTheDemoWithCaptions', async () => {
  render(<HowToUse />);
  expect(document.querySelector('video')).toBeNull();
  await click('How to use');
  const video = document.querySelector('video')!;
  expect(video.getAttribute('src')).toBe('./demo/demo.mp4');
  expect(video.hasAttribute('controls')).toBe(true);
  expect(video.muted).toBe(false); // the steps are spoken
  expect(video.querySelector('track')!.getAttribute('src')).toBe('./demo/demo.vtt');
});

test('aChapterOfTheDemoPlaysFromItsTime', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  render(<HowToUse />);
  await click('How to use');
  const video = document.querySelector('video')!;
  const list = within(screen.getByRole('list', { name: 'In this video' })).getAllByRole('button');
  const current = () => list.filter((b) => b.getAttribute('aria-current') === 'true').map((b) => b.textContent);
  expect(list.length).toBe(chapters.length);
  expect(chapters.map((c) => c.at)).toEqual([...chapters.map((c) => c.at)].sort((a, b) => a - b));
  expect(chapters.some((c) => c.title === 'Ask AI')).toBe(true);
  expect(current()).toEqual([]); // the opening is no chapter

  const i = chapters.findIndex((c) => c.title === 'Ask AI');
  await act(async () => { fireEvent.click(list[i]); });
  expect(video.currentTime).toBe(chapters[i].at);
  expect(play).toHaveBeenCalled();
  expect(current()).toEqual([list[i].textContent]);
  // The list follows the video as it plays on.
  video.currentTime = chapters[i + 1].at + 1;
  fireEvent.timeUpdate(video);
  expect(current()).toEqual([list[i + 1].textContent]);
  play.mockRestore();
});

test('tryItYourselfLeavesTheVideoForTheChapterBeingWatched', async () => {
  const asked: string[] = [];
  const listen = (e: Event) => { asked.push((e as CustomEvent<string>).detail); };
  window.addEventListener('odx-try', listen);
  render(<HowToUse />);
  await click('How to use');
  const video = document.querySelector('video')!;
  const chapter = chapters.find((c) => c.title === 'Ask AI')!;
  video.currentTime = chapter.at + 1;
  fireEvent.timeUpdate(video);
  await click('Try it yourself');
  await waitFor(() => expect(asked).toEqual(['Ask AI']));
  expect(document.querySelector('video')).toBeNull();
  window.removeEventListener('odx-try', listen);
});

test('aVideoThatCannotBeLoadedSaysSoAndCanBeTriedAgain', async () => {
  render(<HowToUse />);
  await click('How to use');
  fireEvent.error(document.querySelector('video')!);
  expect(screen.getByRole('alert').textContent).toContain("The video couldn't be loaded");
  expect(document.querySelector('video')).toBeNull();
  await click('Try again');
  expect(document.querySelector('video')).not.toBeNull();
});
