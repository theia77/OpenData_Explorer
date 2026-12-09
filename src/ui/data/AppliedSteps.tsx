import { X } from 'lucide-react';
import type { ImportedTable } from '../../data/dataset';
import { stepLabel } from '../../data/steps';
import { Banner, IconButton } from '../kit';

interface Props {
  table: ImportedTable;
  onDelete: (index: number) => void;
  /** Receives each step's delete button, so the caller can place focus. */
  buttonRef: (index: number, el: HTMLButtonElement | null) => void;
  error?: string;
  onDismissError: () => void;
}

/** The body of the Applied steps pane: the source, then each step with a delete button. */
export function AppliedSteps({ table, onDelete, buttonRef, error, onDismissError }: Props) {
  return (
    <div className="odx-steps">
      {error && <Banner tone="error" onDismiss={onDismissError}>{error}</Banner>}
      <p className="odx-steps__source">Source: {table.source}</p>
      <ol className="odx-steps__list">
        {table.steps.map((s, i) => {
          const label = stepLabel(s);
          return (
            <li key={i} className="odx-steps__item">
              <span className="odx-steps__label">{label}</span>
              <IconButton
                ref={(el) => buttonRef(i, el)} label={`Delete step ${label}`}
                icon={<X size={14} aria-hidden="true" />} onClick={() => onDelete(i)}
              />
            </li>
          );
        })}
      </ol>
    </div>
  );
}
