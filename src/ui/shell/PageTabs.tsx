import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { Page } from '../../report/types';

interface Props {
  pages: Page[];
  current: number;
  onSelect: (index: number) => void;
}

/** The id of the element a page tab controls: the stage showing the selected page. */
export const PAGE_STAGE_ID = 'odx-page-stage';
export const pageTabId = (i: number) => `odx-page-tab-${i}`;

/** The report's pages as tabs along the bottom of the canvas; arrow keys move between them. */
export function PageTabs({ pages, current, onSelect }: Props) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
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
        {pages.map((p, i) => (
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
          >
            {p.displayName}
          </button>
        ))}
      </div>
    </nav>
  );
}
