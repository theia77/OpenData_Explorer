// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({
  save: vi.fn(), writeFile: vi.fn(async () => {}), openUrl: vi.fn(async () => {}),
  getCurrent: vi.fn(async (): Promise<string[] | null> => null), listener: undefined as undefined | ((l: string[]) => void), unlisten: vi.fn(),
  closing: undefined as undefined | ((e: { preventDefault: () => void }) => Promise<void>), stopClosing: vi.fn(),
  back: undefined as undefined | (() => void), unregister: vi.fn(async () => {}),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: h.save }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile: h.writeFile }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: h.openUrl }));
vi.mock('@tauri-apps/plugin-deep-link', () => ({
  getCurrent: h.getCurrent, onOpenUrl: async (fn: (l: string[]) => void) => { h.listener = fn; return h.unlisten; },
}));
vi.mock('@tauri-apps/api/app', () => ({ onBackButtonPress: async (fn: () => void) => { h.back = fn; return { unregister: h.unregister }; } }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ onCloseRequested: async (fn: typeof h.closing) => { h.closing = fn; return h.stopClosing; } }),
}));

import { askBeforeClosing, onSignInReturn, pickerTypes, SIGN_IN_RETURN } from '../../src/app/native';
import { isInstalledApp } from '../../src/app/install';
import { pickSaveTarget } from '../../src/app/saveFile';
import { useBackButton } from '../../src/ui/shell/useBackButton';
import { downloadBlob } from '../../src/export/export';

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  vi.stubGlobal('__TAURI_INTERNALS__', {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); h.listener = undefined; });

test('aReportIsSavedWhereThePersonChose', async () => {
  h.save.mockResolvedValue('C:\\work\\sales.odx');
  const target = await pickSaveTarget('sales.odx');
  expect(h.save).toHaveBeenCalledWith({ defaultPath: 'sales.odx', filters: [{ name: 'ODX', extensions: ['odx'] }] });
  expect(h.writeFile).not.toHaveBeenCalled();
  await target.write(new Uint8Array([1, 2]));
  expect(h.writeFile).toHaveBeenCalledWith('C:\\work\\sales.odx', new Uint8Array([1, 2]));
});

test('aCancelledSaveIsAnAbortSoNothingIsMarkedSaved', async () => {
  h.save.mockResolvedValue(null);
  await expect(pickSaveTarget('sales.odx')).rejects.toMatchObject({ name: 'AbortError' });
});

test('exportsAreWrittenNotDownloadedAndAFailureIsHeard', async () => {
  h.save.mockResolvedValue('content://downloads/1');
  const blob = { arrayBuffer: async () => new TextEncoder().encode('a,b').buffer } as unknown as Blob;
  await downloadBlob(blob, 'a.csv');
  const [path, bytes] = h.writeFile.mock.calls[0] as unknown as [string, Uint8Array];
  expect([path, new TextDecoder().decode(bytes)]).toEqual(['content://downloads/1', 'a,b']);
  h.writeFile.mockRejectedValueOnce(new Error('disk full'));
  await expect(downloadBlob(blob, 'a.csv')).rejects.toThrow('disk full');
});

test('theSignInCodeIsHandedOverOnce', async () => {
  const answer = vi.fn();
  h.getCurrent.mockResolvedValue([`${SIGN_IN_RETURN}?code=abc`]); // the link that started the app
  const stop = onSignInReturn(answer);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledWith({ code: 'abc' }));
  h.listener!([`${SIGN_IN_RETURN}?code=abc`]);
  h.listener!(['opendata-explorer://other?code=x']);
  expect(answer).toHaveBeenCalledTimes(1);
  h.listener!([`${SIGN_IN_RETURN}?error=access_denied&error_description=Not+allowed`]);
  expect(answer).toHaveBeenLastCalledWith({ error: 'Not allowed' });
  stop();
  expect(h.unlisten).toHaveBeenCalled();
});

test('closingTheWindowWaitsForTheAnswerAndAsksOnce', async () => {
  let answer!: (leave: boolean) => void;
  const ask = vi.fn(() => new Promise<boolean>((ok) => { answer = ok; }));
  const stop = askBeforeClosing(ask);
  await vi.waitFor(() => expect(h.closing).toBeDefined());
  const press = () => { const e = { preventDefault: vi.fn() }; return { e, done: h.closing!(e) }; };
  const first = press();
  const again = press(); // X once more, with the question already open
  await again.done;
  expect(again.e.preventDefault).toHaveBeenCalled();
  expect(ask).toHaveBeenCalledTimes(1);
  answer(false);
  await first.done;
  expect(first.e.preventDefault).toHaveBeenCalled();
  const second = press();
  answer(true);
  await second.done;
  expect(second.e.preventDefault).not.toHaveBeenCalled();
  stop();
  expect(h.stopClosing).toHaveBeenCalled();
  // The library closes the window itself once the answer is yes.
  expect(readFileSync('src-tauri/capabilities/default.json', 'utf8')).toContain('core:window:allow-destroy');
});

test('phonesThatDoNotKnowAFileTypeAreNotAskedForIt', () => {
  const agent = vi.spyOn(navigator, 'userAgent', 'get');
  agent.mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/140');
  expect(pickerTypes('.odx')).toBe('.odx');
  agent.mockReturnValue('Mozilla/5.0 (Linux; Android 15; Pixel 7) Chrome/140');
  expect(pickerTypes('.odx')).toBeUndefined();
  vi.stubGlobal('__TAURI_INTERNALS__', undefined);
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  expect(pickerTypes('.odx')).toBe('.odx'); // the website in Chrome
  // An iPhone greys out a type it doesn't know: seen on a real iPhone 14, where a saved report could not be picked.
  const touch = (n: number) => Object.defineProperty(navigator, 'maxTouchPoints', { value: n, configurable: true });
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.5 Safari/605.1.15';
  for (const [name, points, known] of [['Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15', 5, false], [mac, 5, false], [mac, 0, true]] as const) {
    agent.mockReturnValue(name);
    touch(points);
    expect(pickerTypes('.odx,.zip')).toBe(known ? '.odx,.zip' : undefined);
    expect(pickerTypes('.pbix')).toBe(known ? '.pbix' : undefined);
    expect(pickerTypes('.csv,.xlsx')).toBe('.csv,.xlsx');
  }
  Reflect.deleteProperty(navigator, 'maxTouchPoints');
  agent.mockRestore();
  // Every file input goes through it.
  for (const f of ['src/ui/OpenScreen.tsx', 'src/ui/ReportView.tsx', 'src/app/fileAccess.ts']) {
    const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const all = code.match(/\baccept=\{?["\w]|input\.accept = /g) ?? [];
    const through = code.match(/\baccept=\{pickerTypes\(|input\.accept = pickerTypes\(/g) ?? [];
    expect(all.length, f).toBeGreaterThan(0);
    expect(through.length, f).toBe(all.length);
  }
});

test('everyPressOfAndroidsBackAsksNotOnlyTheFirst', async () => {
  const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 15; Pixel 7) Chrome/140');
  const push = vi.spyOn(window.history, 'pushState');
  let stay!: () => void;
  const leave = vi.fn(() => new Promise<void>((ok) => { stay = ok; }));
  const { unmount } = renderHook(() => useBackButton(leave));
  await vi.waitFor(() => expect(h.back).toBeDefined());
  h.back!();
  h.back!(); // with the question open
  expect(leave).toHaveBeenCalledTimes(1);
  stay();
  await vi.waitFor(() => { h.back!(); expect(leave).toHaveBeenCalledTimes(2); });
  expect(push).not.toHaveBeenCalled(); // the web view's own history isn't dependable there
  unmount(); // on the start page Back closes the app again
  expect(h.unregister).toHaveBeenCalled();
  push.mockRestore();
  agent.mockRestore();
});

test('theAppIsAnInstalledOneSoBackDoesNotCloseIt', () => {
  expect(isInstalledApp()).toBe(true);
});

test('theProgramKnowsTheSignInLinkAndTheAccountService', async () => {
  const { SUPABASE_URL } = await import('../../src/sync/config');
  const conf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
  const scheme = SIGN_IN_RETURN.split(':')[0];
  expect(conf.plugins['deep-link'].desktop.schemes).toEqual([scheme]);
  expect(conf.plugins['deep-link'].mobile[0].scheme).toEqual([scheme]);
  const connect = conf.app.security.csp['connect-src'];
  expect(connect).toContain(SUPABASE_URL);
  expect(connect).toContain(SUPABASE_URL.replace('https', 'wss'));
  expect(readFileSync('src-tauri/capabilities/default.json', 'utf8')).toContain(`${SUPABASE_URL}/auth/v1/authorize`);
  // Dragging fields and dropping files need the web view's own drag and drop.
  expect(conf.app.windows[0].dragDropEnabled).toBe(false);
});
