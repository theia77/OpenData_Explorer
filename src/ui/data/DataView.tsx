import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, TriangleAlert } from 'lucide-react';
import type { LoadedProject } from '../../app/loadProject';
import { applyStep, removeStep, type StepResult } from '../../data/dataset';
import type { Step } from '../../data/steps';
import { datasetProject, IMPORT_EXTENSIONS } from '../../data/workspace';
import type { DataType } from '../../model/types';
import { Banner, Button } from '../kit';
import { isNarrow } from '../shell/narrow';
import { SidePane } from '../shell/SidePane';
import { AppliedSteps } from './AppliedSteps';
import { ChangeTypeDialog, ColumnMenu, RenameDialog } from './ColumnMenu';
import { DataGrid } from './DataGrid';
import { useImport } from './ImportFlow';

interface Props {
  project: LoadedProject;
  /** Receives the shaped or extended project (an imported dataset only). */
  onChange?: (next: LoadedProject) => void;
  /** Receives the status-bar text for the selected table. */
  onStatus?: (text: string) => void;
  /** Moves focus into the view once, when it mounts: the selected table, else the Tables heading. */
  focusOnMount?: boolean;
}

/** A dataset always exists when Add data runs, so the engine factory is never used. */
const noEngine = () => Promise.reject(new Error('There is no dataset to add to.'));

const BUSY = 'Another change is still running. Try again in a moment.';

type Dialog = { kind: 'rename' | 'type'; column: string };
type Focus = { column: string } | { columnIndex: number } | { step: number } | { tables: true };

/** The Data view: the model's tables on the left and the selected table's grid; an imported dataset can also be shaped. */
export function DataView({ project, onChange, onStatus, focusOnMount }: Props) {
  const { tables, unsupported } = project.model;
  const ds = project.dataset;
  const [selected, setSelected] = useState(tables[0]?.name);
  const table = tables.find((t) => t.name === selected) ?? tables[0];
  const imported = ds?.tables.find((t) => t.name === table?.name);
  const [count, setCount] = useState<{ table: string; total: number | undefined }>();
  const [version, setVersion] = useState(0);
  const [rebuilding, setRebuilding] = useState(false);
  const stepBusy = useRef(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState('');
  const [stepError, setStepError] = useState('');
  const [stepsOpen, setStepsOpen] = useState(() => !isNarrow());
  const imp = useImport(noEngine);

  const columnCount = table?.columns.length ?? 0;
  const tableName = table?.name;
  const total = count && count.table === tableName ? count.total : undefined;
  const onTotal = useCallback((t: number | undefined) => setCount({ table: tableName ?? '', total: t }), [tableName]);
  useEffect(() => {
    if (!onStatus || tableName === undefined) return;
    onStatus(total === undefined ? tableName : `${tableName}: ${new Intl.NumberFormat().format(total)} ${total === 1 ? 'row' : 'rows'}, ${columnCount} ${columnCount === 1 ? 'column' : 'columns'}`);
  }, [onStatus, tableName, total, columnCount]);
  const reasons = useMemo(
    () => (table ? unsupported.filter((u) => u.where === `table ${table.name}`).map((u) => u.reason) : []),
    [table, unsupported],
  );

  // Focus: the rebuilt grid and pane replace the buttons that had it, so each action says where focus goes next.
  const tablesTitle = useRef<HTMLHeadingElement>(null);
  const activeTable = useRef<HTMLButtonElement | null>(null);
  const stepsTitle = useRef<HTMLHeadingElement>(null);
  const columnButtons = useRef(new Map<string, HTMLButtonElement>());
  const stepButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const pendingFocus = useRef<Focus | null>(null);
  useEffect(() => {
    if (focusOnMount) (activeTable.current ?? tablesTitle.current)?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const addArea = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const want = pendingFocus.current;
    if (!want || rebuilding || imp.status !== '') return; // wait until the work that owns this focus has finished
    pendingFocus.current = null;
    if ('tables' in want) {
      (activeTable.current ?? addArea.current?.querySelector('button'))?.focus();
      return;
    }
    if ('step' in want) {
      const steps = imported?.steps.length ?? 0;
      (want.step < steps ? stepButtons.current[want.step] : stepsTitle.current)?.focus();
      return;
    }
    const names = table?.columns.map((c) => c.name) ?? [];
    const name = 'column' in want ? want.column : names[Math.min(want.columnIndex, names.length - 1)];
    columnButtons.current.get(name)?.focus();
  });

  const changed = () => {
    setVersion((v) => v + 1);
    if (ds) onChange?.(datasetProject(ds, project.project.name));
  };
  const select = (name: string) => {
    setSelected(name);
    setNotice('');
    setStepError('');
  };
  /** One shaping action at a time per view: a second one started meanwhile is ignored (a dialog shows why). */
  const exclusive = async (job: () => Promise<StepResult>): Promise<StepResult> => {
    if (stepBusy.current) return { ok: false, reason: BUSY };
    stepBusy.current = true;
    setRebuilding(true);
    try {
      const result = await job();
      if (!result.ok) pendingFocus.current = null;
      return result;
    } catch (e) {
      pendingFocus.current = null;
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    } finally {
      stepBusy.current = false;
      setVersion((v) => v + 1);
      setRebuilding(false);
    }
  };
  const run = (step: Step, focus?: Focus): Promise<StepResult> => exclusive(async () => {
    if (focus) pendingFocus.current = focus;
    const result = await applyStep(ds!, table!.name, step);
    if (result.ok) changed();
    return result;
  });
  const closeDialog = (column: string) => {
    pendingFocus.current = { column };
    setDialog(null);
  };
  const remove = async (column: string) => {
    setNotice('');
    const columnIndex = table!.columns.findIndex((c) => c.name === column);
    const result = await run({ kind: 'remove', column }, { columnIndex });
    if (!result.ok && result.reason !== BUSY) setNotice(result.reason);
  };
  const deleteStep = async (index: number) => {
    setStepError('');
    const result = await exclusive(async () => {
      pendingFocus.current = { step: index };
      const r = await removeStep(ds!, table!.name, index);
      if (r.ok) changed();
      return r;
    });
    if (!result.ok && result.reason !== BUSY) setStepError(result.reason);
  };
  const addData = async (files: File[]) => {
    const result = await imp.run(files, ds!);
    if (!result) {
      pendingFocus.current = { tables: true };
      setVersion((v) => v + 1); // a render, so the focus effect runs
      return;
    }
    setSelected(result.added[0].name);
    setNotice('');
    setStepError('');
    pendingFocus.current = { tables: true };
    changed();
  };
  const picker = useRef<HTMLInputElement>(null);

  const headerExtra = ds && table
    ? (column: string) => (
      <ColumnMenu
        column={column}
        buttonRef={(el) => { if (el) columnButtons.current.set(column, el); else columnButtons.current.delete(column); }}
        onRename={() => setDialog({ kind: 'rename', column })}
        onChangeType={() => setDialog({ kind: 'type', column })}
        onRemove={() => void remove(column)}
      />
    )
    : undefined;
  const dialogColumn = dialog && table?.columns.find((c) => c.name === dialog.column);

  return (
    <div className="odx-dataview">
      <nav className="odx-tables" aria-label="Tables">
        <h2 ref={tablesTitle} tabIndex={-1} className="odx-tables__title">Tables</h2>
        {ds && (
          <div ref={addArea} className="odx-tables__add">
            <Button
              variant="secondary" size="sm" icon={<Plus size={14} aria-hidden="true" />}
              disabled={imp.status !== ''} onClick={() => picker.current?.click()}
            >
              Add data
            </Button>
            <input
              ref={picker} type="file" hidden multiple accept={IMPORT_EXTENSIONS.join(',')}
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                e.target.value = '';
                void addData(picked);
              }}
            />
            {imp.status && <p className="odx-tables__status" role="status">{imp.status}</p>}
          </div>
        )}
        <ul className="odx-tables__list">
          {tables.map((t) => {
            const flagged = unsupported.some((u) => u.where === `table ${t.name}`);
            const hidden = t.columns.length > 0 && t.columns.every((c) => c.isHidden);
            const current = t.name === table?.name;
            return (
              <li key={t.name}>
                <button
                  ref={current ? activeTable : undefined}
                  type="button" className="odx-tables__item" data-table={t.name}
                  aria-current={current ? 'true' : undefined} onClick={() => select(t.name)}
                >
                  <span className="odx-tables__name">{t.name}</span>
                  {hidden && <span className="odx-tables__hidden">(hidden)</span>}
                  {flagged && <TriangleAlert size={14} className="odx-tables__warn" aria-label="Has a warning" />}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      <section className="odx-dataview__main">
        {!table && <p className="odx-shell__empty">This project has no tables.</p>}
        {imp.error && (
          <div className="odx-dataview__banner">
            <Banner tone="error" title="Could not add data" onDismiss={imp.clearError}>{imp.error}</Banner>
          </div>
        )}
        {notice && (
          <div className="odx-dataview__banner">
            <Banner tone="error" onDismiss={() => setNotice('')}>{notice}</Banner>
          </div>
        )}
        {table && reasons.length > 0 && (
          <div className="odx-dataview__banner">
            <Banner tone="warning" title="This table has a problem">
              <ul className="odx-dataview__reasons">{reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
            </Banner>
          </div>
        )}
        {imported && imported.notes.length > 0 && (
          <div className="odx-dataview__banner">
            <Banner tone="info">
              <ul className="odx-dataview__reasons">{imported.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            </Banner>
          </div>
        )}
        {table && (
          <DataGrid
            key={table.name} engine={project.engine} table={table.name} version={version} rebuilding={rebuilding}
            columns={table.columns.map((c) => ({ name: c.name, type: c.dataType }))} onTotal={onTotal} headerExtra={headerExtra}
          />
        )}
      </section>
      {ds && imported && (
        <SidePane title="Applied steps" open={stepsOpen} onToggle={() => setStepsOpen((o) => !o)} titleRef={stepsTitle}>
          <AppliedSteps
            table={imported} onDelete={(i) => void deleteStep(i)} error={stepError} onDismissError={() => setStepError('')}
            buttonRef={(i, el) => { stepButtons.current[i] = el; }}
          />
        </SidePane>
      )}
      {dialog?.kind === 'rename' && (
        <RenameDialog
          key={dialog.column} column={dialog.column} onClose={() => closeDialog(dialog.column)}
          onSubmit={async (to) => {
            const result = await run({ kind: 'rename', column: dialog.column, to }, { column: to.trim() });
            if (result.ok) closeDialog(to.trim());
            return result;
          }}
        />
      )}
      {dialog?.kind === 'type' && dialogColumn && (
        <ChangeTypeDialog
          key={dialog.column} column={dialog.column} current={dialogColumn.dataType} onClose={() => closeDialog(dialog.column)}
          onSubmit={async (to) => {
            const result = await run({ kind: 'changeType', column: dialog.column, to: to as DataType });
            if (result.ok) closeDialog(dialog.column);
            return result;
          }}
        />
      )}
      {imp.dialog}
    </div>
  );
}
