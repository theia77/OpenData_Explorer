# Release 2 phase 3: the report builder

Spec: docs/superpowers/specs/2026-12-09-release-2-design.md, plus the owner's feedback of 2026-12-10 below.

## Owner's feedback (binding, overrides the spec where they differ)
1. There must be an obvious way back to the home page from anywhere in a project.
2. The app looks plain and amateur. It must look and work like a serious Power BI-class tool: ribbon, view rail, panes, canvas.
3. After importing a CSV the user must see its variables (fields) and visualisation options, pick a chart, and choose X axis, Y axis and legend.
4. New measure, SQL queries, merging tables and many visualisations must exist. No "arrives in the next update" text anywhere.
5. Remove the sample report. The owner's reference dashboard was only a reference for what people need to build: header text, slicers, KPI cards, line, bar and column charts, tables.

## Global constraints
- Never show a silently wrong number. Anything that can't be computed faithfully shows a placeholder or a clear error.
- Data never leaves the browser. No network calls at run time, no CDN, no web fonts, no analytics.
- Stack: React 18, TypeScript strict, Vite 5, Vitest 2, DuckDB-WASM, ECharts, lucide-react. No new runtime dependency.
- No Microsoft logos, trademarks or copied branding. Own name and look; Power BI's *workflow* is the model.
- A .pbip report keeps its own theme and layout and stays read-only. Editing is only for imported datasets (`project.dataset` set).
- App chrome uses the `--odx-*` tokens only (no colour literals outside tokens.css); light and dark. Canvas visuals use the report theme.
- Every control is keyboard reachable with a visible focus ring and an accessible name. Drag and drop always has a click alternative.
- Tests first. `npx vitest run` and `npm run build` stay green. One commit per task (or more), conventional messages.

## Visual direction
- Quiet professional: 60% neutral canvas, 30% white structural surfaces (ribbon, rail, panes), 10% accent. One accent: indigo (#4F46E5 light, #8B85FF dark). 1px low-contrast borders before shadows; light shadows below 0.08 alpha.
- Brand mark: keep a simple chart glyph on an indigo gradient square. Product name stays "OpenData Explorer".
- Compact desktop-tool density: 13px UI text, 28-32px controls, section headers in small caps-like weight 600.
- Report theme for built reports: dataColors #2A78D6 #EB6834 #1BAF7A #EDA100 #E87BA4 #008300 #6250D6 #E34948, foreground #1F2328, page background #F3F4F6, visuals as white cards with 1px #E1E4E8 border, 8px radius and a bold title.

## Task 1: shell, home, landing, sample removal
- tokens.css and app.css redesign to the visual direction.
- AppHeader: the brand mark and name are a real button "Home"; a visible Home button too. Leaving an imported dataset asks for confirmation (its data is not saved); a .pbip project leaves without asking. Remove "Open another".
- Ribbon component under the header (tabs Home, Insert, Modeling, View as an accessible tablist; groups of labelled icon buttons). This task creates the component and renders it for imported datasets with the actions that already exist (Add data, Export, theme, Home); later tasks add to it.
- Landing page: a proper product page. Large drop zone for CSV/Excel as the primary action, then "Open a project folder" and "Open a .pbix file", and a short row of what you can do (import, shape, build visuals, query with SQL).
- Delete the sample report: src/app/sample.ts, public/sample, scripts/sample-manifest.mjs, the prebuild script, tests/app/sample.test.ts, related UI and README text and screenshots of the sample. Keep tests/fixtures (tests only, not shipped).

## Task 2: builder model and more visuals (no builder UI)
- `src/builder/report.ts`: pure, immutable operations on `Report` for built reports: `newBuiltReport()` (one page "Page 1", 1280x720, the built theme), addPage, renamePage, deletePage, addVisual(type, placed in free space), removeVisual, duplicateVisual, moveResize (clamped to the page), changeType (keeps compatible fields), setRoleFields / addField(role, field) / removeField, setAggregation, setTitle, setDataLabels, setColor, setSort, setTextboxText. Produced `objects`/`vcObjects` use the same PBIR literal shape the existing readers (`objectProp`) read.
- Which field may go in which role per visual type, as data (`ROLE_SPEC`), with labels: bar/column/line/area: X axis (Category), Y axis (Y), Legend (Series); pie/donut: Legend (Category), Values (Y); scatter: X axis (X), Y axis (Y), Details (Category); card: Value; table: Columns; slicer: Field.
- New visual types in query + registry: pieChart, donutChart, areaChart, scatterChart. Series (legend) support for bar, column, line, area with exactly one Y measure; more than 20 series or negative pie values show a placeholder with the reason.
- Datasets carry the built report and survive Add data, shaping and renames: `datasetProject` takes the report from the dataset (new datasets get `newBuiltReport()`).
- Measures: dataset holds measures `{table,name,expression,formatString?}`; `addMeasure/updateMeasure/removeMeasure` validate by parsing and compiling and running the measure once; a bad one is refused with the reason. `datasetModel` includes them.

## Task 3: builder UI (imported datasets, Report view)
- Right side: Filters pane, Visualizations pane (icon grid of types, then field wells for the selected visual, then Format: title, data labels, colour, sort), Data pane (tables expandable to fields with type icons, measures with a fx icon, search box).
- Clicking a visual type adds it (or changes the selected one). Checking a field adds it to the selected visual in the sensible well (number → Y, otherwise X), creating a visual when none is selected. Drag a field onto a well or onto the canvas. Each well chip has remove and, for numbers, an aggregation menu (Sum, Average, Count, Distinct count, Min, Max).
- Canvas editing: select, drag to move, resize handles, arrow keys nudge (Shift for 10px), Delete removes, Ctrl+D duplicates. Page tabs: add, rename (double click), delete.
- Empty canvas state: short guidance plus quick-start buttons (Card, Column chart, Table).
- Ribbon: Insert tab adds visuals and text box; Modeling tab has New measure (dialog: name, home table, DAX formula, format; shows the error).
- Export (PNG/PDF) works for built reports. An imported dataset opens in Report view.

## Task 4: SQL view and Merge / Append queries
- New view "SQL" on the rail: editor (textarea with line numbers), Run (Ctrl+Enter), table and column list to insert names, results grid (first 1,000 rows, says so), errors shown verbatim, "Save result as table" with a name. Only a single SELECT/WITH query runs (`SELECT * FROM (<query>)` wrapper); statements that write are refused. Disable DuckDB extension autoinstall/autoload so a query can't fetch from the network, and refuse queries that name http(s)/s3 URLs.
- `addQueryTable(ds, name, sql)`: creates a dataset table from a query, with the same type normalisation as imports; integers beyond 2^53 or decimals that can't be shown exactly become Text with a note.
- Ribbon Home > Merge queries (dialog: first table, key column(s), second table, key column(s), join kind: left outer, right outer, full outer, inner, left anti, right anti; preview row count; result is a new table; colliding column names get the table name as prefix) and Append queries (stack two or more tables by column name; type conflicts become Text with a note).

## Task 5: Model view (relationships)
- New view "Model": tables as boxes listing columns, relationships as lines. Create a relationship by dialog (from many column to one column) or by dragging a column onto another; delete it. Refuse, with the reason, when the "one" side is not unique or the types differ.
- Dataset relationships feed `datasetModel`, so visuals can use fields across related tables.
- Renaming or removing a related column removes the relationship and says so.
