import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search } from '../icons';
import type { RibbonTab } from './Ribbon';

/** Something the title bar's search can run. */
export interface Found { id: string; label: string; where: string; run: () => void }

/** Every command of the ribbon that can be used now, a menu's items included ("Page view: Fit to width"). */
export function commandsOf(tabs: RibbonTab[]): Found[] {
  const seen = new Set<string>();
  return tabs.flatMap((t) => t.groups.flatMap((g) => g.commands.flatMap((c): Found[] => {
    if (c.disabled || c.busy) return [];
    const where = `${t.label}, ${g.label}`;
    if (c.menu) return c.menu.filter((m) => !m.disabled).map((m) => ({ id: `${t.id}-${c.id}-${m.label}`, label: `${c.label}: ${m.label}`, where, run: m.onSelect }));
    return c.onSelect ? [{ id: `${t.id}-${c.id}`, label: c.label, where, run: c.onSelect }] : [];
  }))).filter((c) => { const known = seen.has(c.label); seen.add(c.label); return !known; }); // a command on two tabs is listed once
}

/** Names with every word typed, those that start with the words first. */
export function search(all: Found[], text: string): Found[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const starts = (f: Found) => (f.label.toLowerCase().startsWith(words[0]) ? 0 : 1);
  return all.filter((f) => words.every((w) => `${f.label} ${f.where}`.toLowerCase().includes(w))).sort((a, b) => starts(a) - starts(b)).slice(0, 8);
}

/** The title bar's search: finds a command or page by name and runs it (Alt+Q puts the cursor here). */
export function CommandSearch({ items }: { items: () => Found[] }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const found = useMemo(() => (open ? search(items(), text) : []), [open, text]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.key.toLowerCase() !== 'q' || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      input.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const close = () => { setOpen(false); setText(''); setAt(0); };
  const run = (f: Found | undefined) => {
    if (!f) return;
    close();
    input.current?.blur();
    f.run();
  };
  const showing = open && text.trim() !== '';
  return (
    <div className="odx-search">
      <Search size={16} aria-hidden="true" className="odx-search__icon" />
      <input
        ref={input} className="odx-search__input" type="text" role="combobox" placeholder="Search" aria-label="Search commands and pages" title="Search (Alt+Q)"
        aria-expanded={showing} aria-controls={showing ? id : undefined} aria-autocomplete="list" autoComplete="off"
        aria-activedescendant={showing && found[at] ? `${id}-${at}` : undefined}
        value={text} onFocus={() => setOpen(true)} onBlur={close}
        onChange={(e) => { setText(e.target.value); setOpen(true); setAt(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (found.length) setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length);
          } else if (e.key === 'Enter') { e.preventDefault(); run(found[at]); } else if (e.key === 'Escape') { e.preventDefault(); close(); input.current?.blur(); }
        }}
      />
      {showing && (
        <ul id={id} role="listbox" aria-label="Results" className="odx-search__list">
          {found.length === 0 && <li className="odx-search__none">Nothing found for {text.trim()}</li>}
          {found.map((f, i) => (
            <li
              key={f.id} id={`${id}-${i}`} role="option" aria-selected={i === at} className="odx-search__item"
              onMouseDown={(e) => e.preventDefault() /* the field keeps focus, so the list stays for the click */} onMouseEnter={() => setAt(i)} onClick={() => run(f)}
            >
              <span>{f.label}</span>
              <span className="odx-search__where">{f.where}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
