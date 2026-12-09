import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { IconButton } from './IconButton';

type Mode = 'system' | 'light' | 'dark';
const ORDER: Mode[] = ['system', 'light', 'dark'];
const KEY = 'odx-theme';

function readSaved(): Mode {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark') return v;
  } catch { /* storage unavailable */ }
  return 'system';
}

function apply(mode: Mode) {
  if (mode === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = mode;
}

/** Applies the saved theme choice; call before the first render so the page does not flash the system theme. */
export function applySavedTheme() {
  apply(readSaved());
}

export function ThemeToggle() {
  const [mode, setMode] = useState<Mode>(readSaved);
  useEffect(() => { apply(mode); }, [mode]);

  const next = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length];
  const choose = () => {
    setMode(next);
    try { localStorage.setItem(KEY, next); } catch { /* storage unavailable */ }
  };
  const Icon = mode === 'system' ? Monitor : mode === 'light' ? Sun : Moon;
  return <IconButton label={`Theme: ${mode}. Switch to ${next}`} icon={<Icon size={16} aria-hidden="true" />} onClick={choose} />;
}
