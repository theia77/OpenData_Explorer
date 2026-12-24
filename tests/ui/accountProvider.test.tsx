// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const connect = vi.hoisted(() => vi.fn());
vi.mock('../../src/sync/supabase', () => ({ connect }));

const native = vi.hoisted(() => ({ openUrl: vi.fn(async () => {}), back: undefined as undefined | ((links: string[]) => void) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: native.openUrl }));
vi.mock('@tauri-apps/plugin-deep-link', () => ({
  getCurrent: async () => null, onOpenUrl: async (fn: (links: string[]) => void) => { native.back = fn; return () => {}; },
}));

import { AccountProvider } from '../../src/ui/account/AccountProvider';
import { AccountButton } from '../../src/ui/account/AccountButton';
import { SESSION_KEY } from '../../src/sync/config';

const connection = (user: { id: string; email: string } | undefined) => ({
  user: async () => user,
  onChange: () => () => {},
  signInUrl: vi.fn(async () => 'https://accounts.example/sign-in'),
  signOut: vi.fn(async () => {}),
  backend: {},
});

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });
const start = () => act(async () => { render(<AccountProvider><AccountButton /></AccountProvider>); });

test('withNoSessionTheAccountLibraryIsNeverLoaded', async () => {
  await start();
  expect(connect).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
});

test('aStoredSessionShowsTheAccount', async () => {
  localStorage.setItem(SESSION_KEY, '{}');
  connect.mockResolvedValue(connection({ id: 'u', email: 'ann@example.com' }));
  await start();
  expect(await screen.findByRole('button', { name: 'Account ann@example.com' })).toBeTruthy();
});

test('signingInOpensASeparateWindowSoUnsavedWorkStays', async () => {
  const popup = { location: { href: '' }, close: vi.fn() };
  const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
  const c = connection(undefined);
  connect.mockResolvedValue(c);
  await start();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in' })); });
  expect(open).toHaveBeenCalledTimes(1);
  expect(popup.location.href).toBe('https://accounts.example/sign-in');
  expect(c.signInUrl).toHaveBeenCalledWith(expect.stringMatching(/\?signin=window$/));
  open.mockRestore();
});

test('aBlockedSignInWindowIsSaid', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  await start();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in' })); });
  expect(screen.getByRole('alert').textContent).toContain('blocked');
  open.mockRestore();
});

test('theWindowsAndAndroidAppsSignInThroughTheBrowser', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  const open = vi.spyOn(window, 'open');
  let user: { id: string; email: string } | undefined;
  const c = { ...connection(undefined), user: async () => user, finishSignIn: vi.fn(async () => { user = { id: 'u', email: 'ann@example.com' }; }) };
  connect.mockResolvedValue(c);
  await start();
  await vi.waitFor(() => expect(native.back).toBeTruthy());
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in' })); });
  await vi.waitFor(() => expect(native.openUrl).toHaveBeenCalledWith('https://accounts.example/sign-in'));
  expect(open).not.toHaveBeenCalled();
  expect(c.signInUrl).toHaveBeenCalledWith('opendata-explorer://signin');
  await act(async () => { native.back!(['opendata-explorer://signin?code=abc']); });
  expect(c.finishSignIn).toHaveBeenCalledWith('abc');
  expect(await screen.findByRole('button', { name: 'Account ann@example.com' })).toBeTruthy();
  open.mockRestore();
});
