import type { ReactNode } from 'react';
import { ChartColumnBig, FolderOpen } from 'lucide-react';
import { Button, ThemeToggle } from '../kit';

interface Props {
  title: string;
  subtitle?: string;
  /** Screen-specific actions, shown before the theme toggle. */
  actions?: ReactNode;
  /** Shows "Open another", which leaves the current project. */
  onHome?: () => void;
}

/** The product's mark: a chart glyph on the brand colour. 20px in the header, larger on the landing page. */
export function BrandMark({ size = 20 }: { size?: number }) {
  return (
    <span className="odx-brandmark" aria-hidden="true" style={{ width: size, height: size }}>
      <ChartColumnBig size={Math.round(size * 0.7)} strokeWidth={2.5} />
    </span>
  );
}

/** The 48px bar across the top: brand mark, product and project name, actions. */
export function AppHeader({ title, subtitle, actions, onHome }: Props) {
  return (
    <header className="odx-appheader">
      <div className="odx-appheader__brand">
        <BrandMark />
        <span className={subtitle ? 'odx-appheader__title odx-hide-narrow' : 'odx-appheader__title'}>{title}</span>
        {subtitle && (
          <>
            <span className="odx-appheader__sep odx-hide-narrow" aria-hidden="true">/</span>
            <span className="odx-appheader__subtitle" title={subtitle}>{subtitle}</span>
          </>
        )}
      </div>
      <div className="odx-appheader__actions">
        {actions}
        <ThemeToggle />
        {onHome && (
          <Button variant="subtle" icon={<FolderOpen size={16} aria-hidden="true" />} onClick={onHome} aria-label="Open another" title="Open another project">
            <span className="odx-hide-narrow">Open another</span>
          </Button>
        )}
      </div>
    </header>
  );
}
