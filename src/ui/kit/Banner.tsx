import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { IconButton } from './IconButton';

const ICONS = { info: Info, warning: TriangleAlert, error: CircleAlert, success: CircleCheck };

export type BannerProps = {
  tone: 'info' | 'warning' | 'error' | 'success';
  title?: string;
  children: ReactNode;
  onDismiss?: () => void;
};

export function Banner({ tone, title, children, onDismiss }: BannerProps) {
  const Icon = ICONS[tone];
  return (
    <div className={`odx-banner odx-banner--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon className="odx-banner__icon" size={18} aria-hidden="true" />
      <div className="odx-banner__body">
        {title && <div className="odx-banner__title">{title}</div>}
        <div>{children}</div>
      </div>
      {onDismiss && <IconButton label="Dismiss" icon={<X size={16} aria-hidden="true" />} onClick={onDismiss} />}
    </div>
  );
}
