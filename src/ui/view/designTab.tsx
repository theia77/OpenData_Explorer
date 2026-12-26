/** The ribbon's Design tab: the report's theme and the page, and the dialog that sets single colours. */
import { Palette, RectangleHorizontal } from '../icons';
import { setPageBackground, setPageSize, setTheme, setThemeColor, setWallpaper, THEME_PRESETS, type ThemePreset } from '../../builder/format';
import { BUILT_THEME } from '../../builder/report';
import type { Page, Report } from '../../report/types';
import { Colour, NumberField, type Edit } from '../builder/FormatTab';
import { Button, Dialog } from '../kit';
import type { RibbonCommand, RibbonTab } from '../shell/Ribbon';
import { outspaceColor, pageBackground } from '../theme';

const PAGE_SIZES = [
  { label: '16:9 (1280 \u00d7 720)', width: 1280, height: 720 },
  { label: '4:3 (960 \u00d7 720)', width: 960, height: 720 },
  { label: 'Letter, landscape (1056 \u00d7 816)', width: 1056, height: 816 },
  { label: 'Tall (1280 \u00d7 1440)', width: 1280, height: 1440 },
];

/** Bar heights of the small chart on a theme's picture. */
const BARS = [55, 85, 40, 100, 65, 75];

/** A small report page in the theme's colours: a visual with its title and six bars. */
const picture = (t: ThemePreset) => (
  <span className="odx-themepic" aria-hidden="true" style={{ background: t.background }}>
    <span className="odx-themepic__card" style={{ background: t.card, borderColor: t.border }}>
      <b style={{ background: t.foreground }} />
      <span className="odx-themepic__bars">
        {t.dataColors.slice(0, BARS.length).map((c, i) => <i key={c} style={{ background: c, height: `${BARS[i]}%` }} />)}
      </span>
    </span>
  </span>
);

interface Options { report: Report; page: Page | undefined; edit: Edit; offReport: boolean; customise: () => void }

export function designTab({ report, page, edit, offReport, customise }: Options): RibbonTab {
  const disabled = offReport || !page;
  const name = (theme: Report['theme']) => (theme.raw as { name?: string } | undefined)?.name;
  // A new report's own theme has Classic's colours.
  const chosen = name(report.theme) === name(BUILT_THEME) ? 'Classic' : name(report.theme);
  return {
    id: 'design', label: 'Design', groups: [
      {
        id: 'report-theme', label: 'Themes', commands: [
          ...THEME_PRESETS.map((t): RibbonCommand => ({
            id: `theme-${t.id}`, label: t.name, icon: picture(t), size: 'tile', disabled,
            title: `${t.name}: colours for the whole report`, pressed: chosen === t.name,
            onSelect: () => edit((r) => setTheme(r, t)),
          })),
          {
            id: 'customise-theme', label: 'Customise', icon: <Palette size={20} aria-hidden="true" />,
            title: 'Change single palette colours, the page background and the wallpaper', disabled, onSelect: customise,
          },
        ],
      },
      {
        id: 'page', label: 'Page', commands: [{
          id: 'page-size', label: 'Page size', icon: <RectangleHorizontal size={20} aria-hidden="true" />,
          title: 'The size of this page', disabled,
          menu: PAGE_SIZES.map((s) => ({
            label: s.label, checked: page?.width === s.width && page.height === s.height,
            onSelect: () => page && edit((r) => setPageSize(r, page.name, s.width, s.height)),
          })),
        }],
      },
    ],
  };
}

export function ThemeDialog({ open, report, page, edit, onClose }: { open: boolean; report: Report; page: Page | undefined; edit: Edit; onClose: () => void }) {
  const theme = report.theme;
  const size = (width: number, height: number) => page && edit((r) => setPageSize(r, page.name, width, height));
  return (
    <Dialog open={open} title="Customise theme" onClose={onClose} actions={<Button onClick={onClose}>Done</Button>}>
      <h3 className="odx-fmt__title">Palette</h3>
      <div className="odx-colourgrid">
        {theme.dataColors.slice(0, 8).map((c, i) => (
          <Colour key={i} label={`Palette colour ${i + 1}`} value={c} onChange={(value) => edit((r) => setThemeColor(r, i, value), { merge: `palette:${i}` })} />
        ))}
      </div>
      <h3 className="odx-fmt__title">All pages</h3>
      <div className="odx-colourgrid">
        <Colour label="Page background" value={pageBackground(theme)} onChange={(c) => edit((r) => setPageBackground(r, c), { merge: 'page-background' })} />
        <Colour label="Wallpaper" value={outspaceColor(theme) ?? '#e6e6e6'} onChange={(c) => edit((r) => setWallpaper(r, c), { merge: 'wallpaper' })} />
      </div>
      {page && (
        <>
          <h3 className="odx-fmt__title">This page</h3>
          <div className="odx-fmt__grid">
            <NumberField label="Page width" value={page.width} onCommit={(n) => size(n, page.height)} />
            <NumberField label="Page height" value={page.height} onCommit={(n) => size(page.width, n)} />
          </div>
        </>
      )}
    </Dialog>
  );
}
