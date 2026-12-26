import { useState, type ReactNode } from 'react';
import { Plus, X } from '../icons';
import type { StepResult } from '../../data/dataset';
import { GROUP_LABELS, groupTakes, type DataColumn, type GroupFn, type GroupValue, type Step } from '../../data/steps';
import type { DataType } from '../../model/types';
import { Button, Dialog, IconButton } from '../kit';
import { useSubmit } from './ColumnMenu';

// The dialogs of the cleaning steps that need more than a click. Each hands over one step.

interface Props {
  columns: DataColumn[];
  /** Runs the step; the dialog closes on success and shows the reason on failure. */
  onSubmit: (step: Step) => Promise<StepResult>;
  onClose: () => void;
}
interface ColumnProps extends Props { column: string }

function StepDialog({ title, action, text, step, onSubmit, onClose, children }: {
  title: string; action: string; text: string; children: ReactNode;
  /** Undefined while something still has to be chosen. */
  step: Step | undefined;
  onSubmit: Props['onSubmit']; onClose: () => void;
}) {
  const { error, busy, submit } = useSubmit(onSubmit);
  const go = () => { if (step) void submit(step); };
  return (
    <Dialog
      open title={title} onClose={() => { if (!busy) onClose(); }}
      actions={(
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!step} onClick={go}>{action}</Button>
        </>
      )}
    >
      <form className="odx-form odx-merge" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <p className="odx-dialog__text">{text}</p>
        {children}
        {error && <div role="alert" className="odx-measure__error">{error}</div>}
        {/* Enter in a field sends the form; the button that is seen sits outside it. */}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="odx-form__field">
      {label}
      <input className="odx-input" value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
    </label>
  );
}

/** `base`, or `base 2`, `base 3`, ...: the first name no column has. */
function freeColumn(base: string, columns: DataColumn[]): string {
  const used = new Set(columns.map((c) => c.name.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

const DELIMITERS: [value: string, label: string][] = [
  [',', 'Comma ,'], [' ', 'Space'], ['-', 'Hyphen -'], ['/', 'Slash /'], [';', 'Semicolon ;'], [':', 'Colon :'], ['_', 'Underscore _'], ['|', 'Bar |'],
];
const OTHER = 'other';

export function SplitDialog({ column, columns, onSubmit, onClose }: ColumnProps) {
  const [choice, setChoice] = useState(',');
  const [other, setOther] = useState('');
  const [at, setAt] = useState<'first' | 'last'>('first');
  const [first, setFirst] = useState(() => freeColumn(`${column} 1`, columns));
  const [second, setSecond] = useState(() => freeColumn(`${column} 2`, columns));
  const by = choice === OTHER ? other : choice;
  return (
    <StepDialog
      title={`Split ${column}`} action="Split" onSubmit={onSubmit} onClose={onClose}
      text={`Adds two columns: the text before and the text after. ${column} itself stays.`}
      step={by === '' ? undefined : { kind: 'split', column, by, at, to: [first, second] }}
    >
      <div className="odx-merge__tables">
        <label className="odx-form__field">
          Split at
          <select className="odx-input" value={choice} onChange={(e) => setChoice(e.target.value)}>
            {DELIMITERS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            <option value={OTHER}>Something else</option>
          </select>
        </label>
        <label className="odx-form__field">
          If there are several
          <select className="odx-input" value={at} onChange={(e) => setAt(e.target.value as 'first' | 'last')}>
            <option value="first">Use the first</option>
            <option value="last">Use the last</option>
          </select>
        </label>
      </div>
      {choice === OTHER && <Field label="Text to split at" value={other} onChange={setOther} />}
      <div className="odx-merge__tables">
        <Field label="Name of the first part" value={first} onChange={setFirst} />
        <Field label="Name of the second part" value={second} onChange={setSecond} />
      </div>
    </StepDialog>
  );
}

const EXAMPLES: Partial<Record<DataType, string>> = { dateTime: 'Write dates like 2025-01-31. ', boolean: 'Write True or False. ' };

export function ReplaceDialog({ column, columns, onSubmit, onClose }: ColumnProps) {
  const type = columns.find((c) => c.name === column)?.type ?? 'string';
  const [find, setFind] = useState('');
  const [put, setPut] = useState('');
  const [whole, setWhole] = useState(false);
  const text = type === 'string';
  return (
    <StepDialog
      title={`Replace values in ${column}`} action="Replace" onSubmit={onSubmit} onClose={onClose}
      text={`${EXAMPLES[type] ?? ''}Leave a box empty to mean a blank cell.`}
      step={find === '' && put === '' ? undefined : { kind: 'replace', column, find, with: put, whole: !text || whole || find === '' }}
    >
      <Field label="Find" value={find} onChange={setFind} />
      <Field label="Replace with" value={put} onChange={setPut} />
      {text && (
        <label className="odx-append__table">
          <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} />
          Only when it is the whole cell
        </label>
      )}
    </StepDialog>
  );
}

function Picks({ legend, columns, picked, onChange }: { legend: string; columns: DataColumn[]; picked: string[]; onChange: (next: string[]) => void }) {
  return (
    <fieldset className="odx-merge__keys">
      <legend className="odx-merge__legend">{legend}</legend>
      <div className="odx-clean__picks">
        {columns.map((c) => (
          <label key={c.name} className="odx-append__table">
            <input
              type="checkbox" checked={picked.includes(c.name)}
              // In the table's order, whatever order they were ticked in.
              onChange={(e) => onChange(columns.map((x) => x.name).filter((n) => (n === c.name ? e.target.checked : picked.includes(n))))}
            />
            {c.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function UnpivotDialog({ columns, onSubmit, onClose }: Props) {
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState(() => freeColumn('Name', columns));
  const [value, setValue] = useState(() => freeColumn('Value', columns));
  return (
    <StepDialog
      title="Columns to rows" action="Turn into rows" onSubmit={onSubmit} onClose={onClose}
      text="For tables with a column for each month or year. The ticked columns become two: one with the column's name, one with its value. Blank cells make no row."
      step={picked.length ? { kind: 'unpivot', columns: picked, name, value } : undefined}
    >
      <Picks legend="Columns to turn into rows" columns={columns} picked={picked} onChange={setPicked} />
      <div className="odx-merge__tables">
        <Field label="Name for the column names" value={name} onChange={setName} />
        <Field label="Name for the values" value={value} onChange={setValue} />
      </div>
    </StepDialog>
  );
}

type Line = GroupValue & { /** The user wrote the name, so it no longer follows the choice. */ named?: boolean };
const lineName = (l: Line) => (l.fn === 'count' ? 'Count' : `${GROUP_LABELS[l.fn]} of ${l.column}`);

export function GroupDialog({ columns, onSubmit, onClose }: Props) {
  const [by, setBy] = useState<string[]>([]);
  const [lines, setLines] = useState<Line[]>([{ fn: 'count', to: 'Count' }]);
  const set = (i: number, change: Partial<Line>) => setLines((ls) => ls.map((l, j) => {
    if (i !== j) return l;
    const next = { ...l, ...change };
    const fits = columns.filter((c) => groupTakes(next.fn, c.type));
    if (next.fn === 'count') delete next.column;
    else if (!fits.some((c) => c.name === next.column)) next.column = (fits.find((c) => !by.includes(c.name)) ?? fits[0]).name;
    return next.named ? next : { ...next, to: lineName(next) };
  }));
  const fns = (Object.keys(GROUP_LABELS) as GroupFn[]).filter((fn) => fn === 'count' || columns.some((c) => groupTakes(fn, c.type)));
  return (
    <StepDialog
      title="Group rows" action="Group" onSubmit={onSubmit} onClose={onClose}
      text="Makes one row for each different value of the ticked columns. Columns that are neither ticked nor summarised go."
      step={by.length ? { kind: 'groupBy', by, values: lines.map(({ fn, column, to }) => ({ fn, ...(column === undefined ? {} : { column }), to })) } : undefined}
    >
      <Picks legend="Group by" columns={columns} picked={by} onChange={setBy} />
      <fieldset className="odx-merge__keys">
        <legend className="odx-merge__legend">Summaries</legend>
        {lines.map((l, i) => (
          <div key={i} className="odx-merge__pair odx-clean__line">
            <select className="odx-input" aria-label={`Summary ${i + 1}`} value={l.fn} onChange={(e) => set(i, { fn: e.target.value as GroupFn })}>
              {fns.map((fn) => <option key={fn} value={fn}>{GROUP_LABELS[fn]}</option>)}
            </select>
            {l.fn !== 'count' && (
              <select className="odx-input" aria-label={`Column of summary ${i + 1}`} value={l.column} onChange={(e) => set(i, { column: e.target.value })}>
                {columns.filter((c) => groupTakes(l.fn, c.type)).map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
              </select>
            )}
            <input
              className="odx-input" aria-label={`Name of summary ${i + 1}`} value={l.to} autoComplete="off"
              onChange={(e) => set(i, { to: e.target.value, named: true })}
            />
            <IconButton label={`Remove summary ${i + 1}`} icon={<X size={14} aria-hidden="true" />} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} />
          </div>
        ))}
        <Button
          size="sm" variant="subtle" icon={<Plus size={14} aria-hidden="true" />}
          onClick={() => {
            const number = columns.find((c) => groupTakes('sum', c.type) && !by.includes(c.name) && !lines.some((l) => l.column === c.name));
            const next: Line = number ? { fn: 'sum', column: number.name, to: '' } : { fn: 'count', to: '' };
            setLines((ls) => [...ls, { ...next, to: lineName(next) }]);
          }}
        >
          Add summary
        </Button>
      </fieldset>
    </StepDialog>
  );
}
