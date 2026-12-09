import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';

export type MenuItem = { label: string; icon?: ReactNode; onSelect: () => void; disabled?: boolean };
export type MenuProps = {
  trigger: (p: { open: boolean; toggle: () => void; ref: Ref<HTMLButtonElement> }) => ReactNode;
  items: MenuItem[];
  align?: 'start' | 'end';
};

export function Menu({ trigger, items, align = 'start' }: MenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const first = itemRefs.current.find((el) => el && !el.disabled);
    first?.focus();
    const onDown = (e: MouseEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      setOpen(false);
      // After the browser has moved focus to whatever was clicked: if nothing took it, give it back to the trigger.
      setTimeout(() => {
        const a = document.activeElement;
        if (!a || a === document.body) triggerRef.current?.focus();
      }, 0);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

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

  return (
    <div className="odx-menu" ref={rootRef}>
      {trigger({ open, toggle: () => setOpen((o) => !o), ref: triggerRef })}
      {open && (
        <div className={`odx-menu__list odx-menu__list--${align}`} role="menu">
          {items.map((item, i) => (
            <button
              key={item.label}
              ref={(el) => { itemRefs.current[i] = el; }}
              type="button"
              role="menuitem"
              className="odx-menu__item"
              disabled={item.disabled}
              onClick={() => select(item)}
              onKeyDown={(e) => onKeyDown(e, i)}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
