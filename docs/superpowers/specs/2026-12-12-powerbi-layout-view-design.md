# Power BI layout and View tab

Status: approved 2026-12-12.

## Why

Someone who knows Power BI Desktop should be able to use OpenData Explorer without
relearning it. The reference is six screenshots of Desktop's Home, Insert, Modeling,
Design, View and Optimize tabs. This is phase 1 of 5 (then Design, more charts,
Modeling, Optimize).

## Goals

- A ribbon that reads like Desktop's: File plus tabs, large icons, named groups,
  collapsible.
- A View tab that works: page view, gridlines, snap to grid, lock objects, selection pane.
- A zoom control in the bottom bar.
- The ribbon for every open report, including `.pbip` and `.pbix`, which have none today.

## Not in this phase

Themes, page size and backgrounds; new chart types; cut, copy, paste and format painter;
bookmarks, sync slicers and mobile layout; new columns or tables. The Design, Optimize
and Help tabs appear when they have working commands.

## Anti-goals

No dead or greyed-out stand-ins for Power BI features we lack. No Microsoft logos or
copied icon artwork: keep the current icon set (lucide). No new fonts or colours: keep
the current tokens (Segoe UI, teal accent). Light, dark and system themes all stay.

## Ribbon

| Tab | Imported data | `.pbip` folder | `.pbix` / read-only |
|---|---|---|---|
| File (menu) | Start page, Save, Export PNG, Export PDF | the same | Start page, Export |
| Home | today's commands | Undo, Redo, Save | not shown |
| Insert | today's commands | not shown | not shown |
| Modeling | today's commands | not shown | not shown |
| View | everything below | everything below except hide and reorder | page view, gridlines, selection (select only), theme, panes |

- The header's Undo, Redo, Save and Export buttons for `.pbip` move into the ribbon.
- A working button can still be disabled for the moment (nothing to undo), as today.
- A chevron at the bottom right collapses the ribbon to its tabs; a tab click reopens it.
  The choice is remembered in this browser.
- Existing keyboard behaviour (arrow keys between tabs, Ctrl+S, Ctrl+Z, Ctrl+Y) stays.

## View features

**Page view.** A large "Page view" command with Fit to page (default), Fit to width and
Actual size. The canvas scrolls when the page is larger than the space.

**Zoom.** In the bottom bar at the right: minus, slider, plus, percentage, fit-to-page
button. 25% to 400%. Moving the slider leaves fit mode; fit-to-page returns to it. Hidden
on narrow screens, where the page always fits. PNG and PDF export ignore zoom.

**Gridlines.** Dots or lines every 10 page pixels (my call), drawn only on screen, never in
exports.

**Snap to grid.** Mouse moves and resizes land on the 10-pixel grid. Arrow keys still move
1 pixel (10 with Shift) for fine adjustment.

**Lock objects.** No moving or resizing by mouse or arrow keys. Selecting, filtering and
deleting still work.

Gridlines, snap, lock and page view are preferences kept in this browser, not written into
the report, so they never mark it "Not saved".

**Selection pane.** Opens beside Filters. Lists the page's visuals by title, front-most
first. Click selects. For imported data, each row also has show/hide and move up/down
(front-to-back order); both are undoable and saved with the report. Grouped visuals in a
`.pbip` are listed but not edited. Hide and reorder for `.pbip` wait until saving them into
the project folder is built.

## Panes and bottom bar

- Filters, Visualizations and Data keep their order and collapse behaviour.
- Build and Format become icon tabs with accessible names and tooltips, as in Desktop.
- Page tabs keep their place; the add-page button becomes a filled teal "+".

## Approaches considered

1. **Layout and View first (chosen).** Later phases drop into a finished frame. Little new
   chart value at first.
2. **Design tab first.** Quick visual change, but the ribbon stays unlike Desktop.
3. **Charts first.** Most useful for real reports, but the app looks the same.

## How it is checked

Tests written first for: which tabs each project kind gets; zoom and page-view scale;
snapping; lock; gridlines absent from export; selection pane order, hide and reorder with
undo. Then a browser pass in light and dark, at desktop and phone widths, with keyboard only.

## Risks

- Scrolling a zoomed canvas must not break drag positions or drop points.
- Moving `.pbip` actions into the ribbon must not change what Save writes.
- Power BI Desktop opening a project saved by this app is still unchecked (from the
  previous release).

## Left to the builder

Component and file split, exact spacing and icon choice.
