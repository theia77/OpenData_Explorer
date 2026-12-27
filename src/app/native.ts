/**
 * The Windows, Android, Mac and iPhone apps (src-tauri): the same app inside a small Rust program. A browser does some things a
 * web view can't, so those go through the program instead: saving a file, and signing in with the real browser.
 * Its libraries are only loaded there.
 */
export const isNative = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Where Google sends the browser back to after signing in. The system opens the app with it. */
export const SIGN_IN_RETURN = 'opendata-explorer://signin';

export const isAndroidApp = () => isNative() && /Android/.test(navigator.userAgent);

/** On a Mac, iPhone or iPad (which may call itself a Mac). */
export const isAppleApp = () => isNative() && /Macintosh|iPhone|iPad/.test(navigator.userAgent);

/** Hands every press of Android's Back to `back`, in place of closing the app. Returns how to stop. */
export function onAndroidBack(back: () => void): () => void {
  let stopped = false;
  let stop = () => { stopped = true; };
  void import('@tauri-apps/api/app').then(async ({ onBackButtonPress }) => {
    if (stopped) return;
    const listener = await onBackButtonPress(() => { if (!stopped) back(); });
    if (stopped) void listener.unregister();
    else stop = () => { stopped = true; void listener.unregister(); };
  }).catch(() => {});
  return () => stop();
}

/** An iPhone or iPad, in Safari or in the app. An iPad calls itself a Mac, but no Mac has a touch screen. */
const isIOS = () => /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/**
 * The `accept` of a file input. Phones know no type for .odx or .pbix. The Android app's web view fails on a list
 * without a type it knows, and an iPhone greys such files out so that they can't be picked, so there it is left out.
 * What was picked is checked by its name anyway.
 */
export const pickerTypes = (accept: string): string | undefined =>
  (isAndroidApp() || (isIOS() && /\.(odx|pbix)\b/.test(accept)) ? undefined : accept);

/** Asks where to save. Undefined when cancelled. */
export async function pickNativeTarget(fileName: string): Promise<((bytes: Uint8Array) => Promise<void>) | undefined> {
  const [{ save }, { writeFile }] = await Promise.all([import('@tauri-apps/plugin-dialog'), import('@tauri-apps/plugin-fs')]);
  const extension = /\.([a-z0-9]+)$/i.exec(fileName)?.[1];
  const path = await save({ defaultPath: fileName, filters: extension ? [{ name: extension.toUpperCase(), extensions: [extension] }] : [] });
  return path === null ? undefined : (bytes) => writeFile(path, bytes);
}

export async function openInBrowser(url: string): Promise<void> {
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  await openUrl(url);
}

/** The window's X closes the program without the browser's own question, so this asks. Returns how to stop asking. */
export function askBeforeClosing(mayClose: () => Promise<boolean>): () => void {
  let stopped = false;
  let asking = false;
  let stop = () => { stopped = true; };
  void import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
    if (stopped) return;
    const unlisten = await getCurrentWindow().onCloseRequested(async (e) => {
      if (stopped) return;
      if (asking) return e.preventDefault(); // X again, with the question already open
      asking = true;
      try {
        if (!(await mayClose())) e.preventDefault();
      } finally {
        asking = false;
      }
    });
    if (stopped) unlisten();
    else stop = () => { stopped = true; unlisten(); };
  }).catch(() => {});
  return () => stop();
}

const USED = 'odx-signin-used';

/** The answer in a sign-in link: a one-time code, or why there is none. Undefined for any other link, or one already used. */
function signInAnswer(link: string): { code: string } | { error: string } | undefined {
  if (!link.startsWith(SIGN_IN_RETURN)) return undefined;
  const query = new URLSearchParams(link.split('?')[1]?.split('#')[0] ?? '');
  const code = query.get('code');
  if (!code) return { error: query.get('error_description') ?? 'Google sent no answer.' };
  // The link the app was started with is given again each time the page loads.
  if (localStorage.getItem(USED) === code) return undefined;
  localStorage.setItem(USED, code);
  return { code };
}

/** Calls back when the browser returns from signing in, also when that started the app. Returns how to stop. */
export function onSignInReturn(answer: (a: { code: string } | { error: string }) => void): () => void {
  let stopped = false;
  let stop = () => { stopped = true; };
  const hand = (links: string[] | null) => {
    for (const link of links ?? []) {
      const a = stopped ? undefined : signInAnswer(link);
      if (a) answer(a);
    }
  };
  void import('@tauri-apps/plugin-deep-link').then(async ({ getCurrent, onOpenUrl }) => {
    const unlisten = await onOpenUrl(hand);
    if (stopped) unlisten();
    else stop = () => { stopped = true; unlisten(); };
    hand(await getCurrent());
  }).catch(() => {});
  return () => stop();
}
