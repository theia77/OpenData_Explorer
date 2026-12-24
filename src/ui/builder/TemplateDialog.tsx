import { useEffect, useState } from 'react';
import { isNative } from '../../app/native';
import { applyTemplate, blankCsv, fits, matchColumns, repeatedRows, type Mapping, type Template } from '../../builder/templates';
import type { Engine } from '../../engine/engine';
import { downloadBlob } from '../../export/export';
import type { Model } from '../../model/types';
import type { Report } from '../../report/types';
import { Button, Dialog } from '../kit';

interface Props {
  /** The chosen template; closed when there is none. */
  template?: Template;
  model: Model;
  engine: Engine;
  onCreate: (build: (report: Report, page: string) => Report) => void;
  onAddData: () => void;
  onClose: () => void;
}

/** Says which column of the file plays which part in a department dashboard, then builds it. */
export function TemplateDialog({ template, model, engine, onCreate, onAddData, onClose }: Props) {
  const [tableName, setTableName] = useState('');
  const [mapping, setMapping] = useState<Mapping>({});
  const [repeats, setRepeats] = useState(false);
  const table = model.tables.find((t) => t.name === tableName) ?? model.tables[0];
  const columns = table?.columns.filter((c) => !c.isHidden) ?? [];

  useEffect(() => {
    if (template && table) setMapping(matchColumns(template, table.columns));
  }, [template, table?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setRepeats(false);
    if (!template || !table) return undefined;
    let stale = false;
    // A column chosen for another table can still be in the mapping for a moment; then there is nothing to check yet.
    void repeatedRows(engine, table.name, template, mapping).then((r) => { if (!stale) setRepeats(r); }, () => {});
    return () => { stale = true; };
  }, [template, table?.name, mapping, engine]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!template) return null;
  const title = `${template.name} dashboard`;
  if (!table) {
    return (
      <Dialog
        open title={title} onClose={onClose}
        actions={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { onClose(); onAddData(); }}>Add data</Button></>}
      >
        <p className="odx-dialog__text">Add a CSV or Excel file with these columns. The ones marked needed must be there.</p>
        <ul className="odx-template__needs">
          {template.roles.map((r) => <li key={r.key}><span>{r.label}</span>{r.required && <em> (needed)</em>}</li>)}
        </ul>
        <a className="odx-template__blank" download={`${template.id}-template.csv`} href={`data:text/csv;charset=utf-8,${encodeURIComponent(blankCsv(template))}`}
          onClick={(e) => {
            if (!isNative()) return;
            e.preventDefault(); // a web view has no downloads
            void downloadBlob(new Blob([blankCsv(template)], { type: 'text/csv;charset=utf-8' }), `${template.id}-template.csv`);
          }}
        >
          Download a blank CSV
        </a>
      </Dialog>
    );
  }
  const ready = template.roles.every((r) => !r.required || mapping[r.key]);
  const create = () => {
    onCreate((report, page) => applyTemplate(report, page, model, table.name, template, mapping));
    onClose();
  };
  return (
    <Dialog
      open title={title} onClose={onClose}
      actions={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ready} onClick={create}>Create dashboard</Button></>}
    >
      <p className="odx-dialog__text">Check which of your columns is which. Anything left unset is left off the page.</p>
      {model.tables.length > 1 && (
        <label className="odx-template__row">
          <span>Table</span>
          <select className="odx-input" value={table.name} onChange={(e) => { setMapping({}); setTableName(e.target.value); }}>
            {model.tables.map((t) => <option key={t.name}>{t.name}</option>)}
          </select>
        </label>
      )}
      {template.roles.map((role) => (
        <label key={role.key} className="odx-template__row">
          <span aria-hidden="true">{role.label}{role.required ? ' *' : ''}</span>
          <select
            className="odx-input" aria-label={role.label} required={role.required} value={mapping[role.key] ?? ''}
            onChange={(e) => setMapping({ ...mapping, [role.key]: e.target.value || undefined })}
          >
            <option value="">{role.required ? 'Choose a column' : 'None'}</option>
            {columns.filter((c) => fits(role, c)).map((c) => <option key={c.name}>{c.name}</option>)}
          </select>
        </label>
      ))}
      {repeats && (
        <p className="odx-template__warn" role="status">
          This file has more than one row for some {template.onePerRow!.filter((k) => mapping[k]).map((k) => template.roles.find((r) => r.key === k)!.label.toLowerCase()).join(' and ')}.
          Totals and averages will count every one of those rows.
        </p>
      )}
    </Dialog>
  );
}
