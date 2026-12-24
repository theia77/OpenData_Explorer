import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EXPORT_IGNORE_ATTR } from '../export/export';
import type { InteractionState } from '../query/visualQuery';
import type { FilterDef, Page, Report, Visual } from '../report/types';
import { describeCondition, fieldName } from './FilterPane';
import { Filter } from './icons';

export interface ActiveFilters { title: string; filters: string[] }

/** The filters that decide which rows a visual shows, in words: its own, the page's and the report's. */
export function activeFilters(report: Report, page: Page, visual: Visual, state: InteractionState): ActiveFilters[] {
  const text = (f: FilterDef) => {
    if (f.unsupported) return [`${fieldName(f.field)}: not supported yet`];
    const c = state.filterOverrides.has(f.name) ? state.filterOverrides.get(f.name)! : f.condition;
    return c === null ? [] : [`${fieldName(f.field)} ${describeCondition(c)}`];
  };
  return [
    { title: 'Filters on this visual', filters: visual.filters.flatMap(text) },
    { title: 'Filters on this page', filters: page.filters.flatMap(text) },
    { title: 'Filters on all pages', filters: report.filters.flatMap(text) },
  ].filter((x) => x.filters.length > 0);
}

const WIDTH = 300;

/**
 * The icon on a filtered visual; pointing at it, tapping it or focusing it lists the filters. `always`: it stays in
 * view and in pictures of the page, so that nobody takes a part for the whole.
 */
export function FilterMark({ active, always }: { active: ActiveFilters[]; always: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number }>();
  const show = () => {
    const r = button.current!.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.right - WIDTH, window.innerWidth - WIDTH - 8));
    // Below the icon, or above it in the lower half of the window.
    setAt(r.bottom < window.innerHeight / 2 ? { left, top: r.bottom + 4 } : { left, bottom: window.innerHeight - r.top + 4 });
  };
  const hide = () => setAt(undefined);
  return (
    <div className={always ? 'odx-filtermark odx-filtermark--always' : 'odx-filtermark'} {...(always ? {} : { [EXPORT_IGNORE_ATTR]: '' })}>
      <button
        ref={button} type="button" aria-label="Filtered" aria-describedby={at && id}
        onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} onClick={show}
        onKeyDown={(e) => { if (e.key === 'Escape' && at) { e.stopPropagation(); hide(); } }}
      >
        <Filter size={16} aria-hidden="true" />
      </button>
      {/* On the page body: the report page is scaled and clips its visuals. */}
      {at && createPortal(
        <div id={id} role="tooltip" className="odx-filtertip" style={{ ...at, width: WIDTH }}>
          {active.map((s) => (
            <div key={s.title}>
              <div className="odx-filtertip__title">{s.title}</div>
              <ul>{s.filters.map((f, i) => <li key={i}>{f}</li>)}</ul>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
