// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fixtureFiles } from '../helpers/fixtureFiles';
import type { Engine } from '../../src/engine/engine';
import { memoryProjectFiles, type ProjectFiles } from '../../src/project/files';

const h = vi.hoisted(() => ({ files: null as unknown }));
vi.mock('../../src/app/fileAccess', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openFolderWithPicker: async () => ({ files: h.files }),
  openPbixWithPicker: async () => { throw new Error('not used'); },
  rememberedResolver: () => async () => null,
}));

import { OpenScreen } from '../../src/ui/OpenScreen';

// The header's theme toggle reads localStorage; Node's own experimental one shadows jsdom's in some runtimes.
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const engineSpy = () => {
  const close = vi.fn(async () => {});
  const engine: Engine = {
    exec: async () => {},
    query: async () => [],
    registerFile: async () => {},
    close,
  };
  return { engine, close };
};

test('aProjectOpensOnceAndAFailedOpenClosesItsEngine', async () => {
  // A project whose model has no TMDL files: loading it fails.
  const base = await fixtureFiles('tests/fixtures/parcel');
  const entries: Record<string, Uint8Array> = {};
  for (const p of base.list()) if (!p.endsWith('.tmdl')) entries[p] = await base.read(p);
  h.files = memoryProjectFiles(entries);
  const { engine, close } = engineSpy();
  let release!: () => void;
  const started = new Promise<void>((r) => { release = r; });
  const createEngine = vi.fn(async () => { await started; return engine; });
  const onLoaded = vi.fn();
  render(<OpenScreen createEngine={createEngine} onLoaded={onLoaded} />);
  fireEvent.click(screen.getByRole('button', { name: /Open a project folder/ }));
  const button = await screen.findByText('Parcel_Delay_Report');
  fireEvent.click(button);
  fireEvent.click(button); // a second click while the engine starts does nothing
  release();
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBeTruthy());
  expect(createEngine).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(onLoaded).not.toHaveBeenCalled();
});

test('aFolderWithOneProjectOpensItAndOneWithTwoAsks', async () => {
  const base = await fixtureFiles('tests/fixtures/parcel');
  const entries: Record<string, Uint8Array> = {};
  for (const p of base.list()) entries[p] = await base.read(p);
  h.files = memoryProjectFiles(entries);
  const onLoaded = vi.fn();
  render(<OpenScreen createEngine={async () => engineSpy().engine} onLoaded={onLoaded} />);
  fireEvent.click(screen.getByRole('button', { name: /Open a project folder/ }));
  await waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
  cleanup();

  h.files = memoryProjectFiles({ ...entries, 'Second.pbip': entries['Parcel_Delay_Report.pbip'] });
  const createEngine = vi.fn();
  render(<OpenScreen createEngine={createEngine} onLoaded={onLoaded} />);
  fireEvent.click(screen.getByRole('button', { name: /Open a project folder/ }));
  expect(await screen.findByText('Second')).toBeTruthy();
  expect(createEngine).not.toHaveBeenCalled();
});

test('landingHasNoSampleReport', () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  render(<OpenScreen createEngine={vi.fn()} onLoaded={vi.fn()} />);
  expect(screen.queryByText(/sample/i)).toBeNull();
  expect(screen.queryByRole('button', { name: /sample/i })).toBeNull();
  expect(fetchSpy).not.toHaveBeenCalled();
  // The sample's files, loader and build step are gone (tests/fixtures stays: tests only).
  expect(existsSync('public/sample')).toBe(false);
  expect(existsSync('src/app/sample.ts')).toBe(false);
  expect(existsSync('scripts/sample-manifest.mjs')).toBe(false);
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
  expect(pkg.scripts.prebuild).toBeUndefined();
});

const names = () => within(screen.getByRole('main')).getAllByRole('button').map((b) => b.querySelector('.odx-tile__title, .odx-option__title, .odx-drop__title')?.textContent ?? b.textContent);

test('homeOffersABlankReportAndEveryWayIn', () => {
  render(<OpenScreen createEngine={vi.fn()} onLoaded={vi.fn()} />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Select a data source or start with a blank report');
  expect(names()).toEqual(['See how it works', 'Blank report', 'Excel workbook', 'CSV file', 'Open a saved report', 'Open a .pbix file', 'Open a project folder', 'Drop a CSV or Excel file here', 'Open your own file']);
  expect(screen.queryByText(/onelake|sample/i)).toBeNull();
  // The landing page has nowhere to go home to.
  expect(screen.queryByRole('button', { name: 'Back to the start page' })).toBeNull();
});

test('theSideBarSwitchesBetweenHomeAndOpen', () => {
  render(<OpenScreen createEngine={vi.fn()} onLoaded={vi.fn()} />);
  const nav = screen.getByRole('navigation', { name: 'Start' });
  const [home, open] = within(nav).getAllByRole('button');
  expect(home.getAttribute('aria-current')).toBe('page');
  fireEvent.click(open);
  expect(open.getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Open');
  expect(names()).toEqual(['Open a saved report', 'Open a .pbix file', 'Open a project folder']);
  fireEvent.click(home);
  expect(screen.getByRole('button', { name: /Blank report/ })).toBeTruthy();
});

test('blankReportOpensAnEmptyUntitledReport', async () => {
  const { engine } = engineSpy();
  const onLoaded = vi.fn();
  render(<OpenScreen createEngine={async () => engine} onLoaded={onLoaded} />);
  fireEvent.click(screen.getByRole('button', { name: /Blank report/ }));
  await waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
  const loaded = onLoaded.mock.calls[0][0];
  expect(loaded.project.name).toBe('Untitled');
  expect(loaded.model.tables).toEqual([]);
  expect(loaded.dataset.engine).toBe(engine);
});

test('largeDataAsksWithDialog', async () => {
  // The fixture plus its data file, reported as 2 GB.
  const base = await fixtureFiles('tests/fixtures/parcel');
  const entries: Record<string, Uint8Array> = { 'data/parcels.csv': new Uint8Array([1]) };
  for (const p of base.list()) entries[p] = await base.read(p);
  const mem = memoryProjectFiles(entries);
  const files: ProjectFiles = { ...mem, size: async (p) => (p.endsWith('.csv') ? 2 * 1024 ** 3 : mem.size(p)) };
  h.files = files;
  const { engine, close } = engineSpy();
  const onLoaded = vi.fn();
  render(<OpenScreen createEngine={async () => engine} onLoaded={onLoaded} />);
  fireEvent.click(screen.getByRole('button', { name: /Open a project folder/ }));
  fireEvent.click(await screen.findByText('Parcel_Delay_Report'));
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain('2.0 GB');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(onLoaded).not.toHaveBeenCalled();
});
