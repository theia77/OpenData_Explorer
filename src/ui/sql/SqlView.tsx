import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Play, Save, Table2 } from '../icons';
import type { LoadedProject } from '../../app/loadProject';
import { checkNewTableName } from '../../data/dataset';
import { addQueryTable, PREVIEW_ROWS, runQuery, type QueryResult } from '../../data/sql';
import { Banner, Button, Dialog, Spinner } from '../kit';

/** What the SQL view keeps while the user visits other views: the query text and the last run's result. */
export interface SqlState {
  text: string;
  /** The last run: its SQL and what it gave. */
  run?: { sql: string; result: QueryResult };
}

/** The query shown before anything is typed: the first table's rows, or a constant while there are no tables. */
const NO_TABLE_SQL = 'SELECT 42 AS answer';
const starterSql = (project: LoadedProject): string => {
  const first = project.model.tables[0]?.name;
  return first ? `SELECT *\nFROM ${sqlName(first)}\nLIMIT 100` : NO_TABLE_SQL;
};

export const initialSql = (project: LoadedProject): SqlState => ({ text: starterSql(project) });

const RESERVED = new Set([
  'all', 'and', 'any', 'as', 'asc', 'between', 'by', 'case', 'cast', 'check', 'column', 'create', 'cross', 'default', 'desc', 'distinct',
  'else', 'end', 'except', 'false', 'for', 'from', 'full', 'group', 'having', 'in', 'inner', 'intersect', 'into', 'is', 'join', 'left',
  'like', 'limit', 'natural', 'not', 'null', 'offset', 'on', 'or', 'order', 'outer', 'right', 'select', 'table', 'then', 'to', 'true',
  'union', 'using', 'when', 'where', 'window', 'with',
]);
/** A table or column name as SQL: bare when it is a plain lower-case identifier, else quoted. */
export function sqlName(name: string): string {
  return /^[a-z_][a-z0-9_]*$/.test(name) && !RESERVED.has(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

const NUMERIC_TYPE = /^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT|FLOAT|DOUBLE|DECIMAL|BIGNUM|VARINT)/;
const nf = new Intl.NumberFormat('en-US');

interface Props {
  project: LoadedProject;
  state: SqlState;
  onState: (next: SqlState | ((s: SqlState) => SqlState)) => void;
  /** The dataset gained a table (Save as table). */
  onSaved: () => void;
}

/**
 * The SQL view of an imported dataset: the tables and their columns (click to insert a name), an editor with line
 * numbers, Run (Ctrl+Enter), the first 1,000 rows of the result as DuckDB shows them, and Save as table.
 */
export function SqlView({ project, state, onState, onSaved }: Props) {
  const ds = project.dataset;
  const area = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const [running, setRunning] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string>();
  const runSeq = useRef(0);
  // Data added after the view was first set up: swap the no-table placeholder for the first table, if it is untouched.
  const starter = starterSql(project);
  useEffect(() => {
    if (state.text === NO_TABLE_SQL && starter !== NO_TABLE_SQL) onState((s) => (s.text === NO_TABLE_SQL ? { ...s, text: starter } : s));
  }, [starter, state.text, onState]);

  const lines = Math.max(1, state.text.split('\n').length);
  const result = state.run?.result;
  const status = running ? 'Running…'
    : !result ? ''
      : !result.ok ? 'The query failed'
        : result.more ? `Showing the first ${nf.format(PREVIEW_ROWS)} rows`
          : `${nf.format(result.rows.length)} ${result.rows.length === 1 ? 'row' : 'rows'}`;

  const run = async () => {
    if (running) return;
    const sql = state.text;
    const seq = ++runSeq.current;
    setRunning(true);
    setSaved(undefined);
    try {
      const r = await runQuery(project.engine, sql);
      if (seq === runSeq.current) onState((s) => ({ ...s, run: { sql, result: r } }));
    } finally {
      if (seq === runSeq.current) setRunning(false);
    }
  };
  const insert = (text: string) => {
    const el = area.current;
    const at = el?.selectionStart ?? state.text.length;
    const end = el?.selectionEnd ?? state.text.length;
    onState((s) => ({ ...s, text: s.text.slice(0, at) + text + s.text.slice(end) }));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + text.length, at + text.length);
    });
  };
  const toggle = (table: string) => setOpen((o) => {
    const next = new Set(o);
    if (next.has(table)) next.delete(table); else next.add(table);
    return next;
  });

  return (
    <div className="odx-sql">
      <nav className="odx-tables odx-sql__tables" aria-label="Tables and columns">
        <h2 className="odx-tables__title">Tables</h2>
        <ul className="odx-tables__list">
          {project.model.tables.map((t) => {
            const expanded = open.has(t.name);
            return (
              <li key={t.name}>
                <div className="odx-sql__tablerow">
                  <button
                    type="button" className="odx-sql__twisty" aria-expanded={expanded}
                    aria-label={`${expanded ? 'Hide' : 'Show'} columns of ${t.name}`} onClick={() => toggle(t.name)}
                  >
                    {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                  </button>
                  <button
                    type="button" className="odx-tables__item odx-sql__insert" aria-label={`Insert table ${t.name}`}
                    title={`Insert ${sqlName(t.name)}`} onClick={() => insert(sqlName(t.name))}
                  >
                    <Table2 size={14} aria-hidden="true" className="odx-sql__icon" />
                    <span className="odx-tables__name">{t.name}</span>
                  </button>
                </div>
                {expanded && (
                  <ul className="odx-sql__columns">
                    {t.columns.filter((c) => !c.isHidden).map((c) => (
                      <li key={c.name}>
                        <button
                          type="button" className="odx-tables__item odx-sql__insert odx-sql__column" aria-label={`Insert column ${c.name}`}
                          title={`Insert ${sqlName(c.name)}`} onClick={() => insert(sqlName(c.name))}
                        >
                          <span className="odx-tables__name">{c.name}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
      <section className="odx-sql__main" aria-label="SQL query and results">
        <div className="odx-sql__toolbar">
          <Button variant="primary" size="sm" icon={<Play size={14} aria-hidden="true" />} busy={running} title="Run (Ctrl+Enter)" onClick={() => void run()}>
            Run
          </Button>
          <Button
            size="sm" icon={<Save size={14} aria-hidden="true" />} disabled={!ds || running || !result?.ok}
            title={result?.ok ? 'Save the whole result as a new table' : 'Run a query first'} onClick={() => setSaving(true)}
          >
            Save as table
          </Button>
          <span className="odx-sql__status" aria-live="polite">{running ? <Spinner size={14} label="Running the query" /> : null}{status}</span>
        </div>
        <div className="odx-sql__editor">
          <div ref={gutter} className="odx-sql__gutter" aria-hidden="true" data-testid="sql-gutter">
            {Array.from({ length: lines }, (_, i) => <div key={i}>{i + 1}</div>)}
          </div>
          <textarea
            ref={area} className="odx-sql__text" aria-label="SQL query" aria-describedby="odx-sql-help" spellCheck={false}
            autoCapitalize="off" autoComplete="off" wrap="off" value={state.text}
            onChange={(e) => { const text = e.target.value; onState((s) => ({ ...s, text })); }}
            onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void run(); } }}
          />
        </div>
        <p id="odx-sql-help" className="odx-sql__help">
          Ctrl+Enter runs the query. One SELECT query at a time (it may start with WITH); it reads this project&apos;s tables and nothing leaves your browser.
        </p>
        {saved && (
          <div className="odx-sql__banner">
            <Banner tone="success" onDismiss={() => setSaved(undefined)}>
              Table {saved} added. It is in the Data view and the Data pane of the Report view.
            </Banner>
          </div>
        )}
        {result && !result.ok && (
          <div className="odx-sql__banner">
            <Banner tone="error" title="The query failed"><pre className="odx-sql__error">{result.reason}</pre></Banner>
          </div>
        )}
        {result?.ok && <ResultGrid result={result} />}
        {!result && <p className="odx-sql__empty">Run a query to see its result here.</p>}
      </section>
      {ds && state.run?.result.ok && (
        <SaveDialog
          open={saving} sql={state.run.sql} more={state.run.result.more}
          defaultName={nextName((n) => checkNewTableName(ds, n) === undefined)}
          onClose={() => setSaving(false)}
          onSubmit={async (name) => {
            const r = await addQueryTable(ds, name, state.run!.sql);
            if (!r.ok) return r.reason;
            setSaving(false);
            setSaved(r.table.name);
            onSaved();
            return undefined;
          }}
        />
      )}
    </div>
  );
}

function nextName(free: (n: string) => boolean): string {
  for (let n = 1; ; n++) if (free(`Query${n}`)) return `Query${n}`;
}

function ResultGrid({ result }: { result: Extract<QueryResult, { ok: true }> }) {
  const numeric = result.columns.map((c) => NUMERIC_TYPE.test(c.type));
  return (
    <div className="odx-sql__results" role="region" aria-label="Query results" tabIndex={0}>
      <table className="odx-sql__table">
        <thead>
          <tr>
            <th scope="col" className="odx-sql__rownum">#</th>
            {result.columns.map((c, i) => (
              <th key={i} scope="col" className={numeric[i] ? 'odx-sql__num' : undefined}>
                <span className="odx-sql__colname">{c.name}</span>
                <span className="odx-sql__coltype">{c.type}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, r) => (
            <tr key={r}>
              <th scope="row" className="odx-sql__rownum">{r + 1}</th>
              {row.map((v, i) => (
                <td key={i} className={[numeric[i] ? 'odx-sql__num' : '', v === null ? 'odx-sql__null' : ''].filter(Boolean).join(' ') || undefined} title={v ?? 'NULL'}>
                  {v ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {result.rows.length === 0 && <p className="odx-sql__empty">The query returned no rows.</p>}
    </div>
  );
}

function SaveDialog({ open, sql, more, defaultName, onClose, onSubmit }: {
  open: boolean; sql: string; more: boolean; defaultName: string; onClose: () => void;
  onSubmit: (name: string) => Promise<string | undefined>;
}) {
  const [name, setName] = useState(defaultName);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setName(defaultName);
    setError(undefined);
    setBusy(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const reason = await onSubmit(name);
    setBusy(false);
    if (reason !== undefined) setError(reason);
  };
  return (
    <Dialog
      open={open} title="Save result as table" onClose={() => { if (!busy) onClose(); }}
      actions={(
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={() => void submit()}>Save</Button>
        </>
      )}
    >
      <form className="odx-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="odx-form__field">
          Table name
          <input className="odx-input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" aria-invalid={error ? true : undefined} />
        </label>
        <p className="odx-dialog__text">
          {more ? 'Every row of the result is saved, not only the 1,000 shown. ' : ''}
          The new table is a copy of the result now: it can be shaped, charted and queried like any other table, and it doesn&apos;t
          change when the tables it reads change.
        </p>
        <pre className="odx-sql__preview" aria-label="Query">{sql}</pre>
        {error && <div role="alert" className="odx-measure__error">{error}</div>}
      </form>
    </Dialog>
  );
}
