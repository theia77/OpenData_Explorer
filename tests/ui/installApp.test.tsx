// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { watchInstall } from '../../src/app/install';
import { AppHeader } from '../../src/ui/shell/AppHeader';
import { useBackButton } from '../../src/ui/shell/useBackButton';

beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); watchInstall(); });
afterEach(() => { act(() => { window.dispatchEvent(new Event('appinstalled')); }); cleanup(); vi.unstubAllGlobals(); });

const offer = (outcome: string) => {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: vi.fn(async () => ({ outcome })) });
  act(() => { window.dispatchEvent(event); });
  return event;
};

test('installIsOfferedOnlyWhereTheBrowserCanInstall', async () => {
  render(<AppHeader title="OpenData Explorer" />);
  expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();
  const event = offer('accepted');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Install app' })); });
  expect(event.prompt).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull(); // an offer can be used once
});

test('insideAReportTheHeaderKeepsItsRoom', () => {
  offer('accepted');
  render(<AppHeader title="OpenData Explorer" onHome={() => {}} />);
  expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();
});

const display = (standalone: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: standalone, addEventListener() {}, removeEventListener() {} }));
const downloads = () => screen.queryByRole('link', { name: 'Download the apps' });

test('theWebsiteLeadsToTheAppsOnItsStartPageOnly', () => {
  const { rerender } = render(<AppHeader title="OpenData Explorer" />);
  expect(downloads()!.getAttribute('href')).toBe('https://github.com/theia77/OpenData_Explorer/releases/latest');
  expect(downloads()!.getAttribute('target')).toBe('_blank'); // the start page stays open
  rerender(<AppHeader title="OpenData Explorer" onHome={() => {}} />);
  expect(downloads()).toBeNull();
});

test('installedAppsDoNotOfferTheDownload', () => {
  display(true);
  render(<AppHeader title="OpenData Explorer" />);
  expect(downloads()).toBeNull();
  cleanup();
  display(false);
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  render(<AppHeader title="OpenData Explorer" />);
  expect(downloads()).toBeNull();
});

function Report({ leave }: { leave: () => Promise<void> }) { useBackButton(leave); return null; }

test('backInTheInstalledAppAsksToLeaveInsteadOfClosing', async () => {
  display(true);
  let finish!: () => void;
  const leave = vi.fn(() => new Promise<void>((r) => { finish = r; }));
  render(<Report leave={leave} />);
  expect(window.history.state).toEqual({ odx: 'report' });
  window.history.replaceState(null, ''); // what Back leaves as the current entry
  window.dispatchEvent(new PopStateEvent('popstate'));
  expect(leave).toHaveBeenCalledTimes(1);
  expect(window.history.state).toEqual({ odx: 'report' }); // ready for the next Back
  window.dispatchEvent(new PopStateEvent('popstate')); // while it is still asking
  expect(leave).toHaveBeenCalledTimes(1);
  await act(async () => { finish(); });
  window.dispatchEvent(new PopStateEvent('popstate'));
  expect(leave).toHaveBeenCalledTimes(2);
});

test('inABrowserTabBackIsLeftAlone', () => {
  display(false);
  window.history.replaceState(null, '');
  const leave = vi.fn(async () => {});
  render(<Report leave={leave} />);
  window.dispatchEvent(new PopStateEvent('popstate'));
  expect(window.history.state).toBeNull();
  expect(leave).not.toHaveBeenCalled();
});
