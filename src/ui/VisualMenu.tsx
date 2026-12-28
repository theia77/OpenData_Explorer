import { useEffect, useState, type Ref, type RefObject } from 'react';
import { FileCode, FileSpreadsheet, Image, MoreHorizontal, Table } from './icons';
import { exportData, exportNodePng, exportNodeSvg, EXPORT_IGNORE_ATTR } from '../export/export';
import type { Page, Visual } from '../report/types';
import { strProp } from './theme';
import { useExportEntry } from './exportState';
import { IconButton, Menu, type MenuItem } from './kit';

interface Props {
  frame: RefObject<HTMLElement>;
  page: Page;
  visual: Visual;
  /** Called when the menu opens or closes, so the visual's frame can stop clipping it. */
  onOpenChange: (open: boolean) => void;
  /** Items after the export ones (editing commands on a built report). */
  extraItems?: MenuItem[];
}

const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'visual';
/** What a visual's files are called: its page and its title. */
export const visualFileName = (page: Page, visual: Visual) => fileSafe(`${page.displayName} - ${strProp(visual.vcObjects ?? {}, 'title', 'text') || visual.name}`);

/** Reports the menu's open state to the frame; renders the trigger. */
function Trigger({ open, toggle, buttonRef, onOpenChange, label }: {
  label: string; open: boolean; toggle: () => void; buttonRef: Ref<HTMLButtonElement>; onOpenChange: (open: boolean) => void;
}) {
  useEffect(() => { onOpenChange(open); }, [open, onOpenChange]);
  return (
    <IconButton
      ref={buttonRef} label={label} aria-haspopup="menu" aria-expanded={open}
      icon={<MoreHorizontal size={16} aria-hidden="true" />} onClick={toggle}
    />
  );
}

/** The visual header menu: Export PNG, Export SVG, Export data (Excel or CSV). Never part of a picture. */
export function VisualMenu({ frame, page, visual, onOpenChange, extraItems = [] }: Props) {
  const entry = useExportEntry(visual.name);
  const [error, setError] = useState<string>();
  const [, refresh] = useState(0);
  const title = strProp(visual.vcObjects ?? {}, 'title', 'text');
  const label = title ? `More options for ${title}` : 'More options';
  const base = visualFileName(page, visual);
  // A visual showing a placeholder (even one whose query succeeded) has no data to export.
  // Evaluated when the menu is opened (the trigger re-renders this component first).
  const showsPlaceholder = () => frame.current?.querySelector('.visual-placeholder') != null;
  const csv = !showsPlaceholder() ? entry?.csv : undefined;

  const run = (job: () => Promise<void> | void) => async () => {
    setError(undefined);
    try {
      await job();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div
      {...{ [EXPORT_IGNORE_ATTR]: '' }}
      className="odx-visualmenu"
      onClick={(e) => e.stopPropagation()}
    >
      <Menu
        align="end" outside
        trigger={({ open, toggle, ref }) => (
          <Trigger label={label} open={open} buttonRef={ref} onOpenChange={onOpenChange} toggle={() => { refresh((n) => n + 1); toggle(); }} />
        )}
        items={[
          { label: 'Export PNG', icon: <Image size={16} aria-hidden="true" />, onSelect: run(() => exportNodePng(frame.current!, `${base}.png`)) },
          { label: 'Export SVG', icon: <FileCode size={16} aria-hidden="true" />, onSelect: run(() => exportNodeSvg(frame.current!, `${base}.svg`)) },
          ...(['xlsx', 'csv'] as const).map((kind): MenuItem => ({
            label: kind === 'xlsx' ? 'Export data (Excel)' : 'Export data (CSV)', disabled: csv === undefined,
            icon: kind === 'xlsx' ? <FileSpreadsheet size={16} aria-hidden="true" /> : <Table size={16} aria-hidden="true" />,
            onSelect: run(() => (csv ? exportData(kind, csv.columns, csv.rows, base) : undefined)),
          })),
          ...extraItems,
        ]}
      />
      {error && <div role="alert" className="odx-visualmenu__error">Export failed: {error}</div>}
    </div>
  );
}
