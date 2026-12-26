import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ColumnAdd, GroupRows, RowsDismiss, TriangleAlert, Unpivot } from '../icons';
import type { LoadedProject } from '../../app/loadProject';
import { applyStep, removeStep, replaceStep, type StepResult } from '../../data/dataset';
import type { Step } from '../../data/steps';
import { datasetProject } from '../../data/workspace';
import type { DataType } from '../../model/types';
import { Banner, Button } from '../kit';
import { isNarrow } from '../shell/narrow';
import { SidePane } from '../shell/SidePane';
import { AppliedSteps } from './AppliedSteps';
import { GroupDialog, ReplaceDialog, SplitDialog, UnpivotDialog } from './CleanDialogs';
import { ChangeTypeDialog, ColumnMenu, RenameDialog } from './ColumnMenu';
import { DataGrid } from './DataGrid';
import { canFormat } from '../builder/FormatsDialog';
import { FormulaDialog, type FormulaTarget } from '../builder/FormulaDialog';

interface Props {
  project: LoadedProject;
  /** Receives the shaped or extended project (an imported dataset only). */
  onChange?: (next: LoadedProject) => void;
  /** Opens the format of a column. */
  onFormat?: (table: string, column: string) => void;
  /** Receives the status-bar text for the selected table. */
  onStatus?: (text: string) => void;
  /** Receives the selected table's name. */
  onTable?: (name: string | undefined) => void;
  /** Moves focus into the view once, when it mounts: the selected table, else the Tables heading. */
  focusOnMount?: boolean;
  /** Selects and focuses this table (after Add data); a new `seq` asks again. */
  reveal?: { table: string; seq: number };
}

const BUSY = 'Another change is still running. Try again in a moment.';

type Dialog = { kind: 'rename' | 'type' | 'split' | 'replace'; column: string } | { kind: 'unpivot' | 'group' };
type Focus = { column: string } | { columnIndex: number } | { step: number } | { table: string };

/** The Data view: the model's tables on the left and the selected table's grid; an imported dataset can also be shaped. */
export function DataView({ project, onChange, onFormat, onStatus, onTable, focusOnMount, reveal }: Props) {
  const { tables, unsupported } = project.model;
  const ds = project.dataset;
  const [selected, setSelected] = useState(reveal?.table ?? tables[0]?.name);
  const table = tables.find((t) => t.name === selected) ?? tables[0];
  const imported = ds?.tables.find((t) => t.name === table?.name);
  const [count, setCount] = useState<{ table: string; total: number | undefined }>();
  const [version, setVersion] = useState(0);
  const [rebuilding, setRebuilding] = useState(false);
  const stepBusy = useRef(false);
  const [formula, setFormula] = useState<FormulaTarget & { index?: number }>();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState('');
  /** What a shaping change did to the rows, and what else it did (a relationship it removed). */
  const [info, setInfo] = useState('');
  const [stepError, setStepError] = useState('');
  const [stepsOpen, setStepsOpen] = useState(() => !isNarrow());

  const columnCount = table?.columns.length ?? 0;
  const tableName = table?.name;
  useEffect(() => { onTable?.(tableName); }, [onTable, tableName]);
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
  // Add data (in the ribbon) asks for its new table: select it, then focus it once it is drawn.
  const revealSeq = reveal?.seq;
  useEffect(() => {
    if (!reveal) return;
    setSelected(reveal.table);
    setVersion((v) => v + 1); // the table may be one already shown, with another column
    setNotice('');
    setStepError('');
    pendingFocus.current = { table: reveal.table };
  }, [revealSeq]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const want = pendingFocus.current;
    // Wait until the work that owns this focus has finished. The ref too: an effect left from the last redraw can run after
    // the next action has begun, and would use up its focus.
    if (!want || rebuilding || stepBusy.current) return;
    if ('table' in want && table?.name !== want.table) return; // not drawn yet
    pendingFocus.current = null;
    if ('table' in want) {
      (activeTable.current ?? tablesTitle.current)?.focus();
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
    setInfo('');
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
      setInfo(result.ok && result.notice ? result.notice : '');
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
  const closeDialog = (focus: string | Focus) => {
    pendingFocus.current = typeof focus === 'string' ? { column: focus } : focus;
    setDialog(null);
  };
  /** A cleaning step that needs no dialog: a refusal is shown above the grid. */
  const runNow = async (step: Step, focus: Focus) => {
    setNotice('');
    const result = await run(step, focus);
    if (!result.ok && result.reason !== BUSY) setNotice(result.reason);
  };
  /** A cleaning step from a dialog, which stays open to show a refusal. */
  const runFrom = (focus: Focus) => async (step: Step) => {
    setNotice('');
    const result = await run(step);
    if (result.ok) closeDialog(focus);
    return result;
  };
  const remove = (column: string) => runNow({ kind: 'remove', column }, { columnIndex: table!.columns.findIndex((c) => c.name === column) });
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

  /** Adds a formula column, or changes the step that did; the dialog stays open on a refusal. */
  const saveFormula = async ({ table: home, name, formula: text }: { table: string; name: string; formula: string }) => {
    const step: Step = { kind: 'formula', table: home, to: name, formula: text };
    const index = formula?.index;
    const result = await exclusive(async () => {
      const r = index === undefined ? await applyStep(ds!, home, step) : await replaceStep(ds!, home, index, step);
      if (r.ok) changed();
      return r;
    });
    if (!result.ok) return result.reason;
    if (home === table?.name) pendingFocus.current = { column: name };
    else setSelected(home);
    setFormula(undefined);
    return undefined;
  };

  const headerExtra = ds && table
    ? (column: string) => (
      <ColumnMenu
        column={column}
        buttonRef={(el) => { if (el) columnButtons.current.set(column, el); else columnButtons.current.delete(column); }}
        onRename={() => setDialog({ kind: 'rename', column })}
        onChangeType={() => setDialog({ kind: 'type', column })}
        onRemove={() => void remove(column)}
        onFormat={onFormat && canFormat(project.model, project.report, table.name, column) ? () => onFormat(table.name, column) : undefined}
        isText={table.columns.find((c) => c.name === column)?.dataType === 'string'}
        onSplit={() => setDialog({ kind: 'split', column })}
        onReplace={() => setDialog({ kind: 'replace', column })}
        onFillDown={() => void runNow({ kind: 'fillDown', column }, { column })}
        onRemoveDuplicates={() => void runNow({ kind: 'removeDuplicates', columns: [column] }, { column })}
      />
    )
    : undefined;
  const dialogColumn = dialog && 'column' in dialog && table?.columns.find((c) => c.name === dialog.column);

  return (
    <div className="odx-dataview">
      <nav className="odx-tables" aria-label="Tables">
        <h2 ref={tablesTitle} tabIndex={-1} className="odx-tables__title">Tables</h2>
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
        {notice && (
          <div className="odx-dataview__banner">
            <Banner tone="error" onDismiss={() => setNotice('')}>{notice}</Banner>
          </div>
        )}
        {info && (
          <div className="odx-dataview__banner">
            <Banner tone="info" onDismiss={() => setInfo('')}>{info}</Banner>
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
        {imported && (
          <div className="odx-dataview__tools" role="group" aria-label="Clean this table">
            <Button size="sm" variant="subtle" icon={<ColumnAdd size={16} aria-hidden="true" />} onClick={() => setFormula({ kind: 'column', table: imported.name })}>New column</Button>
            <Button size="sm" variant="subtle" icon={<RowsDismiss size={16} aria-hidden="true" />} onClick={() => void runNow({ kind: 'removeDuplicates', columns: [] }, { columnIndex: 0 })}>Remove duplicate rows</Button>
            <Button size="sm" variant="subtle" icon={<Unpivot size={16} aria-hidden="true" />} onClick={() => setDialog({ kind: 'unpivot' })}>Columns to rows</Button>
            <Button size="sm" variant="subtle" icon={<GroupRows size={16} aria-hidden="true" />} onClick={() => setDialog({ kind: 'group' })}>Group rows</Button>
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
            table={imported} onDelete={(i) => void deleteStep(i)}
            onEdit={(i) => { const s = imported.steps[i]; if (s.kind === 'formula') setFormula({ kind: 'column', table: imported.name, old: { name: s.to, formula: s.formula }, index: i }); }}
            error={stepError} onDismissError={() => setStepError('')}
            buttonRef={(i, el) => { stepButtons.current[i] = el; }}
          />
        </SidePane>
      )}
      {ds && <FormulaDialog target={formula} model={project.model} onSubmit={saveFormula} onClose={() => setFormula(undefined)} />}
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
      {imported && dialog?.kind === 'split' && (
        <SplitDialog column={dialog.column} columns={imported.columns} onSubmit={runFrom({ column: dialog.column })} onClose={() => closeDialog(dialog.column)} />
      )}
      {imported && dialog?.kind === 'replace' && (
        <ReplaceDialog column={dialog.column} columns={imported.columns} onSubmit={runFrom({ column: dialog.column })} onClose={() => closeDialog(dialog.column)} />
      )}
      {imported && dialog?.kind === 'unpivot' && (
        <UnpivotDialog columns={imported.columns} onSubmit={runFrom({ columnIndex: 0 })} onClose={() => closeDialog({ columnIndex: 0 })} />
      )}
      {imported && dialog?.kind === 'group' && (
        <GroupDialog columns={imported.columns} onSubmit={runFrom({ columnIndex: 0 })} onClose={() => closeDialog({ columnIndex: 0 })} />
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
    </div>
  );
}
