// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  const base = await fixtureFiles('tests/fixtures/flight');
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
  const button = await screen.findByText('Flight_Delay_Diagnostic');
  fireEvent.click(button);
  fireEvent.click(button); // a second click while the engine starts does nothing
  release();
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBeTruthy());
  expect(createEngine).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(onLoaded).not.toHaveBeenCalled();
});

test('sampleFetchFailureShowsError', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  const createEngine = vi.fn(async () => engineSpy().engine);
  render(<OpenScreen createEngine={createEngine} onLoaded={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /Try the sample report/ }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Could not load the sample report. Check your connection and try again.');
  for (const name of [/Try the sample report/, /Open a project folder/, /Open a \.pbix file/]) {
    expect(screen.getByRole('button', { name }).hasAttribute('disabled')).toBe(false);
  }
});

test('largeDataAsksWithDialog', async () => {
  // The fixture plus its data file, reported as 2 GB.
  const base = await fixtureFiles('tests/fixtures/flight');
  const entries: Record<string, Uint8Array> = { 'data/flights_dec2015_clean.csv': new Uint8Array([1]) };
  for (const p of base.list()) entries[p] = await base.read(p);
  const mem = memoryProjectFiles(entries);
  const files: ProjectFiles = { ...mem, size: async (p) => (p.endsWith('.csv') ? 2 * 1024 ** 3 : mem.size(p)) };
  h.files = files;
  const { engine, close } = engineSpy();
  const onLoaded = vi.fn();
  render(<OpenScreen createEngine={async () => engine} onLoaded={onLoaded} />);
  fireEvent.click(screen.getByRole('button', { name: /Open a project folder/ }));
  fireEvent.click(await screen.findByText('Flight_Delay_Diagnostic'));
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain('2.0 GB');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(onLoaded).not.toHaveBeenCalled();
});
