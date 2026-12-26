import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';
import type { Row } from '../engine/engine';
import type { CsvColumn } from '../export/export';
import { findColumn, findMeasure } from '../model/load';
import type { Model } from '../model/types';
import type { FieldRef } from '../report/types';
import type { VisualData } from './visuals/useVisualData';

export interface CsvSource { columns: CsvColumn[]; rows: Row[] }

/** What Excel must know of a field besides its values: that they are dates, or how its numbers are shown. */
export function columnKind(model: Model, f: FieldRef): Pick<CsvColumn, 'date' | 'format'> {
  const counts = f.kind === 'aggregation' && (f.fn === 'count' || f.fn === 'distinctcount');
  const c = f.kind === 'measure' ? undefined : findColumn(model, f.table, f.name);
  if (c?.dataType === 'dateTime' && !counts) return { date: true, ...(c.formatString ? { format: c.formatString } : {}) };
  const format = counts ? undefined : f.kind === 'measure' ? findMeasure(model, f.name, f.table)?.formatString : c?.formatString;
  return format ? { format } : {};
}

/** What "Export data" writes for a visual's data: its role items as columns, the rows it currently shows. */
export function csvSource(data: VisualData, model?: Model): CsvSource | undefined {
  if (data.status !== 'ready' || data.result.rows.length === 0) return undefined;
  const columns: CsvColumn[] = [];
  for (const items of Object.values(data.spec.roles)) {
    for (const it of items) if (!columns.some((c) => c.key === it.key)) columns.push({ key: it.key, header: it.displayName, ...(model ? columnKind(model, it.field) : {}) });
  }
  return { columns, rows: data.result.rows };
}

export interface ExportEntry { loading: boolean; csv?: CsvSource }

/** What each visual on a canvas reports: whether it is still loading (for the PDF) and its CSV data. */
export interface ExportTracker {
  /** `csv`: what to export, when that is not simply the rows of `data`. */
  report(id: string, data: VisualData, csv?: CsvSource): void;
  remove(id: string): void;
  get(id: string): ExportEntry | undefined;
  subscribe(fn: () => void): () => void;
  /** Resolves once no visual on the canvas is loading. */
  whenReady(): Promise<void>;
}

export function createExportTracker(): ExportTracker {
  const entries = new Map<string, ExportEntry>();
  const listeners = new Set<() => void>();
  const waiting = new Set<() => void>();
  const changed = () => {
    for (const l of [...listeners]) l();
    if ([...entries.values()].some((e) => e.loading)) return;
    for (const w of [...waiting]) w();
    waiting.clear();
  };
  return {
    report(id, data, csv = csvSource(data)) {
      entries.set(id, { loading: data.status === 'loading', csv });
      changed();
    },
    remove(id) { if (entries.delete(id)) changed(); },
    get: (id) => entries.get(id),
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    whenReady() {
      return new Promise<void>((resolve) => {
        if ([...entries.values()].every((e) => !e.loading)) return resolve();
        waiting.add(resolve);
      });
    },
  };
}

/** A tracker that also keeps how long each visual last took to load, in milliseconds. */
export interface TimedTracker extends ExportTracker {
  times: () => ReadonlyMap<string, number>;
  subscribeTimes: (fn: () => void) => () => void;
}

export function createTimedTracker(now: () => number = () => performance.now()): TimedTracker {
  const inner = createExportTracker();
  const started = new Map<string, number>();
  const listeners = new Set<() => void>();
  let times: ReadonlyMap<string, number> = new Map();
  return {
    ...inner,
    report(id, data, csv) {
      const from = started.get(id);
      if (data.status === 'loading') {
        if (from === undefined) started.set(id, now());
      } else if (from !== undefined) {
        started.delete(id);
        times = new Map([...times, [id, now() - from]]);
        for (const l of [...listeners]) l();
      }
      inner.report(id, data, csv);
    },
    remove(id) { started.delete(id); inner.remove(id); },
    times: () => times,
    subscribeTimes(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

export const ExportTrackerContext = createContext<ExportTracker | null>(null);

/** Called by a visual's data hook: publishes its loading state and CSV data to the canvas's tracker. */
export function useReportToExport(id: string, data: VisualData, model: Model, csv?: CsvSource): void {
  const tracker = useContext(ExportTrackerContext);
  useEffect(() => {
    tracker?.report(id, data, csv ?? csvSource(data, model));
  }, [tracker, id, data, model, csv]);
  useEffect(() => () => tracker?.remove(id), [tracker, id]);
}

/** The visual's export entry (its CSV data), re-read when the visual reports. */
export function useExportEntry(id: string): ExportEntry | undefined {
  const tracker = useContext(ExportTrackerContext);
  return useSyncExternalStore(
    (fn) => tracker?.subscribe(fn) ?? (() => {}),
    () => tracker?.get(id),
  );
}
