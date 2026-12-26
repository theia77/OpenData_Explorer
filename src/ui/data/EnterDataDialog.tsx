import { useEffect, useState, type ClipboardEvent } from 'react';
import { Plus } from '../icons';
import type { Dataset } from '../../data/dataset';
import { enterData, parsePasted } from '../../data/enterData';
import { Button, Dialog } from '../kit';
import { nextTableName } from '../queries/MergeDialog';

const COLUMNS = 3;
const ROWS = 5;
/** More would be slow to draw as boxes; a file is the way for those. */
const MAX_ROWS = 500;
const MAX_COLUMNS = 50;
const empty = (rows: number, columns: number) => Array.from({ length: rows }, () => Array<string>(columns).fill(''));
const headers = (n: number) => Array.from({ length: n }, (_, i) => `Column${i + 1}`);

/** Enter data: a small table typed in, or pasted from a spreadsheet at any cell. */
export function EnterDataDialog({ open, ds, onClose, onDone }: { open: boolean; ds: Dataset; onClose: () => void; onDone: (table: string) => void }) {
  const [head, setHead] = useState<string[]>([]);
  const [cells, setCells] = useState<string[][]>([]);
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setHead(headers(COLUMNS));
    setCells(empty(ROWS, COLUMNS));
    setName(nextTableName(ds, 'Table'));
    setError(undefined);
    setBusy(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (r: number, c: number, value: string) => setCells((all) => all.map((row, i) => (i === r ? row.map((x, j) => (j === c ? value : x)) : row)));
  /** `row` -1 is the header. */
  const paste = (e: ClipboardEvent, row: number, column: number) => {
    const block = parsePasted(e.clipboardData.getData('text/plain'));
    if (block.length === 1 && block[0].length === 1) return; // one value: the box takes it as usual
    e.preventDefault();
    const columns = Math.max(head.length, column + Math.max(...block.map((r) => r.length)));
    const rows = Math.max(cells.length, row + block.length);
    if (rows > MAX_ROWS || columns > MAX_COLUMNS) {
      setError(`That is more than ${MAX_ROWS} rows or ${MAX_COLUMNS} columns. Save it as an Excel or CSV file and use Get data.`);
      return;
    }
    setError(undefined);
    const names = headers(columns).map((h, i) => head[i] ?? h);
    const grid = empty(rows, columns).map((r, i) => r.map((x, j) => cells[i]?.[j] ?? x));
    block.forEach((line, i) => line.forEach((v, j) => {
      if (row + i < 0) names[column + j] = v;
      else grid[row + i][column + j] = v;
    }));
    setHead(names);
    setCells(grid);
  };
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await enterData(ds, name, head, cells);
    setBusy(false);
    if (r.ok) onDone(r.table.name);
    else setError(r.reason);
  };
  return (
    <Dialog
      open={open} title="Enter data" onClose={() => { if (!busy) onClose(); }}
      actions={(
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={() => void submit()}>Create table</Button>
        </>
      )}
    >
      <form className="odx-form odx-merge odx-enter" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="odx-dialog__text">Type a small table, or copy cells in Excel and paste them here. To paste column names too, paste into the first name.</p>
        <div className="odx-enter__scroll">
          <table className="odx-enter__grid">
            <thead>
              <tr>{head.map((h, c) => (
                <th key={c}><input aria-label={`Name of column ${c + 1}`} value={h} onChange={(e) => setHead(head.map((x, j) => (j === c ? e.target.value : x)))} onPaste={(e) => paste(e, -1, c)} /></th>
              ))}</tr>
            </thead>
            <tbody>
              {cells.map((row, r) => (
                <tr key={r}>{row.map((v, c) => (
                  <td key={c}><input aria-label={`Row ${r + 1}, column ${c + 1}`} value={v} onChange={(e) => set(r, c, e.target.value)} onPaste={(e) => paste(e, r, c)} /></td>
                ))}</tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="odx-row">
          <Button size="sm" variant="subtle" icon={<Plus size={14} aria-hidden="true" />} disabled={cells.length >= MAX_ROWS} onClick={() => setCells([...cells, Array<string>(head.length).fill('')])}>Add row</Button>
          <Button
            size="sm" variant="subtle" icon={<Plus size={14} aria-hidden="true" />} disabled={head.length >= MAX_COLUMNS}
            onClick={() => { setHead([...head, `Column${head.length + 1}`]); setCells(cells.map((r) => [...r, ''])); }}
          >
            Add column
          </Button>
        </div>
        <label className="odx-form__field">
          Table name
          <input className="odx-input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </label>
        {error && <div role="alert" className="odx-measure__error">{error}</div>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
