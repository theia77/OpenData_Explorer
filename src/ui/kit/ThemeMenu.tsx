import { useEffect, useState } from 'react';
import { ChevronDown, Monitor, Moon, Sun } from '../icons';
import { Menu, type MenuItem } from './Menu';

export type ThemeMode = 'system' | 'light' | 'dark';
export type Accent = 'teal' | 'green' | 'amber' | 'orange' | 'graphite';

const KEY = 'odx-theme';
const ACCENT_KEY = 'odx-accent';

export const THEME_MODES: { mode: ThemeMode; label: string }[] = [
  { mode: 'light', label: 'Light' },
  { mode: 'dark', label: 'Dark' },
  { mode: 'system', label: 'Match system' },
];

/** The accent colours. Their values, for each theme, are in tokens.css. */
export const ACCENTS: { accent: Accent; label: string }[] = [
  { accent: 'teal', label: 'Teal' },
  { accent: 'green', label: 'Green' },
  { accent: 'amber', label: 'Amber' },
  { accent: 'orange', label: 'Orange' },
  { accent: 'graphite', label: 'Graphite' },
];

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function save(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}

function readSaved(): ThemeMode {
  const v = read(KEY);
  return v === 'light' || v === 'dark' ? v : 'system';
}
function readAccent(): Accent {
  const v = read(ACCENT_KEY);
  return ACCENTS.some((a) => a.accent === v) ? v as Accent : 'teal';
}

function apply(mode: ThemeMode) {
  if (mode === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = mode;
}
function applyAccent(accent: Accent) {
  if (accent === 'teal') delete document.documentElement.dataset.accent;
  else document.documentElement.dataset.accent = accent;
}

/** Applies the saved theme and accent; call before the first render so the page does not flash the defaults. */
export function applySavedTheme() {
  apply(readSaved());
  applyAccent(readAccent());
}

/** Every mounted theme control, so a choice made in one (header menu, ribbon) shows in the others. */
const listeners = new Set<(mode: ThemeMode) => void>();
const accentListeners = new Set<(accent: Accent) => void>();

/** The theme choice and a setter that applies, saves and shares it with the other theme controls. */
export function useThemeMode(): [ThemeMode, (mode: ThemeMode) => void] {
  const [mode, setMode] = useState<ThemeMode>(readSaved);
  useEffect(() => { apply(mode); }, [mode]);
  useEffect(() => {
    listeners.add(setMode);
    return () => { listeners.delete(setMode); };
  }, []);
  const choose = (next: ThemeMode) => {
    save(KEY, next);
    for (const l of listeners) l(next);
    setMode(next);
  };
  return [mode, choose];
}

/** The accent colour and a setter that applies, saves and shares it. */
export function useAccent(): [Accent, (accent: Accent) => void] {
  const [accent, setAccent] = useState<Accent>(readAccent);
  useEffect(() => { applyAccent(accent); }, [accent]);
  useEffect(() => {
    accentListeners.add(setAccent);
    return () => { accentListeners.delete(setAccent); };
  }, []);
  const choose = (next: Accent) => {
    save(ACCENT_KEY, next);
    for (const l of accentListeners) l(next);
    setAccent(next);
  };
  return [accent, choose];
}

export const THEME_ICONS = { system: Monitor, light: Sun, dark: Moon } as const;

/** The header's theme dropdown: light, dark or the system's, and the accent colour. */
export function ThemeMenu() {
  const [mode, chooseMode] = useThemeMode();
  const [accent, chooseAccent] = useAccent();
  const Current = THEME_ICONS[mode];
  const items: MenuItem[] = [
    ...THEME_MODES.map(({ mode: m, label }, i): MenuItem => {
      const Icon = THEME_ICONS[m];
      return {
        label, icon: <Icon size={16} aria-hidden="true" />, checked: mode === m, onSelect: () => chooseMode(m),
        section: i === 0 ? 'Theme' : undefined,
      };
    }),
    ...ACCENTS.map(({ accent: a, label }, i): MenuItem => ({
      label, checked: accent === a, onSelect: () => chooseAccent(a),
      icon: <span className={`odx-accentdot odx-accentdot--${a}`} aria-hidden="true" />,
      section: i === 0 ? 'Accent colour' : undefined, divider: i === 0,
    })),
  ];
  const modeLabel = THEME_MODES.find((t) => t.mode === mode)!.label;
  return (
    <Menu
      align="end" items={items}
      trigger={({ open, toggle, ref }) => (
        <button
          ref={ref} type="button" className="odx-btn odx-btn--subtle odx-thememenu" onClick={toggle}
          aria-haspopup="menu" aria-expanded={open} aria-label={`Theme: ${modeLabel}, ${accent}`} title="Theme and accent colour"
        >
          <Current size={16} aria-hidden="true" />
          <ChevronDown size={12} aria-hidden="true" className="odx-thememenu__chevron" />
        </button>
      )}
    />
  );
}
