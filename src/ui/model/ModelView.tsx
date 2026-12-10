import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { Link2, Plus, Trash2 } from 'lucide-react';
import type { LoadedProject } from '../../app/loadProject';
import { relateColumns, relationshipText, removeRelationship, type ColumnRef } from '../../data/relationships';
import { TYPE_LABELS } from '../../data/steps';
import { datasetProject } from '../../data/workspace';
import { relationshipProblem } from '../../dax/context';
import { daxReferences } from '../../dax/parse';
import type { Model, Relationship } from '../../model/types';
import { Banner, Button, confirmDialog, IconButton } from '../kit';
import { isNarrow } from '../shell/narrow';
import { SidePane } from '../shell/SidePane';
import { layoutTables, relationshipLine } from './layout';
import { RelationshipDialog } from './RelationshipDialog';

interface Props {
  project: LoadedProject;
  /** Receives the project after a relationship is created or deleted (an imported dataset only). */
  onChange?: (next: LoadedProject) => void;
  /** A new value opens the New relationship dialog (the ribbon's command). */
  newRequest?: number;
}

const COLUMN_MIME = 'application/x-odx-column';
const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** The column being dragged: browsers hide dataTransfer data until the drop, so dragover reads it here. */
let dragging: ColumnRef | undefined;

const usesColumn = (r: Relationship, table: string, column: string) =>
  (eq(r.fromTable, table) && eq(r.fromColumn, column)) || (eq(r.toTable, table) && eq(r.toColumn, column));

/**
 * The measures whose formula uses both tables, itself or through the measures it calls: those are the ones a
 * relationship between the two can change.
 */
export function measuresAcross(model: Model, a: string, b: string): string[] {
  const all = model.tables.flatMap((t) => t.measures);
  const direct = new Map<string, { tables: string[]; calls: string[] }>(all.map((m) => {
    try {
      const r = daxReferences(m.expression);
      return [m.name.toLowerCase(), { tables: [...r.tables, ...r.columns.map((c) => c.table)], calls: r.measures }];
    } catch {
      return [m.name.toLowerCase(), { tables: [], calls: [] }];
    }
  }));
  const tablesOf = (name: string, seen: Set<string>): Set<string> => {
    const key = name.toLowerCase();
    const d = direct.get(key);
    if (!d || seen.has(key)) return new Set();
    seen.add(key);
    const out = new Set(d.tables.map((t) => t.toLowerCase()));
    for (const c of d.calls) for (const t of tablesOf(c, seen)) out.add(t);
    return out;
  };
  return all.filter((m) => {
    const ts = tablesOf(m.name, new Set());
    return ts.has(a.toLowerCase()) && ts.has(b.toLowerCase());
  }).map((m) => m.name);
}

/**
 * The Model view: every table as a box listing its columns, and the relationships as lines from the many side (*)
 * to the one side (1). For an imported dataset, drag a column onto a column of another table, or use New
 * relationship, to relate them; the Relationships pane lists them, each with Delete. A .pbip model is shown read-only.
 */
export function ModelView({ project, onChange, newRequest }: Props) {
  const { model } = project;
  const ds = project.dataset;
  const [selected, setSelected] = useState<string>();
  const [dialog, setDialog] = useState<{ from?: ColumnRef }>();
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string }>();
  const [over, setOver] = useState<string>();
  const [paneOpen, setPaneOpen] = useState(() => !isNarrow());
  const [busy, setBusy] = useState(false);
  const { boxes, width, height } = useMemo(() => layoutTables(model), [model]);
  const canRelate = ds !== undefined && ds.tables.length >= 2;

  useEffect(() => {
    if (newRequest && canRelate) setDialog({});
  }, [newRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  const changed = () => { if (ds) onChange?.(datasetProject(ds, project.project.name)); };
  const created = (r: Relationship) => {
    setDialog(undefined);
    setSelected(r.name);
    setNotice({ tone: 'success', text: `Relationship ${relationshipText(r)} created. Visuals can now use fields of both tables together.` });
    changed();
  };
  const remove = async (r: Relationship) => {
    if (!ds) return;
    const uses = measuresAcross(model, r.fromTable, r.toTable);
    const ok = await confirmDialog(
      `Visuals and measures that use ${r.fromTable} and ${r.toTable} together may change value or show a placeholder.`
        + (uses.length > 0 ? ` Measures that use both tables: ${uses.join(', ')}.` : '')
        + " You can't undo deleting a relationship.",
      { title: 'Delete this relationship?', confirmLabel: 'Delete', danger: true },
    );
    if (!ok || !removeRelationship(ds, r.name)) return;
    if (selected === r.name) setSelected(undefined);
    setNotice({ tone: 'success', text: `Relationship ${relationshipText(r)} deleted.` });
    changed();
  };
  const drop = async (target: ColumnRef) => {
    const from = dragging;
    dragging = undefined;
    setOver(undefined);
    if (!ds || !from || eq(from.table, target.table) || busy) return;
    setBusy(true);
    const r = await relateColumns(ds, from, target);
    setBusy(false);
    if (r.ok) created(r.relationship);
    else setNotice({ tone: 'error', text: r.reason });
  };
  const key = (c: ColumnRef) => `${c.table.toLowerCase()}[${c.column.toLowerCase()}]`;
  const accepts = (e: DragEvent, target: ColumnRef) =>
    ds !== undefined && (dragging !== undefined || Array.from(e.dataTransfer?.types ?? []).includes(COLUMN_MIME))
    && !(dragging && eq(dragging.table, target.table));

  const lines = model.relationships.flatMap((r) => {
    const line = relationshipLine(model, boxes, r);
    return line ? [{ r, line }] : [];
  });

  return (
    <div className="odx-model">
      <section className="odx-model__main" aria-label="Model">
        <div className="odx-model__toolbar">
          {ds && (
            <Button
              size="sm" icon={<Plus size={14} aria-hidden="true" />} disabled={!canRelate}
              title={canRelate ? 'Relate a column of one table to the matching column of another' : 'Add a second table to relate it'}
              onClick={() => setDialog({})}
            >
              New relationship
            </Button>
          )}
          <p className="odx-model__help">
            {ds
              ? canRelate
                ? 'Drag a column onto the matching column of another table to relate them, or choose a column to open New relationship.'
                : 'Add another table (Home, Add data) to relate it to this one.'
              : 'This model comes from the project and is read-only.'}
          </p>
        </div>
        {notice && (
          <div className="odx-model__banner">
            <Banner tone={notice.tone} onDismiss={() => setNotice(undefined)}>{notice.text}</Banner>
          </div>
        )}
        <div className="odx-model__scroll">
          {model.tables.length === 0 ? <p className="odx-shell__empty">This project has no tables.</p> : (
            <div className="odx-model__diagram" style={{ width, height }}>
              <svg className="odx-model__lines" width={width} height={height} aria-hidden="true">
                {lines.map(({ r, line }) => {
                  const on = r.name === selected;
                  return (
                    <g
                      key={r.name} data-relationship={r.name}
                      className={`odx-model__line${on ? ' odx-model__line--selected' : ''}${r.isActive ? '' : ' odx-model__line--inactive'}`}
                      onClick={() => setSelected(on ? undefined : r.name)}
                    >
                      <path className="odx-model__hit" d={line.d} />
                      <path className="odx-model__path" d={line.d} />
                      <text className="odx-model__card" x={line.many.x + line.manyDir * 10} y={line.many.y - 6} textAnchor="middle">*</text>
                      <text className="odx-model__card" x={line.one.x + line.oneDir * 10} y={line.one.y - 6} textAnchor="middle">1</text>
                    </g>
                  );
                })}
              </svg>
              {model.tables.map((t) => {
                const box = boxes.get(t.name.toLowerCase())!;
                return (
                  <section
                    key={t.name} className="odx-model__table" aria-label={`Table ${t.name}`}
                    style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
                  >
                    <h3 className="odx-model__tname" title={t.name}>{t.name}</h3>
                    <ul className="odx-model__cols">
                      {t.columns.map((c) => {
                        const ref = { table: t.name, column: c.name };
                        const related = model.relationships.some((r) => usesColumn(r, t.name, c.name));
                        const inner = (
                          <>
                            <span className="odx-model__cname">{c.name}</span>
                            {related && <Link2 size={13} className="odx-model__link" aria-hidden="true" />}
                            <span className="odx-model__ctype">{TYPE_LABELS[c.dataType]}</span>
                          </>
                        );
                        return (
                          <li key={c.name} className={c.isHidden ? 'odx-model__col odx-model__col--hidden' : 'odx-model__col'}>
                            {ds ? (
                              <button
                                type="button" className={`odx-model__colbtn${over === key(ref) ? ' odx-model__colbtn--over' : ''}`}
                                data-column={key(ref)} draggable={canRelate}
                                aria-label={`${t.name}[${c.name}], ${TYPE_LABELS[c.dataType]}${related ? ', related' : ''}: new relationship from this column`}
                                title="Drag onto a column of another table to relate them, or press to choose in a dialog"
                                disabled={!canRelate}
                                onClick={() => setDialog({ from: ref })}
                                onDragStart={(e) => {
                                  dragging = ref;
                                  e.dataTransfer.effectAllowed = 'link';
                                  e.dataTransfer.setData(COLUMN_MIME, JSON.stringify(ref));
                                  e.dataTransfer.setData('text/plain', `${t.name}[${c.name}]`);
                                }}
                                onDragEnd={() => { dragging = undefined; setOver(undefined); }}
                                onDragOver={(e) => {
                                  if (!accepts(e, ref)) return;
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = 'link';
                                  setOver(key(ref));
                                }}
                                onDragLeave={() => setOver((o) => (o === key(ref) ? undefined : o))}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  if (!dragging) {
                                    try { dragging = JSON.parse(e.dataTransfer.getData(COLUMN_MIME)) as ColumnRef; } catch { /* not ours */ }
                                  }
                                  void drop(ref);
                                }}
                              >
                                {inner}
                              </button>
                            ) : <div className="odx-model__colbtn">{inner}</div>}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </section>
      <SidePane title="Relationships" open={paneOpen} onToggle={() => setPaneOpen((o) => !o)}>
        {model.relationships.length === 0
          ? <p className="odx-model__none">No relationships yet.</p>
          : (
            <ul className="odx-model__rels" aria-label="Relationships">
              {model.relationships.map((r) => {
                const problem = relationshipProblem(model, r);
                const notes = [!r.isActive && 'inactive', r.crossFilter === 'both' && 'filters both ways', problem].filter(Boolean);
                const text = relationshipText(r);
                return (
                  <li key={r.name} className="odx-model__rel">
                    <button
                      type="button" className="odx-model__relbtn" aria-pressed={r.name === selected}
                      onClick={() => setSelected(r.name === selected ? undefined : r.name)}
                    >
                      <span className="odx-model__relend">{r.fromTable}[{r.fromColumn}] <span className="odx-model__relcard">many</span></span>
                      <span className="odx-model__relend">{r.toTable}[{r.toColumn}] <span className="odx-model__relcard">one</span></span>
                      {notes.length > 0 && <span className="odx-model__relnote">{notes.join(', ')}</span>}
                    </button>
                    {ds && (
                      <IconButton label={`Delete relationship ${text}`} icon={<Trash2 size={14} aria-hidden="true" />} onClick={() => void remove(r)} />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
      </SidePane>
      {ds && (
        <RelationshipDialog open={dialog !== undefined} ds={ds} from={dialog?.from} onClose={() => setDialog(undefined)} onDone={created} />
      )}
    </div>
  );
}
