import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Copy, MoreHorizontal, Pencil, Plus, Trash2 } from '../icons';
import type { Page } from '../../report/types';
import { IconButton, Menu } from '../kit';

/** Page editing for a built report: add, rename (double click or F2), delete. */
export interface PageEditing {
  onAdd: () => void;
  /** True when the name was taken (a refusal is shown by the owner and the field stays open). */
  onRename: (index: number, name: string) => boolean;
  onDelete: (index: number) => void;
  onDuplicate: (index: number) => void;
}

interface Props {
  pages: Page[];
  current: number;
  onSelect: (index: number) => void;
  editing?: PageEditing;
}

function RenameField({ initial, onDone }: { initial: string; onDone: (name: string | undefined) => void }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const finish = (name: string | undefined) => {
    if (done.current) return;
    done.current = true;
    onDone(name);
  };
  return (
    <input
      ref={ref} className="odx-pagetabs__rename" aria-label="Page name" value={value} maxLength={80}
      size={Math.max(6, value.length + 1)}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(value); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(undefined); }
      }}
      onBlur={() => finish(value)}
    />
  );
}

/** The id of the element a page tab controls: the stage showing the selected page. */
export const PAGE_STAGE_ID = 'odx-page-stage';
export const pageTabId = (i: number) => `odx-page-tab-${i}`;

/**
 * The report's pages as tabs along the bottom of the canvas; arrow keys move between them. With `editing`, a New page
 * button and a Page options menu follow the tabs, and a double click (or F2) renames the current page.
 */
export function PageTabs({ pages, current, onSelect, editing }: Props) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [renaming, setRenaming] = useState<number>();
  const endRename = (i: number, name: string | undefined) => {
    if (name === undefined || name.trim() === pages[i]?.displayName) {
      setRenaming(undefined);
      requestAnimationFrame(() => refs.current[i]?.focus());
      return;
    }
    if (editing?.onRename(i, name)) {
      setRenaming(undefined);
      requestAnimationFrame(() => refs.current[i]?.focus());
    } else {
      // Refused: open a fresh field so the user can correct the name.
      setRenaming(undefined);
      requestAnimationFrame(() => setRenaming(i));
    }
  };
  const fromKeyboard = useRef(false);
  const list = useRef<HTMLDivElement>(null);

  // A mouse wheel scrolls the strip sideways when the tabs overflow. Native listener: React's onWheel is passive.
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    const tab = refs.current[current];
    if (!tab) return;
    tab.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    if (fromKeyboard.current) tab.focus();
    fromKeyboard.current = false;
  }, [current]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (editing && e.key === 'F2') { e.preventDefault(); setRenaming(current); return; }
    if (editing && e.key === 'Delete' && pages.length > 1) { e.preventDefault(); editing.onDelete(current); return; }
    const n = pages.length;
    const to = e.key === 'ArrowRight' ? (current + 1) % n
      : e.key === 'ArrowLeft' ? (current - 1 + n) % n
        : e.key === 'Home' ? 0
          : e.key === 'End' ? n - 1
            : undefined;
    if (to === undefined) return;
    e.preventDefault();
    fromKeyboard.current = true;
    if (to === current) refs.current[to]?.focus();
    else onSelect(to);
  };

  return (
    <nav className="page-list odx-pagetabs" aria-label="Pages">
      <div ref={list} className="odx-pagetabs__list" role="tablist" onKeyDown={onKeyDown}>
        {pages.map((p, i) => (renaming === i ? (
          <RenameField key={p.name} initial={p.displayName} onDone={(name) => endRename(i, name)} />
        ) : (
          <button
            key={p.name}
            ref={(el) => { refs.current[i] = el; }}
            id={pageTabId(i)}
            type="button"
            role="tab"
            className="odx-pagetabs__tab"
            aria-selected={i === current}
            aria-controls={i === current ? PAGE_STAGE_ID : undefined}
            tabIndex={i === current ? 0 : -1}
            title={p.displayName}
            onClick={() => onSelect(i)}
            onDoubleClick={editing ? () => { onSelect(i); setRenaming(i); } : undefined}
          >
            {p.displayName}
          </button>
        )))}
      </div>
      {editing && (
        <div className="odx-pagetabs__actions">
          <IconButton className="odx-pagetabs__add" label="New page" icon={<Plus size={16} aria-hidden="true" />} onClick={editing.onAdd} />
          <Menu
            align="end" fixed
            items={[
              { label: 'Rename page', icon: <Pencil size={16} aria-hidden="true" />, onSelect: () => setRenaming(current) },
              { label: 'Duplicate page', icon: <Copy size={16} aria-hidden="true" />, onSelect: () => editing.onDuplicate(current) },
              {
                label: 'Delete page', icon: <Trash2 size={16} aria-hidden="true" />, disabled: pages.length < 2,
                onSelect: () => editing.onDelete(current),
              },
            ]}
            trigger={({ open, toggle, ref }) => (
              <IconButton
                ref={ref} label="Page options" icon={<MoreHorizontal size={16} aria-hidden="true" />}
                aria-haspopup="menu" aria-expanded={open} onClick={toggle}
              />
            )}
          />
        </div>
      )}
    </nav>
  );
}
