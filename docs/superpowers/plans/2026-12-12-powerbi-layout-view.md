# Power BI layout and View tab: implementation plan

**Goal:** A Desktop-like ribbon for every report, a working View tab and a zoom bar.
**Spec:** `docs/superpowers/specs/2026-12-12-powerbi-layout-view-design.md`
**Execution:** in this session, task by task, test first, on branch `powerbi-layout-view`.

## Constraints and project conventions

- No new dependencies, colours or fonts. Colours only from `tokens.css`; styles in `app.css` (`odx-` BEM).
- Icons: `lucide-react`, `aria-hidden`. Icon-only buttons use `IconButton`. Menus use `Menu`. Panes use `SidePane`.
- `localStorage` always inside `try/catch` (as `ThemeToggle`).
- Screen-only chrome inside the canvas carries `EXPORT_IGNORE_ATTR`.
- Files keep their CRLF endings.
- Gate every commit and merge on the test command's exit status.

## Review focus

1. Dragging or dropping while zoomed and scrolled lands where the pointer is.
2. PNG/PDF export at any zoom, with gridlines on, is unchanged.
3. `.pbip` Save writes the same files as before the buttons moved.
4. View preferences never mark a report "Not saved".
5. Hiding the selected visual deselects it and it can be shown again.

## Task 1: view preferences and snapping

- Create `src/ui/view/prefs.ts`: `PageView = 'page'|'width'|'actual'`; `ViewPrefs {gridlines, snap, lock, ribbonCollapsed: boolean; pageView: PageView}`; `useViewPrefs(): [ViewPrefs, (p: Partial<ViewPrefs>) => void]`, key `odx-view`, bad or missing storage gives defaults (all false, `page`).
- Modify `src/ui/builder/geometry.ts`: `GRID = 10`; `dragRect(start, mode, dx, dy, page, grid = 1)` rounds the moved position (move) or dragged edges (resize) to the grid, still inside the page and above `MIN_SIZE`.
- Tests `tests/ui/geometry.test.ts`, `tests/ui/viewPrefs.test.tsx`.

## Task 2: canvas view and zoom bar

- `Canvas` prop `view?: { gridlines?: boolean; snap?: boolean; lock?: boolean; fit?: PageView; zoom?: number; onScale?: (scale: number) => void }`. `zoom` (1 = 100%) wins over `fit`.
- Layout: a scrolling `.canvas-outer`, a sizer of the scaled size centred with auto margins, the canvas at its top left with `transform: scale()`.
- Lock: no pointer move/resize, no arrow nudge, no handles. Delete still works. Snap passes `GRID` to `dragRect`. Gridlines: an overlay under the visuals.
- Create `src/ui/shell/ZoomControl.tsx`: `ZoomControl({ percent, onZoom(percent), onFit })`, 25 to 400, buttons "Zoom out"/"Zoom in" step 10, slider "Zoom", button "Fit to page". `StatusBar` gets `zoom?: ReactNode`; hidden on narrow screens by CSS.
- Test `tests/ui/canvasView.test.tsx`: scale for zoom and fit; lock blocks nudge but not Delete; snapped drag; gridlines carry the ignore attribute; zoom bounds.

## Task 3: ribbon

- `Ribbon` props add `file?: MenuItem[]` (a "File" button before the tablist), `collapsed?: boolean`, `onCollapsedChange?: (v: boolean) => void` ("Collapse ribbon"/"Expand ribbon"; a tab click expands).
- `RibbonCommand` adds `checked?: boolean`: renders `role="checkbox"` with `aria-checked` and a box.
- Restyle as Desktop: taller large buttons, centred group names, panel as a rounded card.
- Test `tests/ui/ribbon.test.tsx`.

## Task 4: selection pane

- `src/builder/report.ts`: `setHidden(r, visual, hidden): Report` (writes `raw.isHidden`); `moveOrder(r, visual, 'forward'|'backward'): Report` (swaps places in z order; no-op at the end).
- Create `src/ui/view/SelectionPane.tsx`: `SelectionPane({ page, selected, describe, onSelect, onToggleHidden?, onMove? })`, front-most first, group containers left out. Show/hide and up/down only when the callbacks are given.
- Tests `tests/builder/report.test.ts`, `tests/ui/selectionPane.test.tsx`.

## Task 5: wire into the report view

- Create `src/ui/view/viewTab.tsx`: `viewTab(o): RibbonTab` with groups "Scale to fit" (Page view menu), "Page options" (Gridlines, and when editable Snap to grid, Lock objects), "Show panes" (Filters, Visualizations, Data when editable; Selection), "Theme".
- `ReportView`: ribbon for every project per the spec's table; header actions removed; `.pbip` Home = Edit (Undo, Redo), Project (Save, Start page), Export; `.pbix`/read-only = File and View. Selection pane beside Filters. Hide and reorder for datasets only. Hidden selection is cleared.
- Update `tests/ui/shell.test.tsx` (ribbon now present without a dataset; export from File). Test `tests/ui/viewRibbon.test.tsx`; `tests/ui/layoutEditing.test.tsx` must pass unchanged.

## Task 6: pane tabs, page button, docs, browser pass

- Build/Format become icon tabs, names unchanged. New page button filled teal.
- README: the View tab.
- Full `npm test` and `npm run build`; browser pass on the dev server: light and dark, 1440 and phone width, keyboard, zoomed drag, export PNG.
