import { Database, Filter, LayoutGrid, ListTree, Scan } from 'lucide-react';
import type { RibbonCommand, RibbonTab } from '../shell/Ribbon';
import { THEME_ICONS, type ThemeMode } from '../kit';
import type { PageView, ViewPrefs } from './prefs';

const PAGE_VIEWS: { id: PageView; label: string }[] = [
  { id: 'page', label: 'Fit to page' }, { id: 'width', label: 'Fit to width' }, { id: 'actual', label: 'Actual size' },
];
const THEMES: { mode: ThemeMode; label: string }[] = [
  { mode: 'light', label: 'Light' }, { mode: 'dark', label: 'Dark' }, { mode: 'system', label: 'System' },
];

/** A pane the View tab shows or hides. */
export interface PaneToggle { shown: boolean; toggle: () => void }

interface Options {
  prefs: ViewPrefs;
  setPrefs: (change: Partial<ViewPrefs>) => void;
  /** Picking a page view also lets go of a chosen zoom. */
  setPageView: (view: PageView) => void;
  /** Visuals can be moved here, so snapping and locking mean something. */
  movable: boolean;
  /** Away from the Report view: nothing on the page to look at. */
  offReport: boolean;
  panes: { filters: PaneToggle; viz?: PaneToggle; data?: PaneToggle; selection: PaneToggle };
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
}

/** The ribbon's View tab. */
export function viewTab({ prefs, setPrefs, setPageView, movable, offReport, panes, themeMode, setThemeMode }: Options): RibbonTab {
  const tick = (id: 'gridlines' | 'snap' | 'lock', label: string, title: string): RibbonCommand => ({
    id, label, title, size: 'small', icon: null, checked: prefs[id], disabled: offReport,
    onSelect: () => setPrefs({ [id]: !prefs[id] }),
  });
  const pane = (id: string, label: string, icon: RibbonCommand['icon'], p: PaneToggle): RibbonCommand => ({
    id: `pane-${id}`, label, icon, size: 'small', pressed: p.shown, onSelect: p.toggle, disabled: offReport,
  });
  return {
    id: 'view', label: 'View', groups: [
      {
        id: 'scale', label: 'Scale to fit', commands: [{
          id: 'page-view', label: 'Page view', icon: <Scan size={20} aria-hidden="true" />, title: 'How the page is sized', disabled: offReport,
          menu: PAGE_VIEWS.map((v) => ({ label: v.label, checked: prefs.pageView === v.id, onSelect: () => setPageView(v.id) })),
        }],
      },
      {
        id: 'options', label: 'Page options', commands: [
          tick('gridlines', 'Gridlines', 'Show a grid on the page'),
          ...(movable ? [
            tick('snap', 'Snap to grid', 'Visuals you move or resize with the mouse land on the grid'),
            tick('lock', 'Lock objects', 'Stop visuals being moved or resized'),
          ] : []),
        ],
      },
      {
        id: 'panes', label: 'Show panes', commands: [
          pane('filters', 'Filters', <Filter size={16} aria-hidden="true" />, panes.filters),
          ...(panes.viz ? [pane('viz', 'Visualizations', <LayoutGrid size={16} aria-hidden="true" />, panes.viz)] : []),
          ...(panes.data ? [pane('data', 'Data', <Database size={16} aria-hidden="true" />, panes.data)] : []),
          pane('selection', 'Selection', <ListTree size={16} aria-hidden="true" />, panes.selection),
        ],
      },
      {
        id: 'theme', label: 'Theme', commands: THEMES.map(({ mode, label }) => {
          const Icon = THEME_ICONS[mode];
          return {
            id: `theme-${mode}`, label, size: 'small' as const, icon: <Icon size={16} aria-hidden="true" />,
            title: mode === 'system' ? 'Follow the system theme' : `${label} theme`,
            pressed: themeMode === mode, onSelect: () => setThemeMode(mode),
          };
        }),
      },
    ],
  };
}
