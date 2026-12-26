import { Bookmark, Database, Filter, LayoutGrid, ListTree, Phone, Scan, SimpleMode, SyncSlicers } from '../icons';
import type { RibbonCommand, RibbonTab } from '../shell/Ribbon';
import { performanceCommand } from './moreTabs';
import type { PageView, ViewPrefs } from './prefs';

const PAGE_VIEWS: { id: PageView; label: string }[] = [
  { id: 'page', label: 'Fit to page' }, { id: 'width', label: 'Fit to width' }, { id: 'actual', label: 'Actual size' },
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
  /** The page as a phone shows it; absent where it can't be. */
  mobile?: { on: boolean; disabled: boolean; toggle: () => void };
  /** Switches simple mode; absent where nothing can be built. */
  simple?: () => void;
  panes: { filters: PaneToggle; viz?: PaneToggle; data?: PaneToggle; selection: PaneToggle; bookmarks?: PaneToggle; sync?: PaneToggle; performance: PaneToggle };
}

/** The ribbon's View tab. */
export function viewTab({ prefs, setPrefs, setPageView, movable, offReport, mobile, simple, panes }: Options): RibbonTab {
  const tick = (id: 'gridlines' | 'snap' | 'lock', label: string, title: string): RibbonCommand => ({
    id, label, title, size: 'small', icon: null, checked: prefs[id], disabled: offReport,
    onSelect: () => setPrefs({ [id]: !prefs[id] }),
  });
  const pane = (id: string, label: string, icon: RibbonCommand['icon'], p: PaneToggle): RibbonCommand => ({
    id: `pane-${id}`, label, icon, pressed: p.shown, onSelect: p.toggle, disabled: offReport,
  });
  return {
    id: 'view', label: 'View', groups: [
      ...(simple ? [{
        id: 'mode', label: 'Tools', commands: [{
          id: 'simple-mode', label: 'Simple mode', icon: <SimpleMode size={20} aria-hidden="true" />, pressed: prefs.simple, onSelect: simple,
          title: 'Show only the tools a first report needs. Nothing in the report changes',
        }],
      }] : []),
      {
        id: 'scale', label: 'Scale to fit', commands: [{
          id: 'page-view', label: 'Page view', icon: <Scan size={20} aria-hidden="true" />, title: 'How the page is sized', disabled: offReport,
          menu: PAGE_VIEWS.map((v) => ({ label: v.label, checked: prefs.pageView === v.id, onSelect: () => setPageView(v.id) })),
        }, ...(mobile ? [{
          id: 'mobile', label: 'Mobile layout', icon: <Phone size={20} aria-hidden="true" />, pressed: mobile.on, disabled: offReport || mobile.disabled, onSelect: mobile.toggle,
          title: 'Lay this page out for a phone',
        }] : [])],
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
          pane('filters', 'Filters', <Filter size={20} aria-hidden="true" />, panes.filters),
          ...(panes.viz ? [pane('viz', 'Visualizations', <LayoutGrid size={20} aria-hidden="true" />, panes.viz)] : []),
          ...(panes.data ? [pane('data', 'Data', <Database size={20} aria-hidden="true" />, panes.data)] : []),
          pane('selection', 'Selection', <ListTree size={20} aria-hidden="true" />, panes.selection),
          ...(panes.bookmarks ? [pane('bookmarks', 'Bookmarks', <Bookmark size={20} aria-hidden="true" />, panes.bookmarks)] : []),
          ...(panes.sync ? [pane('sync', 'Sync slicers', <SyncSlicers size={20} aria-hidden="true" />, panes.sync)] : []),
          performanceCommand(panes.performance, offReport),
        ],
      },
    ],
  };
}
