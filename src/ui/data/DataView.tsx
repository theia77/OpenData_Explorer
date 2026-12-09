import { useEffect, useMemo, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import type { LoadedProject } from '../../app/loadProject';
import { Banner } from '../kit';
import { DataGrid } from './DataGrid';

interface Props {
  project: LoadedProject;
  /** Used by editing (a later task). */
  onChange?: (next: LoadedProject) => void;
  /** Receives the status-bar text for the selected table. */
  onStatus?: (text: string) => void;
}

/** The Data view: the model's tables on the left (read-only list) and the selected table's grid. */
export function DataView({ project, onStatus }: Props) {
  const { tables, unsupported } = project.model;
  const [selected, setSelected] = useState(tables[0]?.name);
  const table = tables.find((t) => t.name === selected) ?? tables[0];
  const [total, setTotal] = useState<number>();
  const columnCount = table?.columns.length ?? 0;
  const tableName = table?.name;
  useEffect(() => {
    if (!onStatus || tableName === undefined) return;
    onStatus(total === undefined ? tableName : `${tableName}: ${new Intl.NumberFormat().format(total)} ${total === 1 ? 'row' : 'rows'}, ${columnCount} ${columnCount === 1 ? 'column' : 'columns'}`);
  }, [onStatus, tableName, total, columnCount]);
  const reasons = useMemo(
    () => (table ? unsupported.filter((u) => u.where === `table ${table.name}`).map((u) => u.reason) : []),
    [table, unsupported],
  );
  return (
    <div className="odx-dataview">
      <nav className="odx-tables" aria-label="Tables">
        <h2 className="odx-tables__title">Tables</h2>
        <ul className="odx-tables__list">
          {tables.map((t) => {
            const flagged = unsupported.some((u) => u.where === `table ${t.name}`);
            const hidden = t.columns.length > 0 && t.columns.every((c) => c.isHidden);
            return (
              <li key={t.name}>
                <button
                  type="button" className="odx-tables__item" data-table={t.name}
                  aria-current={t.name === table?.name ? 'true' : undefined} onClick={() => setSelected(t.name)}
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
        {table && reasons.length > 0 && (
          <div className="odx-dataview__banner">
            <Banner tone="warning" title="This table has a problem">
              <ul className="odx-dataview__reasons">{reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
            </Banner>
          </div>
        )}
        {table && (
          <DataGrid
            key={table.name} engine={project.engine} table={table.name}
            columns={table.columns.map((c) => ({ name: c.name, type: c.dataType }))} onTotal={setTotal}
          />
        )}
      </section>
    </div>
  );
}
