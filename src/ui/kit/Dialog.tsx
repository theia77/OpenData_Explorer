import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from './Button';

export type DialogProps = {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  actions?: ReactNode;
  dismissible?: boolean;
};

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export function Dialog({ open, title, onClose, children, actions, dismissible = true }: DialogProps) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? ref.current)?.focus();
    return () => { previous?.focus?.(); };
  }, [open]);

  if (!open) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && dismissible) { e.stopPropagation(); onClose(); return; }
    if (e.key !== 'Tab') return;
    const els = Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (els.length === 0) { e.preventDefault(); ref.current?.focus(); return; }
    const firstEl = els[0], lastEl = els[els.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === firstEl || active === ref.current)) { e.preventDefault(); lastEl.focus(); }
    else if (!e.shiftKey && active === lastEl) { e.preventDefault(); firstEl.focus(); }
  };

  return (
    <div className="odx-dialog-backdrop" onMouseDown={(e) => {
      if (e.target !== e.currentTarget) return;
      e.preventDefault(); // a press on the backdrop must not move focus out of the dialog
      if (dismissible) onClose();
    }}>
      <div ref={ref} className="odx-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 id={titleId} className="odx-dialog__title">{title}</h2>
        <div className="odx-dialog__body">{children}</div>
        {actions && <div className="odx-dialog__actions">{actions}</div>}
      </div>
    </div>
  );
}

/** Imperative replacement for window.confirm. Resolves true on confirm, false on cancel, Esc or backdrop click. */
export function confirmDialog(
  message: string,
  opts: { title?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean } = {},
): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const finish = (value: boolean) => {
      root.unmount();
      host.remove();
      resolve(value);
    };
    root.render(
      <Dialog
        open
        title={opts.title ?? 'Please confirm'}
        onClose={() => finish(false)}
        actions={
          <>
            <Button onClick={() => finish(false)}>{opts.cancelLabel ?? 'Cancel'}</Button>
            <Button variant={opts.danger ? 'danger' : 'primary'} onClick={() => finish(true)}>{opts.confirmLabel ?? 'Confirm'}</Button>
          </>
        }
      >
        <p className="odx-dialog__text">{message}</p>
      </Dialog>,
    );
  });
}
