import { useEffect, useRef, useState, type Ref } from 'react';
import { ColumnSplit, FillDown, Formats, MoreVertical, Pencil, Replace, RowsDismiss, Trash2, Type } from '../icons';
import type { StepResult } from '../../data/dataset';
import { TYPE_LABELS } from '../../data/steps';
import type { DataType } from '../../model/types';
import { Banner, Button, Dialog, IconButton, Menu } from '../kit';

interface MenuProps {
  column: string;
  buttonRef: Ref<HTMLButtonElement>;
  onRename: () => void;
  onRemove: () => void;
  onChangeType: () => void;
  onSplit: () => void;
  onReplace: () => void;
  onFillDown: () => void;
  onRemoveDuplicates: () => void;
  /** How visuals show the column; absent for text. */
  onFormat?: () => void;
  /** Only text can be split. */
  isText: boolean;
}

/** The options button in a column header and its menu: the steps that work on one column. */
export function ColumnMenu({ column, buttonRef, isText, onRename, onRemove, onChangeType, onFormat, onSplit, onReplace, onFillDown, onRemoveDuplicates }: MenuProps) {
  return (
    <Menu
      align="end" fixed
      items={[
        { label: 'Rename', icon: <Pencil size={16} aria-hidden="true" />, onSelect: onRename },
        { label: 'Remove', icon: <Trash2 size={16} aria-hidden="true" />, onSelect: onRemove },
        { label: 'Change type', icon: <Type size={16} aria-hidden="true" />, onSelect: onChangeType },
        ...(onFormat ? [{ label: 'Format', icon: <Formats size={16} aria-hidden="true" />, onSelect: onFormat }] : []),
        { label: 'Split column', icon: <ColumnSplit size={16} aria-hidden="true" />, onSelect: onSplit, disabled: !isText, divider: true },
        { label: 'Replace values', icon: <Replace size={16} aria-hidden="true" />, onSelect: onReplace },
        { label: 'Fill down', icon: <FillDown size={16} aria-hidden="true" />, onSelect: onFillDown },
        { label: 'Remove duplicates', icon: <RowsDismiss size={16} aria-hidden="true" />, onSelect: onRemoveDuplicates },
      ]}
      trigger={({ open, toggle, ref }) => (
        <IconButton
          ref={(el) => {
            if (typeof ref === 'function') ref(el);
            else if (ref) (ref as { current: HTMLButtonElement | null }).current = el;
            if (typeof buttonRef === 'function') buttonRef(el);
            else if (buttonRef) (buttonRef as { current: HTMLButtonElement | null }).current = el;
          }}
          className="odx-colmenu" label={`Column options for ${column}`} icon={<MoreVertical size={14} aria-hidden="true" />}
          onClick={toggle} aria-haspopup="menu" aria-expanded={open}
        />
      )}
    />
  );
}

interface DialogProps {
  column: string;
  /** Runs the step; the dialog closes on success and shows the reason on failure. */
  onSubmit: (value: string) => Promise<StepResult>;
  onClose: () => void;
}

export function useSubmit<T>(onSubmit: (v: T) => Promise<StepResult>) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (value: T) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await onSubmit(value);
      if (!result.ok) setError(result.reason);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  return { error, busy, submit };
}

export function RenameDialog({ column, onSubmit, onClose }: DialogProps) {
  const [value, setValue] = useState(column);
  const { error, busy, submit } = useSubmit(onSubmit);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.select(); }, []);
  return (
    <Dialog
      open title="Rename column" onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={() => void submit(value)}>Rename</Button>
        </>
      }
    >
      <div className="odx-form">
        {error && <Banner tone="error">{error}</Banner>}
        <label className="odx-form__field">
          <span>New name</span>
          <input
            ref={input} className="odx-input" value={value} onChange={(e) => setValue(e.target.value)}
            aria-invalid={error ? true : undefined}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void submit(value); } }}
          />
        </label>
      </div>
    </Dialog>
  );
}

export function ChangeTypeDialog({ column, current, onSubmit, onClose }: DialogProps & { current: DataType }) {
  const [type, setType] = useState<DataType>(current);
  const { error, busy, submit } = useSubmit(onSubmit);
  return (
    <Dialog
      open title={`Change type of ${column}`} onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={() => void submit(type)}>Change</Button>
        </>
      }
    >
      <div className="odx-form">
        {error && <Banner tone="error">{error}</Banner>}
        <div role="radiogroup" aria-label="Data type" className="odx-sheets">
          {(Object.keys(TYPE_LABELS) as DataType[]).map((t) => (
            <label key={t} className="odx-sheets__item">
              <input type="radio" name="data-type" checked={type === t} onChange={() => setType(t)} />
              <span>{TYPE_LABELS[t]}</span>
            </label>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
