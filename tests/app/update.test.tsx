// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({
  check: vi.fn(), download: vi.fn(), install: vi.fn(async () => {}), openUrl: vi.fn(async () => {}),
}));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => '0.2.1' }));
vi.mock('@tauri-apps/plugin-updater', () => ({ check: h.check }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: h.openUrl }));

const published = (tag: string) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ tag_name: tag }) })));

/** The start page's two parts, in an app that has just started. */
async function start() {
  vi.resetModules();
  const { UpdateBanner, AppVersion } = await import('../../src/ui/shell/AppUpdate');
  return render(<><UpdateBanner /><AppVersion /></>);
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  h.download.mockResolvedValue(undefined);
  h.check.mockResolvedValue({ download: h.download, install: h.install });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  Reflect.deleteProperty(window, 'OdxUpdate');
});

test('versionsAreComparedAsNumbers', async () => {
  const { isNewer } = await import('../../src/app/update');
  expect(isNewer('0.10.0', '0.9.9')).toBe(true);
  expect(isNewer('1.0.0', '0.9.9')).toBe(true);
  expect(isNewer('0.2.1', '0.2.1')).toBe(false);
  expect(isNewer('0.2.0', '0.2.1')).toBe(false);
  expect(isNewer('undefined', '0.2.1')).toBe(false);
  expect(isNewer('0.3.0-beta', '0.2.1')).toBe(false);
});

test('aNewerVersionIsOfferedAndNothingIsDownloadedBeforeUpdateIsPressed', async () => {
  published('v0.3.0');
  await start();
  await screen.findByText('Version 0.3.0 is available');
  expect(h.check).not.toHaveBeenCalled();
  press('Update');
  await vi.waitFor(() => expect(h.install).toHaveBeenCalledTimes(1));
});

test('laterHidesItUntilAskedAgain', async () => {
  published('v0.3.0');
  await start();
  await screen.findByText('Version 0.3.0 is available');
  press('Later');
  expect(screen.queryByText('Version 0.3.0 is available')).toBeNull();
  press('Check for updates');
  await screen.findByText('Version 0.3.0 is available');
});

test('anUpdateNeverInstallsWhileAReportIsOpen', async () => {
  published('v0.3.0');
  let done!: () => void;
  h.download.mockReturnValue(new Promise<void>((ok) => { done = ok; }));
  const view = await start();
  await screen.findByText('Version 0.3.0 is available');
  press('Update');
  await screen.findByText('Downloading version 0.3.0');
  await vi.waitFor(() => expect(h.download).toHaveBeenCalled());
  const { UpdateBanner } = await import('../../src/ui/shell/AppUpdate');
  view.unmount(); // a report opens
  done();
  await new Promise((ok) => { setTimeout(ok, 20); });
  expect(h.install).not.toHaveBeenCalled();
  render(<UpdateBanner />); // back on the start page
  await screen.findByText('Version 0.3.0 is downloaded');
  expect(h.install).not.toHaveBeenCalled();
  press('Install');
  await vi.waitFor(() => expect(h.install).toHaveBeenCalledTimes(1));
});

test('withoutAConnectionTheStartSaysNothingButTheButtonAnswers', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
  await start();
  await screen.findByText(/Version 0\.2\.1/);
  await vi.waitFor(() => expect((screen.getByRole('button', { name: 'Check for updates' }) as HTMLButtonElement).disabled).toBe(false));
  expect(screen.queryByText(/Couldn't check/)).toBeNull();
  press('Check for updates');
  await screen.findByText(/Couldn't check/);
  published('v0.2.1');
  press('Check for updates');
  await screen.findByText('You have the newest version.');
});

test('aFailedDownloadCanBeTriedAgainOrDoneInTheBrowser', async () => {
  published('v0.3.0');
  h.check.mockRejectedValueOnce(new Error('signature'));
  await start();
  await screen.findByText('Version 0.3.0 is available');
  press('Update');
  await screen.findByText('Version 0.3.0 could not be installed');
  press('Open the download page');
  const { RELEASES } = await import('../../src/app/update');
  await vi.waitFor(() => expect(h.openUrl).toHaveBeenCalledWith(RELEASES));
  press('Try again');
  await vi.waitFor(() => expect(h.install).toHaveBeenCalled());
});

test('onAndroidThePhoneDownloadsAndInstalls', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 15; Pixel 7) Chrome/140');
  published('v0.3.0');
  const states = ['0', '55', 'ready'];
  const phone = { download: vi.fn(), state: () => states.shift()!, install: vi.fn() };
  vi.stubGlobal('OdxUpdate', phone);
  await start();
  await screen.findByText('Version 0.3.0 is available');
  press('Update');
  await vi.waitFor(() => expect(phone.install).toHaveBeenCalledWith('0.3.0'), 3000);
  expect(phone.download).toHaveBeenCalledWith('0.3.0');
  expect(h.check).not.toHaveBeenCalled();
  await screen.findByText('Version 0.3.0 is downloaded'); // so it can be asked for again after Android's settings
});

test('theWebsiteNeverAsks', async () => {
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  published('v9.0.0');
  const { container } = await start();
  expect(fetch).not.toHaveBeenCalled();
  expect(container.textContent).toBe('');
});

test('theProgramAllowsWhatTheUpdateNeeds', async () => {
  const { LATEST, RELEASES } = await import('../../src/app/update');
  const json = (f: string) => JSON.parse(readFileSync(`src-tauri/${f}`, 'utf8'));
  expect(json('tauri.conf.json').app.security.csp['connect-src']).toContain(new URL(LATEST).origin);
  expect(JSON.stringify(json('capabilities/default.json'))).toContain(`"${RELEASES}"`);
  const { updater } = json('tauri.windows.conf.json').plugins;
  expect(updater.endpoints).toEqual([`${RELEASES}/download/latest.json`]);
  expect(updater.requireSignedVersion).toBe(true);
  expect(updater.dangerousInsecureTransportProtocol).toBeUndefined();
});
