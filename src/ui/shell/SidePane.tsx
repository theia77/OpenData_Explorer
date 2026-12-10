import { useEffect, useId, useRef, type ReactNode, type Ref } from 'react';
import { ChevronLeft, PanelRightClose } from 'lucide-react';
import { IconButton } from '../kit';

interface Props {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  /** The title element, focusable programmatically (tabIndex -1). */
  titleRef?: Ref<HTMLHeadingElement>;
  /** Extra class names (e.g. a width modifier). */
  className?: string;
}

/** A collapsible pane on the right. Collapsed, it is a 32px strip with its title written vertically. */
export function SidePane({ title, open, onToggle, children, titleRef, className }: Props) {
  const extra = className ? ` ${className}` : '';
  const bodyId = useId();
  const collapseRef = useRef<HTMLButtonElement>(null);
  const expandRef = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  // Toggling unmounts the button that had focus; hand focus to its counterpart (not on first mount).
  useEffect(() => {
    if (mounted.current) (open ? collapseRef : expandRef).current?.focus();
    mounted.current = true;
  }, [open]);
  if (!open) {
    return (
      <aside className={`odx-sidepane odx-sidepane--collapsed${extra}`} aria-label={title}>
        <button
          ref={expandRef} type="button" className="odx-sidepane__strip" onClick={onToggle}
          aria-label={`Expand ${title}`} title={`Expand ${title}`} aria-expanded={false}
        >
          <ChevronLeft size={16} aria-hidden="true" />
          <span className="odx-sidepane__vtitle" aria-hidden="true">{title}</span>
        </button>
      </aside>
    );
  }
  return (
    <aside className={`odx-sidepane odx-sidepane--open${extra}`} aria-label={title}>
      <div className="odx-sidepane__header">
        <h2 ref={titleRef} tabIndex={-1} className="odx-sidepane__title">{title}</h2>
        <IconButton
          ref={collapseRef} label={`Collapse ${title}`} icon={<PanelRightClose size={16} aria-hidden="true" />} onClick={onToggle}
          aria-expanded aria-controls={bodyId}
        />
      </div>
      <div className="odx-sidepane__body" id={bodyId}>{children}</div>
    </aside>
  );
}
