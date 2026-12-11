# Release 2 Phase 4: Save and Open (.odx) Implementation Plan

> Executed inline (superpowers:executing-plans), task by task, TDD.

**Goal:** Save an imported dataset and its report to one `.odx` file, and open it again showing the same numbers.

**Spec:** docs/superpowers/specs/2026-12-09-release-2-design.md (phase 4).

**Ruling: CSV, not Parquet.** The spec says Parquet. DuckDB-WASM does not include Parquet, and loading it means
fetching an extension, which the engine sandbox forbids. Data is stored as CSV with every column's type declared in
the manifest. The manifest has a `version`, so a later format can still change this.

## File format

Zip: `manifest.json` plus `data/<i>.csv` (one per table, the raw unshaped rows).

- CSV: no header row, `NULLSTR '\N'`, a trailing marker column `__odx_end` (so a one-column row is never an empty line).
- Manifest: `format: "opendata-explorer-report"`, `version: 1`, `tables[]` (name, source, file, rows, raw, steps,
  problems, notes, removed), `measures`, `relationships`, `report`, `view` (slicer selections and filter choices).

## Global Constraints

- Never show a silently wrong number or date. Saving reads each CSV back and compares it with the table; any
  difference refuses the save. Opening checks the row count and zip CRCs.
- Nothing is uploaded; the engine sandbox settings do not change.
- No new dependencies (jszip is already one). `tsc --noEmit` and all tests pass.

## Review Focus

1. A file that is not a report, is truncated, or was edited: a clear message, nothing half-opened, engine closed.
2. A file from a newer version: refused, saying so.
3. Names with quotes, commas, non-English letters; text with newlines, `\N`, empty vs missing: exact round trip.
4. Empty tables and one-column tables: same row count.
5. Edits made after saving: leaving still asks.

## Tasks

### Task 1: The file format

**Files:** create `src/data/odx.ts`, `tests/data/odx.test.ts`; modify `src/engine/engine.ts`, `src/engine/browser.ts`,
`tests/helpers/wasmEngine.ts`, `src/data/dataset.ts`.

**Interfaces produced:**
- `Engine.exportFile?(name: string, copySql: (path: string) => string): Promise<Uint8Array>`; `Engine.dropFile?(name)`
- `removedColumnsOf(t): [string, string][]`, `adoptTable(ds, spec, fill)` in dataset.ts
- `interface SavedView { slicers: [string, Literal[]][]; filters: [string, Condition | null][] }`
- `saveOdx(ds, view): Promise<Uint8Array>`
- `openOdx(bytes, createEngine, onProgress?): Promise<{ ds: Dataset; view: SavedView }>`
- `savedSignature(ds, view): string` (equal exactly when saving again would write the same report)

**Tests:** round trip of values, types, steps (undoable after reopen), removed-column measure guard, measures,
relationships, report, view; each Review Focus input 1-4.

### Task 2: Save and open in the app

**Files:** create `src/app/saveFile.ts`, `tests/ui/saveOpen.test.tsx`; modify `src/app/loadProject.ts`,
`src/data/workspace.ts`, `src/ui/ReportView.tsx`, `src/ui/OpenScreen.tsx`, `README.md`.

- Ribbon Home: "Save" (and Ctrl+S). Header badge "Saved" or "Not saved". Leave / refresh ask only with unsaved changes.
- Start page: "Open a saved report" (`.odx`), also by drag and drop.
- `pickSaveTarget(suggested)`: `showSaveFilePicker` where available, else a download.

**Tests:** save then badge; edit then badge and leave prompt; open an `.odx` from the start page; wrong file message.

### Task 3: Check in the real browser

Build, preview, import a CSV, build a visual, set a slicer, save, reload, open the file, compare.
