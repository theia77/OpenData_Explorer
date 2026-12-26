import { useEffect, useRef, useState } from 'react';
import type { Model } from '../../model/types';
import { SquareFunction } from '../icons';
import { Button, Dialog } from '../kit';
import { columnRef } from './MeasureDialog';

/** What the dialog makes: a column of a table (`old`: the one being changed), or a table. */
export type FormulaTarget = { kind: 'column'; table?: string; old?: { name: string; formula: string } } | { kind: 'table' };

interface Props {
  target?: FormulaTarget;
  model: Model;
  /** Makes it; gives the reason when it was refused. */
  onSubmit: (made: { table: string; name: string; formula: string }) => Promise<string | undefined>;
  onClose: () => void;
}

const TABLE_EXAMPLES: [string, string][] = [
  ['Totals', 'SUMMARIZECOLUMNS('], ['Some rows', 'FILTER('], ['Distinct values', 'VALUES('], ['Dates', 'CALENDAR(DATE(2025, 1, 1), DATE(2025, 12, 31))'], ['Typed rows', '{ ("A", 1), ("B", 2) }'],
];

/** New column / New table: a name and a DAX formula, checked by running it. */
export function FormulaDialog({ target, model, onSubmit, onClose }: Props) {
  const [name, setName] = useState('');
  const [table, setTable] = useState('');
  const [formula, setFormula] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const column = target?.kind === 'column';
  const old = target?.kind === 'column' ? target.old : undefined;
  useEffect(() => {
    if (!target) return;
    const home = (target.kind === 'column' && target.table) || model.tables[0]?.name || '';
    const taken = (n: string) => (target.kind === 'table' ? model.tables.some((t) => t.name.toLowerCase() === n.toLowerCase())
      : model.tables.some((t) => t.name === home && [...t.columns, ...t.measures].some((c) => c.name.toLowerCase() === n.toLowerCase())));
    const base = target.kind === 'table' ? 'Table' : 'Column';
    let n = 1;
    while (taken(n === 1 ? base : `${base} ${n}`)) n++;
    setTable(home);
    setName(old?.name ?? (n === 1 ? base : `${base} ${n}`));
    setFormula(old?.formula ?? '');
    setError(undefined);
    setBusy(false);
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  const columns = model.tables.find((t) => t.name === table)?.columns.filter((c) => !c.isHidden && c.name !== old?.name) ?? [];
  const insert = (text: string) => {
    const el = area.current;
    const at = el?.selectionStart ?? formula.length;
    setFormula(formula.slice(0, at) + text + formula.slice(el?.selectionEnd ?? at));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + text.length, at + text.length); });
  };
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const reason = await onSubmit({ table, name: name.trim(), formula });
    setBusy(false);
    if (reason !== undefined) setError(reason);
  };
  return (
    <Dialog
      open={target !== undefined} title={old ? 'Edit column' : column ? 'New column' : 'New table'} onClose={() => { if (!busy) onClose(); }}
      actions={(
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={() => void submit()}>{old ? 'Save' : 'Create'}</Button>
        </>
      )}
    >
      <form className="odx-form odx-measure" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="odx-measure__row">
          <label className="odx-form__field odx-measure__name">
            Name
            <input className="odx-input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </label>
          <label className="odx-form__field">
            {column ? 'Table' : 'Columns of'}
            <select className="odx-input" value={table} disabled={old !== undefined} onChange={(e) => setTable(e.target.value)}>
              {model.tables.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
            </select>
          </label>
        </div>
        <label className="odx-form__field">
          <span className="odx-measure__formula-label"><SquareFunction size={14} aria-hidden="true" /> Formula</span>
          <textarea
            ref={area} className="odx-input odx-measure__formula" rows={4} spellCheck={false} value={formula} aria-describedby="odx-formula-help"
            placeholder={column ? 'IF([Price] > 100, "High", "Low")' : 'SUMMARIZECOLUMNS(Sales[Region], "Total", SUM(Sales[Amount]))'}
            onChange={(e) => setFormula(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); } }}
          />
        </label>
        <p id="odx-formula-help" className="odx-measure__help">
          {column
            ? 'Worked out for each row from the other columns of the row, such as IF, YEAR, LEFT, ROUND or DATEDIFF. Functions given a blank give a blank. For totals, make a measure.'
            : 'A DAX formula that gives rows. The table keeps them as they are now: later changes to the tables it reads do not reach it.'}
        </p>
        {!column && (
          <div className="odx-measure__cols" role="group" aria-label="Start with">
            {TABLE_EXAMPLES.map(([label, text]) => <button key={label} type="button" className="odx-measure__col" title={text} onClick={() => insert(text)}>{label}</button>)}
          </div>
        )}
        {columns.length > 0 && (
          <div className="odx-measure__cols" role="group" aria-label={`Insert a column of ${table}`}>
            {columns.map((c) => (
              <button key={c.name} type="button" className="odx-measure__col" title={`Insert ${columnRef(table, c.name)}`} onClick={() => insert(columnRef(table, c.name))}>{c.name}</button>
            ))}
          </div>
        )}
        {error && <div role="alert" className="odx-measure__error">{error}</div>}
      </form>
    </Dialog>
  );
}
