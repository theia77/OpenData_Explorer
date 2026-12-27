import { isAndroidApp, isAppleApp, isNative } from './native';

/**
 * New versions of the Windows and Android apps. At the start the app asks GitHub which version is the newest; nothing
 * is downloaded before someone presses Update. The Mac and iPhone apps are not published yet, so they don't ask. The website, and the app installed from it, update themselves.
 */
export const RELEASES = 'https://github.com/theia77/OpenData_Explorer/releases/latest';

export type UpdateState = { version?: string } & (
  | { step: 'idle' | 'newest' | 'unknown' }
  | { step: 'checking'; asked?: boolean }
  | { step: 'offered' | 'ready' | 'failed'; next: string }
  | { step: 'downloading'; next: string; percent?: number });

/** Put on the page by src-tauri/android/MainActivity.kt. */
interface AndroidUpdate {
  check(): void;
  /** Empty while it is asking, then the newest version or 'failed'. */
  newest(): string;
  download(version: string): void;
  /** How far the download is: a number up to 99, 'ready' or 'failed'. */
  state(): string;
  install(version: string): void;
}

let state: UpdateState = { step: 'idle' };
let install: (() => Promise<void>) | undefined;
let onStartPage = false;
const listeners = new Set<() => void>();
const set = (next: UpdateState) => { state = { version: state.version, ...next }; for (const l of listeners) l(); };

export const updateState = () => state;
export const watchUpdate = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Whether `a` is a later version than `b`; false for anything not written like 1.2.3. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : undefined));
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

const pause = (ms: number) => new Promise((ok) => { setTimeout(ok, ms); });
const phone = () => (window as unknown as { OdxUpdate?: AndroidUpdate }).OdxUpdate;

/**
 * The newest version, or `own` when there is none newer. The program asks, not the page: a page can only use GitHub's
 * API, which answers 60 times an hour for everyone behind the same address, as phones on one mobile network often are.
 */
async function newestVersion(own: string): Promise<string> {
  if (!isAndroidApp()) {
    const { check } = await import('@tauri-apps/plugin-updater');
    return (await check({ timeout: 15_000 }))?.version ?? own;
  }
  const p = phone();
  if (!p) return own;
  p.check();
  while (p.newest() === '') await pause(200);
  if (p.newest() === 'failed') throw new Error('GitHub did not answer');
  return p.newest();
}

/** Whether someone waits for the answer of the check that is running. */
let asked = false;
const LIMIT = 20_000;
/** The answer, or a failure when there is none in time: whoever asked is always told something. */
function inTime<T>(answer: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('No answer in time')), LIMIT); });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

/**
 * Asks GitHub for the newest version. At the start (`quiet`) a failure goes unmentioned: the app works offline. Asking
 * while that check still runs makes it tell its result.
 */
export async function checkForUpdate(quiet = false): Promise<void> {
  if (!isNative() || state.step === 'downloading') return;
  if (!quiet) asked = true;
  if (state.step === 'checking') {
    set({ step: 'checking', asked });
    return;
  }
  set({ step: 'checking', asked });
  try {
    const { getVersion } = await import('@tauri-apps/api/app');
    const version = await getVersion();
    if (isAppleApp()) {
      set({ step: 'idle', version });
      return;
    }
    set({ step: 'checking', asked, version });
    const next = await inTime(newestVersion(version));
    set(isNewer(next, version) ? { step: 'offered', next } : { step: asked ? 'newest' : 'idle' });
  } catch {
    set({ step: asked ? 'unknown' : 'idle' });
  }
  asked = false;
}

/** Until the next start of the app, or Check for updates. */
export const laterUpdate = () => set({ step: 'idle' });

/** Windows: the updater takes the new version only if it is signed with the owner's key (tauri.windows.conf.json). */
async function downloadWindows(percent: (n: number) => void): Promise<() => Promise<void>> {
  const { check } = await import('@tauri-apps/plugin-updater');
  const update = await check();
  if (!update) throw new Error('No update for Windows in the newest version');
  let [size, got] = [0, 0];
  await update.download((e) => {
    if (e.event === 'Started') size = e.data.contentLength ?? 0;
    if (e.event === 'Progress') got += e.data.chunkLength;
    if (size > 0) percent(Math.min(99, Math.floor((got / size) * 100)));
  });
  return () => update.install(); // closes the app, and starts the new version
}

/** Android: the phone itself refuses an app signed with another key than the one installed. */
async function downloadAndroid(next: string, percent: (n: number) => void): Promise<() => Promise<void>> {
  const p = phone();
  if (!p) throw new Error('This version of the app cannot update itself');
  p.download(next);
  for (;;) {
    const at = p.state();
    if (at === 'ready') return async () => p.install(next);
    if (at === 'failed') throw new Error('The download failed');
    percent(Number(at));
    await pause(300);
  }
}

export async function downloadUpdate(): Promise<void> {
  if (state.step !== 'offered' && state.step !== 'failed') return;
  const { next } = state;
  set({ step: 'downloading', next });
  const percent = (n: number) => {
    if (state.step === 'downloading' && state.percent !== n) set({ step: 'downloading', next, percent: n });
  };
  try {
    install = await (isAndroidApp() ? downloadAndroid(next, percent) : downloadWindows(percent));
  } catch {
    set({ step: 'failed', next });
    return;
  }
  set({ step: 'ready', next });
  // Installing closes the app. In an open report that could lose work, so there it waits for the start page.
  if (onStartPage) await installUpdate();
}

export async function installUpdate(): Promise<void> {
  if (state.step !== 'ready' || !install) return;
  const { next } = state;
  try {
    await install();
  } catch {
    set({ step: 'failed', next });
  }
}

let checked = false;
/** The start page is open: the only place where an update is offered and installed. Returns what to do when it closes. */
export function startPageOpened(): () => void {
  onStartPage = true;
  if (!checked && isNative()) {
    checked = true;
    void checkForUpdate(true);
  }
  return () => { onStartPage = false; };
}
