import type { Page } from '../report/types';

interface Props {
  pages: Page[];
  current: number;
  onSelect: (index: number) => void;
}

/** The report's pages in order; the current one is marked. */
export function PageList({ pages, current, onSelect }: Props) {
  return (
    <nav className="page-list" aria-label="Pages">
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {pages.map((p, i) => (
          <li key={p.name}>
            <button
              type="button"
              aria-current={i === current ? 'page' : undefined}
              onClick={() => onSelect(i)}
              style={{
                display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px', border: 0, cursor: 'pointer',
                background: i === current ? '#FFFFFF' : 'transparent', fontWeight: i === current ? 600 : 400,
                borderLeft: `3px solid ${i === current ? '#2A78D6' : 'transparent'}`,
              }}
            >
              {p.displayName}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
