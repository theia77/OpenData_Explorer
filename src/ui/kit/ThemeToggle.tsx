import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { IconButton } from './IconButton';

export type ThemeMode = 'system' | 'light' | 'dark';
const ORDER: ThemeMode[] = ['system', 'light', 'dark'];
const KEY = 'odx-theme';

function readSaved(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark') return v;
  } catch { /* storage unavailable */ }
  return 'system';
}

function apply(mode: ThemeMode) {
  if (mode === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = mode;
}

/** Applies the saved theme choice; call before the first render so the page does not flash the system theme. */
export function applySavedTheme() {
  apply(readSaved());
}

/** Every mounted theme control, so a choice made in one (header toggle, ribbon) shows in the others. */
const listeners = new Set<(mode: ThemeMode) => void>();

/** The theme choice and a setter that applies, saves and shares it with the other theme controls. */
export function useThemeMode(): [ThemeMode, (mode: ThemeMode) => void] {
  const [mode, setMode] = useState<ThemeMode>(readSaved);
  useEffect(() => { apply(mode); }, [mode]);
  useEffect(() => {
    listeners.add(setMode);
    return () => { listeners.delete(setMode); };
  }, []);
  const choose = (next: ThemeMode) => {
    try { localStorage.setItem(KEY, next); } catch { /* storage unavailable */ }
    for (const l of listeners) l(next);
    setMode(next);
  };
  return [mode, choose];
}

export const THEME_ICONS = { system: Monitor, light: Sun, dark: Moon } as const;

/** One button that cycles system, light, dark. */
export function ThemeToggle() {
  const [mode, choose] = useThemeMode();
  const next = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length];
  const Icon = THEME_ICONS[mode];
  return <IconButton label={`Theme: ${mode}. Switch to ${next}`} icon={<Icon size={16} aria-hidden="true" />} onClick={() => choose(next)} />;
}
