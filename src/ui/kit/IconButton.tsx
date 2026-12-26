import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

export type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: ReactNode; pressed?: boolean };

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, pressed, className, type = 'button', ...rest }, ref,
) {
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      className={['odx-iconbtn', className].filter(Boolean).join(' ')}
      aria-label={label}
      title={rest.title ?? label}
      aria-pressed={pressed}
    >
      {icon}
    </button>
  );
});
