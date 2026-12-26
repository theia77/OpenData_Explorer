import { useEffect, useState } from 'react';
import type { Dataset } from '../../data/dataset';
import { addQuickMeasure, QUICK_KINDS, quickColumns, quickFormula, quickLabel, quickName, quickValues, type QuickKind, type QuickSpec } from '../../data/quickMeasures';
import { Button, Dialog } from '../kit';

/** Quick measure: a common calculation from a list. It shows the formula it writes, which can be edited later. */
export function QuickMeasureDialog({ open, ds, onClose, onDone }: { open: boolean; ds: Dataset; onClose: () => void; onDone: (name: string, table: string) => void }) {
  const [kind, setKind] = useState<QuickKind>('average');
  const [value, setValue] = useState(0);
  const [other, setOther] = useState(1);
  const [column, setColumn] = useState(0);
  const [item, setItem] = useState('');
  const [name, setName] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setKind('average');
    setValue(0);
    setOther(1);
    setColumn(0);
    setItem('');
    setName(undefined);
    setError(undefined);
    setBusy(false);
  }, [open]);
  const values = open ? quickValues(ds) : [];
  const columns = open ? quickColumns(ds, kind) : [];
  const about = QUICK_KINDS.find((k) => k.kind === kind)!;
  const base = values[value];
  const spec: Omit<QuickSpec, 'name'> | undefined = base && { kind, value: base, other: values[other], column: columns[column], item };
  const formula = spec && quickFormula(spec);
  const offered = spec ? quickName(spec) : '';
  const valueName = (i: number) => `${quickLabel(values[i])} (${values[i].table})`;
  const submit = async () => {
    if (busy || !spec) return;
    setBusy(true);
    setError(undefined);
    const full = name ?? offered;
    const r = await addQuickMeasure(ds, { ...spec, name: full });
    setBusy(false);
    if (r.ok) onDone(full.trim(), spec.value.table);
    else setError(r.reason);
  };
  const pickValue = (label: string, at: number, set: (i: number) => void) => (
    <label className="odx-form__field">
      {label}
      <select className="odx-input" value={at} onChange={(e) => set(Number(e.target.value))}>
        {values.map((v, i) => <option key={`${v.kind}-${v.table}-${v.name}`} value={i}>{valueName(i)}</option>)}
      </select>
    </label>
  );
  return (
    <Dialog
      open={open} title="Quick measure" onClose={() => { if (!busy) onClose(); }}
      actions={(
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!formula || 'reason' in formula} onClick={() => void submit()}>Create</Button>
        </>
      )}
    >
      {values.length === 0 ? <p className="odx-dialog__text">A quick measure needs a number column. Add a table with one first, or set a column's type in the Data view.</p> : (
        <form className="odx-form odx-merge" onSubmit={(e) => { e.preventDefault(); if (formula && 'dax' in formula) void submit(); }}>
          <label className="odx-form__field">
            Calculation
            <select className="odx-input" value={kind} onChange={(e) => { setKind(e.target.value as QuickKind); setColumn(0); setError(undefined); }}>
              {QUICK_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
            </select>
          </label>
          <p className="odx-merge__hint">{about.description}.</p>
          {pickValue(about.needs === 'value' ? 'First value' : 'Value', value, setValue)}
          {about.needs === 'value' && pickValue('Second value', Math.min(other, values.length - 1), setOther)}
          {about.needs !== 'value' && (
            <label className="odx-form__field">
              {kind === 'share' ? 'Total over all of' : 'Column'}
              <select className="odx-input" value={column} onChange={(e) => setColumn(Number(e.target.value))}>
                {columns.map((c, i) => <option key={`${c.table}-${c.name}`} value={i}>{`${c.name} (${c.table})`}</option>)}
              </select>
            </label>
          )}
          {about.needs === 'filter' && (
            <label className="odx-form__field">
              Item to count
              <input className="odx-input" value={item} onChange={(e) => setItem(e.target.value)} autoComplete="off" />
            </label>
          )}
          <label className="odx-form__field">
            Name
            <input className="odx-input" value={name ?? offered} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </label>
          <p className="odx-merge__preview" aria-label="Formula">{formula && ('dax' in formula ? formula.dax : formula.reason)}</p>
          {error && <div role="alert" className="odx-measure__error">{error}</div>}
          <button type="submit" hidden />
        </form>
      )}
    </Dialog>
  );
}
