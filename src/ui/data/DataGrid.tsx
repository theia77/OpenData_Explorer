import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Engine, Row } from '../../engine/engine';
import { sqlIdent } from '../../engine/engine';
import { TYPE_LABELS } from '../../data/steps';
import type { DataType } from '../../model/types';
import { Banner } from '../kit';
import { cellText } from './cell';

/** Numbers are right-aligned, as in Power BI's Data view, so their digits line up. */
const NUMERIC = new Set<DataType>(['int64', 'double', 'decimal']);

export const ROW_HEIGHT = 34;
export const PAGE_SIZE = 200;

/**
 * Rows `offset` to `offset + limit - 1` of a table in stored order. A single-table scan with LIMIT/OFFSET keeps that
 * order; ORDER BY rowid would not, since a column named rowid hides DuckDB's own.
 */
export function pageSql(table: string, offset: number, limit: number): string {
  return `SELECT * FROM ${sqlIdent(table)} LIMIT ${limit} OFFSET ${offset}`;
}
const OVERSCAN = 5;

interface Props {
  engine: Engine;
  table: string;
  columns: { name: string; type: DataType; problem?: string }[];
  headerExtra?: (column: string) => ReactNode;
  /** Called with the table's row count once it is known (undefined while loading). */
  onTotal?: (total: number | undefined) => void;
  /** Changing this reloads the table's rows (the table was rebuilt in place). */
  version?: number;
  /** True while the table is being rebuilt: in-flight reads are discarded and no new ones start. */
  rebuilding?: boolean;
}

/** A read-only grid over one table: only the visible pages of rows are fetched (and cached by page). */
export function DataGrid({ engine, table, columns, headerExtra, onTotal, version, rebuilding }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 0 });
  const [total, setTotal] = useState<number>();
  const [pages, setPages] = useState<Map<number, Row[]>>(() => new Map());
  const [error, setError] = useState<string>();
  const requested = useRef(new Set<number>());
  const generation = useRef(0);

  const measure = useCallback(() => {
    const el = scroller.current;
    if (el) setView((v) => (v.top === el.scrollTop && v.height === el.clientHeight ? v : { top: el.scrollTop, height: el.clientHeight }));
  }, []);
  useLayoutEffect(measure, [measure, total]);
  useEffect(() => {
    const el = scroller.current;
    if (el && typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);

  // A new table (or engine) starts a new generation: late results from the previous one are ignored.
  useEffect(() => {
    if (rebuilding) return; // the cleanup of the previous run has already retired its reads
    const gen = ++generation.current;
    requested.current = new Set();
    setPages(new Map());
    setTotal(undefined);
    setError(undefined);
    engine.query(`SELECT COUNT(*) AS n FROM ${sqlIdent(table)}`).then(
      (r) => { if (gen === generation.current) setTotal(Number(r[0].n)); },
      (e) => { if (gen === generation.current) setError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { generation.current++; };
  }, [engine, table, version, rebuilding]);

  useEffect(() => { onTotal?.(total); }, [onTotal, total]);

  const count = total ?? 0;
  const first = Math.max(0, Math.floor(view.top / ROW_HEIGHT) - OVERSCAN);
  const last = Math.min(count - 1, Math.ceil((view.top + view.height) / ROW_HEIGHT) + OVERSCAN);
  const firstPage = Math.floor(first / PAGE_SIZE);
  const lastPage = Math.floor(Math.max(last, 0) / PAGE_SIZE);

  useEffect(() => {
    if (rebuilding || total === undefined || total === 0) return;
    const gen = generation.current;
    for (let p = firstPage; p <= lastPage; p++) {
      if (requested.current.has(p)) continue;
      requested.current.add(p);
      engine.query(pageSql(table, p * PAGE_SIZE, PAGE_SIZE)).then(
        (rows) => { if (gen === generation.current) setPages((m) => new Map(m).set(p, rows)); },
        (e) => { if (gen === generation.current) setError(e instanceof Error ? e.message : String(e)); },
      );
    }
  }, [engine, table, version, rebuilding, total, firstPage, lastPage]);

  const rows: ReactNode[] = [];
  for (let i = first; i <= last; i++) {
    const row = pages.get(Math.floor(i / PAGE_SIZE))?.[i % PAGE_SIZE];
    rows.push(
      <div key={i} className="odx-grid__row" role="row" style={{ top: i * ROW_HEIGHT, height: ROW_HEIGHT }}>
        <div className="odx-grid__cell odx-grid__rownum" role="rowheader">{i + 1}</div>
        {columns.map((c) => {
          const text = row ? cellText(row[c.name]) : '';
          return (
            <div key={c.name} role="gridcell" className={`odx-grid__cell${NUMERIC.has(c.type) ? ' odx-grid__cell--num' : ''}${row && (row[c.name] === null || row[c.name] === undefined) ? ' odx-grid__null' : ''}`} title={text || undefined}>
              {text}
            </div>
          );
        })}
      </div>,
    );
  }

  return (
    <div className="odx-grid-wrap">
      {error && <div className="odx-grid__error"><Banner tone="error" title="Could not read this table">{error}</Banner></div>}
      <div
        ref={scroller} className="odx-grid" tabIndex={0} role="region" aria-label={`${table} data`} onScroll={measure}
        style={{ ['--odx-grid-cols' as string]: `64px repeat(${columns.length}, minmax(140px, 220px))` }}
      >
        <div className="odx-grid__inner" role="grid" aria-rowcount={total} aria-colcount={columns.length + 1}>
          <div className="odx-grid__head" role="row" style={{ height: ROW_HEIGHT * 1.5 }}>
            <div className="odx-grid__cell odx-grid__rownum" role="columnheader" aria-label="Row number">#</div>
            {columns.map((c) => (
              <div key={c.name} className={`odx-grid__cell odx-grid__headcell${NUMERIC.has(c.type) ? ' odx-grid__cell--num' : ''}`} role="columnheader" title={c.problem}>
                <span className="odx-grid__name">{c.name}</span>
                <span className="odx-grid__type">{TYPE_LABELS[c.type]}</span>
                {headerExtra?.(c.name)}
              </div>
            ))}
          </div>
          <div className="odx-grid__body" role="rowgroup" style={{ height: count * ROW_HEIGHT }}>{rows}</div>
        </div>
      </div>
    </div>
  );
}
