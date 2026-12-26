import { styleFormat } from '../../data/formats';
import { useEffect, useRef, useState } from 'react';
import { SquareFunction } from '../icons';
import type { Measure, Model } from '../../model/types';
import { Button, Dialog } from '../kit';

/** Format presets of the dialog; "custom" shows a format string box. */
const formatsFor = (currency: string): { id: string; label: string; format?: string }[] => [
  { id: 'auto', label: 'Automatic' },
  { id: 'whole', label: 'Whole number (1,235)', format: '#,0' },
  { id: 'decimal', label: 'Decimal number (1,234.50)', format: '#,0.00' },
  { id: 'percent', label: 'Percentage (12.3%)', format: '0.0%' },
  { id: 'currency', label: `Currency (${currency}1,234.50)`, format: styleFormat('currency', currency) },
  { id: 'custom', label: 'Custom format string' },
];

interface Props {
  open: boolean;
  model: Model;
  /** The measure being edited; a new one otherwise. */
  measure?: Measure;
  /** The report's currency symbol. */
  currency?: string;
  /** The home table a new measure starts with. */
  table?: string;
  /** Adds or updates the measure; resolves to the reason when it was refused. */
  onSubmit: (m: Measure) => Promise<string | undefined>;
  onClose: () => void;
}

/** `Table[Column]`, quoting the table name unless it is a plain identifier. */
export function columnRef(table: string, column: string): string {
  const t = /^[A-Za-z_][A-Za-z0-9_]*$/.test(table) ? table : `'${table.replace(/'/g, "''")}'`;
  return `${t}[${column.replace(/]/g, ']]')}]`;
}

/**
 * New measure / Edit measure: name, home table, DAX formula (with the home table's columns to insert), format. The
 * measure is checked by running it; a refusal is shown in the dialog and nothing changes.
 */
export function MeasureDialog({ open, model, measure, table, onSubmit, onClose, currency = '$' }: Props) {
  const formats = formatsFor(currency);
  const [name, setName] = useState('');
  const [home, setHome] = useState('');
  const [formula, setFormula] = useState('');
  const [formatId, setFormatId] = useState('auto');
  const [custom, setCustom] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setName(measure?.name ?? nextName(model));
    setHome(measure?.table ?? table ?? model.tables[0]?.name ?? '');
    setFormula(measure?.expression ?? '');
    const preset = formats.find((f) => f.format !== undefined && f.format === measure?.formatString);
    setFormatId(measure?.formatString === undefined ? 'auto' : preset ? preset.id : 'custom');
    setCustom(measure?.formatString ?? '');
    setError(undefined);
    setBusy(false);
  }, [open, measure, table, model]);

  const columns = model.tables.find((t) => t.name === home)?.columns.filter((c) => !c.isHidden) ?? [];
  const insert = (text: string) => {
    const el = area.current;
    const at = el?.selectionStart ?? formula.length;
    const end = el?.selectionEnd ?? formula.length;
    const next = formula.slice(0, at) + text + formula.slice(end);
    setFormula(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + text.length, at + text.length);
    });
  };
  const submit = async () => {
    if (busy) return;
    const preset = formats.find((f) => f.id === formatId);
    const formatString = formatId === 'custom' ? custom.trim() || undefined : preset?.format;
    setBusy(true);
    setError(undefined);
    const reason = await onSubmit({ table: home, name, expression: formula, ...(formatString ? { formatString } : {}) });
    setBusy(false);
    if (reason !== undefined) setError(reason);
  };

  return (
    <Dialog
      open={open} title={measure ? 'Edit measure' : 'New measure'} onClose={() => { if (!busy) onClose(); }}
      actions={(
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={() => void submit()}>{measure ? 'Save' : 'Create'}</Button>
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
            Home table
            <select className="odx-input" value={home} onChange={(e) => setHome(e.target.value)}>
              {model.tables.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
            </select>
          </label>
        </div>
        <label className="odx-form__field">
          <span className="odx-measure__formula-label"><SquareFunction size={14} aria-hidden="true" /> Formula</span>
          <textarea
            ref={area} className="odx-input odx-measure__formula" rows={4} spellCheck={false} value={formula}
            placeholder="SUM(Sales[Amount])" aria-describedby="odx-measure-help"
            onChange={(e) => setFormula(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); } }}
          />
        </label>
        <p id="odx-measure-help" className="odx-measure__help">
          A DAX formula such as SUM, AVERAGE, COUNTROWS, DIVIDE or CALCULATE. Ctrl+Enter creates it.
        </p>
        {columns.length > 0 && (
          <div className="odx-measure__cols" role="group" aria-label={`Insert a column of ${home}`}>
            {columns.map((c) => (
              <button key={c.name} type="button" className="odx-measure__col" title={`Insert ${columnRef(home, c.name)}`} onClick={() => insert(columnRef(home, c.name))}>
                {c.name}
              </button>
            ))}
          </div>
        )}
        <div className="odx-measure__row">
          <label className="odx-form__field odx-measure__grow">
            Format
            <select className="odx-input" value={formatId} onChange={(e) => setFormatId(e.target.value)}>
              {formats.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
          {formatId === 'custom' && (
            <label className="odx-form__field odx-measure__grow">
              Format string
              <input className="odx-input" value={custom} placeholder="#,0.0" onChange={(e) => setCustom(e.target.value)} />
            </label>
          )}
        </div>
        {error && <div role="alert" className="odx-measure__error">{error}</div>}
      </form>
    </Dialog>
  );
}

function nextName(model: Model): string {
  const taken = new Set(model.tables.flatMap((t) => [...t.measures, ...t.columns].map((x) => x.name.toLowerCase())));
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? 'Measure' : `Measure ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}
