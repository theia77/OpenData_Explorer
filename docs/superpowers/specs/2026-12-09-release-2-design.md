# OpenData Explorer release 2: a Power BI-style app

## Intent
Release 1 works as an engine (DuckDB-WASM, a DAX compiler, ECharts visuals, interactions, export), but the shipped site is unstyled HTML: a bare heading and two browser-default buttons. And the only way in is an existing Power BI project. The owner's verdict was "isn't working and looks unmade and unprofessional". Release 2 makes it look and behave like a modern Power BI-style tool, and lets someone start from their own Excel or CSV data.

## Goals (in delivery order; each phase is deployed when done)
1. **Phase 1: professional app and a way in without Power BI files.**
   - A design system for the app's own screens (light and dark).
   - A Power BI-style shell: header bar, view rail, page tabs at the bottom, collapsible Filters pane and status bar.
   - A real landing page that includes a one-click sample report.
   - Every existing screen restyled.
   - Fixes for the three open wrong-number risks R36-R38 from release 1.
2. **Phase 2: your own data.**
   - Import Excel (.xlsx) and CSV.
   - A Data view: a grid with column types, plus rename, remove and change-type steps.
3. **Phase 3: build reports.** Drag and drop:
   - a Fields pane;
   - a Visualizations pane (bar, column, line, pie, card, table, slicer);
   - field wells and basic formatting;
   - new measures in DAX through the existing compiler;
   - a Model view for relationships.
4. **Phase 4: save and share.** Save and open a report file (`.odx`, a zip holding data as Parquet plus a JSON layout). Export stays (PDF, PNG, CSV).

## Non-goals
- A server, accounts, shared links or scheduled refresh: the app stays browser-only (chosen option 1).
- Editing .pbip projects or writing back to them.
- Pixel-perfect copying of Power BI's own UI or branding. The app is "Power BI-style", with its own name and look, and no Microsoft logos or trademarks.

## Anti-goals
- **Never show a silently wrong number** (carried over from release 1). Anything that can't be computed faithfully shows a placeholder.
- Restyling must not change what report visuals look like. Their colours, fonts and backgrounds come from each report's own theme; only the app's own screens use the new design system.
- Data must never leave the browser.

## Constraints
- The stack stays React 18, TypeScript strict, Vite 5, Vitest 2 and DuckDB-WASM, deployed as a static site to GitHub Pages (`base: './'`).
- New dependencies must be small and well known. Phase 1 adds only `lucide-react` (icons).
- Fonts are system fonts only ("Segoe UI Variable", "Segoe UI", system-ui); no web-font download.

## Approaches considered
1. **Browser-only, share by file** (chosen). It's private and free, and nothing has to be hosted; it can't do shared links.
2. A cloud backend (Supabase) for accounts and links: weeks more work, hosting costs, and data leaves the browser.
3. Browser-only, with export as the only way to share: fastest, but reports can't be reopened for editing.

## Decided
- Option 1. Build order: phases 1 to 4. Opening .pbip stays.

## Left to the builder
- Exact component APIs, and the layout details within the design tokens the plan fixes.
