import type { ReactNode } from 'react';
import { ChartColumnBig, House } from 'lucide-react';
import { ThemeToggle } from '../kit';
import { AccountButton } from '../account/AccountButton';
import { InstallApp } from './InstallApp';
import { HowToUse } from './HowToUse';

interface Props {
  title: string;
  subtitle?: string;
  /** A short note beside the subtitle, such as "Read-only" or "Not saved". */
  badge?: string;
  /** Screen-specific actions, shown before the theme toggle. */
  actions?: ReactNode;
  /** Makes the brand a Home button and shows a Home button: both leave the current project for the start page. */
  onHome?: () => void;
}

/** The product's mark: a chart glyph on an indigo gradient square. 24px in the header. */
export function BrandMark({ size = 20 }: { size?: number }) {
  return (
    <span className="odx-brandmark" aria-hidden="true" style={{ width: size, height: size }}>
      <ChartColumnBig size={Math.round(size * 0.62)} strokeWidth={2.5} />
    </span>
  );
}

/** The bar across the top: brand (a Home button inside a project), project name, actions, theme, Home. */
export function AppHeader({ title, subtitle, badge, actions, onHome }: Props) {
  const brand = (
    <>
      <BrandMark size={24} />
      <span className={subtitle ? 'odx-appheader__title odx-hide-narrow' : 'odx-appheader__title'}>{title}</span>
    </>
  );
  return (
    <header className="odx-appheader">
      <div className="odx-appheader__brand">
        {onHome
          ? (
            <button type="button" className="odx-appheader__home" onClick={onHome} aria-label={`${title} home`} title="Home">
              {brand}
            </button>
          )
          : <span className="odx-appheader__static">{brand}</span>}
        {subtitle && (
          <>
            <span className="odx-appheader__sep" aria-hidden="true" />
            <span className="odx-appheader__subtitle" title={subtitle}>{subtitle}</span>
            {badge && <span className="odx-appheader__badge odx-hide-narrow">{badge}</span>}
          </>
        )}
      </div>
      <div className="odx-appheader__actions">
        {actions}
        {!onHome && <InstallApp />}
        <HowToUse />
        <AccountButton />
        <ThemeToggle />
        {onHome && (
          <>
            <span className="odx-appheader__divider" aria-hidden="true" />
            <button type="button" className="odx-btn odx-btn--subtle odx-appheader__homebtn" onClick={onHome} aria-label="Home" title="Back to the start page">
              <House size={16} aria-hidden="true" />
              <span className="odx-hide-narrow">Home</span>
            </button>
          </>
        )}
      </div>
    </header>
  );
}
