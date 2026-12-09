# Release 2, Phase 1: professional app shell, sample report, R36-R38 fixes

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the deployed app look and feel like a professional Power BI-style tool, let a first-time visitor try it in one click with a sample report, and close the three open wrong-number risks from release 1.

**Architecture:** Design tokens are CSS custom properties in one stylesheet, used by a small kit of shared components in `src/ui/kit/`. Every app screen is rebuilt on the kit. Report visuals keep the styling they get from each report's own theme. The engine fixes are confined to `src/app/loadProject.ts`, `src/m/toSql.ts`, `src/model/load.ts` and `src/dax/compile.ts`.

**Tech Stack:** React 18, TypeScript strict, Vite 5, Vitest 2 + @testing-library/react (already used by tests/ui), DuckDB-WASM, ECharts. New: `lucide-react` (pinned exact version).

**Spec:** docs/superpowers/specs/2026-12-09-release-2-design.md

## Global Constraints
- Never show a silently wrong number. When a result can't be computed faithfully, the visual becomes Unsupported and shows `<Placeholder>`.
- Report visuals (everything inside a visual container on the canvas) keep their current styling from the report theme. Only the app's own screens use the tokens.
- All app colours, spacing, radii, shadows and font sizes come from the tokens in `src/ui/styles/tokens.css`. No colour literals in `src/ui/**/*.tsx` outside `src/ui/visuals/` and `src/ui/theme.ts`.
- Tokens (light / dark):
  - `--odx-bg` #F5F5F5 / #1B1B1B
  - `--odx-surface` #FFFFFF / #262626
  - `--odx-surface-2` #FAFAFA / #2E2E2E
  - `--odx-border` #E0E0E0 / #3D3D3D
  - `--odx-text` #242424 / #F5F5F5
  - `--odx-text-2` #616161 / #ADADAD
  - `--odx-accent` #0F6CBD / #479EF5
  - `--odx-accent-hover` #115EA3 / #62ABF5
  - `--odx-on-accent` #FFFFFF / #0B0B0B
  - `--odx-brand` #F2C811 (both)
  - `--odx-danger` #C50F1F / #F1707B
  - `--odx-danger-bg` #FDE7E9 / #3F1011
  - `--odx-warn-bg` #FFF4CE / #3D3000
  - `--odx-success` #107C10 / #54B054
  - `--odx-focus` = accent
  - Radius: `--odx-r-sm` 4px, `--odx-r-md` 8px, `--odx-r-lg` 12px.
  - Spacing base 4px: `--odx-s-1`..`--odx-s-8` = 4,8,12,16,20,24,32,40px.
  - Shadows: `--odx-shadow-1` `0 1px 2px rgba(0,0,0,.08), 0 0 1px rgba(0,0,0,.12)`; `--odx-shadow-2` `0 4px 16px rgba(0,0,0,.14)`.
  - Font: `"Segoe UI Variable", "Segoe UI", system-ui, -apple-system, sans-serif`; sizes 12/13/14/16/20/28px as `--odx-fs-xs/sm/md/lg/xl/2xl`.
- Theme: dark when `document.documentElement.dataset.theme === 'dark'`, or when no `data-theme` is set and `prefers-color-scheme: dark` holds. Light when `data-theme="light"`.
- Every interactive control has a visible `:focus-visible` ring (2px `--odx-focus`, 2px offset), `cursor: pointer`, and a hover state. Icon-only buttons carry `aria-label` and a `title`.
- Copy: sentence case, short, no exclamation marks. Product name "OpenData Explorer". No Microsoft or Power BI logos. "Power BI" appears only when describing the files it opens.
- Layout works from 360px wide upward with no horizontal page scroll in the app chrome. Below 900px the Filters pane starts collapsed.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.
- Existing tests stay green. Keep the class names tests already query (`open-screen`, `page-list`, `filter-pane`, `load-issues`, `visual-placeholder`, etc.) or update those tests in the same task.

## Review Focus
1. **A file whose cast fails partly** (some rows don't convert): the visuals over that table show placeholders, not blanks presented as real values. Owned by Task 2.
2. **Dark mode over a light report theme:** the canvas keeps the report's own colours, and only the app's own screens go dark. Owned by Task 5 (test: `canvasKeepsReportBackgroundInDarkMode`).
3. **Keyboard-only use:** a user can reach and work page tabs, menus, the dialog (Esc closes it, focus is trapped and returns to its trigger) and the pane toggle. Owned by Tasks 4 and 5.
4. **The sample report offline or failing to fetch:** a clear error in the landing page's error banner, and the buttons stay usable. Owned by Task 6.
5. **Narrow window (phone width):** no horizontal scroll in the app's own screens, and the Filters pane collapses. Owned by Task 5 (test `filtersPaneStartsCollapsedWhenNarrow`).

---

### Task 1: R36 — register each data file under a unique name

**Files:**
- Modify: `src/app/loadProject.ts` (registration around lines 160-175)
- Test: `tests/app/loadProject.test.ts`

**Interfaces:** No change to exports.

- [ ] **Step 1: Write the failing test `sameNamedFilesInDifferentFoldersStayApart`.**
  - Fixture: three tables. A reads `C:\d\2015\x.csv`, B reads `C:\d\2016\x.csv`, C reads `C:\d\2015\x.csv`. The files have different contents: one row `1` versus one row `2`.
  - Assert: a measure `SUM` over each table returns 1, 2 and 1.
- [ ] **Step 2: Run it.** Run `npx vitest run tests/app/loadProject.test.ts -t sameNamed`. Expected: FAIL, because C returns 2.
- [ ] **Step 3: Register each distinct `originalPath` under a unique engine name.**
  - Name format: `` `${index}_${fileName}` ``, where index is the number of files registered so far.
  - `plan.sql` takes its names from the same `registered` map.
- [ ] **Step 4: Run the test and the full suite.** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "fix: register data files under unique names per path (R36)"`

### Task 2: R38 — a failed cast refuses the table; the default culture comes from the model

**Files:**
- Modify: `src/app/loadProject.ts` (cast check around lines 176-180), `src/model/load.ts:135`
- Test: `tests/app/loadProject.test.ts`, `tests/model/load.test.ts`

**Interfaces:** No change to exports.

- [ ] **Step 1: Write the failing test `failedCastMakesTableUnsupported`.**
  - Setup: an en-US model with a decimal column whose CSV holds `1,234` and `5`.
  - Assert:
    - The table's entry is in `model.unsupported`, with a reason containing `could not be converted`.
    - A visual over that table is Unsupported.
- [ ] **Step 2: Write the failing test `sourceCultureDefaultsToModelCulture`.** A model with `culture: de-DE` and no `sourceQueryCulture` loads with source culture `de-DE`.
- [ ] **Step 3: Run both.** Run `npx vitest run tests/app/loadProject.test.ts tests/model/load.test.ts -t "failedCast|sourceCulture"`. Expected: both FAIL.
- [ ] **Step 4: Implement the cast refusal and the default culture.**
  - When `castCheckSql` reports more than 0 failed values for a column, push `{where: \`table ${name}\`, reason: \`${count} value(s) in column ${col} could not be converted to ${type}\`}` into `model.unsupported`. Keep the issue listed once (see C1 in release 1).
  - In `model/load.ts`, the default source culture is the model's `culture` when it is present, else `en-US`.
- [ ] **Step 5: Run the full suite.** Run `npm test`. Expected: all pass, with golden strings unchanged. If a golden test fails because the reference data has genuinely failing casts, stop and report BLOCKED with the counts.
- [ ] **Step 6: Commit.** `git commit -m "fix: refuse tables with failed casts; default source culture from model (R38)"`

### Task 3: R37 — refuse an iterated ALL under auto-exist; narrow the CALCULATE rule

**Files:**
- Modify: `src/dax/compile.ts` (CALCULATE modifier check around 588-623; `tableExpr` case 'ALL' around 382-391)
- Test: `tests/dax/functions.test.ts` (or `tests/dax/core.test.ts`, wherever valueFilterBehavior tests from the release-1 fix wave live)

**Interfaces:** No change to exports.

- [ ] **Step 1: Write the failing test `rankxOverAllUnderAutomaticIsUnsupported`.**
  - Setup:
    - `valueFilterBehavior: 'automatic'`
    - filters on `f[airline]` (multi-select) and `f[airport]`
    - measure `RANKX(ALL(f[airport]), [Cnt])`, where `Cnt = COUNTROWS(f)`
  - Assert: compile throws Unsupported.
  - The same model with `'independent'` compiles.
- [ ] **Step 2: Write tests for cases that must still compile under Automatic.**
  - `calculateFilterOnColumnNotInContextCompilesUnderAutomatic`: `CALCULATE(COUNTROWS(f), f[delayed]=1)` with only an airport slicer compiles.
  - `keepfiltersCompilesUnderAutomatic`: KEEPFILTERS compiles.
- [ ] **Step 3: Run them.** Run `npx vitest run tests/dax -t "Automatic"`. Expected: the first fails because it compiles; the other two fail because they throw.
- [ ] **Step 4: Implement the two rule changes.** When the behavior is not `independent`:
  - In `tableExpr` 'ALL': throw Unsupported if the context filters or groups one of the ALL columns and also another column of the same table.
  - In the CALCULATE rule: refuse only when a removed or overridden column is itself in context and another column of its table is too. Skip KEEPFILTERS and skip `fromRow` filters.
- [ ] **Step 5: Run the full suite.** Run `npm test`. Expected: all pass.
- [ ] **Step 6: Commit.** `git commit -m "fix: refuse iterated ALL under auto-exist; narrow CALCULATE rule (R37)"`

### Task 4: Design tokens and the UI kit

**Files:**
- Create:
  - `src/ui/styles/tokens.css`
  - `src/ui/styles/app.css` (base: body, scrollbars, focus ring, `.odx-*` utility classes)
  - `src/ui/kit/Button.tsx`, `src/ui/kit/IconButton.tsx`, `src/ui/kit/Menu.tsx`, `src/ui/kit/Dialog.tsx`, `src/ui/kit/Banner.tsx`, `src/ui/kit/Spinner.tsx`, `src/ui/kit/ThemeToggle.tsx`
  - `src/ui/kit/index.ts`
- Modify: `src/main.tsx` (import the two stylesheets), `index.html` (remove the inline style block, add `<meta name="color-scheme" content="light dark">` and an SVG favicon), `package.json` (`lucide-react`, exact version)
- Test: `tests/ui/kit.test.tsx`

**Interfaces (Produces):**
- `Button(props: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'subtle' | 'danger'; size?: 'sm' | 'md'; icon?: ReactNode; busy?: boolean })`. Defaults are `variant='secondary'` and `size='md'`. When `busy` is set, the button is disabled, shows a `Spinner` and has `aria-busy="true"`.
- `IconButton(props: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: ReactNode; pressed?: boolean })`. It renders `aria-label={label}` and `title={label}`, and `aria-pressed` when `pressed` is defined.
- `Menu(props: { trigger: (p: { open: boolean; toggle: () => void; ref: Ref<HTMLButtonElement> }) => ReactNode; items: { label: string; icon?: ReactNode; onSelect: () => void; disabled?: boolean }[]; align?: 'start' | 'end' })`. It renders `role="menu"` and `role="menuitem"` elements. Arrow keys move between items, Enter selects, and Esc or an outside click closes it and returns focus to the trigger.
- `Dialog(props: { open: boolean; title: string; onClose: () => void; children: ReactNode; actions?: ReactNode; dismissible?: boolean })`. It renders `role="dialog"`, `aria-modal`, and `aria-labelledby` pointing at its title. It traps focus, closes on Esc when `dismissible` (default true), and restores focus on close.
- `confirmDialog(message: string, opts?: { title?: string; confirmLabel?: string }): Promise<boolean>` mounts a Dialog imperatively. It replaces `window.confirm`.
- `Banner(props: { tone: 'info' | 'warning' | 'error' | 'success'; title?: string; children: ReactNode; onDismiss?: () => void })`. It uses `role="alert"` for error and `role="status"` otherwise.
- `Spinner(props: { size?: number; label?: string })`. It renders `role="progressbar"` with `aria-label`.
- `ThemeToggle()` cycles through system, light and dark. It saves the choice in localStorage key `odx-theme`, wrapped in try/catch, and sets `document.documentElement.dataset.theme`.

- [ ] **Step 1: Write failing tests in `tests/ui/kit.test.tsx`.**
  - `buttonBusyDisablesAndShowsSpinner`
  - `iconButtonHasAccessibleName`
  - `menuArrowKeysAndEscapeReturnFocus`
  - `dialogTrapsFocusAndEscapeCloses`
  - `confirmDialogResolvesTrueOnConfirmFalseOnCancel`
  - `bannerErrorUsesAlertRole`
  - `themeToggleCyclesAndPersists`: it cycles system → light → dark → system, `dataset.theme` follows, and localStorage throwing does not break it.
- [ ] **Step 2: Run them.** Run `npx vitest run tests/ui/kit.test.tsx`. Expected: FAIL, because the modules are missing.
- [ ] **Step 3: Implement the tokens, base CSS and kit components.** Use the token values verbatim from Global Constraints. Icons come from `lucide-react`.
- [ ] **Step 4: Run the kit tests and the full suite.** Run `npm test` and `npx tsc --noEmit`. Expected: both pass.
- [ ] **Step 5: Commit.** `git commit -m "feat: design tokens and UI kit"`

### Task 5: The app shell (ReportView, PageList, FilterPane frame, status bar)

**Files:**
- Create: `src/ui/shell/AppHeader.tsx`, `src/ui/shell/ViewRail.tsx`, `src/ui/shell/PageTabs.tsx`, `src/ui/shell/StatusBar.tsx`, `src/ui/shell/SidePane.tsx`
- Modify: `src/ui/ReportView.tsx`, `src/ui/PageList.tsx` (becomes a thin wrapper over PageTabs or is deleted, with its tests moved), `src/ui/App.tsx`
- Test: `tests/ui/shell.test.tsx`, plus updates to existing UI tests that query the old layout

**Interfaces:**
- Consumes: the kit (Task 4).
- Produces:
  - `AppHeader(props: { title: string; subtitle?: string; actions?: ReactNode; onHome?: () => void })`.
  - `ViewRail(props: { views: { id: string; label: string; icon: ReactNode; disabled?: boolean }[]; current: string; onSelect: (id: string) => void })`. It renders `nav aria-label="Views"`. Phase 1 has one view, "Report"; Phases 2 and 3 add Data and Model.
  - `PageTabs(props: { pages: Page[]; current: number; onSelect: (i: number) => void })`. It renders `nav aria-label="Pages"` with `role="tablist"`. Left/Right arrow keys move between tabs. Tabs that overflow scroll horizontally inside the strip only.
  - `SidePane(props: { title: string; open: boolean; onToggle: () => void; children: ReactNode })`. Collapsed, it is a 32px strip with a vertical title and an expand button.
  - `StatusBar(props: { left: ReactNode; right?: ReactNode })`.
  - `App` gains `onHome`, which goes back to OpenScreen and closes the engine through the existing replace path.

**Layout (top to bottom, left to right):**
- **AppHeader** (48px, `--odx-surface`, bottom border). Contents:
  - The brand mark: a 20px rounded square in `--odx-brand` with a bar-chart icon.
  - "OpenData Explorer" / the project name.
  - On the right, the actions: an Export Menu (PNG of the page, PDF of the report), ThemeToggle, and "Open another" (`onHome`).
- **Body row:**
  - **ViewRail** (48px).
  - **Canvas area** (`--odx-bg`):
    - the load-issues Banner, warning tone, collapsible list;
    - the canvas, centred, with `--odx-shadow-1`;
    - **PageTabs** across the bottom of the canvas area.
  - **SidePane "Filters"** (280px open) holding the existing FilterPane.
- **StatusBar** (24px):
  - left: `Page {n} of {total}`;
  - right: the selected visual's title, or nothing.
- The PDF export overlay becomes a non-dismissible `Dialog` with progress text and a Cancel button.

- [ ] **Step 1: Write failing tests in `tests/ui/shell.test.tsx`.**
  - `pageTabsArrowKeysChangePage`
  - `filtersPaneToggles`
  - `filtersPaneStartsCollapsedWhenNarrow`: mock `matchMedia('(max-width: 899px)')` as matching.
  - `statusBarShowsPageNofM`
  - `openAnotherReturnsToOpenScreen`
  - `canvasKeepsReportBackgroundInDarkMode`: with `data-theme="dark"`, the canvas element's background equals `pageBackground(report.theme)`.
- [ ] **Step 2: Run them.** Run `npx vitest run tests/ui/shell.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement the shell components and rewire ReportView and App.**
  - Move every inline chrome style in ReportView, PageList and the FilterPane frame into `app.css` classes or the kit.
  - Leave Canvas's visual-container styling untouched.
- [ ] **Step 4: Run the full suite.** Run `npm test` and `npx tsc --noEmit`. Expected: both pass. Update older UI tests that asserted the old markup, keeping what they assert about behaviour.
- [ ] **Step 5: Commit.** `git commit -m "feat: Power BI-style app shell"`

### Task 6: Landing page and the one-click sample report

**Files:**
- Create: `public/sample/` (copy `tests/fixtures/flight/**` and `tests/fixtures/flight_sample.csv` there), `src/app/sample.ts`
- Modify: `src/ui/OpenScreen.tsx` (rebuilt on the kit), `src/ui/LocateFileDialog.tsx` (rebuilt on Dialog)
- Test: `tests/app/sample.test.ts`, `tests/ui/openScreen.test.tsx` (extend)

**Interfaces:**
- Produces: `loadSampleProject(createEngine: () => Promise<Engine>, onStatus: (s: string) => void, fetchFn?: typeof fetch): Promise<LoadedProject>`.
  - It fetches `./sample/manifest.json`, a list of the files under `public/sample/` that a small Node script `scripts/sample-manifest.mjs` generates. The script runs from the `prebuild` npm script, and the generated manifest is also committed.
  - It builds `memoryProjectFiles`.
  - It resolves every partition data path to `sample/flight_sample.csv`.
  - It calls `loadProject`. A failed fetch rejects with `Error('Could not load the sample report. Check your connection and try again.')`.

**Landing layout:**
- AppHeader without actions apart from ThemeToggle.
- Centred column, max width 960px:
  - Hero: the brand mark at 40px; an h1 reading "Explore Power BI reports in your browser"; a lead paragraph in `--odx-text-2` reading "Open a Power BI project and see its pages, charts and numbers. Your files stay on this computer; nothing is uploaded."
  - Three action cards in a responsive grid (one column under 640px). Each is a `button` containing an icon, a title and a one-line description:
    1. **Try the sample report** (primary; accent border): "A flight delay report with sample data. Opens in seconds."
    2. **Open a project folder**: "A folder containing a .pbip project."
    3. **Open a .pbix file**: "Shows the layout; data needs the .pbip format."
  - Under the cards:
    - the project picker list, when a folder holds several projects: cards in a list, each with a name and path;
    - the skipped list, as a warning Banner;
    - status: a Spinner with a status line;
    - errors: an error Banner.
- Footer line in `--odx-text-2`: "Runs entirely in your browser. Excel and CSV import coming soon."
- `window.confirm` for large data is replaced by `confirmDialog`.

- [ ] **Step 1: Write failing tests.**
  - `sampleLoadsWithMemoryFiles`: in Node, `fetchFn` reads from `public/sample`, and `[Total Flights]` or another known card measure evaluates to the value for `flight_sample.csv`. Compute the expected value with DuckDB in the test.
  - `sampleFetchFailureShowsError`: OpenScreen shows the exact error copy in `role="alert"`, and the buttons stay enabled.
  - `largeDataAsksWithDialog`: a large-file load shows `role="dialog"` with the GB text, and Cancel aborts the load.
- [ ] **Step 2: Run them.** Run `npx vitest run tests/app/sample.test.ts tests/ui/openScreen.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement the sample loader, the manifest script and the new OpenScreen and LocateFileDialog.**
- [ ] **Step 4: Check the full suite and the build.** Run `npm test`, `npx tsc --noEmit` and `npm run build`. Expected: all pass, and `dist/sample/manifest.json` exists.
- [ ] **Step 5: Commit.** `git commit -m "feat: landing page and one-click sample report"`

### Task 7: Restyle the rest — FilterPane contents, VisualMenu, Placeholder, spinner, export states

**Files:**
- Modify: `src/ui/FilterPane.tsx`, `src/ui/VisualMenu.tsx`, `src/ui/visuals/Placeholder.tsx` (the chrome of the placeholder only), the spinner in `src/ui/visuals/useVisualData.ts` or the Canvas (wherever `odx-spin` is used), `src/ui/styles/app.css`
- Test: existing tests in `tests/ui/**`, plus `tests/ui/restyle.test.tsx`

**Interfaces:** Consumes the kit. No new exports.

**What changes:**
- **FilterPane:**
  - Each filter is a card (`--odx-surface`, `--odx-r-md`, border) with a header row: the field name, a chevron to collapse, and an eraser IconButton labelled "Clear filter".
  - Sections are titled "Filters on this visual", "Filters on this page" and "Filters on all pages".
  - Inputs and selects are styled by `app.css`.
  - The list editor gets a search box when it has more than 10 items, filtering case-insensitively.
- **VisualMenu:** uses the kit `Menu` with lucide icons (Image, FileCode, Table). It shows on hover or focus of the visual, top right, as an IconButton labelled "More options".
- **Placeholder:** a centred icon (lucide `CircleSlash`), the title "Can't show this visual" and the reason in `--odx-text-2`. The existing reason text stays verbatim.
- **Loading spinner:** uses the kit `Spinner`. Remove the `odx-spin` keyframes from index.html; they move into `app.css` if still needed.

- [ ] **Step 1: Write failing tests in `tests/ui/restyle.test.tsx`.**
  - `filterSearchNarrowsLongLists`
  - `clearFilterButtonHasLabel`
  - `visualMenuOpensFromMoreOptions`
  - `placeholderShowsTitleAndReason`
- [ ] **Step 2: Run them.** Run `npx vitest run tests/ui/restyle.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement the restyle.**
- [ ] **Step 4: Run the full suite and check for leftover colour literals.**
  - Run `npm test` and `npx tsc --noEmit`. Expected: both pass.
  - Then run `grep -rnE "#[0-9A-Fa-f]{3,8}\\b" src/ui --include=*.tsx | grep -v "src/ui/visuals/\|src/ui/theme.ts"`. Expected: no output.
- [ ] **Step 5: Commit.** `git commit -m "feat: restyle filter pane, visual menu, placeholder and loading states"`

### Task 8: Browser check, README and release

**Files:**
- Modify: `README.md` (screenshot section and "Try the sample report" link to https://theia77.github.io/OpenData_Explorer/), `docs/screenshots/*.png`
- Test: none new; this task verifies.

- [ ] **Step 1: Build and serve.** Run `npm run build && npx vite preview --port 4173`. Expected: it is served at http://localhost:4173/.
- [ ] **Step 2: Check the app in Chrome at 1440x900 and 390x844 (the controller's job).**
  - Steps: landing → Try the sample report → click a bar (cross-highlight) → change page with the tabs → open Filters → export the PNG. Then switch to dark mode and repeat at 390px.
  - Save screenshots to `docs/screenshots/`: `landing.png`, `report-light.png`, `report-dark.png`, `mobile.png`.
  - Record any defect as a ledger finding for a fix round.
- [ ] **Step 3: Update the README.** Add a top section with `landing.png` and `report-light.png` and a one-line "Try it" link. Keep the existing support lists.
- [ ] **Step 4: Run the full suite and the build.** Run `npm test` and `npm run build`. Expected: both pass.
- [ ] **Step 5: Commit.** `git commit -m "docs: screenshots and try-it link"`
