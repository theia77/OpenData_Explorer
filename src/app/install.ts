import { useSyncExternalStore } from 'react';
import { isNative } from './native';

interface InstallPrompt extends Event { prompt(): Promise<unknown> }

let offer: InstallPrompt | undefined;
const listeners = new Set<() => void>();
const set = (next: InstallPrompt | undefined) => { offer = next; for (const l of listeners) l(); };

/** Keeps the browser's offer to install the app until someone presses Install app. Call it before the first render. */
export function watchInstall(onInstalled: () => void = () => {}): void {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); set(e as InstallPrompt); });
  window.addEventListener('appinstalled', () => { set(undefined); onInstalled(); });
}

/** Whether this window is the installed app, not a browser tab. */
export const isInstalledApp = () => isNative()
  || (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches);

/** Shows the browser's install dialog; undefined where there is nothing to install (already done, or not supported). */
export function useInstall(): (() => void) | undefined {
  const current = useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => offer);
  // An offer can be shown once; after a refusal the browser makes a new one when it sees fit.
  return current && (() => { set(undefined); void current.prompt().catch(() => {}); });
}
