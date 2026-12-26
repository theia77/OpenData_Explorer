import { useEffect, useState } from 'react';
import { addComparisons, comparableValues, COMPARISONS, dateColumns, dateTables, makeDateTable } from '../../data/dateTable';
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
