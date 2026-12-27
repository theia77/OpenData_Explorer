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

/** What the updater finds; undefined: nothing newer than the installed version. */
const published = (version?: string) => h.check.mockResolvedValue(version ? { version, download: h.download, install: h.install } : null);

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
  published('0.3.0');
  await start();
  await screen.findByText('Version 0.3.0 is available');
  expect(h.download).not.toHaveBeenCalled();
  press('Update');
  await vi.waitFor(() => expect(h.install).toHaveBeenCalledTimes(1));
});

test('laterHidesItUntilAskedAgain', async () => {
  published('0.3.0');
  await start();
  await screen.findByText('Version 0.3.0 is available');
  press('Later');
  expect(screen.queryByText('Version 0.3.0 is available')).toBeNull();
  press('Check for updates');
  await screen.findByText('Version 0.3.0 is available');
});

test('anUpdateNeverInstallsWhileAReportIsOpen', async () => {
  published('0.3.0');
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
  h.check.mockRejectedValue(new Error('offline'));
  await start();
  await screen.findByText(/Version 0\.2\.1/);
  await vi.waitFor(() => expect((screen.getByRole('button', { name: 'Check for updates' }) as HTMLButtonElement).disabled).toBe(false));
  expect(screen.queryByText(/Couldn't check/)).toBeNull();
  press('Check for updates');
  await screen.findByText(/Couldn't check/);
  published();
  press('Check for updates');
  await screen.findByText('You have the newest version.');
});

test('aFailedDownloadCanBeTriedAgainOrDoneInTheBrowser', async () => {
  published('0.3.0');
  h.download.mockRejectedValueOnce(new Error('signature'));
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
  const answers = ['', ''];
  const states = ['0', '55', 'ready'];
  const phone = { check: vi.fn(), newest: () => answers.shift() ?? '0.3.0', download: vi.fn(), state: () => states.shift()!, install: vi.fn() };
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
  published('9.0.0');
  const { container } = await start();
  expect(h.check).not.toHaveBeenCalled();
  expect(container.textContent).toBe('');
});

test('theMacAndIPhoneAppsTellTheirVersionAndDoNotAsk', async () => {
  published('9.0.0');
  for (const agent of ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15']) {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
    const { container } = await start();
    await screen.findByText('Version 0.2.1');
    expect(container.querySelector('button')).toBeNull();
    cleanup();
  }
  expect(h.check).not.toHaveBeenCalled();
});

test('theProgramAllowsWhatTheUpdateNeeds', async () => {
  const { RELEASES } = await import('../../src/app/update');
  const json = (f: string) => JSON.parse(readFileSync(`src-tauri/${f}`, 'utf8'));
  expect(readFileSync('src-tauri/android/MainActivity.kt', 'utf8')).toContain(`URL("${RELEASES}")`);
  expect(JSON.stringify(json('capabilities/default.json'))).toContain(`"${RELEASES}"`);
  const { updater } = json('tauri.windows.conf.json').plugins;
  expect(updater.endpoints).toEqual([`${RELEASES}/download/latest.json`]);
  expect(updater.requireSignedVersion).toBe(true);
  expect(updater.dangerousInsecureTransportProtocol).toBeUndefined();
});

test('aPhoneWithoutAConnectionSaysSoOnlyWhenAsked', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 15; Pixel 7) Chrome/140');
  vi.stubGlobal('OdxUpdate', { check: vi.fn(), newest: () => 'failed' });
  await start();
  await screen.findByText(/Version 0\.2\.1/);
  await vi.waitFor(() => expect((screen.getByRole('button', { name: 'Check for updates' }) as HTMLButtonElement).disabled).toBe(false));
  expect(screen.queryByText(/Couldn't check/)).toBeNull();
  press('Check for updates');
  await screen.findByText(/Couldn't check/);
});

test('askingWhileTheStartIsStillCheckingGetsAnAnswer', async () => {
  let answer!: (v: null) => void;
  h.check.mockReturnValue(new Promise((ok) => { answer = ok; }));
  await start();
  fireEvent.click(await screen.findByRole('button', { name: 'Check for updates' }));
  await screen.findByText('Checking\u2026');
  await vi.waitFor(() => expect(h.check).toHaveBeenCalledTimes(1));
  answer(null);
  await screen.findByText('You have the newest version.');
  expect(h.check).toHaveBeenCalledTimes(1);
});

test('aCheckThatNeverAnswersIsGivenUp', async () => {
  published();
  await start();
  await vi.waitFor(() => expect(h.check).toHaveBeenCalledTimes(1));
  const button = await screen.findByRole('button', { name: 'Check for updates' });
  await new Promise((r) => setTimeout(r, 20)); // the quiet check at the start has ended
  h.check.mockReturnValue(new Promise(() => {}));
  vi.useFakeTimers();
  try {
    fireEvent.click(button);
    expect(screen.getByText('Checking\u2026')).toBeTruthy();
    await vi.advanceTimersByTimeAsync(21_000);
  } finally {
    vi.useRealTimers();
  }
  await screen.findByText("Couldn't check. Are you connected?");
});
