import { useEffect, useState } from 'react';
import {
  columnFormat, columnStyle, CURRENCIES, DATE_FORMATS, deviceCurrency, deviceFormats, keepDeviceFormats, NUMBER_STYLES, setColumnFormat, setDefaultFormats,
  styleFormat, type NumberStyle, type ReportFormats,
} from '../../data/formats';
import { formatDateText, formatValue, formatWithUnits, type Grouping } from '../../format/format';
import type { Model } from '../../model/types';
import type { Report } from '../../report/types';
import { Button, Dialog } from '../kit';

const DAY = '2025-04-09';
const STYLE_LABELS: Record<NumberStyle, string> = {
  whole: 'Whole number', decimal: 'Two decimals', percent: 'Percentage', currency: 'Currency', currencyWhole: 'Currency, no decimals',
};
/** The digit style a report is drawn with: its own choice, else this device's. */
export const groupingOf = (f: ReportFormats | undefined, device: Grouping): Grouping => (f?.digits === 'indian' ? 'lakh' : f?.digits ?? device);

const Dates = ({ value, none, onChange }: { value: string; none: string; onChange: (v: string) => void }) => (
  <label className="odx-form__field">
    Dates
    <select className="odx-input" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{none}</option>
      {[...new Set([...DATE_FORMATS, ...(value ? [value] : [])])].map((f) => <option key={f} value={f}>{`${formatDateText(DAY, f)}  (${f})`}</option>)}
    </select>
  </label>
);

/** How the whole report shows numbers, money and dates, and whether new reports on this device start the same way. */
export function DefaultFormatsDialog({ open, report, device, edit, onClose }: {
  open: boolean; report: Report; device: Grouping; edit: (op: (r: Report) => Report) => void; onClose: () => void;
}) {
  const [digits, setDigits] = useState<ReportFormats['digits'] | ''>('');
  const [currency, setCurrency] = useState('');
  const [date, setDate] = useState('');
  const [keep, setKeep] = useState(false);
  useEffect(() => {
    if (!open) return;
    const f = report.formats;
    setDigits(f?.digits ?? '');
    setCurrency(f?.currency ?? '');
    setDate(f?.date ?? '');
    setKeep(deviceFormats() !== undefined);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen: ReportFormats = { ...(digits ? { digits } : {}), ...(currency ? { currency } : {}), ...(date ? { date } : {}) };
  const grouping = groupingOf(chosen, device);
  const money = styleFormat('currency', currency || deviceCurrency(navigator.language));
  const save = () => {
    edit((r) => setDefaultFormats(r, chosen));
    keepDeviceFormats(keep ? chosen : undefined);
    onClose();
  };
  const choices: { id: ReportFormats['digits'] | ''; label: string; example: string }[] = [
    { id: 'indian', label: 'Indian', example: '12,34,567 and 12.3L, 1.2Cr' },
    { id: 'international', label: 'International', example: '1,234,567 and 1.2M' },
    { id: '', label: 'As on each device', example: `here ${formatValue(1234567, '#,0', device)}` },
  ];
  return (
    <Dialog
      open={open} title="Default formats" onClose={onClose}
      actions={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Apply</Button></>}
    >
      <form className="odx-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div role="radiogroup" aria-label="Numbers" className="odx-sheets">
          {choices.map((c) => (
            <label key={c.label} className="odx-sheets__item">
              <input type="radio" name="digits" checked={digits === c.id} onChange={() => setDigits(c.id)} />
              <span>{c.label} <small>{c.example}</small></span>
            </label>
          ))}
        </div>
        <label className="odx-form__field">
          Currency
          <select className="odx-input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            <option value="">Not chosen</option>
            {CURRENCIES.map((c) => <option key={c.symbol} value={c.symbol}>{`${c.symbol}  ${c.name}`}</option>)}
          </select>
        </label>
        <Dates value={date} none="As they are (2025-04-09)" onChange={setDate} />
        <p className="odx-formats__example" aria-live="polite">
          <span>{formatValue(1234567.5, money, grouping)}</span>
          <span>{formatWithUnits(1234567.5, money, 'auto', undefined, grouping, 1234567.5)}</span>
          <span>{date ? formatDateText(DAY, date) : DAY}</span>
        </p>
        <p className="odx-formats__note">Currency is shown on the columns you give it to: in the Data view, open a column&apos;s options and choose Format.</p>
        <label className="odx-sheets__item">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          <span>Use these for new reports on this device</span>
        </label>
      </form>
    </Dialog>
  );
}

/** How one column is shown in the report's visuals. Its values stay as they are. */
export function ColumnFormatDialog({ target, report, model, grouping, edit, onClose }: {
  target?: { table: string; column: string }; report: Report; model: Model; grouping: Grouping;
  edit: (op: (r: Report) => Report) => void; onClose: () => void;
}) {
  const [as, setAs] = useState('');
  useEffect(() => { if (target) setAs(columnStyle(report.formats, target.table, target.column) ?? ''); }, [target]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!target) return null;
  const type = model.tables.find((t) => t.name === target.table)?.columns.find((c) => c.name === target.column)?.dataType;
  const currency = report.formats?.currency ?? deviceCurrency(navigator.language);
  const save = () => {
    edit((r) => setColumnFormat(r, target.table, target.column, as || undefined, currency));
    onClose();
  };
  const own = report.formats?.date;
  return (
    <Dialog
      open title={`Format of ${target.column}`} onClose={onClose}
      actions={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Apply</Button></>}
    >
      <form className="odx-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {type === 'dateTime'
          ? <Dates value={as} none={own ? `As the report's dates (${formatDateText(DAY, own)})` : 'As they are (2025-04-09)'} onChange={setAs} />
          : (
            <div role="radiogroup" aria-label="Format" className="odx-sheets">
              {['', ...NUMBER_STYLES].map((s) => (
                <label key={s} className="odx-sheets__item">
                  <input type="radio" name="number-style" checked={as === s} onChange={() => setAs(s)} />
                  <span>
                    {s === '' ? 'Automatic' : STYLE_LABELS[s as NumberStyle]}{' '}
                    {s !== '' && <small>{formatValue(s === 'percent' ? 0.123 : 1234567.5, styleFormat(s as NumberStyle, currency), grouping)}</small>}
                  </span>
                </label>
              ))}
            </div>
          )}
        <p className="odx-formats__note">This changes how {target.column} looks in visuals, not its values.</p>
      </form>
    </Dialog>
  );
}

/** Whether a column can be given a format: numbers and dates that have none of their own (a month column has). */
export const canFormat = (model: Model, report: Report, table: string, column: string): boolean => {
  const c = model.tables.find((t) => t.name === table)?.columns.find((x) => x.name === column);
  return c !== undefined && c.dataType !== 'string' && c.dataType !== 'boolean'
    && (c.formatString === undefined || c.formatString === columnFormat(report.formats, table, column, c.dataType));
};
