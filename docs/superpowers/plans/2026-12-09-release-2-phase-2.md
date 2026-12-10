# Release 2, Phase 2: your own data (Excel/CSV import and a Data view)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let someone start from their own .xlsx or .csv files. The data loads into the browser's DuckDB. A Power BI-style Data view shows every table in a grid, and imported tables can be shaped with rename, remove and change-type steps.

**Architecture:**
- **Data layer** (`src/data/`, no React):
  - `steps.ts` turns a list of applied steps into SQL as pure functions.
  - `dataset.ts` owns the imported tables. Each table has a raw DuckDB table, its steps and the shaped table built from them, and the layer produces a `Model` for the rest of the app.
  - `xlsx.ts` reads workbooks with the existing `jszip` dependency and `DOMParser`.
- **UI:**
  - An "Import Excel or CSV" entry on the landing page, with a sheet chooser.
  - A Data view in the existing shell, reached from the view rail. It is read-only for .pbip projects and editable for imported data.
- **Wiring:** an imported dataset becomes a `LoadedProject` with an empty report, so the shell, the status bar and Phase 3 all build on one type.

**Tech Stack:** React 18, TypeScript strict, Vite 5, Vitest 2 + @testing-library/react, DuckDB-WASM (`@duckdb/node-api` in tests via `tests/helpers/nodeEngine.ts`), `jszip` (already a dependency), `lucide-react` 1.79.0. **No new dependencies.**

**Spec:** docs/superpowers/specs/2026-12-09-release-2-design.md (Phase 2). The Phase 1 plan's Global Constraints still apply: docs/superpowers/plans/2026-12-09-release-2-phase-1.md.

## Global Constraints
- **Never show a silently wrong number.**
  - A value that can't be read or converted faithfully must never become a quiet blank or a rounded stand-in.
  - Either the step is refused with a message that gives the count, or the table is listed in `model.unsupported` with the reason.
- Data never leaves the browser: no network requests with file contents, and no DuckDB extension downloads (`read_csv` and core SQL only).
- **Styling:**
  - All app colours, spacing, radii and font sizes come from the `--odx-*` tokens in `src/ui/styles/tokens.css`. Use the existing kit in `src/ui/kit/` (Button, IconButton, Menu, Dialog, confirmDialog, Banner, Spinner).
  - No colour literals in `src/ui/**/*.tsx` outside `src/ui/visuals/` and `src/ui/theme.ts`.
- **Accessibility:**
  - Every interactive control has a visible `:focus-visible` ring, a hover state and `cursor: pointer`.
  - Icon-only buttons carry `aria-label` and `title`.
  - Keyboard focus never drops to `<body>` after an action.
- Copy: sentence case, no exclamation marks. Exact strings are given in the tasks; use them verbatim.
- The layout works from 360px wide upward.
- Data type labels, used everywhere a type is shown: `int64` "Whole number", `double` "Decimal number", `decimal` "Fixed decimal number", `string` "Text", `boolean` "True/False", `dateTime` "Date/time".
- DuckDB storage types come from the existing `MODEL_TYPE_MAP` in `src/m/toSql.ts`: BIGINT, DOUBLE, DECIMAL(19,4), VARCHAR, BOOLEAN, TIMESTAMP.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus
1. **A CSV whose value deep in the file breaks the type guessed from its first rows**, such as text in a number column at row 50,000. Expected: the import succeeds and the column is Text, never a failed or partial import. Task 2 test `csvLateTypeChange`.
2. **Excel dates.** Covers 1900 serials around the fake 29 Feb 1900, 1904-date workbooks, and date-time fractions. Expected: the exact date and time Excel shows. Task 3 tests `excelDates1900`, `excelDates1904`.
3. **Excel error cells** (`#N/A`, `#DIV/0!`). Expected: the table is flagged (its visuals will refuse) and the Data view says why. Removing the column clears the flag. Task 2 test `problemClearsWhenColumnRemoved`, Task 3 test `excelErrorCells`.
4. **A change of type that some values can't take**, such as "12a" to Whole number. Expected: refused with the count, and the table is unchanged. Task 2 test `changeTypeRefusedWithCount`.
5. **A non-UTF-8 CSV** (Windows-1252 accents such as "Café"). Expected: the text is correct. Task 2 test `csvWindows1252`.

---

### Task 1: Applied steps as SQL (`src/data/steps.ts`)

**Files:**
- Create: `src/data/steps.ts`
- Test: `tests/data/steps.test.ts`

**Interfaces:**
- Consumes: `DataType` from `src/model/types.ts`; `MODEL_TYPE_MAP` from `src/m/toSql.ts`; `sqlIdent` from `src/engine/engine.ts`.
- Produces:
  ```ts
  export interface DataColumn { name: string; type: DataType }
  export type Step =
    | { kind: 'rename'; column: string; to: string }
    | { kind: 'remove'; column: string }
    | { kind: 'changeType'; column: string; to: DataType };
  export type StepPlan =
    | { ok: true; columns: DataColumn[]; /** SELECT list over the raw table, in output order */ select: string }
    | { ok: false; step: number; reason: string };
  export const TYPE_LABELS: Record<DataType, string>;
  export function planSteps(raw: DataColumn[], steps: Step[]): StepPlan;
  export function stepLabel(step: Step): string;
  export function duckToModelType(duckType: string): DataType;
  ```

- [ ] **Step 1: Write the failing tests** in `tests/data/steps.test.ts`:
  - `planStepsNoSteps`: `planSteps([{name:'a',type:'int64'},{name:'b',type:'string'}], [])` gives `ok`, the same columns, and `select` = `CAST("a" AS BIGINT) AS "a", CAST("b" AS VARCHAR) AS "b"`.
  - `renameRemoveChange`: on raw `a:int64, b:string, c:double`, the steps rename a→"Amount", remove b, changeType c→int64 give columns `[{Amount,int64},{c,int64}]` and select `CAST("a" AS BIGINT) AS "Amount", CAST("c" AS BIGINT) AS "c"`.
  - `stepOnRenamedColumn`: rename a→x, then changeType x→string, yields `CAST("a" AS VARCHAR) AS "x"`.
  - `renameToExisting`: rename a→"B" when `b` exists gives `{ok:false, step:0, reason:'A column named B already exists'}`. The check is case-insensitive.
  - `renameToBlank`: rename a→"  " gives `{ok:false, step:0, reason:'A column name can't be blank'}`. Names are trimmed before use.
  - `missingColumn`: remove "zzz" gives `{ok:false, step:0, reason:'Column zzz no longer exists'}`.
  - `quotesInNames`: a column `we"ird` is selected as `"we""ird"`.
  - `labels`: `stepLabel` gives "Renamed a to Amount", "Removed b", "Changed type of c to Whole number".
  - `duckTypes`: `duckToModelType` maps:
    - BIGINT, INTEGER, SMALLINT, TINYINT, UINTEGER, USMALLINT and UTINYINT → int64;
    - DOUBLE and FLOAT → double;
    - `DECIMAL(18,2)` → decimal, and `DECIMAL(38,10)` → string;
    - BOOLEAN → boolean;
    - DATE, TIMESTAMP and `TIMESTAMP WITH TIME ZONE` → dateTime;
    - VARCHAR, TIME, HUGEINT, UBIGINT, UUID and anything unknown → string.

    Types that can't be held exactly become Text, never a lossy number.
- [ ] **Step 2: Run** `npx vitest run tests/data/steps.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the Interfaces in `src/data/steps.ts`. The type label for each step comes from `TYPE_LABELS` (Global Constraints). The plan walks the steps over a working list of `{name, sourceName, type}`. A change of type only changes `type`. A value's validity under a new type is checked by `dataset.ts`, not here.
- [ ] **Step 4: Run** `npx vitest run tests/data/steps.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: applied steps for imported tables`.

### Task 2: The imported dataset and CSV import (`src/data/dataset.ts`)

**Files:**
- Create: `src/data/dataset.ts`, `src/data/text.ts`
- Test: `tests/data/dataset.test.ts`

**Interfaces:**
- Consumes: Task 1 (`DataColumn`, `Step`, `planSteps`, `duckToModelType`, `TYPE_LABELS`); `Engine`, `sqlIdent` and `sqlString` from `src/engine/engine.ts`; `MODEL_TYPE_MAP`; `Model` from `src/model/types.ts`; `Literal` from `src/report/types.ts`; `OUT_OF_MEMORY_MESSAGE` from `src/app/loadProject.ts`.
- Produces:
  ```ts
  // src/data/text.ts
  /** UTF-8 bytes (BOM removed). Invalid UTF-8 is read as Windows-1252. */
  export function toUtf8(bytes: Uint8Array): Uint8Array;

  // src/data/dataset.ts
  export interface ColumnProblem { column: string; reason: string }
  export interface ImportedTable {
    name: string;          // model/DuckDB table name, unique in the dataset (case-insensitive)
    source: string;        // e.g. "sales.csv" or "Budget.xlsx, sheet Q1"
    rawTable: string;      // DuckDB name of the unshaped table
    raw: DataColumn[];
    steps: Step[];
    columns: DataColumn[]; // after steps
    problems: ColumnProblem[]; // keyed by RAW column name
  }
  export interface Dataset { engine: Engine; tables: ImportedTable[] }
  export type StepResult = { ok: true } | { ok: false; reason: string };
  export function createDataset(engine: Engine): Dataset;
  export function uniqueTableName(ds: Dataset, base: string): string;
  export function importCsv(ds: Dataset, fileName: string, bytes: Uint8Array): Promise<ImportedTable>;
  export function importRows(ds: Dataset, base: string, source: string, columns: DataColumn[], rows: Literal[][], problems: ColumnProblem[]): Promise<ImportedTable>;
  export function applyStep(ds: Dataset, table: string, step: Step): Promise<StepResult>;
  export function removeStep(ds: Dataset, table: string, index: number): Promise<StepResult>;
  export function datasetModel(ds: Dataset): Model;
  ```

- [ ] **Step 1: Write the failing tests** in `tests/data/dataset.test.ts`. Use a real engine via `createNodeEngine()` from `tests/helpers/nodeEngine.ts`, and close it in `afterEach`.
  - `csvImport`: `id,name,price\n1,Tea,2.5\n2,Café,3\n` imported as `shop.csv` gives:
    - table `shop` and source `shop.csv`;
    - columns `id:int64, name:string, price:double`;
    - `SELECT * FROM "shop" ORDER BY id` returns both rows with exact values.
  - `csvLateTypeChange`: 60,000 rows of `n` = row number, with row 50,000 = `x`, give `n:string` and `COUNT(*) = 60000`.
  - `csvWindows1252`: bytes `name\nCaf\xE9\n` (not valid UTF-8) read back as `Café`. `toUtf8` strips a UTF-8 BOM.
  - `uniqueNames`: importing `shop.csv` twice gives tables `shop` and `shop (2)`. `uniqueTableName(ds,'SHOP')` then gives `SHOP (3)`.
  - `importRowsTyped`: `importRows` with columns `d:dateTime, b:boolean, s:string` and rows `[['2024-03-01T10:30:00', true, ''], [null, null, null]]` reads back exactly. An empty string stays `''` and a null stays `null`. Load the rows through a typed CSV registered with the engine, using `read_csv` with explicit `columns`, `header=true` and `allow_quoted_nulls=false`, written with RFC 4180 quoting.
  - `changeTypeRefusedWithCount`: on a text column with `1`, `2`, `12a`, `x`, the step changeType → int64 returns `{ok:false, reason:'2 value(s) in column n can't be converted to Whole number. The type was not changed.'}`, and `steps` stays empty.
  - `changeTypeApplied`: text `1`,`2` → int64 succeeds. The shaped table's column is now `BIGINT`, and `steps.length === 1`.
  - `renameAndRemoveRebuild`: after a rename and a remove, `DESCRIBE "shop"` matches `columns`, and the raw table is unchanged.
  - `removeStepReplays`: after steps [rename id→Id, changeType Id→string], `removeStep(…, 0)` fails with `Column Id no longer exists`, and the steps are unchanged. `removeStep(…, 1)` succeeds.
  - `problemClearsWhenColumnRemoved`: after `importRows` with problems `[{column:'v', reason:'R'}]`, `datasetModel(ds).unsupported` contains `{where:'table T', reason:'R'}`. After the step remove v, it does not.
  - `datasetModelShape`: `datasetModel` gives:
    - culture `en-US`, sourceQueryCulture `en-US`, valueFilterBehavior `automatic`;
    - one model table per imported table, named as the shaped table, with columns in order;
    - summarizeBy `sum` for numeric columns and `none` otherwise;
    - `isHidden: false`; partitions `[{kind:'other', raw:'imported'}]`;
    - no relationships and no measures.
- [ ] **Step 2: Run** `npx vitest run tests/data/dataset.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Engine names:** files register as `import_<n>_<fileName>`. Raw tables are named `__raw_<n>`, with n a counter per dataset.
  - **CSV:** `CREATE TABLE raw AS SELECT * FROM read_csv(<file>, header=true, auto_detect=true, sample_size=-1)` over `toUtf8(bytes)`. Then normalise each column to `MODEL_TYPE_MAP[duckToModelType(type)]` using `DESCRIBE`.
  - **Building the shaped table:** `CREATE OR REPLACE TABLE "<name>" AS SELECT <plan.select> FROM "<rawTable>" ORDER BY rowid`.
  - **Change-type check:** before committing a changeType step, count `COUNT(*) FILTER (WHERE src IS NOT NULL AND TRY_CAST(src AS T) IS NULL)` on the column's expression in the current shaped table. If it is over 0, refuse with the exact message above.
  - **Failed steps:** a step or a removed step that fails `planSteps` returns its reason, and nothing changes.
  - **Errors:** engine errors pass through `OUT_OF_MEMORY_MESSAGE` the way `loadProject.ts` does.
  - **Problems:** problems belong to raw columns. `datasetModel` keeps only those whose raw column still feeds a shaped column.
- [ ] **Step 4: Run** `npx vitest run tests/data/dataset.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: imported dataset with CSV import and shaping steps`.

### Task 3: Excel workbooks (`src/data/xlsx.ts`)

**Files:**
- Create: `src/data/xlsx.ts`
- Test: `tests/data/xlsx.test.ts`, plus `tests/helpers/makeXlsx.ts` (builds small .xlsx files in memory with `jszip` from sheet XML strings, for the tests)

**Interfaces:**
- Consumes: Task 2 (`importRows`, `DataColumn`, `ColumnProblem`, `Dataset`, `ImportedTable`); `jszip`.
- Produces:
  ```ts
  export interface SheetInfo { name: string; rows: number /* data rows, header excluded */; empty: boolean }
  export interface Workbook { fileName: string; sheets: SheetInfo[] }
  export interface SheetData { columns: DataColumn[]; rows: Literal[][]; problems: ColumnProblem[] }
  export class WorkbookError extends Error {}
  export function readWorkbook(fileName: string, bytes: Uint8Array): Promise<Workbook & { sheet(name: string): SheetData }>;
  export function importSheet(ds: Dataset, book: Awaited<ReturnType<typeof readWorkbook>>, sheet: string): Promise<ImportedTable>; // table base name = sheet name, source "<file>, sheet <name>"
  ```

- [ ] **Step 1: Write the failing tests** in `tests/data/xlsx.test.ts`:
  - `sheetsListed`: a workbook with sheets "Q1" (header plus 3 rows), "Empty" (no cells) and a chartsheet lists `[{Q1,3,false},{Empty,0,true}]`. Chartsheets are skipped.
  - `sharedAndInlineStrings`: shared strings (`t="s"`), inline strings (`t="inlineStr"`), `t="str"` formula results and rich-text runs (`<r><t>`) all read as their text.
  - `typesInferred`: the inferred column types are:
    - all integers → int64;
    - any fraction → double;
    - `t="b"` → boolean;
    - date-formatted numbers → dateTime;
    - a mix of numbers and text → string, with numbers written as `String(Number(v))`, so `0.1` stays "0.1".
  - `sparseCells`: cells with gaps in `r` (`A1`, `C1`; row 3 missing) give null cells and an all-null row. The columns span the used range.
  - `headers`: the first row of the used range is the header row. Header names are trimmed. A blank header becomes `Column<n>` (n is the 1-based position). Duplicates become `Name`, `Name_1`, `Name_2`.
  - `excelDates1900`, with no `date1904`:
    - serial 1 → `1900-01-01T00:00:00`;
    - 59 → `1900-02-28T00:00:00`;
    - 61 → `1900-03-01T00:00:00`;
    - 45352.5 → `2024-03-01T12:00:00`;
    - serial 60 (the fake 29 Feb 1900) is a problem cell (see `excelErrorCells`), not a date.
  - `excelDates1904`: with `<workbookPr date1904="1"/>`, serial 0 → `1904-01-01T00:00:00`.
  - `dateFormats`: numFmtIds 14–22, 27–36, 45–47 and 50–58 are dates. So is a custom `formatCode` that still contains d, m, y, h or s once quoted text, `\`-escapes and `[...]` blocks are removed. Examples: `yyyy-mm-dd;@` → date; `"Day "0` → number; `[h]:mm:ss` (elapsed) → number; `0.00%` → number.
  - `excelErrorCells`: `t="e"` cells `#N/A` and `#DIV/0!` in column v become null. `problems` is `[{column:'v', reason:'2 cell(s) in column v contain Excel errors such as #N/A, so this table can't be used in visuals until the column is removed or fixed in Excel.'}]`.
  - `notAWorkbook`:
    - random bytes give `WorkbookError('This file isn't a readable Excel workbook (.xlsx).')`;
    - an .xls file (OLE header `D0 CF 11 E0`) gives `WorkbookError('Old .xls workbooks aren't supported. Save it as .xlsx in Excel and try again.')`.
  - `importSheetLoads`: `importSheet` loads "Q1" into a node-engine dataset as table `Q1`, source `book.xlsx, sheet Q1`, with values that read back exactly.
- [ ] **Step 2: Run** `npx vitest run tests/data/xlsx.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Parsing:**
    - Parse `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`, `xl/sharedStrings.xml`, `xl/styles.xml` (cellXfs → numFmtId, numFmts) and each worksheet with `DOMParser` (`application/xml`). Match elements by `localName`, so namespace prefixes don't matter.
    - Numbers parse with `Number(v)`.
  - **Integers:** a column counts as int64 only if every value is an integer within ±`Number.MAX_SAFE_INTEGER`.
  - **Dates in the 1900 system:**
    - serial < 60 → 1899-12-31 + serial days;
    - serial 60 → problem;
    - serial > 60 → 1899-12-30 + serial days.
  - **Dates in the 1904 system:** 1904-01-01 + serial days.
  - **Time:** the fraction of a day is rounded to the nearest millisecond. Format as `YYYY-MM-DDTHH:MM:SS`, with `.mmm` only when the milliseconds aren't 0.
- [ ] **Step 4: Run** `npx vitest run tests/data/xlsx.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: read Excel workbooks into the dataset`.

### Task 4: Import from the landing page (sheet chooser, drag and drop, workspace)

**Files:**
- Create: `src/data/workspace.ts`, `src/ui/data/ImportFlow.tsx` (file picking, drop handling, the sheet chooser dialog)
- Modify: `src/app/loadProject.ts` (`LoadedProject` gains `dataset?: Dataset`), `src/ui/OpenScreen.tsx`, `src/ui/App.tsx`, `src/ui/styles/app.css`
- Test: `tests/data/workspace.test.ts`, `tests/ui/importFlow.test.tsx`

**Interfaces:**
- Consumes: Tasks 2–3.
- Produces:
  ```ts
  // src/data/workspace.ts
  export const EMPTY_REPORT: Report; // { pages: [], filters: [], theme: { dataColors: [], background: '#FFFFFF', foreground: '#000000', textClasses: {}, raw: {} } }
  /** A LoadedProject for an imported dataset: model from datasetModel, EMPTY_REPORT, the dataset's engine, issues = model.unsupported. */
  export function datasetProject(ds: Dataset, name: string): LoadedProject; // project { name, pbipPath: '', reportDir: '', modelDir: '' }
  export const IMPORT_EXTENSIONS = ['.csv', '.xlsx'];
  export function importKind(fileName: string): 'csv' | 'xlsx' | 'xls' | 'other';

  // src/ui/data/ImportFlow.tsx
  /** Imports `files` into `ds` (creating one if absent); asks which sheets to load for each workbook. Resolves the tables added, or [] if cancelled. */
  export function useImport(createEngine: () => Promise<Engine>): {
    run(files: File[], ds?: Dataset): Promise<{ dataset: Dataset; added: ImportedTable[] } | null>;
    dialog: ReactNode; status: string; error: string; clearError(): void;
  };
  ```
- **Copy (verbatim):**
  - Landing card: title "Import Excel or CSV", description "Start from your own .xlsx or .csv files." This is the second card, after "Try the sample report".
  - Footer: "Runs entirely in your browser. Your files are never uploaded."
  - Drop overlay: "Drop .xlsx or .csv files to import".
  - Sheet chooser: Dialog title "Choose sheets from <file name>"; each sheet a checkbox labelled "<sheet> (<n> rows)", with all non-empty sheets checked by default. Empty sheets are disabled and labelled "<sheet> (empty)". Actions "Load" (disabled when none is checked) and "Cancel".
  - Status while loading: "Reading <file>" then "Loading <table>".
  - Errors: other extensions → "Only .xlsx and .csv files can be imported."; .xls and unreadable files → the `WorkbookError` messages from Task 3; any other failure → its message.

- [ ] **Step 1: Write the failing tests.**
  - `tests/data/workspace.test.ts`:
    - `datasetProjectShape`: a node-engine dataset with one CSV gives `report.pages.length === 0`, `layoutOnly: false`, `model.tables[0].name === 'shop'` and `dataset === ds`.
    - `importKindByExtension`: `importKind` is case-insensitive (`A.CSV` → csv, `b.XLSX` → xlsx, `c.xls` → xls, `d.txt` → other).
  - `tests/ui/importFlow.test.tsx` uses a fake `createEngine` returning `createNodeEngine()`:
    - `landingHasImportCard`: the card text is present, and clicking it opens a hidden `input[type=file]` with `accept=".csv,.xlsx"` and `multiple`.
    - `csvOpensWorkspace`: choosing a CSV calls `onLoaded` with a project whose `dataset.tables.length === 1`.
    - `sheetChooser`: a two-sheet workbook shows the dialog with both checked. Unchecking one and pressing Load imports one table. Cancel imports nothing and closes the new engine.
    - `rejectsOtherFiles`: a `.txt` file shows "Only .xlsx and .csv files can be imported." in an error Banner.
    - `dropImports`: a `drop` event with a CSV `DataTransfer` on the landing page imports it.
- [ ] **Step 2: Run** `npx vitest run tests/data/workspace.test.ts tests/ui/importFlow.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Card position:** the landing card order is "Try the sample report", "Import Excel or CSV", "Open a project folder", "Open a .pbix file".
  - **Engines:** a failed or cancelled import closes any engine it created, and a dataset that already existed keeps its own. `App` stays as it is, because `onLoaded` already receives a `LoadedProject`.
  - **Drop overlay:** shown while files are dragged over the landing page, using `--odx-accent` and `--odx-r-lg`.
- [ ] **Step 4: Run** the tests above, then `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: import Excel and CSV files from the landing page`.

### Task 5: The Data view (grid, table list, read-only for .pbip)

**Files:**
- Create: `src/ui/data/DataView.tsx`, `src/ui/data/DataGrid.tsx`, `src/ui/data/cell.ts`
- Modify: `src/ui/ReportView.tsx` (view rail gains Data; view switching; empty report state), `src/ui/styles/app.css`
- Test: `tests/ui/dataView.test.tsx`

**Interfaces:**
- Consumes: `LoadedProject` (with optional `dataset`), `Engine`, `TYPE_LABELS`.
- Produces:
  ```ts
  // src/ui/data/cell.ts
  /** Text for a grid cell: null → '', boolean → 'True'/'False', number → String(v), 'YYYY-MM-DDT00:00:00' → 'YYYY-MM-DD', other date-times 'T' → ' ', strings as is. */
  export function cellText(v: Row[string]): string;
  // src/ui/data/DataGrid.tsx
  export const ROW_HEIGHT = 28; export const PAGE_SIZE = 200;
  export function DataGrid(props: { engine: Engine; table: string; columns: { name: string; type: DataType; problem?: string }[];
    headerExtra?: (column: string) => ReactNode }): JSX.Element;
  // src/ui/data/DataView.tsx
  export function DataView(props: { project: LoadedProject; onChange?: (next: LoadedProject) => void }): JSX.Element;
  ```
- **Behaviour and copy:**
  - **Rail:** the view rail lists "Report" (ChartColumnBig) and "Data" (Table2). Data is always enabled.
  - **Starting view:** projects with a `dataset` open in Data; .pbip and the sample open in Report.
  - **On the Data view:**
    - the canvas, page tabs and Filters pane are replaced by the Data view;
    - the Export trigger is disabled with the title "Export is available in the Report view";
    - the status bar reads "<table>: <n> rows, <m> columns", with n formatted by `Intl.NumberFormat()`.
  - **Left pane:** the left pane is titled "Tables" and lists the model's tables as buttons; the selected one has `aria-current="true"`. A table that has an entry in `model.unsupported` shows a warning icon and, above its grid, a warning Banner with each reason.
  - **Grid:**
    - virtual scrolling: rows are fetched by `SELECT * FROM "<t>" ORDER BY rowid LIMIT 200 OFFSET k` per page, cached by page; the total row count comes from `SELECT COUNT(*) AS n`;
    - the header row is sticky and shows each column's name plus its type label in `--odx-text-2`;
    - a row-number column comes first;
    - null cells are empty with the class `odx-grid__null`;
    - the scroll container has `tabIndex=0`, `role="region"` and `aria-label="<table> data"`.
  - **Empty report:** when a project has `report.pages.length === 0`, the Report view shows an empty state instead of a canvas:
    - title "No report yet";
    - text "Your data is loaded. Building reports from it arrives in the next update; for now, explore it in the Data view.";
    - a primary Button "Go to Data view".

- [ ] **Step 1: Write the failing tests** in `tests/ui/dataView.test.tsx`. Use node-engine datasets, and `memoryProjectFiles` plus the flight fixture for the .pbip cases, as `tests/app/loadProject.test.ts` does.
  - `cellTextRules`: covers each rule of `cellText`.
  - `pbipDataViewReadOnly`: the sample fixture opens in Report. Clicking the Data rail button shows the Tables list, with the first table selected. Its grid header shows the column names and type labels, the first rows render, and no "Rename" control exists.
  - `statusCounts`: the status bar shows "shop: 2 rows, 3 columns" for the CSV from Task 2.
  - `virtualPages`: with 1,000 rows and a mocked `clientHeight` of 280 and `scrollTop` of 14,000, the rendered rows include row 501. The engine saw `OFFSET 400`.
  - `unsupportedTableBanner`: a dataset table with a problem shows the warning Banner with its reason.
  - `emptyReportState`: an imported project's Report view shows "No report yet". "Go to Data view" switches the view.
  - `exportDisabledOnData`: on the Data view the Export trigger is disabled.
- [ ] **Step 2: Run** `npx vitest run tests/ui/dataView.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** as specified. In jsdom, the grid reads `clientHeight` and `scrollTop` from the container, so the test can set them.
- [ ] **Step 4: Run** `npx vitest run tests/ui/dataView.test.tsx`, then `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: Data view with a virtual grid`.

### Task 6: Shaping in the Data view (column menu, applied steps, add data)

**Files:**
- Create: `src/ui/data/ColumnMenu.tsx`, `src/ui/data/AppliedSteps.tsx`
- Modify: `src/ui/data/DataView.tsx`, `src/ui/App.tsx` (pass `onChange` so a shaped dataset replaces the project; the engine is the same, so it is not closed), `src/ui/ReportView.tsx`, `src/ui/styles/app.css`
- Test: `tests/ui/shaping.test.tsx`

**Interfaces:**
- Consumes: Task 2 (`applyStep`, `removeStep`, `stepLabel`, `TYPE_LABELS`), Task 4 (`datasetProject`, `useImport`), Task 5 (`DataView`, the `headerExtra` slot of `DataGrid`).
- **Behaviour and copy (only when `project.dataset` is set):**
  - **Column menu:** each column header has an IconButton (MoreVertical), labelled "Column options for <column>", that opens a kit `Menu` with three entries:
    - "Rename" opens a Dialog titled "Rename column" with a text field labelled "New name", prefilled and selected, and actions "Rename" and "Cancel". Enter submits.
    - "Remove" applies the step at once, with no confirmation; it can be undone in Applied steps.
    - "Change type" opens a Dialog titled "Change type of <column>" with a radio group of the six type labels (the current type checked), and actions "Change" and "Cancel".
  - **Failed step:** a step that fails keeps the dialog open and shows its reason in an error Banner inside the dialog. A Remove that fails shows the reason in an error Banner above the grid.
  - **Applied steps pane:** a right pane titled "Applied steps" (a `SidePane`) shows:
    - "Source: <source>" first;
    - then each step's `stepLabel`, each with an IconButton (X) labelled "Delete step <label>". Deleting calls `removeStep`, and its failure reason shows as an error Banner in the pane.
  - **Add data:** above the Tables list, a Button "Add data" (Plus) runs `useImport().run(files, project.dataset)`, and the new tables appear selected.
  - **After any change:** `onChange(datasetProject(ds, project.project.name))`. The grid reloads; the selected table and the focus stay.
  - **Focus:** focus returns to the column's options button after a dialog closes, and to the next step's delete button (else the pane title) after a delete.
- [ ] **Step 1: Write the failing tests** in `tests/ui/shaping.test.tsx` (node engine, the `shop.csv` dataset):
  - `renameColumn`: Rename `name` to "Product" updates the header, and Applied steps lists "Renamed name to Product".
  - `renameDuplicateShowsReason`: renaming to "ID" shows "A column named ID already exists" in the dialog, and the dialog stays open.
  - `changeTypeRefused`: on a text column with a bad value, the dialog shows the count message from Task 2, and the header type label is unchanged.
  - `removeAndUndo`: Remove `price`, then delete that step, brings `price` back.
  - `focusReturns`: after Rename, `document.activeElement` is that column's options button.
  - `addDataAddsTable`: Add data with a second CSV lists two tables and selects the new one.
  - `pbipHasNoShaping`: the .pbip Data view has no "Column options" buttons and no "Applied steps" pane.
- [ ] **Step 2: Run** `npx vitest run tests/ui/shaping.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** `npx vitest run tests/ui/shaping.test.tsx`, then `npm test`, `npx tsc --noEmit` and `npm run build`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: shape imported tables in the Data view`.

### Task 7: Browser check, README, release

**Files:**
- Modify: `README.md`, `docs/screenshots/` (add `data-view.jpg`)

- [ ] **Step 1 (controller):** `npm run build && npx vite preview --port 4173 --strictPort`. In Chrome at 1440×900:
  - import a CSV and a two-sheet .xlsx;
  - rename, change the type of and remove a column, then delete a step;
  - force a refused type change;
  - open the sample and view its Data;
  - check dark mode.

  Save `docs/screenshots/data-view.jpg`.
- [ ] **Step 2:** In the README, add the "Import Excel or CSV" card to "Opening a report". Add a short "Your own data" section covering import, the Data view and applied steps, with the screenshot. Building reports comes next; claim nothing unbuilt.
- [ ] **Step 3:** Run `npm test` and `npm run build`. Expected: PASS. Commit `docs: Data view screenshot and import guide`.
