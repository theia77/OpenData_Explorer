import { CircleSlash } from '../icons';
import { PBIX_LAYOUT_ONLY_MESSAGE } from '../../project/pbix';
import { PAUSED_MESSAGE } from './paused';
import { Spinner as KitSpinner } from '../kit';

/** Shown in place of a whole visual that cannot be rendered exactly: never a partial or approximate visual. */
export function Placeholder({ reason }: { reason: string }) {
  return (
    <div className="visual-placeholder odx-placeholder" role="note">
      <CircleSlash size={24} aria-hidden="true" className="odx-placeholder__icon" />
      <div className="odx-placeholder__title">{reason === PAUSED_MESSAGE ? 'Not up to date' : "Can't show this visual"}</div>
      <div className="odx-placeholder__reason">
        {reason === PBIX_LAYOUT_ONLY_MESSAGE || reason === PAUSED_MESSAGE ? reason : `Not supported yet: ${reason}`}
      </div>
    </div>
  );
}

/** Shown while a visual's query runs. */
export function Spinner() {
  return (
    <div className="visual-spinner odx-visual-loading">
      <KitSpinner size={18} label="Loading" />
    </div>
  );
}
