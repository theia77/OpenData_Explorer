import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { checkNewTableName, type Dataset } from '../../data/dataset';
import { JOIN_KINDS, mergePlan, mergeTables, previewMerge, type JoinKind, type MergeSpec } from '../../data/combine';
import { Button, Dialog, IconButton } from '../kit';

interface Props {
  open: boolean;
  ds: Dataset;
  onClose: () => void;
  /** The merge made this table. */
  onDone: (table: string) => void;
}

type Pair = { left: string; right: string };
const nf = new Intl.NumberFormat('en-US');
const rowsText = (n: number) => `${nf.format(n)} ${n === 1 ? 'row' : 'rows'}`;

/** Unused name `${base}1`, `${base}2`, ... */
export function nextTableName(ds: Dataset, base: string): string {
  for (let n = 1; ; n++) if (checkNewTableName(ds, `${base}${n}`) === undefined) return `${base}${n}`;
}

/** A first key pair: a column name the two tables share (ignoring case), else each table's first column. */
function guessPair(ds: Dataset, left: string, right: string): Pair {
  const l = ds.tables.find((t) => t.name === left)?.columns ?? [];
  const r = ds.tables.find((t) => t.name === right)?.columns ?? [];
  for (const a of l) {
    const b = r.find((c) => c.name.toLowerCase() === a.name.toLowerCase());
    if (b && left !== right) return { left: a.name, right: b.name };
  }
  return { left: l[0]?.name ?? '', right: r[0]?.name ?? '' };
}

/**
 * Merge queries: join two tables on key columns into a new table. Each key pair is chosen with two lists, so the
 * pairing is explicit; the preview counts the rows the merge would make and the first table's rows that match.
 */
export function MergeDialog({ open, ds, onClose, onDone }: Props) {
  const names = ds.tables.map((t) => t.name);
  const [left, setLeft] = useState('');
  const [right, setRight] = useState('');
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [kind, setKind] = useState<JoinKind>('leftOuter');
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const l = names[0] ?? '';
    const r = names[1] ?? l;
    setLeft(l);
    setRight(r);
    setPairs([guessPair(ds, l, r)]);
    setKind('leftOuter');
    setName(nextTableName(ds, 'Merge'));
    setPreview(undefined);
    setError(undefined);
    setBusy(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const spec: MergeSpec = { left, right, leftKeys: pairs.map((p) => p.left), rightKeys: pairs.map((p) => p.right), kind, name };
  const specKey = JSON.stringify(spec);
  useEffect(() => {
    if (!open || !left) return;
    let live = true;
    setPreview(undefined);
    const timer = setTimeout(async () => {
      const p = await previewMerge(ds, spec);
      if (!live) return;
      setPreview(p.ok
        ? `${rowsText(p.rows)}. ${nf.format(p.matched)} of ${rowsText(p.total)} in ${left} ${p.matched === 1 ? 'has' : 'have'} a match.`
        : p.reason);
    }, 150);
    return () => { live = false; clearTimeout(timer); };
  }, [open, specKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const columnsOf = (table: string) => ds.tables.find((t) => t.name === table)?.columns ?? [];
  const pickTables = (l: string, r: string) => {
    setLeft(l);
    setRight(r);
    setPairs([guessPair(ds, l, r)]);
    setError(undefined);
  };
  const setPair = (i: number, side: keyof Pair, value: string) => setPairs((ps) => ps.map((p, j) => (j === i ? { ...p, [side]: value } : p)));
  const submit = async () => {
    if (busy) return;
    const plan = mergePlan(ds, spec);
    if (!plan.ok) { setError(plan.reason); return; }
    setBusy(true);
    setError(undefined);
    const r = await mergeTables(ds, spec);
    setBusy(false);
    if (!r.ok) { setError(r.reason); return; }
    onDone(r.table.name);
  };
  const description = JOIN_KINDS.find((k) => k.kind === kind)?.description;

  return (
    <Dialog
      open={open} title="Merge queries" onClose={() => { if (!busy) onClose(); }}
      actions={(
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={() => void submit()}>Merge</Button>
        </>
      )}
    >
      <form className="odx-form odx-merge" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="odx-dialog__text">Make a new table that joins two tables on matching key columns.</p>
        <div className="odx-merge__tables">
          <label className="odx-form__field">
            First table
            <select className="odx-input" value={left} onChange={(e) => pickTables(e.target.value, right)}>
              {names.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label className="odx-form__field">
            Second table
            <select className="odx-input" value={right} onChange={(e) => pickTables(left, e.target.value)}>
              {names.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
        <fieldset className="odx-merge__keys">
          <legend className="odx-merge__legend">Key columns</legend>
          {pairs.map((p, i) => (
            <div key={i} className="odx-merge__pair">
              <select className="odx-input" aria-label={`Key column ${i + 1} in ${left}`} value={p.left} onChange={(e) => setPair(i, 'left', e.target.value)}>
                {columnsOf(left).map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
              </select>
              <span className="odx-merge__eq" aria-hidden="true">=</span>
              <select className="odx-input" aria-label={`Key column ${i + 1} in ${right}`} value={p.right} onChange={(e) => setPair(i, 'right', e.target.value)}>
                {columnsOf(right).map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
              </select>
              {pairs.length > 1 && (
                <IconButton label={`Remove key column ${i + 1}`} icon={<X size={14} aria-hidden="true" />} onClick={() => setPairs((ps) => ps.filter((_, j) => j !== i))} />
              )}
            </div>
          ))}
          <Button
            size="sm" variant="subtle" icon={<Plus size={14} aria-hidden="true" />}
            onClick={() => setPairs((ps) => [...ps, { left: columnsOf(left)[0]?.name ?? '', right: columnsOf(right)[0]?.name ?? '' }])}
          >
            Add key column
          </Button>
          <p className="odx-merge__hint">
            Rows match when every pair of key columns is equal. Text must match exactly, including case; blank keys match each other.
          </p>
        </fieldset>
        <label className="odx-form__field">
          Join kind
          <select className="odx-input" value={kind} aria-describedby="odx-merge-kind" onChange={(e) => setKind(e.target.value as JoinKind)}>
            {JOIN_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
        </label>
        <p id="odx-merge-kind" className="odx-merge__hint">{description}.</p>
        <label className="odx-form__field">
          New table name
          <input className="odx-input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </label>
        <p className="odx-merge__preview" aria-live="polite">{preview ?? 'Counting rows…'}</p>
        {error && <div role="alert" className="odx-measure__error">{error}</div>}
      </form>
    </Dialog>
  );
}
