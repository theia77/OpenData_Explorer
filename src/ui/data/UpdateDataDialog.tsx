import { useEffect, useRef, useState } from 'react';
import { pickerTypes } from '../../app/native';
import type { Dataset } from '../../data/dataset';
import {
  canUpdate, discardIncoming, matchColumns, planUpdate, readCsvUpdate, readSheetUpdate, updateTable,
  type Incoming, type UpdateChoice, type UpdateMode, type UpdatePreview,
} from '../../data/updateTable';
import { IMPORT_EXTENSIONS, importKind } from '../../data/workspace';
import { readWorkbook } from '../../data/xlsx';
import { FolderOpen } from '../icons';
import { Button, Dialog } from '../kit';

type Book = Awaited<ReturnType<typeof readWorkbook>>;
interface Props {
  ds: Dataset;
  /** The table chosen at first; undefined or one that can't be updated: the first that can. */
  table: string | undefined;
  onClose: () => void;
  onDone: (table: string, message: string) => void;
}

const BLANK = '\u0000blank'; // no column has this name
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const number = (n: number) => new Intl.NumberFormat().format(n);
const rows = (n: number) => `${number(n)} ${n === 1 ? 'row' : 'rows'}`;
const NO_TABLE = 'There is no table to update: these were all made from other tables.';

/** The sheet named as the one the table came from, else the one with most of the table's columns. */
function likelySheet(book: Book, ds: Dataset, table: string): string | undefined {
  const t = ds.tables.find((x) => x.name === table)!;
  const full = book.sheets.filter((s) => !s.empty);
  const was = /, sheet (.+)$/.exec(t.source)?.[1];
  const same = full.find((s) => s.name === was);
  if (same) return same.name;
  const score = (name: string) => matchColumns(t.raw, book.sheet(name).columns).size;
  return full.map((s) => ({ name: s.name, n: score(s.name) })).sort((a, b) => b.n - a.n)[0]?.name;
}

/** Update data: puts a newer file's rows into a table, after showing what that will do. */
export function UpdateDataDialog({ ds, table: first, onClose, onDone }: Props) {
  const tables = ds.tables.filter(canUpdate);
  const [table, setTable] = useState(() => (tables.find((t) => t.name === first) ?? tables[0])?.name ?? '');
  const [fileName, setFileName] = useState('');
  const [book, setBook] = useState<Book>();
  const [sheet, setSheet] = useState('');
  const [mode, setMode] = useState<UpdateMode>('replace');
  const [columns, setColumns] = useState<UpdateChoice['columns']>({});
  const [preview, setPreview] = useState<UpdatePreview>();
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const incoming = useRef<Incoming>();
  /** Only the newest request may show its answer. */
  const seq = useRef(0);

  const letGo = () => {
    if (incoming.current) void discardIncoming(ds, incoming.current);
    incoming.current = undefined;
  };
  useEffect(() => () => { seq.current++; letGo(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const look = async (name: string, choice: UpdateChoice) => {
    const n = ++seq.current;
    if (!incoming.current) return;
    setReading(true);
    const p = await planUpdate(ds, name, incoming.current, choice);
    if (n !== seq.current) return;
    setPreview(p);
    setReading(false);
  };
  /** Reads a file (or a sheet of it) and shows what it would do. */
  const take = async (read: () => Promise<Incoming>) => {
    const n = ++seq.current;
    letGo();
    setPreview(undefined);
    setColumns({});
    setError('');
    setReading(true);
    try {
      const got = await read();
      if (n !== seq.current) { void discardIncoming(ds, got); return; }
      incoming.current = got;
      await look(table, { mode, columns: {} });
    } catch (e) {
      if (n !== seq.current) return;
      setError(messageOf(e));
      setReading(false);
    }
  };
  const choose = (file: File) => {
    setBook(undefined);
    setSheet('');
    setFileName(file.name);
    void take(async () => {
      const kind = importKind(file.name);
      const bytes = async () => new Uint8Array(await file.arrayBuffer());
      if (kind === 'csv') return readCsvUpdate(ds, file.name, await bytes());
      if (kind === 'other') throw new Error('Choose an .xlsx or .csv file.');
      const b = await readWorkbook(file.name, await bytes());
      const s = likelySheet(b, ds, table);
      if (s === undefined) throw new Error(`Every sheet of ${file.name} is empty.`);
      setBook(b);
      setSheet(s);
      return readSheetUpdate(ds, b, s);
    });
  };
  const changeTable = (name: string) => {
    setTable(name);
    setColumns({});
    void look(name, { mode, columns: {} });
  };
  const changeMode = (m: UpdateMode) => {
    setMode(m);
    void look(table, { mode: m, columns });
  };
  const changeColumn = (name: string, value: string) => {
    const next = { ...columns };
    if (value === '') delete next[name];
    else next[name] = value === BLANK ? null : value;
    setColumns(next);
    void look(table, { mode, columns: next });
  };
  const plan = reading ? undefined : preview?.plan;
  const submit = async () => {
    if (!plan || !incoming.current || updating) return;
    setUpdating(true);
    setError('');
    const r = await updateTable(ds, table, incoming.current, { mode, columns });
    setUpdating(false);
    if (!r.ok) { setError(r.reason); return; }
    incoming.current = undefined;
    onDone(table, [`${table} updated from ${fileName}: ${rows(r.rows)}.`, ...r.notices].join(' '));
  };

  const problem = error || (reading ? '' : preview?.problem ?? '');
  return (
    <Dialog
      open title="Update data" onClose={() => { if (!updating) onClose(); }}
      actions={(
        <>
          <Button onClick={onClose} disabled={updating}>Cancel</Button>
          <Button variant="primary" busy={updating} disabled={!plan} onClick={() => void submit()}>Update</Button>
        </>
      )}
    >
      <form className="odx-form odx-merge" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="odx-dialog__text">Choose a newer file for a table. Its applied steps, measures, relationships and visuals stay, and use the new rows.</p>
        {tables.length === 0 ? <p className="odx-dialog__text">{NO_TABLE}</p> : (
          <>
            <label className="odx-form__field">
              Table
              <select className="odx-input" value={table} disabled={updating} onChange={(e) => changeTable(e.target.value)}>
                {tables.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
              </select>
            </label>
            <div className="odx-newfile__file">
              <Button icon={<FolderOpen size={16} aria-hidden="true" />} disabled={updating} onClick={() => picker.current?.click()}>Choose file</Button>
              <span>{fileName || 'Excel (.xlsx) or CSV'}</span>
              <input
                ref={picker} type="file" hidden aria-label="Newer file" accept={pickerTypes(IMPORT_EXTENSIONS.join(','))}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) choose(file);
                }}
              />
            </div>
          </>
        )}
        {book && book.sheets.filter((s) => !s.empty).length > 1 && (
          <label className="odx-form__field">
            Sheet
            <select className="odx-input" value={sheet} disabled={updating} onChange={(e) => { const s = e.target.value; setSheet(s); void take(() => readSheetUpdate(ds, book, s)); }}>
              {book.sheets.filter((s) => !s.empty).map((s) => <option key={s.name} value={s.name}>{`${s.name} (${rows(s.rows)})`}</option>)}
            </select>
          </label>
        )}
        {fileName !== '' && (
          <fieldset className="odx-newfile__mode" disabled={updating}>
            <legend>What should happen to the rows there now?</legend>
            <label><input type="radio" name="odx-newfile-mode" checked={mode === 'replace'} onChange={() => changeMode('replace')} /><span>Replace them<small>The file holds everything, old and new.</small></span></label>
            <label><input type="radio" name="odx-newfile-mode" checked={mode === 'add'} onChange={() => changeMode('add')} /><span>Keep them and add the file’s rows<small>The file holds only the new rows, such as one month.</small></span></label>
          </fieldset>
        )}
        {preview && preview.missing.length > 0 && (
          <fieldset className="odx-newfile__columns" disabled={updating}>
            <legend>{preview.missing.length === 1 ? 'A column isn’t in the file. What should it use?' : 'Some columns aren’t in the file. What should they use?'}</legend>
            {preview.missing.map((name) => (
              <label key={name} className="odx-form__field">
                {name}
                <select className="odx-input" value={columns[name] === null ? BLANK : columns[name] ?? ''} onChange={(e) => changeColumn(name, e.target.value)}>
                  <option value="">Choose…</option>
                  {preview.unused.map((u) => <option key={u} value={u}>{u}</option>)}
                  <option value={BLANK}>Nothing: leave it blank</option>
                </select>
              </label>
            ))}
          </fieldset>
        )}
        <div role="status" className="odx-newfile__status">
          {reading && 'Reading the file…'}
          {plan && (
            <div className="odx-merge__preview">
              <p><strong>{`${rows(plan.before)} now, ${rows(plan.after)} after the update.`}</strong></p>
              {plan.added.length > 0 && <p>{`New columns: ${plan.added.join(', ')}.`}</p>}
              {plan.leftOut.length > 0 && <p>{`Left out, because the names are in use: ${plan.leftOut.join(', ')}.`}</p>}
              {plan.warnings.map((w) => <p key={w} className="odx-newfile__warning">{w}</p>)}
              <p>An update can’t be undone. Save a copy first if you may need the old rows.</p>
            </div>
          )}
        </div>
        {problem && <div role="alert" className="odx-measure__error">{problem}</div>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
