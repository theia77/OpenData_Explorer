import { useId, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode, type Ref } from 'react';
import { Check, ChevronDown, ChevronUp } from '../icons';
import { IconButton, Menu, Spinner, type MenuItem } from '../kit';

/** One button on the ribbon: an action, a toggle (`pressed`) or a dropdown (`menu`). */
export interface RibbonCommand {
  id: string;
  /** Visible label and accessible name. */
  label: string;
  /** A 20px (large) or 16px (small) icon; mark it aria-hidden. */
  icon: ReactNode;
  /** Tooltip; defaults to the label. */
  title?: string;
  onSelect?: () => void;
  /** Shows a dropdown of these items instead of running `onSelect`. */
  menu?: MenuItem[];
  /** A toggle's state, announced with aria-pressed. */
  pressed?: boolean;
  /** Makes it a tick box (shown in place of the icon). */
  checked?: boolean;
  disabled?: boolean;
  /** Work in progress: a spinner, clicks ignored, but the button keeps focus (aria-disabled, not disabled). */
  busy?: boolean;
  /** Accessible name and label while busy; defaults to the label. */
  busyLabel?: string;
  /** Large: icon above the label (the default). Small: icon beside the label, stacked up to three high. Tile: a picture above the label. */
  size?: 'large' | 'small' | 'tile';
  buttonRef?: Ref<HTMLButtonElement>;
}

/** A labelled cluster of commands, separated from its neighbours by a divider. */
export interface RibbonGroup {
  id: string;
  label: string;
  commands: RibbonCommand[];
}

/** A ribbon tab. A tab with no groups is not shown. */
export interface RibbonTab {
  id: string;
  label: string;
  groups: RibbonGroup[];
}

interface Props {
  tabs: RibbonTab[];
  /** The tablist's accessible name. */
  label?: string;
  /** The File menu, before the tabs. */
  file?: MenuItem[];
  /** Only the tabs show; `onCollapsedChange` gives the ribbon the button that switches this. */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
}

function setRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') ref(value);
  else if (ref) (ref as MutableRefObject<T | null>).current = value;
}

function CommandButton({ command, menuProps }: {
  command: RibbonCommand;
  menuProps?: { open: boolean; toggle: () => void; ref: Ref<HTMLButtonElement> };
}) {
  const { label, icon, title, onSelect, pressed, checked, disabled, busy, busyLabel, size = 'large', buttonRef } = command;
  const name = busy ? (busyLabel ?? label) : label;
  const cls = `odx-ribbon__cmd odx-ribbon__cmd--${size}`;
  return (
    <button
      ref={(el) => { setRef(buttonRef, el); setRef(menuProps?.ref, el); }}
      type="button"
      className={cls}
      title={title ?? label}
      disabled={disabled}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      aria-pressed={pressed}
      role={checked === undefined ? undefined : 'checkbox'}
      aria-checked={checked}
      aria-haspopup={menuProps ? 'menu' : undefined}
      aria-expanded={menuProps ? menuProps.open : undefined}
      aria-label={busy ? name : undefined}
      onClick={() => {
        if (busy) return;
        if (menuProps) menuProps.toggle();
        else onSelect?.();
      }}
    >
      {checked !== undefined
        ? <span className="odx-ribbon__box" aria-hidden="true">{checked && <Check size={11} strokeWidth={3} />}</span>
        : <span className="odx-ribbon__icon" aria-hidden="true">{busy ? <Spinner size={size === 'small' ? 14 : 18} label={name} /> : icon}</span>}
      <span className="odx-ribbon__label">
        {name}
        {menuProps && <ChevronDown className="odx-ribbon__caret" size={12} aria-hidden="true" />}
      </span>
    </button>
  );
}

function Command({ command }: { command: RibbonCommand }) {
  if (!command.menu) return <CommandButton command={command} />;
  return (
    <Menu
      fixed
      items={command.menu}
      trigger={(p) => <CommandButton command={command} menuProps={p} />}
    />
  );
}

/** Large commands stand alone; runs of small ones stack into columns of up to three. */
function layout(commands: RibbonCommand[]): RibbonCommand[][] {
  const columns: RibbonCommand[][] = [];
  for (const c of commands) {
    const last = columns[columns.length - 1];
    if (c.size === 'small' && last && last[0].size === 'small' && last.length < 3) last.push(c);
    else columns.push([c]);
  }
  return columns;
}

/**
 * The command ribbon under the header: tabs (an accessible tablist; arrow keys, Home and End move between them) over a
 * panel of labelled groups of icon buttons. Entirely data-driven: callers describe tabs, groups and commands.
 */
export function Ribbon({ tabs, label = 'Ribbon', file, collapsed = false, onCollapsedChange }: Props) {
  const base = useId();
  const shown = tabs.filter((t) => t.groups.some((g) => g.commands.length > 0));
  const [selectedId, setSelectedId] = useState(shown[0]?.id);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const current = shown.find((t) => t.id === selectedId) ?? shown[0];
  if (!current) return null;
  const index = shown.indexOf(current);
  const tabId = (id: string) => `${base}-tab-${id}`;
  const panelId = `${base}-panel`;

  const onKeyDown = (e: KeyboardEvent) => {
    const n = shown.length;
    const to = e.key === 'ArrowRight' ? (index + 1) % n
      : e.key === 'ArrowLeft' ? (index - 1 + n) % n
        : e.key === 'Home' ? 0
          : e.key === 'End' ? n - 1
            : -1;
    if (to < 0) return;
    e.preventDefault();
    setSelectedId(shown[to].id);
    if (collapsed) onCollapsedChange?.(false);
    tabRefs.current.get(shown[to].id)?.focus();
  };

  return (
    <div className="odx-ribbon">
      <div className="odx-ribbon__bar">
      {file && (
        <Menu
          items={file}
          trigger={({ open, toggle, ref }) => (
            <button
              ref={ref} type="button" className="odx-ribbon__file" onClick={toggle} aria-haspopup="menu" aria-expanded={open}
            >
              File
            </button>
          )}
        />
      )}
      <div className="odx-ribbon__tabs" role="tablist" aria-label={label}>
        {shown.map((t) => {
          const selected = t === current;
          return (
            <button
              key={t.id}
              ref={(el) => { if (el) tabRefs.current.set(t.id, el); else tabRefs.current.delete(t.id); }}
              id={tabId(t.id)}
              type="button"
              role="tab"
              className="odx-ribbon__tab"
              aria-selected={selected}
              aria-controls={selected && !collapsed ? panelId : undefined}
              tabIndex={selected ? 0 : -1}
              onClick={() => { setSelectedId(t.id); if (collapsed) onCollapsedChange?.(false); }}
              onKeyDown={onKeyDown}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      {onCollapsedChange && (
        <IconButton
          className="odx-ribbon__collapse" label={collapsed ? 'Expand ribbon' : 'Collapse ribbon'}
          icon={collapsed ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
          onClick={() => onCollapsedChange(!collapsed)}
        />
      )}
      </div>
      {!collapsed && (
      <div className="odx-ribbon__panel" role="tabpanel" id={panelId} aria-labelledby={tabId(current.id)}>
        {current.groups.filter((g) => g.commands.length > 0).map((g) => {
          const groupLabel = `${base}-group-${g.id}`;
          return (
            <div key={g.id} className="odx-ribbon__group" role="group" aria-labelledby={groupLabel}>
              <div className="odx-ribbon__commands">
                {layout(g.commands).map((col) => (
                  <div key={col[0].id} className={col[0].size === 'small' ? 'odx-ribbon__stack' : 'odx-ribbon__single'}>
                    {col.map((c) => <Command key={c.id} command={c} />)}
                  </div>
                ))}
              </div>
              <div id={groupLabel} className="odx-ribbon__grouplabel">{g.label}</div>
            </div>
          );
        })}
      </div>
      )}
    </div>
  );
}
