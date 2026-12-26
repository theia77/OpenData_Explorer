import { useEffect, useState } from 'react';

/** How the page is sized in the canvas area: all of it visible, as wide as the area, or at 100%. */
export type PageView = 'page' | 'width' | 'actual';

/** How the report is looked at and edited. Kept in this browser; never part of the report. */
export interface ViewPrefs {
  gridlines: boolean; snap: boolean; lock: boolean; ribbonCollapsed: boolean; pageView: PageView;
  /** Only the tools a first report needs are shown. */
  simple: boolean;
}

const KEY = 'odx-view';
const DEFAULTS: ViewPrefs = { gridlines: false, snap: false, lock: false, ribbonCollapsed: false, pageView: 'page', simple: false };
const FLAGS = ['gridlines', 'snap', 'lock', 'ribbonCollapsed', 'simple'] as const;

function read(): ViewPrefs {
  const out = { ...DEFAULTS };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    for (const k of FLAGS) if (typeof saved[k] === 'boolean') out[k] = saved[k];
    if (saved.pageView === 'width' || saved.pageView === 'actual') out.pageView = saved.pageView;
  } catch { /* storage unavailable or not ours */ }
  return out;
}

export function useViewPrefs(): [ViewPrefs, (change: Partial<ViewPrefs>) => void] {
  const [prefs, setPrefs] = useState(read);
  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* storage unavailable */ }
  }, [prefs]);
  return [prefs, (change) => setPrefs((p) => ({ ...p, ...change }))];
}
