import { useState, type RefObject } from 'react';
import { downloadBlob, exportNodePng, exportNodeSvg, EXPORT_IGNORE_ATTR, toCsv } from '../export/export';
import type { Page, Visual } from '../report/types';
import { useExportEntry } from './exportState';

interface Props {
  frame: RefObject<HTMLElement>;
  page: Page;
  visual: Visual;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'visual';

/** The visual header menu: Export PNG, Export SVG, Export data (CSV). Never part of a picture. */
export function VisualMenu({ frame, page, visual, open, onOpenChange }: Props) {
  const entry = useExportEntry(visual.name);
  const [error, setError] = useState<string>();
  const base = fileSafe(`${page.displayName} - ${visual.name}`);
  // A visual showing a placeholder (even one whose query succeeded) has no data to export.
  const showsPlaceholder = () => frame.current?.querySelector('.visual-placeholder') != null;
  const csv = open && !showsPlaceholder() ? entry?.csv : undefined;

  const run = (job: () => Promise<void> | void) => async () => {
    onOpenChange(false);
    setError(undefined);
    try {
      await job();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const item = (label: string, onClick: () => void, disabled = false) => (
    <button
      role="menuitem" disabled={disabled} onClick={(e) => { e.stopPropagation(); onClick(); }}
      style={{ display: 'block', width: '100%', textAlign: 'left', padding: '4px 10px', border: 0, background: 'none', font: '12px "Segoe UI", sans-serif', cursor: disabled ? 'default' : 'pointer' }}
    >
      {label}
    </button>
  );
  return (
    <div
      {...{ [EXPORT_IGNORE_ATTR]: '' }}
      style={{ position: 'absolute', top: 0, right: 0, zIndex: 1000 }}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        aria-label="Visual menu" aria-haspopup="menu" aria-expanded={open} title="More options"
        onClick={() => onOpenChange(!open)}
        style={{ border: '1px solid #DADDE1', background: '#FFFFFFE6', borderRadius: 3, cursor: 'pointer', padding: '0 5px', lineHeight: '16px' }}
      >
        {'⋯'}
      </button>
      {error && <div role="alert" style={{ background: '#FDE7E9', font: '11px "Segoe UI", sans-serif', padding: 4 }}>Export failed: {error}</div>}
      {open && (
        <div role="menu" style={{ position: 'absolute', right: 0, top: 20, minWidth: 150, background: '#fff', border: '1px solid #DADDE1', boxShadow: '0 2px 8px #0003' }}>
          {item('Export PNG', run(() => exportNodePng(frame.current!, `${base}.png`)))}
          {item('Export SVG', run(() => exportNodeSvg(frame.current!, `${base}.svg`)))}
          {item('Export data (CSV)', run(() => {
            if (csv) downloadBlob(new Blob([toCsv(csv.columns, csv.rows)], { type: 'text/csv;charset=utf-8' }), `${base}.csv`);
          }), csv === undefined)}
        </div>
      )}
    </div>
  );
}
