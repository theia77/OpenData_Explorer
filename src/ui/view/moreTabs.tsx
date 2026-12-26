import { CircleHelp, CirclePlay, Gauge, Keyboard, Pause, RefreshCw } from '../icons';
import type { RibbonCommand, RibbonTab } from '../shell/Ribbon';
import type { PaneToggle } from './viewTab';

export const performanceCommand = (p: PaneToggle, offReport: boolean): RibbonCommand => ({
  id: 'pane-performance', label: 'Performance analyzer', icon: <Gauge size={20} aria-hidden="true" />, pressed: p.shown, onSelect: p.toggle, disabled: offReport,
  title: 'See how long each visual on the page takes',
});

/** The ribbon's Optimize tab: when visuals run their queries, and how long they take. */
export function optimizeTab({ paused, setPaused, refresh, performance, offReport }: {
  paused: boolean; setPaused: (on: boolean) => void; refresh: () => void; performance: PaneToggle; offReport: boolean;
}): RibbonTab {
  return {
    id: 'optimize', label: 'Optimize', groups: [
      {
        id: 'visual-queries', label: 'Queries', commands: [
          {
            id: 'pause-visuals', label: 'Pause visuals', icon: <Pause size={20} aria-hidden="true" />, pressed: paused, disabled: offReport,
            title: 'Make several changes without the visuals working them out each time', onSelect: () => setPaused(!paused),
          },
          {
            id: 'refresh-visuals', label: 'Refresh visuals', icon: <RefreshCw size={20} aria-hidden="true" />, disabled: offReport,
            title: 'Work out every visual on the page again', onSelect: refresh,
          },
        ],
      },
      { id: 'review', label: 'Review', commands: [performanceCommand(performance, offReport)] },
    ],
  };
}

export function helpTab({ shortcuts }: { shortcuts: () => void }): RibbonTab {
  return {
    id: 'help', label: 'Help', groups: [{
      id: 'help', label: 'Help', commands: [
        { id: 'guide', label: 'Show the guide', icon: <CircleHelp size={20} aria-hidden="true" />, title: 'A short tour of the screen', onSelect: () => window.dispatchEvent(new Event('odx-guide')) },
        { id: 'video', label: 'Watch the video', icon: <CirclePlay size={20} aria-hidden="true" />, title: 'A short demo of the app', onSelect: () => window.dispatchEvent(new Event('odx-video')) },
        { id: 'shortcuts', label: 'Keyboard shortcuts', icon: <Keyboard size={20} aria-hidden="true" />, onSelect: shortcuts },
      ],
    }],
  };
}
