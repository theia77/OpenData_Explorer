# OpenData Explorer — Release 1 (Viewer) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static web app that opens a Power BI `.pbip` folder in the browser and renders every report page with numbers and displayed text that match Power BI. It supports slicers, cross-highlighting, the filter pane and exports, and opens `.pbix` files for their layout only.

**Architecture:**
- TMDL and PBIR files are parsed losslessly into a `Model` and a `Report`.
- Power Query (M) partitions compile to SQL that loads tables into DuckDB.
- Each visual becomes a `VisualQuery`. `SqlEvaluator` compiles its DAX into a single SQL statement. A filter context is a set of column predicates, and each aggregate becomes a correlated scalar subquery over the grouping frame.
- React renders the canvas, using ECharts for charts.

**Tech Stack:** TypeScript 5 (strict), React 18, Vite 5, Vitest, `@duckdb/duckdb-wasm` (browser, single-threaded bundle), `@duckdb/node-api` (tests only; pin it to the same DuckDB minor version as the WASM build), ECharts 5, JSZip, html-to-image, jsPDF, idb-keyval.

**Spec:** `docs/superpowers/specs/2026-12-08-opendata-explorer-design.md`. Read §4, §6, §7 and §9b before starting.

## Global Constraints

- No network calls with user data, no analytics, and no CDN. DuckDB WASM files are bundled through Vite `?url` imports.
- Anti-goal: **never show a silently wrong number.** Any unsupported DAX, M, visual type or filter makes the *whole visual* render `<Placeholder reason=…>` with the text "Not supported yet: <reason>".
- Anti-goal: **never damage files.** Release 1 writes no project files. `printTmdl(parseTmdl(t)) === t` must hold for every fixture file.
- DAX and model names are matched case-insensitively (spec §4). SQL identifiers are always double-quoted through `sqlIdent()`.
- DAX BLANK is SQL `NULL`, using the rules in Task 7.
- Browsers: full functionality in Chrome and Edge. Firefox and Safari open folders through `<input webkitdirectory>`.
- Size warning threshold: 1 GB of total source-file bytes (spec §10 leaves this to the builder).
- Default number style is taken from `navigator.language`: `en-IN` → Indian grouping, otherwise international. Golden tests use `indian`, because Power BI rendered `4,69,717` (observed in `dashboard/overview.png`).
- Licence: MIT.
- Reference data path for slow tests: the env var `OPENDATA_FLIGHT_CSV`, defaulting to `C:\Users\HP\flight-delay-diagnostic\data\flights_dec2015_clean.csv` (80 MB, 479,230 data rows). Tests that need it use `describe.skipIf(!exists)`.

## Review Focus

1. **The user opens the `dashboard` folder, but the CSV lives in `../data`.** Expect a "locate file" prompt naming `flights_dec2015_clean.csv`, never a crash. If the user opens the parent folder, the file is matched by name automatically. → Task 13 test `autoMatchesByFileName`.
2. **A filter context where a measure has no rows** (a slicer selects an airline with no flights at an airport). Expect the row to be dropped and the card to show blank, not `0` and not `NaN`. → Task 7 test `slicerRemovesEmptyGroups`, Task 11 test `blankFormatsEmpty`.
3. **A visual that mixes a supported measure with an unsupported function.** Expect the whole visual to show a placeholder, with no partial chart. → Task 10 test `anyUnsupportedMeasureFailsWholeVisual`.
4. **An older `.pbix` with only `Report/Layout` (pre-PBIR).** Expect a clear message, not a blank canvas. → Task 17 test `legacyLayoutMessage`.
5. **CSV values that don't fit the declared type** (an empty string or text in an `Int64.Type` column). Expect `NULL`, matching Power BI, with the load still succeeding. → Task 5 test `badIntBecomesNull`.

---

## File Structure

```
package.json  vite.config.ts  tsconfig.json  vitest.config.ts  index.html  LICENSE  README.md
.gitattributes                      # tests/fixtures/** -text  (byte-exact fixtures)
.github/workflows/pages.yml
src/
  project/files.ts                  # ProjectFiles abstraction
  project/pbip.ts                   # find .pbip, resolve report + model dirs
  project/pbix.ts                   # .pbix → ProjectFiles (zip), layout-only flag
  tmdl/parse.ts                     # lossless TMDL tree + printer
  model/types.ts  model/load.ts     # Model from TMDL docs; case-insensitive lookups
  report/types.ts report/load.ts    # Report from PBIR JSON; literals, filters, theme
  engine/engine.ts                  # Engine interface, sqlIdent, sqlString
  engine/browser.ts                 # duckdb-wasm in a Web Worker
  m/parse.ts  m/toSql.ts            # M parser, partition → load plan
  dax/ast.ts dax/parse.ts           # DAX lexer + parser
  dax/context.ts                    # FilterContext + relationship propagation
  dax/compile.ts                    # DAX AST → SQL (SqlCompiler)
  dax/evaluator.ts                  # Evaluator interface + SqlEvaluator
  query/visualQuery.ts              # Visual + interaction state → VisualQuery
  format/format.ts                  # formatString, number style, display units
  app/loadProject.ts                # orchestrates open → parse → load data
  app/fileAccess.ts                 # FS Access API / input fallback / IndexedDB mapping
  ui/App.tsx ui/OpenScreen.tsx ui/LocateFileDialog.tsx ui/ReportView.tsx
  ui/Canvas.tsx ui/PageList.tsx ui/FilterPane.tsx ui/theme.ts ui/interaction.ts
  ui/visuals/{Card,Slicer,BarColumn,Line,TableEx,Textbox,Placeholder}.tsx ui/visuals/registry.ts
  export/export.ts                  # PNG/SVG/PDF/CSV
tests/
  helpers/nodeEngine.ts  helpers/fixtureFiles.ts
  fixtures/flight/                  # copy of the reference PBIP (no .pbi/ folders, no CSV)
  fixtures/flight_sample.csv        # first 2,000 data rows + header of the reference CSV
  golden/flight.golden.ts           # expected strings from the owner's screenshots
```

---

### Task 1: Scaffold, fixtures, ProjectFiles, PBIP discovery

**Files:**
- Create: `package.json`, `vite.config.ts` (`base: './'`), `tsconfig.json`, `vitest.config.ts`, `index.html`, `.gitattributes`, `LICENSE`, `src/project/files.ts`, `src/project/pbip.ts`, `tests/helpers/fixtureFiles.ts`
- Create: `tests/fixtures/flight/**`. Copy `C:\Users\HP\flight-delay-diagnostic\dashboard\Flight_Delay_Diagnostic.{pbip,Report,SemanticModel}`, excluding `.pbi/` folders. Also create `tests/fixtures/flight_sample.csv` from the first 2,001 lines of the reference CSV.
- Test: `tests/project/pbip.test.ts`

**Interfaces:**
- Produces:
  - `interface ProjectFiles { list(): string[]; read(path: string): Promise<Uint8Array>; readText(path: string): Promise<string>; }`. Paths are `/`-separated and relative to the opened root.
  - `memoryProjectFiles(entries: Record<string, Uint8Array | string>): ProjectFiles`
  - `joinPath(dir: string, rel: string): string` (resolves `..`)
  - `interface PbipProject { name: string; pbipPath: string; reportDir: string; modelDir: string }`
  - `findPbipProjects(files: ProjectFiles): Promise<PbipProject[]>`. The function reads each `*.pbip`'s `artifacts[].report.path`, then that report's `definition.pbir` → `datasetReference.byPath.path`.
  - `fixtureFiles(dir: string): Promise<ProjectFiles>` (tests only, Node `fs`)

- [ ] **Step 1:** Scaffold with Vite's `react-ts` template, add the dependencies from Tech Stack, and set `"test": "vitest run"`. `.gitattributes` contains `tests/fixtures/** -text`. Copy the fixtures.
- [ ] **Step 2: Write the failing test**
```ts
test('findsReferenceProject', async () => {
  const p = await findPbipProjects(await fixtureFiles('tests/fixtures/flight'));
  expect(p).toEqual([{ name: 'Flight_Delay_Diagnostic', pbipPath: 'Flight_Delay_Diagnostic.pbip',
    reportDir: 'Flight_Delay_Diagnostic.Report', modelDir: 'Flight_Delay_Diagnostic.SemanticModel' }]);
});
test('findsProjectInSubfolder', async () => { /* memoryProjectFiles with 'dashboard/X.pbip', 'dashboard/X.Report/definition.pbir', … → reportDir 'dashboard/X.Report' */ });
test('noPbipReturnsEmpty', async () => expect(await findPbipProjects(memoryProjectFiles({ 'a.csv': 'x' }))).toEqual([]));
```
- [ ] **Step 3:** Run `npm test -- pbip`. Expected: FAIL (module not found).
- [ ] **Step 4:** Implement `files.ts` and `pbip.ts`.
- [ ] **Step 5:** Run `npm test -- pbip`. Expected: 3 passed. `npm run build` also succeeds.
- [ ] **Step 6:** Commit: `feat: scaffold, fixtures, pbip discovery`.

### Task 2: Lossless TMDL parser and Model

**Files:** Create `src/tmdl/parse.ts`, `src/model/types.ts`, `src/model/load.ts`. Test: `tests/tmdl/parse.test.ts`, `tests/model/load.test.ts`

**Interfaces:**
- Consumes: `ProjectFiles`, `joinPath`
- Produces:
  - `interface TmdlNode { kind: string; name?: string; expression?: string; props: Record<string, string>; children: TmdlNode[]; start: number; end: number }`. `kind` is the first keyword (`table`, `column`, `measure`, `partition`, `relationship`, `annotation`, `ref`, `model`, …). `name` is unquoted (`'Cascade Summary'` → `Cascade Summary`). `expression` is the text after `=`, which may span several lines, with the common indentation and blank edge lines removed. `start`/`end` are offsets into the text.
  - `interface TmdlDocument { path: string; text: string; roots: TmdlNode[] }`
  - `parseTmdl(path: string, text: string): TmdlDocument` and `printTmdl(doc: TmdlDocument): string`. Release 1 prints `doc.text` unchanged; the spans exist for release 2 patching.
  - `model/types.ts`:
```ts
type DataType = 'int64'|'double'|'decimal'|'string'|'boolean'|'dateTime';
interface Column { table: string; name: string; dataType: DataType; sourceColumn?: string; expression?: string; summarizeBy: string; formatString?: string; sortByColumn?: string; isHidden: boolean }
interface Measure { table: string; name: string; expression: string; formatString?: string }
type Partition = { kind: 'm'; expression: string } | { kind: 'calculated'; expression: string } | { kind: 'other'; raw: string };
interface Table { name: string; columns: Column[]; measures: Measure[]; partitions: Partition[] }
interface Relationship { name: string; fromTable: string; fromColumn: string; toTable: string; toColumn: string; crossFilter: 'single'|'both'; isActive: boolean }
interface UnsupportedItem { where: string; reason: string }
interface Model { culture: string; sourceQueryCulture: string; tables: Table[]; relationships: Relationship[]; unsupported: UnsupportedItem[]; docs: TmdlDocument[] }
```
  - `loadModel(files: ProjectFiles, modelDir: string): Promise<Model>`
  - `findTable(m: Model, name: string): Table | undefined`, `findColumn(m, table, name)` and `findMeasure(m, name, table?)` (measure names are unique across the model). All are case-insensitive.
  - Relationship TMDL: `fromColumn: T.Col` / `toColumn: T.Col` (the many side is `from`); `crossFilteringBehavior: bothDirections` → `'both'`; `isActive: false`.

- [ ] **Step 1: Write the failing tests**
```ts
test('roundTripsEveryFixtureFileByteExact', …)   // for each tests/fixtures/flight/**/*.tmdl: printTmdl(parseTmdl(p,t)) === t
test('parsesMultilineMeasure', …)                // 'Total Operated Flights'.expression starts with 'CALCULATE(' and contains "[DIVERTED] = 0"
test('referenceModelShape', async () => {
  const m = await loadModel(files, 'Flight_Delay_Diagnostic.SemanticModel');
  expect(m.tables.map(t => t.name).sort()).toEqual(['Cascade Summary','Delay Causes','flights_dec2015_clean']);
  const f = findTable(m, 'FLIGHTS_DEC2015_CLEAN')!;
  expect(f.columns).toHaveLength(36);
  expect(findColumn(m, 'flights_dec2015_clean', 'day name')!.expression).toBe(`FORMAT(DATE(2015, 12, 'flights_dec2015_clean'[DAY]), "ddd")`);
  expect(findColumn(m, 'flights_dec2015_clean', 'Day Name')!.sortByColumn).toBe('DAY_OF_WEEK');
  expect(m.tables.flatMap(t => t.measures)).toHaveLength(15);
  expect(findMeasure(m, 'delay rate')!.formatString).toBe('0.00%;-0.00%;0.00%');
  expect(findTable(m, 'Delay Causes')!.partitions[0].kind).toBe('calculated');
  expect(m.relationships).toEqual([]);
  expect(m.sourceQueryCulture).toBe('en-IN');
});
test('parsesRelationship', …)                    // inline TMDL with one relationship incl. crossFilteringBehavior: bothDirections
test('unknownObjectsListedNotDropped', …)        // 'role X' / 'perspective Y' → appears in m.unsupported, and the round-trip still holds
```
- [ ] **Step 2:** Run `npm test -- tmdl model`. Expected: FAIL.
- [ ] **Step 3:** Implement. TMDL is indentation-based with tabs. A line `keyword name[ = expr]` opens a node, and deeper lines that are `key: value` become props. An `= ` with nothing after it means the expression continues on the following lines indented two levels deeper. `///` lines are descriptions.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: lossless TMDL parser and model loader`.

### Task 3: PBIR report loader

**Files:** Create `src/report/types.ts`, `src/report/load.ts`. Test: `tests/report/load.test.ts`

**Interfaces:**
- Consumes: `ProjectFiles`, `joinPath`
- Produces:
```ts
type Literal = string | number | boolean | null;
type FieldRef = { kind: 'column'|'measure'; table: string; name: string }
              | { kind: 'aggregation'; table: string; name: string; fn: 'sum'|'avg'|'count'|'min'|'max'|'distinctcount' };
interface Projection { field: FieldRef; queryRef: string; displayName?: string }
type Condition = { op: 'in'; values: Literal[] } | { op: 'not'; of: Condition }
  | { op: 'cmp'; cmp: '='|'>'|'>='|'<'|'<='; value: Literal }
  | { op: 'and'|'or'; left: Condition; right: Condition }
  | { op: 'topn'; n: number; by: FieldRef; dir: 'top'|'bottom' };
interface FilterDef { name: string; field: FieldRef; condition: Condition | null; unsupported?: string }
interface Visual { name: string; type: string; x: number; y: number; z: number; width: number; height: number;
  roles: Record<string, Projection[]>; sort: { field: FieldRef; dir: 'asc'|'desc' }[];
  filters: FilterDef[]; objects: Record<string, unknown>; vcObjects: Record<string, unknown>; raw: unknown }
interface Page { name: string; displayName: string; width: number; height: number; visuals: Visual[]; filters: FilterDef[] }
interface Theme { dataColors: string[]; background: string; foreground: string; textClasses: Record<string, { fontSize?: number; fontFace?: string; color?: string }>; raw: unknown }
interface Report { pages: Page[]; filters: FilterDef[]; theme: Theme }
loadReport(files: ProjectFiles, reportDir: string): Promise<Report>
parseLiteral(s: string): Literal   // "500L"→500, "24D"→24, "1.5M"→1.5, "'x'"→'x', "true"→true, "null"→null, "datetime'2015-12-01T00:00:00'"→'2015-12-01T00:00:00'
objectProp(objs: Record<string, unknown>, obj: string, prop: string): Literal | undefined   // unwraps expr.Literal / solid.color.expr.Literal
```
- Page order comes from `pages/pages.json` (`pageOrder`). The theme is the base theme merged with the custom theme (custom wins), following `report.json` → `themeCollection`.
- `ComparisonKind`: 0 `=`, 1 `>`, 2 `>=`, 3 `<`, 4 `<=`. A `Where` clause with `In` → `in`, `Not` → `not`, and `And`/`Or` → `and`/`or`. Anything else → `condition: null, unsupported: '<json key>'`.
- `Aggregation.Function` codes: 0 sum, 1 avg, 2 count, 3 min, 4 max, 5 distinctcount. *Unverified.* The reference has no `Aggregation` fields, so check against a Power BI–saved file before relying on it. Any other code → the projection is marked unsupported.

- [ ] **Step 1: Write the failing tests**
```ts
test('referenceReportShape', …)  // pages in order ['overview','airlines_airports','delay_propagation']; 31 visuals; type counts slicer 9, card 9, clusteredBarChart 4, textbox 4, lineChart 3, clusteredColumnChart 1, tableEx 1; overview 1280×720
test('parsesMeasureFilters', …)  // aa_airports_rate filters: Total Flights {op:'cmp',cmp:'>=',value:500}, Airport Rank {cmp:'<=',value:8}; roles.Category[0].field = column ORIGIN_AIRPORT; sort [{measure Delay Rate, 'desc'}]
test('parsesLiterals', …)        // every example in the parseLiteral comment
test('mergesTheme', …)           // theme.dataColors[0] === '#2A78D6'; textClasses.callout.color === '#0D366B'
test('unknownFilterKeptAsUnsupported', …)
```
- [ ] **Step 2:** Run the tests. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: PBIR report loader`.

### Task 4: Engine interface (browser and Node)

**Files:** Create `src/engine/engine.ts`, `src/engine/browser.ts`, `tests/helpers/nodeEngine.ts`. Test: `tests/engine/engine.test.ts`

**Interfaces:**
- Produces:
  - `type Row = Record<string, string | number | boolean | null>`
  - `interface Engine { exec(sql: string): Promise<void>; query(sql: string): Promise<Row[]>; registerFile(name: string, bytes: Uint8Array): Promise<void> }`. `query` converts `bigint` to `number`, `DECIMAL` to `number`, and dates to ISO strings.
  - `sqlIdent(name: string): string`, which double-quotes and escapes `"`. `sqlString(s: string): string`, which single-quotes and escapes `'`.
  - `createBrowserEngine(): Promise<Engine>`, using the duckdb-wasm `selectBundle` with the MVP/EH bundles imported via `?url` (no COI).
  - `createNodeEngine(): Promise<Engine>` (tests only, in-memory `@duckdb/node-api`)

- [ ] **Step 1: Write the failing test**
  - `query('select 1::bigint as a, null as b')` → `[{a:1,b:null}]`.
  - A registered file is readable with `read_csv('x.csv')`.
  - `sqlIdent('a"b') === '"a""b"'`.
- [ ] **Step 2:** Run the test. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the test. Expected: PASS. (`browser.ts` is checked in Task 14's manual run.)
- [ ] **Step 5:** Commit: `feat: engine interface`.

### Task 5: M parser and partition loading

**Files:** Create `src/m/parse.ts`, `src/m/toSql.ts`. Test: `tests/m/toSql.test.ts`

**Interfaces:**
- Consumes: `Table`, `Column`, `Engine`, `sqlIdent`
- Produces:
  - `parseM(text: string): MExpr`. Handles `let…in`, `#"quoted"` identifiers, records `[a=1]`, lists `{…}`, calls, member access `QuoteStyle.None`, `type table [...]`, `#table(...)`, strings, numbers, `//` and `/* */` comments. Throws `MSyntaxError`.
  - `interface FileNeed { originalPath: string; fileName: string; encoding: number }`
  - `type LoadPlan = { ok: true; needs: FileNeed[]; sql(registered: Map<string, string>): string[] } | { ok: false; reason: string }`. `registered` maps `originalPath` to the registered DuckDB file name. The SQL statements end with `CREATE OR REPLACE TABLE <ident> AS …`.
  - `planPartition(table: Table): LoadPlan`
  - `emptyTableSql(table: Table): string`. This creates the declared, non-calculated columns, with no rows.
  - `decodeForDuckDb(bytes: Uint8Array, encoding: number): Uint8Array`. Code page 1252 → `TextDecoder('windows-1252')` re-encoded as UTF-8; 65001 → unchanged.
- Release 1 steps:
  - `File.Contents(path)` → a FileNeed.
  - `Csv.Document(src, [Delimiter, Columns, Encoding, QuoteStyle])` → `read_csv(f, header=false, all_varchar=true, delim=…, quote=<'' if QuoteStyle.None else '"'>)`, keeping the first `Columns` columns.
  - `Table.PromoteHeaders` → the first row becomes the column names.
  - `Table.TransformColumnTypes` → `TRY_CAST`. Types map as: `Int64.Type`→BIGINT, `type number`/`Number.Type`→DOUBLE, `Currency.Type`/`type decimal`→DECIMAL(19,4), `type text`→VARCHAR, `type logical`→BOOLEAN, `type date`→DATE, `type datetime`→TIMESTAMP.
  - `#table(type table [...], {rows})` → `VALUES`.
  - Any other function → `{ok:false, reason:'M function <name>'}`.
  - Columns are finally selected in model order, by `sourceColumn`.

- [ ] **Step 1: Write the failing tests** (they use `createNodeEngine` and the fixture model)
```ts
test('loadsReferenceCsvSample', …)   // flights partition with the needs path mapped to flight_sample.csv → COUNT(*) = 2000, typeof DAY === 'number', AIRLINE_NAME is a string
test('fileNeedFromAbsolutePath', …)  // needs[0] = {originalPath:'C:\\Users\\HP\\flight-delay-diagnostic\\data\\flights_dec2015_clean.csv', fileName:'flights_dec2015_clean.csv', encoding:1252}
test('loadsHashTable', …)            // 'Cascade Summary' → 2 rows; columns 'Previous flight status' (VARCHAR) and 'Current delay rate' (DOUBLE)
test('badIntBecomesNull', …)         // CSV "A\n\nx\n5" typed Int64 → [null, null, 5]
test('decodes1252', …)               // bytes [0x93,0x41,0x94] → UTF-8 “A”
test('unsupportedStepReported', …)   // Table.Pivot → ok:false, reason contains 'Table.Pivot'
```
- [ ] **Step 2:** Run the tests. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: M partitions to DuckDB`.

### Task 6: DAX parser

**Files:** Create `src/dax/ast.ts`, `src/dax/parse.ts`. Test: `tests/dax/parse.test.ts`

**Interfaces:**
- Produces:
```ts
type DaxExpr =
  | { k: 'num'; v: number } | { k: 'str'; v: string } | { k: 'bool'; v: boolean } | { k: 'blank' }
  | { k: 'col'; table: string; name: string }            // 'T'[c] or T[c]
  | { k: 'bracket'; name: string }                       // [x], a measure (or a column in row context)
  | { k: 'tableRef'; name: string }                      // 'T' or T used as a table
  | { k: 'call'; fn: string; args: (DaxExpr | null)[] }  // fn upper-cased; null = an empty arg (RANKX(a,b,,DESC))
  | { k: 'kw'; v: string }                               // DESC ASC DENSE SKIP STRING INTEGER DOUBLE …
  | { k: 'bin'; op: '+'|'-'|'*'|'/'|'^'|'&'|'='|'=='|'<>'|'<'|'<='|'>'|'>='|'&&'|'||'|'IN'; l: DaxExpr; r: DaxExpr }
  | { k: 'neg'; e: DaxExpr } | { k: 'not'; e: DaxExpr }
  | { k: 'list'; items: DaxExpr[][] }                    // {1,2} or {{"a"},{"b"}}
parseDax(text: string): DaxExpr   // throws DaxSyntaxError { pos: number; message: string }
```
  - Precedence (low→high): `||`, `&&`, `IN`, comparisons, `&`, `+ -`, `* /`, `^`, unary `- NOT`.
  - `BLANK()` → `{k:'blank'}`. `TRUE()`/`FALSE()` → `bool`. Comments `//`, `--` and `/* */` are skipped.
- [ ] **Step 1: Write the failing tests**
  - Parse all 15 reference measures, the `Day Name` expression and the `DATATABLE` partition without errors.
  - `RANKX(FILTER(ALL('flights_dec2015_clean'[ORIGIN_AIRPORT]), [Total Flights] >= 500), [Delay Rate], , DESC, DENSE)` yields `args[2] === null` and `args[3] = {k:'kw',v:'DESC'}`.
  - `1 + 2 * 3` nests as `+ (1, * (2,3))`.
  - `"a""b"` → `a"b`.
  - Unterminated `(` → `DaxSyntaxError` with `pos`.
- [ ] **Step 2:** Run the tests. Expected: FAIL. **Step 3:** Implement a recursive-descent parser. **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: DAX parser`.

### Task 7: DAX → SQL core (filter context, aggregates, CALCULATE, BLANK)

**Files:** Create `src/dax/context.ts`, `src/dax/compile.ts`, `src/dax/evaluator.ts`. Test: `tests/dax/core.test.ts`

**Interfaces:**
- Consumes: `Model`, `DaxExpr`, `parseDax`, `Engine`, `sqlIdent`
- Produces:
```ts
interface ColKey { table: string; column: string }      // canonical model casing
type ColFilter = { col: ColKey; sql: (colSql: string) => string }   // predicate builder
interface Grouping { col: ColKey; frameAlias: string }  // the column is bound to g."<alias>" of the grouping frame
interface FilterContext { filters: ColFilter[]; groups: Grouping[]; rowVars: Map<string, string> }
interface VisualQuery {
  groupBy: ColKey[];                         // grouping columns (they may come from different tables)
  measures: { key: string; expr: DaxExpr }[];
  filters: ColFilter[];                      // slicers, page/report/visual column filters, highlight
  measureFilters: { key: string; cond: (v: string) => string }[];  // visual filters on measures, applied after grouping
  orderBy: { key: string; dir: 'asc'|'desc' }[];
  limit?: number;
  totals?: boolean;                          // also evaluate the measures with groupBy = []
}
interface QueryResult { rows: Row[]; totals?: Row }      // row keys: 'g0'…'gN' for groupBy, measure keys for measures
type Unsupported = { unsupported: true; reason: string };
interface Evaluator { evaluate(q: VisualQuery): Promise<QueryResult | Unsupported> }
class SqlEvaluator implements Evaluator { constructor(engine: Engine, model: Model) }
compileQuery(model: Model, q: VisualQuery): { sql: string; totalsSql?: string } | Unsupported   // pure, unit-testable
```
- **Algorithm** (fixed here because no signature determines it):
  1. **Frame.** `g` = `SELECT DISTINCT <groupBy cols> FROM <tables>` under the filters relevant to each column's own table. Columns from different tables, or tables unrelated to each other, are combined with a `CROSS JOIN` of their distinct sets. Measure-only queries use a one-row frame.
  2. **Aggregates.** `COUNTROWS(T)`, `SUM/AVERAGE/MIN/MAX/COUNT/DISTINCTCOUNT(T[c])` compile to a correlated scalar subquery `(SELECT agg FROM T AS tN WHERE <pred>)`. `<pred>` is built from:
     - every `ColFilter` whose table is T, or whose table reaches T through the relationship propagation in Task 9 (in this task, same table only);
     - every `Grouping` on a column of T (or a propagating table): `tN.c IS NOT DISTINCT FROM g."alias"`.
     Filters and groupings on unrelated tables are ignored. This is why slicers on `flights` don't affect `Cascade Summary`.
  3. **Counts over empty sets.** `COUNTROWS`, `COUNT` and `DISTINCTCOUNT` are wrapped in `NULLIF(…, 0)`, because an empty set is BLANK.
  4. **`CALCULATE(e, args…)`** compiles `e` in a new context:
     - a boolean arg that references exactly one column c removes all filters and groupings on c, then adds a predicate on c;
     - `ALL(T[c])`/`REMOVEFILTERS(T[c])` removes them on c;
     - `ALL(T)`/`REMOVEFILTERS(T)` removes them on every column of T;
     - `ALLEXCEPT(T, cols…)` removes them on T except `cols`;
     - `KEEPFILTERS(bool)` adds the predicate without removing anything;
     - any other arg → `Unsupported('CALCULATE filter …')`.
  5. **Measure refs** `[M]` compile M's expression in the current context. Detect cycles and return `Unsupported('circular measure')`.
  6. **BLANK.** `a + b` and `a - b` compile to `CASE WHEN a IS NULL AND b IS NULL THEN NULL ELSE COALESCE(a,0) ± COALESCE(b,0) END`.
     - `*`: NULL if either side is NULL.
     - `/`: NULL if both are NULL; otherwise `CAST(COALESCE(a,0) AS DOUBLE) / COALESCE(b,0)`, where division by zero gives ±Infinity/NaN as in DAX.
     - `DIVIDE(a,b[,alt])`: `CASE WHEN b IS NULL OR b = 0 THEN alt|NULL WHEN a IS NULL THEN NULL ELSE CAST(a AS DOUBLE)/b END`.
     - Comparisons apply `COALESCE` with 0 (numbers) or `''` (strings) on both sides. `&` applies `COALESCE` with `''`.
  7. **Result.** `SELECT g.*, <measures> FROM g`. Rows where *every* measure is NULL are dropped (unless the query has no measures). Then `measureFilters`, then `orderBy`/`limit`.
  8. **Totals.** The same measures are compiled with an empty `groupBy` and the same filters.
- **Test fixture.** Create `f` with columns `(airport, airline, cancelled, delayed)` and rows `A X 0 1 / A X 0 0 / A Y 1 0 / B X 0 1 / B Y 0 1 / C Y 0 0`. Create `c` with column `(cause)` and rows `'p','q'`. There are no relationships. The measures are:
  - `Ops = CALCULATE(COUNTROWS(f), f[cancelled]=0)`
  - `Del = CALCULATE(COUNTROWS(f), f[delayed]=1)`
  - `Rate = DIVIDE([Del],[Ops],0)`
- [ ] **Step 1: Write the failing tests**
```ts
test('measuresByAirport')      // groupBy airport, [Ops,Del,Rate] → A{2,1,0.5} B{2,2,1} C{1,null,null}
test('rowsWithAllBlankDropped')// groupBy airport, [Del] only → rows A,B
test('slicerRemovesEmptyGroups') // filter airline IN ('X'), groupBy airport, [Ops] → A 2, B 1 (no C row)
test('allRemovesGrouping')     // groupBy airport, CALCULATE([Ops], ALL(f[airport])) → 5 for A,B,C
test('calculateOverridesSlicer') // filter delayed IN (0), measure Del → 3 (CALCULATE replaces the delayed filter)
test('totals')                 // totals of Rate → 0.6
test('blankArithmetic')        // BLANK()+1 → 1; BLANK()*5 → null; BLANK()=0 → true; DIVIDE(1,0) → null; DIVIDE(1,0,0) → 0
test('caseInsensitiveNames')   // 'F'[CANCELLED] and [rate] resolve
test('unrelatedTableNotFiltered') // groupBy c[cause], [Ops] → p 5, q 5
test('unknownFunctionUnsupported') // PATHCONTAINS(...) → {unsupported:true, reason contains 'PATHCONTAINS'}
```
- [ ] **Step 2:** Run the tests. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: DAX to SQL core`.

### Task 8: DAX → SQL: iterators, RANKX, SWITCH and scalar functions; calculated columns and tables

**Files:** Modify `src/dax/compile.ts`. Create `src/dax/calculated.ts`. Test: `tests/dax/functions.test.ts`

**Interfaces:**
- Consumes: Task 7
- Produces: `materializeCalculated(engine: Engine, model: Model): Promise<UnsupportedItem[]>`. Run it after the M loads. It does two things:
  - **Calculated tables** (`DATATABLE`, `{…}` lists): `CREATE TABLE … AS VALUES`.
  - **Calculated columns:** `ALTER TABLE ADD COLUMN` + `UPDATE` using a row-context compile, where `T[c]` refers to the current row.
  Unsupported expressions → the column is filled with NULL and listed.
- New compile cases:
  - **Table expressions** (in iterators and `FILTER`): `T`, `ALL(T[c])` (the distinct c values, ignoring *all* filters on T), `VALUES(T[c])` (the distinct c values under the context), and `FILTER(<table expr>, cond)`.
  - **Iteration.** The row variable binds the iterated column(s). Inside, `[M]` performs **context transition**: it compiles M in the outer context with filters on the iterated columns replaced by `= rowvar`.
  - `SUMX/AVERAGEX/MINX/MAXX/COUNTX(table, e)` → `(SELECT agg(e_row) FROM <table expr> AS r)`.
  - `RANKX(table, e, [value], [order], [ties])`:
    - x = `value` if given, else `e` in the outer context; S = `e` evaluated per row of the table.
    - DENSE DESC: `1 + COUNT(DISTINCT s) WHERE s > x`. SKIP DESC: `1 + COUNT(*) WHERE s > x`. ASC reverses the comparisons.
    - Both s and x are `COALESCE`d with 0 (BLANK ranks as 0). The default order is DESC and the default ties is SKIP.
  - `SELECTEDVALUE(T[c][, alt])`: if c is grouped, `g.alias`; else `(SELECT CASE WHEN COUNT(DISTINCT c)=1 THEN MIN(c) END …)`, falling back to `alt`.
  - `SWITCH(e, v1, r1, …, [else])` / `SWITCH(TRUE(), …)` → `CASE`.
  - `IF(c, a[, b])`, `AND`, `OR`, `NOT`, `BLANK`, `ISBLANK`, `COALESCE`, `ABS`, `ROUND`, `INT`, `VALUE`.
  - `DATE(y,m,d)` → `make_date`.
  - `FORMAT(date, fmt)` for `ddd`, `dddd`, `mmm`, `mmmm`, `yyyy`, `dd`, `mm`, `d`, `m`, using en-US names. Any other format → Unsupported.
- [ ] **Step 1: Write the failing tests** (Task 7 fixture, plus measure `Rank = RANKX(ALL(f[airport]), [Rate], , DESC, DENSE)` and `RankF = RANKX(FILTER(ALL(f[airport]), [Ops] >= 2), [Rate], , DESC, DENSE)`)
```ts
test('rankDense')              // groupBy airport, [Rank] → A 2, B 1, C 3
test('rankFilteredCandidates') // [RankF] → A 2, B 1, C 3 (C excluded from candidates, still ranked against them)
test('rankRespectsSlicer')     // filter airline IN ('Y'), [Rate,Rank] → A{0,2} (DIVIDE alt 0: Ops blank), B{1,1}, C{null,2}
test('selectedValueSwitch')    // groupBy c[cause], SWITCH(SELECTEDVALUE(c[cause]),"p",[Ops],"q",[Del]) → p 5, q 3; with filter airport IN ('A') → p 2, q 1
test('sumxOverValues')         // SUMX(VALUES(f[airport]), [Ops]) total → 5
test('calculatedColumnDayName')// table d(DAY int) rows 1,7 + column FORMAT(DATE(2015,12,d[DAY]),"ddd") → 'Tue','Mon'
test('datatable')              // DATATABLE("Cause", STRING, {{"Air System"},{"Security"}}) → 2 rows
```
- [ ] **Step 2:** Run the tests. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: DAX iterators, RANKX, SWITCH, calculated columns`.

### Task 9: Relationship filter propagation and RELATED

**Files:** Modify `src/dax/context.ts`, `src/dax/compile.ts`. Test: `tests/dax/relationships.test.ts`

**Interfaces:**
- Consumes: `Relationship`
- Produces: `propagatingPredicates(model: Model, ctx: FilterContext, target: string, alias: string): string[]`. This is used by every aggregate in Task 7, step 2.
- Rule: a filter or grouping on table A reaches B when an **active** relationship path exists in which each hop goes one → many (`to` → `from`), or many → one if `crossFilter === 'both'`. The hop becomes `alias.fk IN (SELECT pk FROM A WHERE <A preds>)`. Groupings use `alias.fk IN (SELECT pk FROM A WHERE A.c IS NOT DISTINCT FROM g.alias)`. If two paths reach B → `Unsupported('ambiguous relationship path')`. `USERELATIONSHIP`, `CROSSFILTER` and many-to-many → Unsupported.
- `RELATED(A[c])` in a row context over B → a scalar subquery through the many → one path.
- [ ] **Step 1: Write the failing tests.** Fixture: `sales(id, prod, amt)` rows `1 p1 10 / 2 p1 5 / 3 p2 7`; `prod(prod, cat)` rows `p1 X / p2 Y / p3 Y`; relationship `sales[prod] → prod[prod]`.
  - `slicerOnDimFiltersFact`: `cat IN ('Y')` → `SUM(sales[amt])` = 7.
  - `groupByDim`: per cat, X 15 and Y 7.
  - `factFilterDoesNotReachDimSingle`: COUNTROWS(prod) under `sales[amt] > 6` = 3.
  - `bothDirections`: the same with `'both'` = 2.
  - `relatedInSumx`: `SUMX(sales, IF(RELATED(prod[cat])="X", sales[amt]))` = 15.
- [ ] **Step 2:** Run the tests. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: relationship propagation`.

### Task 10: VisualQuery builder

**Files:** Create `src/query/visualQuery.ts`. Test: `tests/query/visualQuery.test.ts`

**Interfaces:**
- Consumes: `Report`, `Visual`, `Model`, `VisualQuery`, `FilterDef`, `Condition`
- Produces:
```ts
interface InteractionState {
  slicers: Map<string /*visual name*/, Literal[]>;            // empty array = "All"
  filterOverrides: Map<string /*filter name*/, Condition | null>;
  highlight?: { source: string; field: FieldRef; values: Literal[] };
}
interface VisualSpec { query: VisualQuery; roles: Record<string, { key: string; field: FieldRef; displayName: string }[]> }
buildVisualQuery(report: Report, page: Page, visual: Visual, model: Model, s: InteractionState, opts?: { ignoreHighlight?: boolean }): VisualSpec | Unsupported
conditionToSql(c: Condition): (colSql: string) => string
```
- Role → query mapping:
  - `card`: `Values` → a measure, no group.
  - `slicer`: `Values` → the group column, no measures. It excludes its own selection but includes the other slicers.
  - `clusteredBarChart`/`clusteredColumnChart`/`lineChart`: `Category` → group, `Series` → group, `Y` → measures.
  - `tableEx`: `Values` columns → group, measures → measures, with `totals: true`.
  - `textbox`: no query.
  - Any other type → `Unsupported('visual type <t>')`.
- Column and aggregation fields that land in a measure role become implicit measures (`{k:'call',fn:'SUM',…}`).
- Filters are combined from report, page and visual. Column conditions → `filters`; measure conditions → `measureFilters`; TopN → `orderBy` + `limit`; any `unsupported` filter → Unsupported.
- Slicers on the same page add `col IN (…)` when their selection is non-empty.
- Highlight: for non-chart visuals and for slicers, the highlight is added as a filter. Chart visuals use `opts.ignoreHighlight` to get the base series.
- Sort comes from `visual.sort`. The default is the first measure descending for bar charts and the category ascending for lines and tables.
- [ ] **Step 1: Write the failing tests** (reference fixture)
  - `cardQuery`: overview_kpi_operated → 1 measure `Total Operated Flights`, no group.
  - `airportsRate`: aa_airports_rate → groupBy ORIGIN_AIRPORT, measureFilters for Total Flights (>=500) and Airport Rank (<=8), orderBy Delay Rate desc.
  - `slicerSelectionAppliesToPage`: a selection on overview_slicer_airline = ['Delta Air Lines Inc.'] → the card query has the filter, and the slicer's own query does not.
  - `anyUnsupportedMeasureFailsWholeVisual`: a measure with `PATHCONTAINS` → Unsupported.
  - `unknownVisualTypeUnsupported`.
- [ ] **Step 2:** Run the tests. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: visual query builder`.

### Task 11: Number formatting

**Files:** Create `src/format/format.ts`. Test: `tests/format/format.test.ts`

**Interfaces:**
- Produces:
```ts
type Grouping = 'international' | 'indian';
type DisplayUnit = 'none'|'auto'|'K'|'M'|'bn'|'T'|'lakh'|'crore';
formatValue(v: Literal, formatString: string | undefined, grouping: Grouping): string
formatWithUnits(v: number | null, formatString: string | undefined, unit: DisplayUnit, decimals: number | undefined, grouping: Grouping, scaleMax: number): string
displayUnitFromPbi(code: number | undefined): DisplayUnit   // labelDisplayUnits literal: 0 auto, 1 none, 1000 K, 1000000 M, 1e9 bn, 1e12 T
defaultGrouping(lang: string): Grouping                    // 'en-IN' → 'indian'
```
- `formatString` supports `0`, `#`, `,`, `.`, `%`, literal text and up to 3 `;` sections (positive;negative;zero). A missing format means a general number: up to 15 significant digits with no grouping, so integers are shown as they are.
- Indian grouping is 3 digits, then groups of 2.
- Units: `auto` picks the unit from `scaleMax` on the international scale in both groupings (≥1e12 T, ≥1e9 bn, ≥1e6 M, ≥1e3 K, otherwise none). `lakh` (L, 1e5) and `crore` (Cr, 1e7) apply only when chosen explicitly. Auto-unit labels default to 1 decimal place.
- BLANK (`null`) → `''`.
- [ ] **Step 1: Write the failing tests** (the strings come from the owner's screenshots)
```ts
expect(formatValue(469717,'#,0','indian')).toBe('4,69,717');
expect(formatValue(105569,'#,0','indian')).toBe('1,05,569');
expect(formatValue(469717,'#,0','international')).toBe('469,717');
expect(formatValue(35151,'#,0','indian')).toBe('35,151');
expect(formatValue(0.20597,'0.00%;-0.00%;0.00%','indian')).toBe('20.60%');
expect(formatValue(0.7045,'0.0%;-0.0%;0.0%','indian')).toBe('70.5%');
expect(formatValue(62.61,'0.0','indian')).toBe('62.6');
expect(formatValue(null,'#,0','indian')).toBe('');          // blankFormatsEmpty
expect(formatValue(-0.05,'0.0%;(0.0%);-','indian')).toBe('(5.0%)');
expect(formatWithUnits(2.5e6,'0','auto',undefined,'indian',2.5e6)).toBe('2.5M');   // Power BI used M, not lakh, in delay causes
expect(formatWithUnits(4.2e3,'0','auto',undefined,'indian',2.5e6)).toBe('0.0M');
expect(formatWithUnits(5512,'#,0','auto',undefined,'indian',5512)).toBe('5.5K');
```
  Power BI used `M`/`K` together with Indian grouping (observed). Indian-units test: `formatWithUnits(250000,'0','lakh',1,'indian',0) === '2.5L'`.
- [ ] **Step 2:** Run the tests. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: number formatting`.

### Task 12: Golden test against the reference report

**Files:** Create `tests/golden/flight.golden.ts`, `tests/golden/flight.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 2–11, with `createNodeEngine` and the full CSV (skipped if missing)
- Produces: `loadReferenceIntoEngine(): Promise<{ engine: Engine; model: Model; report: Report }>` (test helper)
- Expected display strings, unfiltered, Indian grouping, read from `C:\Users\HP\flight-delay-diagnostic\dashboard\*.png`:
  - **overview cards:** Operated flights `4,69,717` · Delayed flights `96,772` · Delay rate `20.60%` · Avg delay when delayed `62.6` · Cancellation rate `1.68%`
  - **overview_airlines** (label strings, in order): Spirit Air Lines `29.95%`, JetBlue Airways `29.45%`, Virgin America `28.12%`, Skywest Airlines Inc. `24.53%`, Frontier Airlines Inc. `24.06%`, Southwest Airlines Co. `22.49%`, United Air Lines Inc. `20.43%`, Atlantic Southeast Airlines `19.56%`, American Airlines Inc. `19.20%`, Delta Air Lines Inc. `16.03%`, American Eagle Airlines Inc. `16.02%`, Alaska Airlines Inc. `13.85%`, Hawaiian Airlines Inc. `6.94%`
  - **overview_causes:** Late Aircraft `2.5M`, Airline `1.9M`, Air System `1.3M`, Weather `0.3M`, Security `0.0M`
  - **delay_propagation cards:** `35,151` · `70.5%` · `11.4%` · `41.9%`; dp_cascade labels `70.45%`, `11.43%`
  - **aa_airline_table** rows (Airline, Flights, Delay rate, Avg delay when delayed, Cancellation rate), sorted by Delay rate ascending: Hawaiian Airlines Inc. `6,255 6.94% 42.9 0.08%` … Southwest Airlines Co. `1,05,569 22.49% 52.3 1.51%` … Spirit Air Lines `10,473 29.95% 57.1 1.71%`; Total `4,69,717 20.60% 62.6 1.68%`. Transcribe all 13 rows from `airlines_airports.png`.
  - **aa_airports_rate:** HPN `31.16%`, JFK `29.39%`, OAK `29.35%`, LGB `29.12%`, SFO `27.64%`, GEG `26.01%`, RNO `25.91%`, DEN `25.89%`
  - **aa_airports_count:** ATL `5.5K`, ORD `5.5K`, DEN `4.5K`, LAX `4.0K`, DFW `3.8K`, SFO `3.7K`, LAS `2.7K`, PHX `2.7K`
- [ ] **Step 1:** Write `flight.golden.ts` holding the data above, and `flight.test.ts`, which evaluates each visual through `buildVisualQuery` → `SqlEvaluator` → formatting (honouring the visual's `labelDisplayUnits` and `labelPrecision` objects) and compares the strings.
- [ ] **Step 2:** Run `npm test -- golden`. Fix the compiler or formatter until it passes. **Do not edit the golden values**, except for a transcription error confirmed against the PNG.
- [ ] **Step 3:** Add `goldenSlicerSpotCheck`: with airline = `Delta Air Lines Inc.`, the overview Delay rate card shows `16.03%` and Operated flights shows `70,288` (from the table row).
- [ ] **Step 4:** Commit: `test: golden numbers for the reference report`.

### Task 13: Opening projects in the browser (file access, locate dialog, load pipeline)

**Files:** Create `src/app/fileAccess.ts`, `src/app/loadProject.ts`, `src/ui/OpenScreen.tsx`, `src/ui/LocateFileDialog.tsx`. Test: `tests/app/loadProject.test.ts`

**Interfaces:**
- Consumes: `ProjectFiles`, `findPbipProjects`, `loadModel`, `loadReport`, `planPartition`, `emptyTableSql`, `decodeForDuckDb`, `materializeCalculated`, `Engine`
- Produces:
```ts
openFolderWithPicker(): Promise<{ files: ProjectFiles; handle?: FileSystemDirectoryHandle }>   // showDirectoryPicker, else <input webkitdirectory>
type FileResolver = (need: FileNeed, project: string) => Promise<Uint8Array | null>           // null = skipped by the user
interface LoadedProject { project: PbipProject; model: Model; report: Report; engine: Engine; issues: UnsupportedItem[]; layoutOnly: boolean }
loadProject(files: ProjectFiles, project: PbipProject, engine: Engine, resolve: FileResolver, onProgress: (msg: string) => void): Promise<LoadedProject>
autoResolve(files: ProjectFiles, need: FileNeed): Promise<Uint8Array | null>   // match by file name (case-insensitive) anywhere in the opened folder
rememberedResolver(): FileResolver   // IndexedDB via idb-keyval, key `${project}|${originalPath}` → FileSystemFileHandle; asks permission again if needed; otherwise opens LocateFileDialog
```
- Order of resolution: `autoResolve` → remembered handle → dialog. A skipped file → that table is created by `emptyTableSql` and listed in `issues`.
- When the total bytes of the needed files exceed 1 GB, ask "This data is X GB and may exceed browser memory. Continue?". A DuckDB out-of-memory error → the message "This dataset is too large for the browser" (no crash).
- [ ] **Step 1: Write the failing tests** (Node; the resolver is stubbed)
  - `autoMatchesByFileName`: memoryProjectFiles with `data/FLIGHTS_DEC2015_CLEAN.csv` → resolved without calling the dialog stub.
  - `skippedFileGivesEmptyTable`: COUNT = 0, and `issues` mentions `flights_dec2015_clean.csv`.
  - `loadsFixtureWithSample`: all 3 tables exist, and `Delay Causes` has 5 rows.
- [ ] **Step 2:** Run the tests. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: open project in browser`.

### Task 14: Report canvas and visuals

**Files:** Create `src/ui/App.tsx`, `src/ui/ReportView.tsx`, `src/ui/PageList.tsx`, `src/ui/Canvas.tsx`, `src/ui/theme.ts`, `src/ui/visuals/{registry.ts,Card.tsx,Slicer.tsx,BarColumn.tsx,Line.tsx,TableEx.tsx,Textbox.tsx,Placeholder.tsx}`. Test: `tests/ui/visuals.test.tsx` (Vitest + @testing-library/react + jsdom; ECharts mocked)

**Interfaces:**
- Consumes: `LoadedProject`, `buildVisualQuery`, `Evaluator`, `formatValue`/`formatWithUnits`, `objectProp`, `InteractionState`
- Produces:
  - `interface VisualProps { project: LoadedProject; page: Page; visual: Visual; state: InteractionState; dispatch: (a: InteractionAction) => void; grouping: Grouping }`
  - `visualRegistry: Record<string, React.FC<VisualProps>>`
  - `themeColor(theme: Theme, i: number): string`
- Canvas: absolutely positioned visuals at `x,y,width,height`, scaled to fit the page (`displayOption: FitToPage`). Background from the theme. Visuals are sorted by `z`.
- Each visual shows a spinner while its query runs. An `Unsupported` result or an error → `<Placeholder reason>`.
- `Card`: callout value from the measure's `formatString` + `labelDisplayUnits`/`labelPrecision`, with category label `displayName`. Fonts and colours come from `objects.labels`/`categoryLabels`, falling back to `textClasses.callout`.
- `Slicer`: `objects.data.mode` `'Dropdown'` or list. "All" plus distinct values, multi-select with Ctrl, sorted ascending.
- `BarColumn`/`Line`: ECharts with the SVG renderer. Colours come from `objects.dataPoint` or `themeColor(…,0)`; data labels use `formatWithUnits` with `scaleMax` = the max |value| in the series. Line charts treat a numeric category as a continuous axis.
- `TableEx`: header row, body rows formatted per column, and a bold totals row.
- `Textbox`: renders `objects.general[0].properties.paragraphs` text runs with their `textStyle` (fontWeight, fontSize, color).
- [ ] **Step 1: Write the failing tests**
  - `cardShowsFormattedValue` (stub Evaluator → 469717 → text `4,69,717`, label `Operated flights`)
  - `placeholderOnUnsupported` (text contains `Not supported yet`)
  - `tableShowsTotalsRow`
  - `textboxRendersRuns`
  - `unknownTypeUsesPlaceholder`
- [ ] **Step 2:** Run the tests. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Manual check.** Run `npm run dev`, open `C:\Users\HP\flight-delay-diagnostic` in Chrome and compare each page side by side with `dashboard/*.png`. Every number and label must match, and the layout must be recognisably the same.
- [ ] **Step 6:** Commit: `feat: report canvas and visuals`.

### Task 15: Interactions (slicers, cross-highlight, filter pane)

**Files:** Create `src/ui/interaction.ts`, `src/ui/FilterPane.tsx`. Modify `Slicer.tsx`, `BarColumn.tsx`, `Line.tsx`, `ReportView.tsx`. Test: `tests/ui/interaction.test.ts`

**Interfaces:**
- Consumes: `InteractionState`, `buildVisualQuery`
- Produces:
```ts
type InteractionAction =
  | { type: 'slicer'; visual: string; values: Literal[] }
  | { type: 'highlight'; source: string; field: FieldRef; value: Literal; additive: boolean }   // clicking the same value again clears
  | { type: 'clearHighlight' }
  | { type: 'filter'; name: string; condition: Condition | null }
  | { type: 'page'; name: string };                                                           // page change clears highlight
reduceInteraction(s: InteractionState, a: InteractionAction): InteractionState
```
- Charts run two queries when a highlight comes from another visual: the base with `ignoreHighlight` (drawn at 40% opacity) and the highlighted one (full colour) overlaid. The source visual itself stays full colour, with the selected bar emphasised.
- The filter pane lists report, page and visual filters (for the selected visual), plus each value's current condition. Basic list filters are editable (checkboxes), and advanced ones are editable as `cmp` + value. Edits dispatch `filter`.
- [ ] **Step 1: Write the failing tests** (reducer)
  - `slicerSetsValues`
  - `highlightToggles` (the same value twice → cleared)
  - `additiveHighlight`
  - `pageChangeClearsHighlight`
  - `filterOverride`
- [ ] **Step 2:** Run the tests. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Manual check.** Overview → pick Airline = Delta → the cards show `70,288` and `16.03%`. Click the "Late Aircraft" bar → the other visuals highlight or filter. Click it again → cleared.
- [ ] **Step 6:** Commit: `feat: slicers, cross-highlight, filter pane`.

### Task 16: Export (PNG, SVG, PDF, CSV)

**Files:** Create `src/export/export.ts`. Modify `ReportView.tsx` (an Export menu: "This page as PNG", "Report as PDF") and the visual header menu ("Export PNG", "Export SVG", "Export data (CSV)"). Test: `tests/export/export.test.ts`

**Interfaces:**
- Produces:
  - `toCsv(columns: { key: string; header: string }[], rows: Row[]): string`. The output is RFC 4180 with raw values (unformatted) and a UTF-8 BOM, so Excel opens it correctly.
  - `exportNodePng(el: HTMLElement, fileName: string): Promise<void>` and `exportNodeSvg(...)` use html-to-image.
  - `exportReportPdf(renderPage: (name: string) => Promise<HTMLElement>, pages: Page[], fileName: string): Promise<void>` uses jsPDF with landscape pages sized to the page aspect ratio, one image per page.
  - `downloadBlob(blob: Blob, fileName: string): void`
- [ ] **Step 1: Write the failing tests**
  - `csvQuotesAndBom`: a value `a,"b"` → `"a,""b"""`, null → empty, first char `\uFEFF`.
  - `csvHeadersUseDisplayNames`.
- [ ] **Step 2:** Run the tests. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Manual check.** Export overview PNG, a chart as SVG, the report as a 3-page PDF and the table as CSV, then open each one.
- [ ] **Step 6:** Commit: `feat: export PNG/SVG/PDF/CSV`.

### Task 17: `.pbix` layout-only viewing

**Files:** Create `src/project/pbix.ts`. Modify `OpenScreen.tsx` (add an "Open .pbix file" button) and `loadProject.ts`. Test: `tests/project/pbix.test.ts`

**Interfaces:**
- Consumes: `ProjectFiles`, `loadReport`
- Produces: `openPbix(bytes: Uint8Array): Promise<{ files: ProjectFiles; reportDir: 'Report' } | { legacy: true }>` uses JSZip. If `Report/definition/report.json` exists, it's PBIR. If only `Report/Layout` exists, it returns `{legacy: true}`.
- A loaded `.pbix` gives `LoadedProject.layoutOnly = true` and an empty model. Every data visual shows the placeholder "Data isn't readable from .pbix. Open it in Power BI Desktop → File → Save as → Power BI project (.pbip), then open that folder here." Textboxes render normally. A banner repeats the message.
- Legacy: a full-screen message: "This .pbix uses Power BI's older report format. Open it in Power BI Desktop and save it as a Power BI project (.pbip)."
- [ ] **Step 1: Write the failing tests** (they build zips in memory with JSZip)
  - `pbirZipLoadsReport`: zip the fixture's `definition/**` under `Report/` → `loadReport` gives 3 pages.
  - `legacyLayoutMessage`: a zip with only `Report/Layout` → `{legacy:true}`.
  - `notAZipRejected`: random bytes → throws `Error('Not a .pbix file')`.
- [ ] **Step 2:** Run the tests. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Manual check.** Open `C:\Users\HP\Microsoft\Power BI Desktop Store App\TempSaves\Flight Delay Dashboardc427ef43-….pbix` → the layout appears with placeholders and the banner.
- [ ] **Step 6:** Commit: `feat: pbix layout-only view`.

### Task 18: Deploy and acceptance

**Files:** Create `.github/workflows/pages.yml` and `README.md`. Modify `index.html` (title "OpenData Explorer"). Test: none (build check + owner checklist).

- [ ] **Step 1:** `pages.yml`: on push to `main` → `npm ci`, `npm test`, `npm run build` → `actions/upload-pages-artifact` (dist) → `actions/deploy-pages`.
- [ ] **Step 2:** The README covers what the app is, privacy (nothing leaves your computer), supported browsers, what's supported in release 1 (visual types, DAX functions, M steps), the `.pbix` limitation, how to run it locally, and the MIT licence.
- [ ] **Step 3:** Run `npm test && npm run build`. Expected: all tests pass, and `dist/` contains the duckdb `.wasm` files (`ls dist/assets/*.wasm`).
- [ ] **Step 4:** Run `npx vite preview` and test it in Chrome and in Firefox (with the folder-input fallback). Check that no network requests go to non-local hosts (DevTools Network tab).
- [ ] **Step 5: Owner acceptance checklist** (hand this to the owner):
  1. Open `C:\Users\HP\flight-delay-diagnostic` → all 3 pages match the screenshots.
  2. Slicers on each page work.
  3. Exports open correctly.
  4. Open the `.pbix` → banner.
  5. After pushing to GitHub (the owner creates the repo and enables Pages → GitHub Actions), the site loads at `https://<user>.github.io/<repo>/`.
- [ ] **Step 6:** Commit: `chore: GitHub Pages deploy and README`.

---

## Spec coverage notes (release 1)
- Covered: §5.1 steps 1–3, §5.2, §5.3 report view (read-only), §6.2 pipeline (M subset, DAX v1 list), §6.3 golden and unit tests, §6.4 the `Evaluator` seam, §7.1 lossless parse (round-trip test), §9 required visuals, §9b number style (formatter + default from locale) and export.
- Deferred by the staging in spec §9b: Save, all editors, the Format pane (number-style, decimal and colour UI), the data and model views, SQL tables, the other M steps, and the "also in v1" visuals.
