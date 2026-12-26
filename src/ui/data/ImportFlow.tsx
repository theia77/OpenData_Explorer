import { useRef, useState, type ReactNode } from 'react';
import type { Engine } from '../../engine/engine';
import { createDataset, importCsv, type Dataset, type ImportedTable } from '../../data/dataset';
import { startWithDeviceFormats } from '../../data/formats';
import { importSheet, readWorkbook, type SheetInfo, type Workbook } from '../../data/xlsx';
import { importKind } from '../../data/workspace';
import { Button, Dialog } from '../kit';

const OTHER_FILES = 'Only .xlsx and .csv files can be imported.';
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const bytesOf = async (f: File) => new Uint8Array(await f.arrayBuffer());

interface Pending { book: Workbook; resolve: (sheets: string[] | null) => void }

function SheetChooser({ pending }: { pending: Pending }) {
  const { book, resolve } = pending;
  const [checked, setChecked] = useState(() => new Set(book.sheets.filter((s) => !s.empty).map((s) => s.name)));
  const toggle = (s: SheetInfo) => setChecked((prev) => {
    const next = new Set(prev);
    if (next.has(s.name)) next.delete(s.name);
    else next.add(s.name);
    return next;
  });
  return (
    <Dialog
      open
      title={`Choose sheets from ${book.fileName}`}
      onClose={() => resolve(null)}
      actions={
        <>
          <Button variant="secondary" onClick={() => resolve(null)}>Cancel</Button>
          <Button variant="primary" disabled={checked.size === 0} onClick={() => resolve(book.sheets.filter((s) => checked.has(s.name)).map((s) => s.name))}>Load</Button>
        </>
      }
    >
      <ul className="odx-sheets">
        {book.sheets.map((s) => (
          <li key={s.name}>
            <label className="odx-sheets__item">
              <input type="checkbox" checked={checked.has(s.name)} disabled={s.empty} onChange={() => toggle(s)} />
              <span>{s.empty ? `${s.name} (empty)` : `${s.name} (${s.rows} rows)`}</span>
            </label>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/** Imports files into a dataset (creating one if absent); asks which sheets to load for each workbook. */
export function useImport(createEngine: () => Promise<Engine>): {
  run(files: File[], ds?: Dataset): Promise<{ dataset: Dataset; added: ImportedTable[] } | null>;
  dialog: ReactNode;
  status: string;
  error: string;
  clearError(): void;
} {
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const running = useRef(false);

  const choose = (book: Workbook) => new Promise<string[] | null>((resolve) => {
    setPending({ book, resolve: (sheets) => { setPending(null); resolve(sheets); } });
  });

  const run = async (files: File[], existing?: Dataset) => {
    if (running.current) return null;
    running.current = true;
    setError('');
    const errors: string[] = [];
    const supported = files.filter((f) => importKind(f.name) !== 'other');
    if (supported.length < files.length) errors.push(OTHER_FILES);
    let ds = existing;
    let created = false;
    const added: ImportedTable[] = [];
    try {
      if (supported.length > 0 && !ds) {
        setStatus('Starting the engine');
        ds = startWithDeviceFormats(createDataset(await createEngine()));
        created = true;
      }
      for (const file of supported) {
        try {
          setStatus(`Reading ${file.name}`);
          if (importKind(file.name) === 'csv') {
            const t = await importCsv(ds!, file.name, await bytesOf(file));
            setStatus(`Loading ${t.name}`);
            added.push(t);
          } else {
            const book = await readWorkbook(file.name, await bytesOf(file));
            const names = await choose(book);
            for (const name of names ?? []) {
              setStatus(`Loading ${name}`);
              added.push(await importSheet(ds!, book, name));
            }
          }
        } catch (e) {
          errors.push(messageOf(e));
        }
      }
    } catch (e) {
      errors.push(messageOf(e));
    } finally {
      setStatus('');
      running.current = false;
    }
    if (errors.length > 0) setError(errors.join(' '));
    if (added.length === 0) {
      if (created) await ds!.engine.close().catch(() => {});
      return null;
    }
    return { dataset: ds!, added };
  };

  return {
    run,
    dialog: pending ? <SheetChooser key={pending.book.fileName} pending={pending} /> : null,
    status,
    error,
    clearError: () => setError(''),
  };
}
