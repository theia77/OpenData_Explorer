import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { Check } from '../icons';

/**
 * A menu command. `checked` makes it one of a set of choices (a menuitemradio with a tick when chosen); `divider`
 * draws a line above it; `section` puts a small heading above it, starting a group.
 */
export type MenuItem = {
  label: string; icon?: ReactNode; onSelect: () => void; disabled?: boolean; checked?: boolean; divider?: boolean; section?: string;
};
export type MenuProps = {
  trigger: (p: { open: boolean; toggle: () => void; ref: Ref<HTMLButtonElement> }) => ReactNode;
  items: MenuItem[];
  align?: 'start' | 'end';
  /**
   * Fixed: the list is placed against the window (above the trigger when there is no room below), so a scrolling
   * pane doesn't clip it. Not for menus inside a transformed element such as the report canvas: those need `outside`.
   */
  fixed?: boolean;
  /** Fixed, and drawn outside the page around it: a report page that is drawn small would make the list small too. */
  outside?: boolean;
  /** Text shown at the top of the list, not a command: for example who is signed in. */
  header?: ReactNode;
};

export function Menu({ trigger, items, align = 'start', fixed: pinned = false, outside = false, header }: MenuProps) {
  const fixed = pinned || outside;
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<React.CSSProperties>();
  const listRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  // A fixed list goes under the trigger, or above it when it would run off the bottom of the window.
  useLayoutEffect(() => {
    if (!open || !fixed) { setPlace(undefined); return; }
    const t = triggerRef.current?.getBoundingClientRect();
    const h = listRef.current?.offsetHeight ?? 0;
    const w = listRef.current?.offsetWidth ?? 0;
    if (!t) return;
    const below = t.bottom + 4 + h <= window.innerHeight || t.top - 4 - h < 0;
    // Too long for the window either way: it scrolls.
    const room = window.innerHeight - t.bottom - 12;
    const tall = below && h > room;
    const left = Math.max(4, Math.min(align === 'end' ? t.right - w : t.left, window.innerWidth - w - 4));
    setPlace({ position: 'fixed', left, top: below ? t.bottom + 4 : t.top - 4 - h, right: 'auto', marginTop: 0, ...(tall ? { maxHeight: Math.max(120, room), overflowY: 'auto' } : {}) });
  }, [open, fixed, align]);

  // Focus the chosen item, else the first enabled one, once the list is in place.
  const ready = open && (!fixed || place !== undefined);
  useEffect(() => {
    if (!ready) return;
    const chosen = items.findIndex((item) => item.checked && !item.disabled);
    const first = chosen >= 0 ? itemRefs.current[chosen] : itemRefs.current.find((el) => el && !el.disabled);
    first?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current?.contains(e.target as Node) || listRef.current?.contains(e.target as Node)) return;
      setOpen(false);
      // After the browser has moved focus to whatever was clicked: if nothing took it, give it back to the trigger.
      setTimeout(() => {
        const a = document.activeElement;
        if (!a || a === document.body) triggerRef.current?.focus();
      }, 0);
    };
    document.addEventListener('mousedown', onDown);
    // A fixed list would be left behind by scrolling: close it instead.
    const onScroll = (e: Event) => { if (!rootRef.current?.contains(e.target as Node) && !listRef.current?.contains(e.target as Node)) setOpen(false); };
    if (fixed) {
      window.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', onScroll);
    }
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open, fixed]);

  const move = (from: number, step: 1 | -1) => {
    const n = items.length;
    for (let i = 1; i <= n; i++) {
      const el = itemRefs.current[(from + step * i + n * i) % n];
      if (el && !el.disabled) { el.focus(); return; }
    }
  };

  const select = (item: MenuItem) => {
    if (item.disabled) return;
    close(true);
    item.onSelect();
  };

  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(i, 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(i, -1); }
    else if (e.key === 'Home') { e.preventDefault(); move(-1, 1); }
    else if (e.key === 'End') { e.preventDefault(); move(items.length, -1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'Tab') close(false);
    else if (e.key === 'Enter') { e.preventDefault(); select(items[i]); }
  };

  const list = open && (
    <div
      ref={listRef} className={`odx-menu__list odx-menu__list--${align}`} role="menu"
      style={fixed ? (place ?? { position: 'fixed', visibility: 'hidden' }) : undefined}
    >
      {header && <div className="odx-menu__header">{header}</div>}
      {items.map((item, i) => (
        <Fragment key={item.label}>
        {item.section && <div className={item.divider ? 'odx-menu__section odx-menu__item--divider' : 'odx-menu__section'} aria-hidden="true">{item.section}</div>}
        <button
          ref={(el) => { itemRefs.current[i] = el; }}
          type="button"
          role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
          aria-checked={item.checked}
          className={item.divider && !item.section ? 'odx-menu__item odx-menu__item--divider' : 'odx-menu__item'}
          disabled={item.disabled}
          onClick={() => select(item)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          {item.checked !== undefined && <Check size={16} aria-hidden="true" className="odx-menu__check" style={{ visibility: item.checked ? 'visible' : 'hidden' }} />}
          {item.icon}
          {item.label}
        </button>
        </Fragment>
      ))}
    </div>
  );
  // React passes events on to the page around the menu even from outside it, where a press would start a drag.
  const keep = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div className="odx-menu" ref={rootRef}>
      {trigger({ open, toggle: () => setOpen((o) => !o), ref: triggerRef })}
      {list && outside
        ? createPortal(<div className="odx-menu__outside" onPointerDown={keep} onMouseDown={keep} onClick={keep} onDoubleClick={keep} onKeyDown={keep}>{list}</div>, document.body)
        : list}
    </div>
  );
}
