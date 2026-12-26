/** The ribbon's Design tab: the report's theme and the page, and the dialog that sets single colours. */
import { Download, Import, PaintBucket, Palette, RectangleHorizontal, Wallpaper } from '../icons';
import { frameColours, setPageBackground, setPageSize, setTheme, setThemeColor, setWallpaper, THEME_PRESETS, type ThemePreset } from '../../builder/format';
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
      <b style={{ color: t.foreground }}>Aa</b>
      <span className="odx-themepic__bars">
        {t.dataColors.slice(0, BARS.length).map((c, i) => <i key={i} style={{ background: c, height: `${BARS[i]}%` }} />)}
      </span>
    </span>
  </span>
);

interface Options { report: Report; page: Page | undefined; edit: Edit; offReport: boolean; customise: (part: ThemePart) => void; download: () => void; importFile: () => void }

/** What the theme dialog shows: everything, or one colour. */
export type ThemePart = 'all' | 'background' | 'wallpaper'

export function designTab({ report, page, edit, offReport, customise, download, importFile }: Options): RibbonTab {
  const disabled = offReport || !page;
  const name = (theme: Report['theme']) => (theme.raw as { name?: string } | undefined)?.name;
  // A new report's own theme has Classic's colours.
  const chosen = name(report.theme) === name(BUILT_THEME) ? 'Classic' : name(report.theme);
  return {
    id: 'design', label: 'Design', groups: [
      {
        id: 'report-theme', label: 'Themes', commands: [
          // A theme from a file comes first, as the report's own.
          ...(chosen === undefined || THEME_PRESETS.some((t) => t.name === chosen) ? [] : [{
            id: 'theme-own', label: chosen, size: 'tile' as const, disabled, pressed: true, title: `${chosen}: the theme this report has`, onSelect: () => {},
            icon: picture({ id: 'own', name: chosen, ...report.theme, background: pageBackground(report.theme), ...frameColours(report.theme) }),
          }]),
          ...THEME_PRESETS.map((t): RibbonCommand => ({
            id: `theme-${t.id}`, label: t.name, icon: picture(t), size: 'tile', disabled,
            title: `${t.name}: colours for the whole report`, pressed: chosen === t.name,
            onSelect: () => edit((r) => setTheme(r, t)),
          })),
          {
            id: 'customise-theme', label: 'Customise theme', size: 'small', icon: <Palette size={16} aria-hidden="true" />,
            title: 'Change single palette colours, the page background and the wallpaper', disabled, onSelect: () => customise('all'),
          },
          {
            id: 'download-theme', label: 'Download theme', size: 'small', icon: <Download size={16} aria-hidden="true" />,
            title: "Save this report's colours as a theme file, for another report or for Power BI", disabled, onSelect: download,
          },
          {
            id: 'import-theme', label: 'Import theme', size: 'small', icon: <Import size={16} aria-hidden="true" />,
            title: 'Use the colours of a Power BI theme file (.json)', disabled, onSelect: importFile,
          },
        ],
      },
      {
        id: 'page', label: 'Customise page', commands: [{
          id: 'page-size', label: 'Page size', icon: <RectangleHorizontal size={20} aria-hidden="true" />,
          title: 'The size of this page', disabled,
          menu: PAGE_SIZES.map((s) => ({
            label: s.label, checked: page?.width === s.width && page.height === s.height,
            onSelect: () => page && edit((r) => setPageSize(r, page.name, s.width, s.height)),
          })),
        }, {
          id: 'page-background', label: 'Page background', icon: <PaintBucket size={20} aria-hidden="true" />, title: 'The colour of the pages', disabled,
          onSelect: () => customise('background'),
        }, {
          id: 'wallpaper', label: 'Wallpaper', icon: <Wallpaper size={20} aria-hidden="true" />, title: 'The colour around the page', disabled,
          onSelect: () => customise('wallpaper'),
        }],
      },
    ],
  };
}

export function ThemeDialog({ part, report, page, edit, onClose }: { part: ThemePart | undefined; report: Report; page: Page | undefined; edit: Edit; onClose: () => void }) {
  const theme = report.theme;
  const size = (width: number, height: number) => page && edit((r) => setPageSize(r, page.name, width, height));
  return (
    <Dialog open={part !== undefined} title={part === 'background' ? 'Page background' : part === 'wallpaper' ? 'Wallpaper' : 'Customise theme'} onClose={onClose} actions={<Button onClick={onClose}>Done</Button>}>
      {part === 'all' && <><h3 className="odx-fmt__title">Palette</h3>
      <div className="odx-colourgrid">
        {theme.dataColors.slice(0, 8).map((c, i) => (
          <Colour key={i} label={`Palette colour ${i + 1}`} value={c} onChange={(value) => edit((r) => setThemeColor(r, i, value), { merge: `palette:${i}` })} />
        ))}
      </div>
      <h3 className="odx-fmt__title">All pages</h3></>}
      <div className="odx-colourgrid">
        {part !== 'wallpaper' && <Colour label="Page background" value={pageBackground(theme)} onChange={(c) => edit((r) => setPageBackground(r, c), { merge: 'page-background' })} />}
        {part !== 'background' && <Colour label="Wallpaper" value={outspaceColor(theme) ?? '#e6e6e6'} onChange={(c) => edit((r) => setWallpaper(r, c), { merge: 'wallpaper' })} />}
      </div>
      {page && part === 'all' && (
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
