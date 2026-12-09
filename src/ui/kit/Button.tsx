import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Spinner } from './Spinner';

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'subtle' | 'danger';
  size?: 'sm' | 'md';
  icon?: ReactNode;
  busy?: boolean;
};

export function Button({ variant = 'secondary', size = 'md', icon, busy, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  const cls = ['odx-btn', `odx-btn--${variant}`, size === 'sm' ? 'odx-btn--sm' : '', className].filter(Boolean).join(' ');
  return (
    <button {...rest} type={type} className={cls} disabled={disabled || busy} aria-busy={busy ? true : undefined}>
      {busy ? <Spinner size={14} /> : icon}
      {children}
    </button>
  );
}
