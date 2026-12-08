# OpenData Explorer — Design

Date: 2026-12-08
Status: final draft, awaiting owner approval

## 1. Intent

OpenData Explorer is a free, open-source alternative to Power BI Desktop. It
runs entirely in the browser on the user's own machine. People open a Power BI
project, see the report working with their real data, and keep working on it:
shaping data, writing SQL and DAX, and building visuals. Changes show up in the
visuals straight away. They save the project back so Power BI can still open it.

**Who it's for:** the owner (a data-analytics student whose flight-delay
project in Power BI is the reference case), and anyone else who wants to open
and edit Power BI projects without a Power BI licence or a Windows install.

**Why:** the owner wants people to *analyse* their data, not only view it.
Data preparation, SQL and visuals all live in one place, and the effect of each
change is visible immediately. Running in the browser was chosen to avoid the
cost of a desktop app and of hosting a server.

## 2. Goals, non-goals, anti-goals

**Goals (version 1)**
- Open a `.pbip` project folder and render its report pages with real data.
- Support everything the reference flight report uses (§4), with correct numbers.
- Report editing: pages, visuals (add, move, resize, format), field wells,
  slicers, cross-filtering, visual-level filters, DAX measures, and calculated
  columns.
- Data preparation: a Power Query–style step editor with data preview and
  column profiling. Steps are stored as M code.
- SQL tables: write SQL over model tables; the result is a normal model table.
- Relationships: a model view for creating and editing relationships.
- Save back to the `.pbip` folder in a form Power BI Desktop still opens.
- Static hosting on GitHub Pages at no cost. No server, and no user data leaves
  the machine.

**Non-goals (version 1)**
- Converting SQL tables into Power Query (option B), which comes later.
- Database connectors (SQL Server, Snowflake, Postgres, etc.).
- Publishing or sharing dashboards online, user accounts, or row-level security.
- Full `.pbix` editing (see §5.2).
- A JavaScript DAX interpreter (engine option 2), which comes later through the
  extension point in §6.4.

**Anti-goals (failure even if it "works")**
- **A silently wrong number.** If OpenData can't compute something exactly as
  Power BI would, it must show "not supported yet" instead.
- **Damaging a user's file.** Anything OpenData doesn't understand must survive a
  save byte-for-byte, so Power BI still opens it.
- **Uploading user data anywhere.**
- **Freezing the tab on large data** without telling the user why.

## 3. Constraints

- Runs in Chrome or Edge, with full read and write access to folders through
  the File System Access API. In Firefox and Safari it opens a folder through a
  directory `<input>` and saves by downloading a zip.
- Browser memory limits the data size. The tool must handle at least 1M rows ×
  35 columns (the reference set is about 300k rows). Beyond that it should warn
  and degrade gracefully rather than crash.
- A web page can't open absolute paths such as
  `C:\Users\HP\flight-delay-diagnostic\data\flights_dec2015_clean.csv`.
  The user locates each external file once, and the mapping is remembered per
  project in IndexedDB, including the folder handle where the browser allows it.
- Open source, with a permissive licence (MIT proposed).

## 4. Evidence: what the reference project contains

These facts were read directly from
`C:\Users\HP\flight-delay-diagnostic\dashboard\` (a PBIP project) and one saved
`.pbix` on 2026-12-08. Each one carries a file coordinate.

**Project layout (observed)**
- `Flight_Delay_Diagnostic.pbip` lists one artifact: `{"report":{"path":"Flight_Delay_Diagnostic.Report"}}`.
- Report folder in PBIR format: `definition/version.json` → `"version": "2.0.0"`;
  `report.json` schema `report/3.3.0`; themes in `StaticResources/RegisteredResources/FlightDelayTheme.json`
  and `SharedResources/BaseThemes/Fluent2-CY26SU08.json`.
- Pages are in `definition/pages/<page>/page.json` plus `pages.json` (ordering),
  and each visual is in `pages/<page>/visuals/<id>/visual.json`.
- Model folder: `Flight_Delay_Diagnostic.SemanticModel/definition/` contains
  `model.tmdl`, `database.tmdl`, `cultures/en-US.tmdl` and
  `tables/<Table>.tmdl`, plus `diagramLayout.json`.

**Visuals (observed, 31 in total across 3 pages)**
slicer ×9, card ×9, clusteredBarChart ×4, textbox ×4, lineChart ×3,
clusteredColumnChart ×1, tableEx ×1.

The structure of a visual (`pages/airlines_airports/visuals/aa_airports_rate/visual.json`):
- `position {x,y,z,width,height,tabOrder}`
- `visual.visualType`
- `visual.query.queryState.<Role>.projections[]`: roles are named per visual
  (`Category`, `Y`, …). Each projection is a `Column` or `Measure` with
  `SourceRef.Entity` + `Property`, `queryRef`, `nativeQueryRef` and `displayName`.
- `visual.query.sortDefinition.sort[]` → field + `direction`.
- `filterConfig.filters[]`: `type: "Advanced"`, with a semantic-query `filter`
  (`Version: 2`, `From` aliases, `Where[].Condition.Comparison` containing
  `ComparisonKind` and typed literals such as `"500L"`). The reference uses
  measure filters: `Total Flights` with ComparisonKind 2 against `500L`, and
  `Airport Rank` with ComparisonKind 4 against `8L`.

**Model (observed)**
- `model.tmdl`: `culture: en-US`, `sourceQueryCulture: en-IN`,
  `valueFilterBehavior: independent`, 3 tables, **no relationships**.
- `tables/flights_dec2015_clean.tmdl:406-414`: an M partition with
  `Csv.Document(File.Contents("<absolute path>"), [Delimiter=",", Columns=35, Encoding=1252, QuoteStyle=QuoteStyle.None])`
  → `Table.PromoteHeaders(..., [PromoteAllScalars=true])` →
  `Table.TransformColumnTypes(...)` (Int64.Type / type text).
- `tables/Cascade Summary.tmdl`: an M partition using `#table(type table [...], {...})`.
- `tables/Delay Causes.tmdl:45-58`: a `calculated` partition using `DATATABLE("Cause", STRING, {...})`.
- Columns carry `dataType`, `summarizeBy` (`none`/`sum`), `sourceColumn`,
  `lineageTag` and annotations.
- Measures carry `formatString` (for example `0.0%;-0.0%;0.0%`, `#,0`) and `lineageTag`.

**DAX used (observed)**
`CALCULATE` with boolean column filters, `DIVIDE`, `COUNTROWS`, `SUM`,
`AVERAGE`, `RANKX(FILTER(ALL(col), [measure] >= 500), [measure], , DESC, DENSE)`
(`flights_dec2015_clean.tmdl:54-66`), `RANKX(ALL(col), …)`,
`SWITCH(SELECTEDVALUE(col), "…", CALCULATE(...), …)` (`Delay Causes.tmdl`),
constant measures (`= 35151`), and measures that reference other measures.

**Identifiers are case-insensitive (observed):** `'Cascade Summary'[Current Delay Rate]`
in a measure refers to the column declared as `'Current delay rate'`. The
resolver must match names case-insensitively, as Power BI does.

**`.pbix` (observed in an older save of the same report, at
`C:\Users\HP\Microsoft\Power BI Desktop Store App\TempSaves\Flight Delay Dashboard…pbix`,
outside the project folder)**
- It's a ZIP file. It contains the same PBIR `Report/definition/...` tree, plus
  `mobile.json` per visual, `DiagramLayout`, `Settings`, `Metadata`,
  `SecurityBindings`, `[Content_Types].xml` and `Version`.
- `DataModel` (11.4 MB) begins with UTF-16 text reading "This backup was created using XPress9…".
  So in a `.pbix`, **the measures, Power Query steps and data are all inside the
  compressed model**, not only the data. *(Inferred: no readable TMDL or M
  exists elsewhere in the archive. Confirmed by the member listing above.)*

## 5. What the user sees and does

### 5.1 Workflow
1. Open the site and click **Open folder**, then choose the PBIP project folder.
2. For each external file that a partition references, OpenData asks the user to
   locate it ("This report needs `flights_dec2015_clean.csv`") and remembers the answer.
3. The data loads into DuckDB, and the report pages render with real numbers.
4. The user edits the report, the data steps, SQL and DAX. Visuals refresh
   after each change.
5. Save writes back to the folder (Chrome and Edge) or downloads a zip (other
   browsers). Before saving, the user sees a list of anything that Power BI won't
   be able to run (SQL tables).

### 5.2 `.pbix` files
Proposal: in version 1, a `.pbix` opens **read-only, for its layout only**. The
pages and visuals show, but the measures and data are missing because they sit
inside the XPress9-compressed `DataModel`. OpenData then explains how to get
full support: *File → Save as → Power BI project (.pbip)* in Power BI Desktop.
Decoding XPress9 is a later investigation (unverified: open-source decoders may exist).

### 5.3 Screens
- **Report view.** The pages list sits on the left and the canvas in the
  centre. Visualizations and Format panes are on the right, plus the Fields list
  (tables → columns and measures). Visuals can be added by clicking or by
  dragging fields onto the canvas. Field wells (Axis, Values, Legend, Filters)
  accept dragged fields, and numeric columns get default aggregations from
  `summarizeBy`.
- **Data view.** A grid of any table, with sorting and filtering.
- **Model view.** Tables as boxes; dragging a column onto another column creates
  a relationship (cardinality and cross-filter direction can be edited).
- **Query editor.** The step list on the right, a data preview in the middle,
  and column profiling: a valid/error/empty bar, the number of distinct values
  and a small distribution chart. Clicking a step shows the data at that step.
- **SQL table editor.** Monaco with autocomplete for tables and columns, run
  with Ctrl+Enter, a preview of the first 1,000 rows, the row count and timing,
  and errors shown inline.
- **DAX editor.** For new measures and calculated columns, with autocomplete and
  inline errors.

### 5.4 SQL tables (option A, decided)
- Created with **New table → SQL query**. The result is a normal model table
  that can be used in visuals, slicers, DAX and relationships.
- It can read data tables, Power Query tables and other SQL tables. Cycles are
  blocked, and the cycle is named.
- Only `SELECT`/`WITH` queries are allowed, and anything that writes is rejected.
  It reads model tables only, never files directly.
- Report filters and slicers filter the *result*. They don't rewrite the SQL.
- Saved in TMDL as an OpenData-specific partition (§7.3). Before saving, OpenData
  warns that this table will show as an error in Power BI.
- Optional **Export as plain data**: the result is written to a CSV in the
  project, and the table's partition is pointed at it, so Power BI can load a
  snapshot.
- `.sql` files found in the project folder are offered as quick-create sources.

## 6. Engine (option 1, decided)

### 6.1 Approaches considered
1. **Compile everything to SQL on DuckDB-WASM**. *Picked.* One engine, and
   fast. The hard part is getting DAX filter-context semantics exactly right.
2. **A JavaScript engine that runs DAX and M directly.** Faithful by construction,
   but slow on large tables and the most work. It would also still need DuckDB
   for SQL tables.
3. **A step-by-step DAX interpreter that pushes scans to DuckDB.** Easier to get
   correct, but slow for iterators such as `RANKX` over large tables.

The owner picked option 1, keeping the ability to extend towards option 2 later (§6.4).

### 6.2 Pipeline
```
 TMDL / PBIR files ──parse──► Model + Report objects (lossless, see §7)
                                     │
 M partitions ──M parser──► step list ──M→SQL──► CREATE TABLE … in DuckDB
 SQL tables  ─────────────────────────────────► CREATE VIEW/TABLE … in DuckDB
 DAX calc. columns / tables ──DAX AST──► SQL ──► materialised in DuckDB
                                     │
 Visual (fields + filters + slicers + cross-highlight)
        ──► visual query (groupings, measures, filter context)
        ──► DAX compiler ──► one SQL statement ──► DuckDB ──► rows ──► chart
```

- **Data loading.** CSV, Excel, Parquet and JSON are read through DuckDB-WASM
  readers. Web URLs are supported when the server allows cross-origin access.
- **M → SQL.** Version 1 steps are `Csv.Document`, `Excel.Workbook`,
  `Table.PromoteHeaders`, `Table.TransformColumnTypes`, `Table.SelectRows`,
  `Table.RemoveColumns` / `SelectColumns` / `RenameColumns` / `ReorderColumns`,
  `Table.ReplaceValue`, `Table.AddColumn`, `Table.Group`, `Table.NestedJoin` +
  `Table.ExpandTableColumn`, `Table.Combine`, and `#table`. A partition
  containing any other function shows as "not supported yet". Its M text is
  kept unchanged, and the table is loaded empty with its declared columns, so
  visuals that use it show placeholders.
- **DAX → SQL.**
  - The visual query becomes a `GROUP BY` over the grouping columns.
  - Each measure is compiled into an expression evaluated within the filter
    context of each group.
  - `CALCULATE` filter modifiers and `ALL`/`FILTER` turn into correlated
    subqueries or window functions over a modified filter.
  - `RANKX` becomes `DENSE_RANK()`/`RANK()` over a CTE computed with the
    modified context.
  - `SELECTEDVALUE` becomes `CASE WHEN COUNT(DISTINCT c)=1 THEN MIN(c) END`.
  - `DIVIDE` becomes a `CASE` that guards against division by zero.
  - Relationships become joins, following the declared cross-filter direction.
- **Version 1 DAX coverage**: the functions in §4, plus `COUNT`,
  `DISTINCTCOUNT`, `MIN`, `MAX`, `SUMX`/`AVERAGEX` over a table,
  `IF`, `AND`/`OR`/`NOT`, `BLANK`, `VALUES`, `ALLEXCEPT`, `REMOVEFILTERS`,
  `KEEPFILTERS`, `RELATED`, `FORMAT`, basic date functions, and the arithmetic,
  comparison and `&` operators. Anything else gets "not supported yet" for that
  visual.
- **BLANK semantics.** DAX BLANK is not SQL NULL. Its arithmetic and comparison
  rules must be followed exactly, for example `BLANK() + 1 = 1` and
  `BLANK() = 0` being TRUE, and rows where every measure is blank must be
  dropped. This is a mandatory test area.
- **Formatting.** `formatString` values are applied when results are shown.

### 6.3 Correctness strategy
- **Golden tests.** For the reference project, record the numbers Power BI shows
  for each visual (exported from Power BI Desktop, or captured with DAX Studio)
  and check that OpenData produces the same values.
- **Unit tests per DAX function** covering BLANK handling, empty filter contexts
  and ties in `RANKX`.
- **Rule:** if any part of a visual's DAX isn't supported, the whole visual
  shows a placeholder. It never shows a partial result.

### 6.4 Extension point for option 2
The DAX parser produces an **AST** that is independent of SQL. The evaluation
goes through one interface:
```
evaluate(visualQuery, ast) → rows | Unsupported(reason)
```
Version 1 ships the **SqlCompiler** implementation. A later
**InterpreterEvaluator** (option 2, written in JavaScript) can plug in as a
per-visual fallback: when SqlCompiler returns `Unsupported`, the interpreter
runs, fetching the rows it needs from DuckDB. No parser or UI work is redone.

## 7. Saving without damage

### 7.1 Lossless parsing
TMDL and PBIR are parsed into objects that keep **every property, including
unknown ones**, along with their original order and formatting where it's
practical. Unchanged files are written back byte-for-byte. Changed files are
written in Power BI's own canonical form (tab indentation in TMDL, multi-line
expressions, `lineageTag` kept; new objects get new GUIDs).

### 7.2 Unsupported objects
Visuals with unknown `visualType`s, custom visuals, unknown TMDL objects
(perspectives, roles, calculation groups) and unknown M are displayed as
placeholders and saved unchanged.

### 7.3 OpenData-only data
A SQL table is saved as a TMDL table. Its partition holds the SQL in an
OpenData annotation, for example
`annotation OpenData_SqlSource = "<sql>"`, plus a placeholder M partition that
raises a readable error in Power BI ("Created in OpenData Explorer: SQL tables
can't be refreshed in Power BI"). The exact encoding is left to the builder,
provided Power BI Desktop still opens the project (verify against Power BI
Desktop).

### 7.4 Round-trip test
Open the reference project, save it without edits, and diff the result: there
must be no changes. Then make one edit of each kind and check the project in
Power BI Desktop.

## 8. Technology (Claude's calls; owner may override)
- TypeScript, React and Vite. The output is a static build for GitHub Pages.
- DuckDB-WASM as the engine, run in a Web Worker so the UI never blocks.
- Apache ECharts for the charts (bar/column/line/pie/scatter/area/combo);
  cards, tables, matrices, slicers and textboxes are custom React components.
- Monaco for the SQL, DAX and M editors.
- The DAX and M parsers are hand-written recursive-descent parsers that produce
  ASTs.
- Theme JSON (Power BI theme format) maps onto chart and visual styles.
- Project state is held in a single store with undo/redo.

## 9. Version 1 visual coverage
Required, because the reference uses them: card, slicer (list and dropdown),
clusteredBarChart, clusteredColumnChart, lineChart, tableEx, textbox.
Also in v1 (common in others' reports): stacked bar/column, pie/donut, area,
scatter, matrix (pivotTable), multi-row card, shape/image. Anything else gets a
labelled placeholder.

Interactions: slicers filter the page; clicking a data point cross-highlights
the other visuals on the page; visual-, page- and report-level filters are
supported (basic, advanced and Top N).

## 9b. Owner decisions after the builder review (2026-12-08)

**Release in stages.**
- **Release 1, viewer:** open a `.pbip`, render every page with correct
  numbers, with slicers, cross-filtering and the filter pane (build steps 1–4,
  plus the GitHub Pages deployment).
- **Release 2, report editing:** add, move and format visuals; field wells;
  the DAX measure and calculated-column editors.
- **Release 3, data work:** the query editor with steps and profiling, SQL
  tables, and the model view with relationships.

Each release must meet the anti-goals in full. The §9 "also in v1" visuals can
be spread across releases 2 and 3. Weekly time budget: not stated, so releases
are sized by scope, not by date.

**"Matching Power BI" means both the values and the displayed text.**
- Raw values must equal Power BI's.
- With formatting left as in the file, the displayed text must also match:
  `formatString`, card display units (K/M/bn), decimal rounding and axis
  labels.
- Golden tests record both the raw value and the displayed string for every
  visual in the reference report.

**Users can change how numbers and colours look** (in the Format pane, saved
to the project):
- **Number style:** International/American grouping (`1,234,567`; thousand,
  million, billion) or Indian grouping (`12,34,567`; thousand, lakh, crore),
  applied per report, with a per-visual override.
- **Decimal places:** per measure (stored in `formatString`) and per visual.
- **Display units:** auto, none, thousands, millions, and also lakhs and crores
  when Indian style is selected.
- **Colours:** report theme colours (stored in the theme JSON, the same format
  as `FlightDelayTheme.json`), and per-visual and per-series colours (stored in
  the visual's `objects`, as Power BI does).

Where Power BI has an equivalent setting, OpenData writes it there, so Power BI
shows the same result. Indian grouping and lakh/crore units have no Power BI
report-level setting. They are written as a custom `formatString` (for example
`#,##,##0`) where that works, and otherwise kept in an OpenData annotation that
Power BI ignores.

**Export (release 1):** a page or a single visual can be exported as **PNG**
or **SVG**, the whole report as **PDF**, and a visual's data as **CSV**.

**`.pbix`:** layout-only viewing as in §5.2, plus a clear prompt to convert to
`.pbip` in Power BI Desktop. OpenData never writes `.pbix`, because it can't
produce the compressed model inside it.

## 9a. Settled by Claude after the builder review (owner may override)
- **DuckDB-WASM build:** single-threaded. GitHub Pages can't set the
  COOP/COEP headers that the multi-threaded build needs.
- **Locale:** values are parsed with the culture in `sourceQueryCulture`
  (en-IN in the reference). The display format follows the model's `culture`.
- **Files that change on disk while open:** detected when the folder is next
  read or the user refreshes. The user is offered a reload, and nothing is
  merged automatically.
- **Writing a changed TMDL file:** patch only the objects that changed, and
  leave the rest of the file's text untouched.
- **Relationship edge cases** (many-to-many, inactive relationships with
  `USERELATIONSHIP`, ambiguous paths): "not supported yet" in v1.
- **Power BI Desktop access:** the owner has Power BI Desktop on Windows (its
  autosave files are present on this machine). Golden numbers for the
  reference report are captured once, before build step 3, and stored in the
  repo. Round-trip and encoding checks are batched into a checklist that the
  owner runs at the end of each milestone.
- **The `.sql` quick-create** looks in the whole folder the user opened, so a
  user who opens `flight-delay-diagnostic\` gets `sql\flight_delay_analysis.sql`
  offered.

## 10. Left to the builder
- Module boundaries and folder layout.
- The exact AST shapes and the SQL generation strategy for each DAX construct,
  within the rules in §6.2.
- The memory threshold for the size warning.
- The UI component library and styling, within Power BI's familiar layout.
- The exact TMDL encoding of SQL tables (§7.3), subject to the Power BI Desktop check.

## 11. Suggested build order
1. Open a `.pbip` folder, parse TMDL and PBIR losslessly, and save with no
   changes (round-trip test).
2. Load the CSV through M → SQL, and show the data view.
3. Compile DAX for the reference measures and render the reference report
   read-only, checked against golden numbers.
4. Slicers, cross-filtering and the filter pane.
5. Report editing: add, move and format visuals, and field wells.
6. DAX and calculated-column editors.
7. The query editor with steps and profiling.
8. SQL tables, and the model view with relationships.
9. Firefox/Safari fallbacks, the large-data warning, and GitHub Pages deployment.
