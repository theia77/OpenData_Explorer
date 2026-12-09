import type { ReactNode } from 'react';

interface View {
  id: string;
  label: string;
  icon: ReactNode;
  disabled?: boolean;
}

interface Props {
  views: View[];
  current: string;
  onSelect: (id: string) => void;
}

/** The narrow rail on the left that switches between the app's views (Report; later Data and Model). */
export function ViewRail({ views, current, onSelect }: Props) {
  return (
    <nav className="odx-viewrail" aria-label="Views">
      {views.map((v) => (
        <button
          key={v.id}
          type="button"
          className="odx-viewrail__item"
          aria-label={v.label}
          title={v.label}
          aria-current={v.id === current ? 'page' : undefined}
          disabled={v.disabled}
          onClick={() => onSelect(v.id)}
        >
          {v.icon}
        </button>
      ))}
    </nav>
  );
}
