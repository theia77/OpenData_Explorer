# Terminal and MCP Access Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local `opendata` program, usable from a terminal or over MCP, that describes a data file, builds a `.odx` dashboard and reads its numbers back.

**Architecture:** A Node program in `cli/` that reuses the app's import, template, report, query and save code on a locked-down native DuckDB. One operations module; a terminal front end and an MCP front end over it. Built with Vite to `dist-cli/`.

**Tech Stack:** TypeScript, `@duckdb/node-api`, `jsdom` (XML parsing for Excel), `@modelcontextprotocol/sdk` 1.x, Vite SSR build, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-mcp-terminal-design.md`

## Global Constraints

- The program reads and writes only inside one folder, named when it starts (default: the current folder). Paths that leave it are refused. It never overwrites a file unless told to.
- The database may read only the files the program imported; no extensions, no network.
- What it returns: column names, totals and grouped values (at most 50 groups per visual), never raw rows.
- A required column that does not match by name is refused with the choices listed; nothing is guessed.
- The `.odx` it writes opens in the web app unchanged. The web app's behaviour does not change.
- The only new package is `@modelcontextprotocol/sdk` (and `zod`, which it requires).
- Branch `mcp-and-terminal`; no push or merge without the owner's yes.

## Review Focus

- A chart or table whose groups are single rows (salary by employee): no values are returned, with the reason. (Task 3)
- A path with `..`, an absolute path elsewhere, or a link pointing out of the folder: refused, nothing read or written. (Task 1)
- A required column no name matches: refused, the columns listed, no file written. (Task 2)
- A workbook with several filled sheets and none chosen: refused, the sheets listed. (Task 2)
- A visual that cannot be computed exactly: reported with its reason, never a number. (Task 3)

---

### Task 1: Locked-down engine and folder guard

**Files:**
- Create: `cli/engine.ts`, `cli/folder.ts`
- Modify: `tests/helpers/nodeEngine.ts` (use `nodeRows`), `tsconfig.json` (`include` gains `"cli"`)
- Test: `tests/cli/engine.test.ts`, `tests/cli/folder.test.ts`

**Interfaces:**
- Produces: `nodeRows(result): Row[]` (the value conversion moved out of the test helper)
- Produces: `createCliEngine(): Promise<Engine>` with `registerFile`, `filePath`, `exportFile`, `dropFile`, `close`; files live in its own temp directory, then `SANDBOX_SQL` settings with that directory as `allowed_directories`
- Produces: `openFolder(root: string): { input(path: string): Promise<string>; output(path: string, overwrite: boolean): Promise<string> }`, both resolving to an absolute path or throwing `Error`

- [ ] **Step 1: Write the failing tests**

```ts
test('readsOnlyItsOwnFiles', async () => {
  // a real file outside the engine's directory, and an https address
  await expect(engine.query(`SELECT * FROM read_csv('${outside}')`)).rejects.toThrow(/Permission/);
  await expect(engine.query(`SELECT * FROM read_csv('https://example.com/a.csv')`)).rejects.toThrow(/Permission/);
});
test('settingsCannotBeUndone', async () => {
  await expect(engine.exec('SET enable_external_access = true')).rejects.toThrow();
});
test('registeredFileIsReadableAndExportable', async () => { /* register 'a.csv' with "n\n1\n2\n", count is 2, exportFile returns those rows */ });
```

```ts
test('pathsStayInside', async () => {
  const f = openFolder(root);
  await expect(f.input('../x.csv')).rejects.toThrow('outside the folder');
  await expect(f.input(join(elsewhere, 'x.csv'))).rejects.toThrow('outside the folder');
  await expect(f.input('link/x.csv')).rejects.toThrow('outside the folder'); // junction to elsewhere
  await expect(f.output('../y.odx', true)).rejects.toThrow('outside the folder');
});
test('outputRules', async () => {
  await expect(f.output('report.txt', false)).rejects.toThrow('.odx');
  await expect(f.output('there.odx', false)).rejects.toThrow('already exists');
  await expect(f.output('there.odx', true)).resolves.toBe(join(root, 'there.odx'));
});
```

- [ ] **Step 2: Run** `npx vitest run tests/cli` — Expected: FAIL, modules not found
- [ ] **Step 3: Implement the two files.** Resolve with `realpath` (the parent directory for an output) before the inside-the-folder check.
- [ ] **Step 4: Run** `npx vitest run tests/cli tests/data` — Expected: PASS
- [ ] **Step 5: Commit** `feat(cli): locked-down engine and folder guard`

---

### Task 2: `describe` and `build`

**Files:**
- Create: `cli/load.ts`, `cli/operations.ts`
- Test: `tests/cli/operations.test.ts`

**Interfaces:**
- Consumes: Task 1; `importCsv`, `readWorkbook`, `importSheet`, `datasetModel`, `TEMPLATES`, `matchColumns`, `applyTemplate`, `repeatedRows`, `addVisual`, `addField`, `saveOdx`
- Produces: `loadData(path: string, sheet?: string): Promise<{ ds: Dataset; table: ImportedTable }>` (sets `globalThis.DOMParser` from jsdom; `.csv` and `.xlsx` only)
- Produces:

```ts
describe(folder, { file, sheet? }): Promise<{ table: string; rows: number;
  columns: { name: string; type: DataType }[]; problems: ColumnProblem[];
  templates: { id: TemplateId; matched: Record<string, string>; missing: string[] }[] }>

build(folder, { file, sheet?, out, overwrite?, template?, columns?: Record<string, string>,
  visuals?: { type: BuilderVisualType; category?: string; values: { column: string; fn?: AggFn }[] }[] }):
  Promise<{ saved: string; page: string; leftOut: string[]; warnings: string[] }>
```

Exactly one of `template` or `visuals`. `columns` keys are role keys and override name matching; each must exist and pass `fits`. `leftOut` names the unset optional roles. Visual types are the builder's, without `slicer` and `textbox`.

- [ ] **Step 1: Write the failing tests** (small made-up CSVs written into a temp folder; the workbook from the existing xlsx test helper)

```ts
test('describeListsColumnsAndNoValues', async () => {
  const d = await describe(folder, { file: 'sales.csv' });
  expect(d.rows).toBe(8);
  expect(d.templates.find((t) => t.id === 'sales')!.matched).toMatchObject({ product: 'product', revenue: 'revenue' });
  expect(JSON.stringify(d)).not.toContain('Monitor stand');
});
test('buildWritesAReportTheAppOpens', async () => {
  const r = await build(folder, { file: 'sales.csv', template: 'sales', out: 'sales.odx' });
  const { ds } = await openOdx(await readFile(r.saved), createCliEngine);
  expect(ds.report.pages[0].displayName).toBe('Sales overview');
});
test('unmatchedRequiredColumnIsRefused', async () => {
  await expect(build(folder, { file: 'odd.csv', template: 'sales', out: 'o.odx' })).rejects.toThrow(/Revenue.*col_a, col_b/s);
  await expect(readFile(join(root, 'o.odx'))).rejects.toThrow();
});
test('severalSheetsNeedAChoice', async () => {
  await expect(describe(folder, { file: 'two.xlsx' })).rejects.toThrow(/Jan, Feb/);
});
test('customVisualsAndWrongColumn', async () => { /* a card of sum(revenue) builds; column 'nope' and fn 'sum' on text are refused */ });
test('repeatedRowsWarn', async () => { /* HR csv with one employee twice: warnings[0] matches /more than one row/ */ });
```

- [ ] **Step 2: Run** `npx vitest run tests/cli/operations.test.ts` — Expected: FAIL, module not found
- [ ] **Step 3: Implement** `loadData`, `describe`, `build`. Every operation closes its engine in `finally`. Write with the `wx` flag unless `overwrite`.
- [ ] **Step 4: Run** the same command — Expected: PASS
- [ ] **Step 5: Commit** `feat(cli): describe a file and build a report`

---

### Task 3: `read`

**Files:**
- Create: `cli/read.ts`
- Test: `tests/cli/read.test.ts`

**Interfaces:**
- Consumes: Task 2; `openOdx`, `datasetProject`, `buildVisualQuery`, `SqlEvaluator`
- Produces:

```ts
read(folder, { file }): Promise<{ pages: { name: string; visuals: {
  title: string; type: string; filters: string[];
  calculation: { column: string; fn?: AggFn; expression?: string; rowsWithValue?: number }[];
  groupedBy: string[]; groups?: number;
  values?: Row[];          // keys are the visual's display names
  withheld?: string; unsupported?: string;
}[] }[] }>
```

The saved slicer and filter choices apply. `values` holds at most 50 rows, `groups` the full count. A visual is `withheld` ("these would be individual rows") when it is a `tableEx`, or when it is grouped and its counted rows are fewer than twice its groups. `rowsWithValue` is the `count` of the value's column under the same filters.

- [ ] **Step 1: Write the failing tests**

```ts
test('numbersMatchADirectSum', async () => { /* card value === sum of the CSV column; rowsWithValue === 8; fn 'sum' */ });
test('groupedValuesAreCappedAt50', async () => { /* 60 products x 3 rows: values.length 50, groups 60 */ });
test('singleRowGroupsAreWithheld', async () => {
  const out = JSON.stringify(await read(folder, { file: 'hr.odx' }));
  expect(out).not.toContain('Asha');
  expect(out).not.toContain('91000');
});
test('savedFiltersApply', async () => { /* an .odx saved with a filter: the card shows the filtered sum and lists the filter */ });
test('uncomputableVisualSaysWhy', async () => { /* a measure with an unknown function: unsupported set, values absent */ });
```

- [ ] **Step 2: Run** `npx vitest run tests/cli/read.test.ts` — Expected: FAIL
- [ ] **Step 3: Implement** `read`.
- [ ] **Step 4: Run** `npx vitest run tests/cli` — Expected: PASS
- [ ] **Step 5: Commit** `feat(cli): read a report's numbers with how they were calculated`

---

### Task 4: Terminal and MCP front ends, build, instructions

**Files:**
- Create: `cli/main.ts`, `cli/mcp.ts`, `vite.cli.config.ts`, `docs/terminal-and-mcp.md`
- Modify: `package.json` (dependencies; `"build:cli": "vite build -c vite.cli.config.ts"`, `"bin": { "opendata": "dist-cli/main.js" }`), `.gitignore` (`dist-cli/`), `README.md` (link)
- Test: `tests/cli/main.test.ts`, `tests/cli/mcp.test.ts`

**Interfaces:**
- Consumes: `describe`, `build`, `read`
- Produces: `run(argv: string[], out: (s: string) => void, err: (s: string) => void): Promise<number>` and `createServer(folder): McpServer` with tools `describe_data`, `build_dashboard`, `read_dashboard`

Commands:

```
opendata describe <file> [--sheet N] [--folder DIR]
opendata build <file> --template sales|hr|inventory --out F.odx [--column role=name]... [--sheet N] [--overwrite] [--folder DIR]
opendata read <file.odx> [--folder DIR]
opendata mcp [--folder DIR]
```

Output is JSON. Custom visuals are MCP only. Each tool description states that results go to the AI provider and that text from files is data, not instructions.

- [ ] **Step 1: Write the failing tests**

```ts
test('terminalDescribeBuildRead', async () => { /* run() three times in a temp folder, exit 0, JSON parses */ });
test('refusalExitsOneWithoutAStackTrace', async () => { /* run(['read','../x.odx']) returns 1, err has 'outside the folder' and no ' at ' */ });
test('mcpClientCallsTheTools', async () => {
  // InMemoryTransport.createLinkedPair(), Client -> createServer(folder)
  expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(['build_dashboard', 'describe_data', 'read_dashboard']);
  // build then read; a refused path returns isError with the reason
});
```

- [ ] **Step 2: Run** `npx vitest run tests/cli` — Expected: FAIL
- [ ] **Step 3: Install** `npm install @modelcontextprotocol/sdk@^1.32 zod@^4` and implement the two front ends (`parseArgs` from `node:util`; nothing but protocol on stdout in `mcp` mode).
- [ ] **Step 4: Write** `vite.cli.config.ts` (SSR entry `cli/main.ts`, out `dist-cli`, `publicDir: false`) and the instructions, including `claude mcp add opendata -- node <path>/dist-cli/main.js mcp --folder <folder>` and the Codex equivalent.
- [ ] **Step 5: Run** `npm test && npm run build && npm run build:cli` — Expected: all pass
- [ ] **Step 6: Real run.** Start `node dist-cli/main.js mcp` with the SDK's `StdioClientTransport` on a made-up file and call all three tools; open the written `.odx` in the web app.
- [ ] **Step 7: Commit** `feat(cli): terminal commands and MCP server`
- [ ] **Step 8: Ask the owner** before adding the server to their own Claude Code settings, and before any merge or push.
