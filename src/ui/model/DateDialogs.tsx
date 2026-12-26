import { useEffect, useState } from 'react';
import { addComparisons, comparableValues, COMPARISONS, dateColumns, dateTables, makeDateTable } from '../../data/dateTable';
import { markDateTable, unmarkDateTable } from '../../data/newTable';
import type { Dataset } from '../../data/dataset';
import type { ColumnRef } from '../../data/relationships';
import { Button, Dialog } from '../kit';

interface Props { open: boolean; ds: Dataset; onClose: () => void }

/** Makes a table of every day, related to the date column chosen for each table. */
export function DateTableDialog({ open, ds, onClose, onDone }: Props & { onDone: (table: string, notRelated: string[]) => void }) {
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const calendars = dateTables(ds);
  const tables = dateColumns(ds).filter((t) => !calendars.some((c) => c.table === t.table));
  useEffect(() => {
    if (!open) return;
    setPicks(Object.fromEntries(tables.map((t) => [t.table, t.columns[0]])));
    setError(undefined);
    setBusy(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen: ColumnRef[] = tables.filter((t) => picks[t.table]).map((t) => ({ table: t.table, column: picks[t.table] }));
  const submit = async () => {
    if (busy || chosen.length === 0) return;
    setBusy(true);
    setError(undefined);
    const r = await makeDateTable(ds, chosen);
    setBusy(false);
    if (r.ok) onDone(r.table, r.notRelated);
    else setError(r.reason);
  };
  return (
    <Dialog
      open={open} title="Date table" onClose={() => { if (!busy) onClose(); }}
      actions={(
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={chosen.length === 0} onClick={() => void submit()}>Create</Button>
        </>
      )}
    >
      <form className="odx-form odx-merge" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="odx-dialog__text">
          A date table lists every day once, with its year, quarter and month. Use its fields on axes and in slicers, and for time comparisons.
        </p>
        {tables.length === 0 && <p className="odx-merge__hint">None of your tables has a date column to relate. Set a column's type to Date/time in the Data view first.</p>}
        {tables.map((t) => (
          <label key={t.table} className="odx-form__field">
            {`Date of ${t.table}`}
            <select className="odx-input" value={picks[t.table] ?? ''} onChange={(e) => setPicks({ ...picks, [t.table]: e.target.value })}>
              {t.columns.map((c) => <option key={c} value={c}>{c}</option>)}
              <option value="">Leave this table out</option>
            </select>
          </label>
        ))}
        {error && <div role="alert" className="odx-measure__error">{error}</div>}
      </form>
    </Dialog>
  );
}

/** Makes measures that compare a value over time, over a date table. */
export function TimeComparisonDialog({ open, ds, onClose, onDone, onMakeDates }: Props & { onDone: (added: string[], problems: string[]) => void; onMakeDates: () => void }) {
  const calendars = dateTables(ds);
  const [cal, setCal] = useState(0);
  const [value, setValue] = useState(0);
  const [ids, setIds] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setCal(0);
    setValue(0);
    setIds(['ytd', 'ly', 'ly-percent']);
    setError(undefined);
    setBusy(false);
  }, [open]);
  const dates = calendars[cal];
  const values = open && dates ? comparableValues(ds, dates) : [];
  const ready = dates !== undefined && values[value] !== undefined && ids.length > 0;
  const submit = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setError(undefined);
    const r = await addComparisons(ds, values[value], dates, ids);
    setBusy(false);
    if (r.added.length > 0) onDone(r.added, r.problems);
    else setError(r.problems.join(' '));
  };
  return (
    <Dialog
      open={open} title="Time comparison" onClose={() => { if (!busy) onClose(); }}
      actions={(
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          {dates
            ? <Button variant="primary" busy={busy} disabled={!ready} onClick={() => void submit()}>Create</Button>
            : <Button variant="primary" onClick={onMakeDates}>Make a date table</Button>}
        </>
      )}
    >
      {!dates ? (
        <p className="odx-dialog__text">Comparing over time needs a date table related to your data. The app can make one from your date columns.</p>
      ) : (
        <form className="odx-form odx-merge" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <p className="odx-dialog__text">{`Each comparison becomes a measure. Show it by the fields of ${dates.table}: by another date column it would come out blank or wrong.`}</p>
          {calendars.length > 1 && (
            <label className="odx-form__field">
              Date table
              <select className="odx-input" value={cal} onChange={(e) => { setCal(Number(e.target.value)); setValue(0); }}>
                {calendars.map((c, i) => <option key={i} value={i}>{`${c.table}, ${c.column}`}</option>)}
              </select>
            </label>
          )}
          <label className="odx-form__field">
            Value
            <select className="odx-input" value={value} onChange={(e) => setValue(Number(e.target.value))}>
              {values.map((v, i) => <option key={i} value={i}>{v.kind === 'measure' ? v.name : `Sum of ${v.name} (${v.table})`}</option>)}
            </select>
          </label>
          <fieldset className="odx-relation__side">
            <legend className="odx-merge__legend">Compare</legend>
            {COMPARISONS.map((c) => (
              <label key={c.id} className="odx-filter__value">
                <input type="checkbox" checked={ids.includes(c.id)} onChange={(e) => setIds(e.target.checked ? [...ids, c.id] : ids.filter((x) => x !== c.id))} />
                {c.label}
              </label>
            ))}
          </fieldset>
          {error && <div role="alert" className="odx-measure__error">{error}</div>}
        </form>
      )}
    </Dialog>
  );
}

/** Marks a table of your own as a date table, or takes the mark away. */
export function MarkDateDialog({ open, ds, onClose, onDone }: Props & { onDone: (message: string) => void }) {
  const tables = dateColumns(ds);
  const [table, setTable] = useState('');
  const [column, setColumn] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const choose = (name: string | undefined) => {
    const t = tables.find((x) => x.table === name);
    setTable(t?.table ?? '');
    setColumn(ds.dateMarks?.find((m) => m.table === t?.table)?.column ?? t?.columns[0] ?? '');
    setError(undefined);
  };
  useEffect(() => {
    if (!open) return;
    choose(ds.dateMarks?.[0]?.table ?? tables[0]?.table);
    setBusy(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const marked = ds.dateMarks?.some((m) => m.table === table) ?? false;
  const submit = async () => {
    if (busy || !table) return;
    setBusy(true);
    setError(undefined);
    const r = await markDateTable(ds, { table, column });
    setBusy(false);
    if (r.ok) onDone(`${table} is marked as a date table by ${column}.`);
    else setError(r.reason);
  };
  return (
    <Dialog
      open={open} title="Mark as date table" onClose={() => { if (!busy) onClose(); }}
      actions={(
        <>
          {marked && <Button disabled={busy} onClick={() => { unmarkDateTable(ds, table); onDone(`${table} is no longer marked as a date table.`); }}>Remove the mark</Button>}
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!table} onClick={() => void submit()}>Mark</Button>
        </>
      )}
    >
      <form className="odx-form odx-merge" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="odx-dialog__text">Use a date table of your own for time comparisons. Its date column needs every day from the first to the last once, without blanks or times.</p>
        {tables.length === 0 ? <p className="odx-merge__hint">None of your tables has a date column. Set a column&apos;s type to Date/time in the Data view first.</p> : (
          <>
            <label className="odx-form__field">
              Table
              <select className="odx-input" value={table} onChange={(e) => choose(e.target.value)}>
                {tables.map((t) => <option key={t.table} value={t.table}>{t.table}</option>)}
              </select>
            </label>
            <label className="odx-form__field">
              Date column
              <select className="odx-input" value={column} onChange={(e) => { setColumn(e.target.value); setError(undefined); }}>
                {tables.find((t) => t.table === table)?.columns.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          </>
        )}
        {error && <div role="alert" className="odx-measure__error">{error}</div>}
      </form>
    </Dialog>
  );
}
