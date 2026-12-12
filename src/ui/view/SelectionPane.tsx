import { ArrowDown, ArrowUp, Eye, EyeOff } from 'lucide-react';
import type { Page, Visual } from '../../report/types';
import { IconButton } from '../kit';

interface Props {
  page: Page;
  selected?: string;
  /** A visual's name as the canvas says it. */
  describe: (v: Visual) => string;
  onSelect: (visual: string) => void;
  /** Given when hiding is allowed. */
  onToggleHidden?: (visual: string, hidden: boolean) => void;
  /** Given when the front-to-back order can change. */
  onMove?: (visual: string, to: 'forward' | 'backward') => void;
}

const hidden = (v: Visual) => (v.raw as { isHidden?: boolean } | null)?.isHidden === true;

/** The page's visuals, front-most first, to pick (and, where allowed, hide or reorder) one that is hard to click. */
export function SelectionPane({ page, selected, describe, onSelect, onToggleHidden, onMove }: Props) {
  const all = [...page.visuals].sort((a, b) => b.z - a.z).filter((v) => v.type !== 'visualGroup');
  if (all.length === 0) return <p className="odx-pane-hint">This page has no visuals.</p>;
  return (
    <ul className="odx-selection">
      {all.map((v, i) => {
        const name = describe(v);
        const off = hidden(v);
        const cls = ['odx-selection__row', v.name === selected && 'odx-selection__row--current', off && 'odx-selection__row--hidden']
          .filter(Boolean).join(' ');
        return (
          <li key={v.name} className={cls}>
            <button
              type="button" className="odx-selection__name" title={name} aria-current={v.name === selected ? 'true' : undefined}
              onClick={() => onSelect(v.name)}
            >
              {name}
            </button>
            {onMove && (
              <>
                <IconButton
                  label={`Bring ${name} forward`} icon={<ArrowUp size={14} aria-hidden="true" />} disabled={i === 0}
                  onClick={() => onMove(v.name, 'forward')}
                />
                <IconButton
                  label={`Send ${name} backward`} icon={<ArrowDown size={14} aria-hidden="true" />} disabled={i === all.length - 1}
                  onClick={() => onMove(v.name, 'backward')}
                />
              </>
            )}
            {onToggleHidden && (
              <IconButton
                label={`${off ? 'Show' : 'Hide'} ${name}`}
                icon={off ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                onClick={() => onToggleHidden(v.name, !off)}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
