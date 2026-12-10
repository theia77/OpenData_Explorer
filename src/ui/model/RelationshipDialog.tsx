import { useEffect, useState } from 'react';
import type { Dataset } from '../../data/dataset';
import { addRelationship, type ColumnRef } from '../../data/relationships';
import type { Relationship } from '../../model/types';
import { Button, Dialog } from '../kit';

interface Props {
  open: boolean;
  ds: Dataset;
  /** A column to start from, as the many side. */
  from?: ColumnRef;
  onClose: () => void;
  onDone: (r: Relationship) => void;
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A one side for `many`: another table's column of the same name, else that of an "id"-like name, else the first. */
function guessOne(ds: Dataset, many: ColumnRef): ColumnRef {
  const others = ds.tables.filter((t) => !eq(t.name, many.table));
  for (const t of others) {
    const c = t.columns.find((x) => eq(x.name, many.column));
    if (c) return { table: t.name, column: c.name };
  }
  const t = others[0];
  if (!t) return { table: '', column: '' };
  const id = t.columns.find((c) => /^(id|key|code)$/i.test(c.name));
  return { table: t.name, column: (id ?? t.columns[0])?.name ?? '' };
}

/**
 * New relationship: a column of one table (the "many" side, any values) and the matching column of another (the
 * "one" side, each value once). The app checks the data and says why when it can't be made.
 */
export function RelationshipDialog({ open, ds, from, onClose, onDone }: Props) {
  const [many, setMany] = useState<ColumnRef>({ table: '', column: '' });
  const [one, setOne] = useState<ColumnRef>({ table: '', column: '' });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const first = ds.tables[0];
    const start = from ?? { table: first?.name ?? '', column: first?.columns[0]?.name ?? '' };
    setMany(start);
    setOne(guessOne(ds, start));
    setError(undefined);
    setBusy(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const columnsOf = (table: string) => ds.tables.find((t) => t.name === table)?.columns ?? [];
  const pickTable = (side: 'many' | 'one', table: string) => {
    const column = columnsOf(table)[0]?.name ?? '';
    if (side === 'many') setMany({ table, column });
    else setOne({ table, column });
    setError(undefined);
  };
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await addRelationship(ds, many, one);
    setBusy(false);
    if (!r.ok) { setError(r.reason); return; }
    onDone(r.relationship);
  };
  const side = (label: string, value: ColumnRef, which: 'many' | 'one') => (
    <fieldset className="odx-relation__side">
      <legend className="odx-merge__legend">{label}</legend>
      <div className="odx-merge__tables">
        <label className="odx-form__field">
          Table
          <select className="odx-input" aria-label={`${which === 'many' ? 'Many' : 'One'} side table`} value={value.table} onChange={(e) => pickTable(which, e.target.value)}>
            {ds.tables.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
          </select>
        </label>
        <label className="odx-form__field">
          Column
          <select
            className="odx-input" aria-label={`${which === 'many' ? 'Many' : 'One'} side column`} value={value.column}
            onChange={(e) => { (which === 'many' ? setMany : setOne)({ table: value.table, column: e.target.value }); setError(undefined); }}
          >
            {columnsOf(value.table).map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
          </select>
        </label>
      </div>
    </fieldset>
  );

  return (
    <Dialog
      open={open} title="New relationship" onClose={() => { if (!busy) onClose(); }}
      actions={(
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={() => void submit()}>Create</Button>
        </>
      )}
    >
      <form className="odx-form odx-merge" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="odx-dialog__text">
          Relate two tables so that visuals can use their fields together. Filters flow from the one side to the many side.
        </p>
        {side('Many side: the column whose values repeat (for example, the customer of each order)', many, 'many')}
        {side('One side: the column that lists each value once (for example, the customer list)', one, 'one')}
        <p className="odx-merge__hint">
          Both columns need the same type. Text keys match ignoring case. Rows whose key has no match, or is blank, are shown as (Blank).
        </p>
        {error && <div role="alert" className="odx-measure__error">{error}</div>}
      </form>
    </Dialog>
  );
}
