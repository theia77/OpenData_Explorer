import type { BuilderVisualType } from '../../builder/report';
import type { RibbonTab } from '../shell/Ribbon';

/** The visuals simple mode offers: what most reports are made of. */
export const SIMPLE_VISUALS: readonly BuilderVisualType[] = [
  'clusteredColumnChart', 'clusteredBarChart', 'lineChart', 'pieChart', 'tableEx', 'card', 'slicer', 'textbox',
];

/** What simple mode leaves in the ribbon, by tab. A trailing * keeps every command starting so. */
const KEPT: Record<string, readonly string[]> = {
  home: ['paste', 'cut', 'copy', 'add-data', 'update-data', 'enter-data', 'new-visual', 'text-box', 'quick-measure', 'ask-ai', 'export', 'save-account', 'share', 'show-all'],
  insert: ['new-page', ...SIMPLE_VISUALS.map((t) => `insert-${t}`), 'image'],
  design: ['theme-*', 'page-size'],
  view: ['simple-mode', 'page-view', 'pane-filters', 'pane-viz', 'pane-data'],
  help: ['*'],
};

/** The ribbon with only what a first report needs. */
export function simplify(tabs: RibbonTab[]): RibbonTab[] {
  return tabs.flatMap((t) => {
    const kept = KEPT[t.id];
    if (!kept) return [];
    const keeps = (id: string) => kept.some((k) => (k.endsWith('*') ? id.startsWith(k.slice(0, -1)) : k === id));
    return [{ ...t, groups: t.groups.map((g) => ({ ...g, commands: g.commands.filter((c) => keeps(c.id)) })) }];
  });
}
