import type { ReactNode } from 'react';
import { House } from '../icons';
import { ThemeMenu } from '../kit';
import { AccountButton } from '../account/AccountButton';
import { DownloadApps } from './DownloadApps';
import { InstallApp } from './InstallApp';
import { HowToUse } from './HowToUse';

interface Props {
  title: string;
  subtitle?: string;
  /** A short note beside the subtitle, such as "Read-only" or "Not saved". */
  badge?: string;
  /** Screen-specific actions, shown before the help buttons. */
  actions?: ReactNode;
  /** Save, Undo and Redo, before the project's name. */
  quick?: ReactNode;
  /** The search box in the middle. */
  search?: ReactNode;
  /** Makes the brand a Home button and shows a Home button: both leave the current project for the start page. */
  onHome?: () => void;
}

/**
 * The product's mark: ascending bars inside a lens, on the yellow tile: exploring data. The same drawing is the tab
 * icon in index.html and the app icons in public/icons.
 */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg className="odx-brandmark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" fill="var(--odx-brand-from)" />
      <circle cx="14" cy="14" r="8.2" fill="none" stroke="var(--odx-on-brand)" strokeWidth="2.6" />
      <path d="M20.2 20.2 25.4 25.4" stroke="var(--odx-on-brand)" strokeWidth="3.4" strokeLinecap="round" />
      <rect x="9.9" y="14.6" width="2.4" height="4.4" rx=".6" fill="var(--odx-on-brand)" />
      <rect x="12.8" y="11.8" width="2.4" height="7.2" rx=".6" fill="var(--odx-on-brand)" />
      <rect x="15.7" y="9.2" width="2.4" height="9.8" rx=".6" fill="var(--odx-on-brand)" />
    </svg>
  );
}

/**
 * The bar across the top. Left: the brand (a Home button inside a project), then the project's name and its state.
 * Right, in groups: help (install, how to use), then you (theme, account), then Home.
 */
export function AppHeader({ title, subtitle, badge, quick, search, actions, onHome }: Props) {
  const brand = (
    <>
      <BrandMark />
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
        {quick && <span className="odx-titletools">{quick}</span>}
        {subtitle && (
          <>
            <span className="odx-appheader__sep" aria-hidden="true" />
            <span className="odx-appheader__subtitle" title={subtitle}>{subtitle}</span>
            {badge && <span className="odx-appheader__badge odx-hide-narrow">{badge}</span>}
          </>
        )}
      </div>
      {search}
      <div className="odx-appheader__actions">
        {actions}
        {!onHome && <InstallApp />}
        {!onHome && <DownloadApps />}
        <HowToUse />
        <span className="odx-appheader__divider" aria-hidden="true" />
        <ThemeMenu />
        <AccountButton />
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
