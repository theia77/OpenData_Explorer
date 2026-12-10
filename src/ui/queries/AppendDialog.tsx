import { useEffect, useState } from 'react';
import type { Dataset } from '../../data/dataset';
import { appendPlan, appendTables, listText } from '../../data/combine';
import { Button, Dialog } from '../kit';
import { nextTableName } from './MergeDialog';

interface Props {
  open: boolean;
  ds: Dataset;
  onClose: () => void;
  /** The append made this table. */
  onDone: (table: string) => void;
}

/**
 * Append queries: stack two or more tables into a new one, matching columns by name. Tables are stacked in the order
 * they were ticked; the preview lists the resulting columns and any column that becomes Text.
 */
export function AppendDialog({ open, ds, onClose, onDone }: Props) {
  const names = ds.tables.map((t) => t.name);
  const [chosen, setChosen] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<{ ok: boolean; lines: string[] }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setChosen(names.slice(0, 2));
    setName(nextTableName(ds, 'Append'));
    setPreview(undefined);
    setError(undefined);
    setBusy(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const key = JSON.stringify([chosen, name]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    (async () => {
      const p = await appendPlan(ds, { tables: chosen, name }).catch((e: unknown) => ({ ok: false as const, reason: String(e) }));
      if (!live) return;
      setPreview(p.ok
        ? { ok: true, lines: [`Stacks ${listText(chosen)}.`, `${p.columns.length} columns: ${p.columns.map((c) => c.name).join(', ')}.`, ...p.notes] }
        : { ok: false, lines: [p.reason] });
    })();
    return () => { live = false; };
  }, [open, key]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (t: string, on: boolean) => {
    setError(undefined);
    setChosen((c) => (on ? [...c, t] : c.filter((x) => x !== t)));
  };
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await appendTables(ds, { tables: chosen, name });
    setBusy(false);
    if (!r.ok) { setError(r.reason); return; }
    onDone(r.table.name);
  };

  return (
    <Dialog
      open={open} title="Append queries" onClose={() => { if (!busy) onClose(); }}
      actions={(
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={chosen.length < 2} onClick={() => void submit()}>Append</Button>
        </>
      )}
    >
      <form className="odx-form odx-merge" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="odx-dialog__text">
          Make a new table with the rows of two or more tables, one after another. Columns are matched by name; a table without a
          column leaves it blank.
        </p>
        <fieldset className="odx-merge__keys">
          <legend className="odx-merge__legend">Tables, stacked in the order you tick them</legend>
          {names.map((t) => {
            const at = chosen.indexOf(t);
            return (
              <label key={t} className="odx-append__table">
                <input type="checkbox" checked={at >= 0} onChange={(e) => toggle(t, e.target.checked)} />
                <span>{t}</span>
                {at >= 0 && <span className="odx-append__order" aria-hidden="true">{at + 1}</span>}
              </label>
            );
          })}
        </fieldset>
        <label className="odx-form__field">
          New table name
          <input className="odx-input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </label>
        <div className="odx-merge__preview" aria-live="polite">
          {preview ? preview.lines.map((l) => <p key={l}>{l}</p>) : <p>Checking columns&hellip;</p>}
        </div>
        {error && <div role="alert" className="odx-measure__error">{error}</div>}
      </form>
    </Dialog>
  );
}
