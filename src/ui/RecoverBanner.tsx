import { useEffect, useState } from 'react';
import { dropCopy, KEEP_DAYS, listCopies, type RecoveryCopy } from '../app/recovery';
import { Banner, Button, confirmDialog } from './kit';

const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** On the start page: work that was not saved when the app stopped. */
export function RecoverBanner({ busy, onRecover }: { busy: boolean; onRecover: (copy: RecoveryCopy) => void }) {
  const [copies, setCopies] = useState<RecoveryCopy[]>([]);
  useEffect(() => {
    let left = false;
    listCopies().then((found) => { if (!left) setCopies(found); }, () => {});
    return () => { left = true; };
  }, []);
  if (copies.length === 0) return null;
  const discard = async (copy: RecoveryCopy) => {
    if (!(await confirmDialog(`The unsaved work in ${copy.name} is deleted from this device. This can't be undone.`, {
      title: 'Discard unsaved work?', confirmLabel: 'Discard', danger: true,
    }))) return;
    await dropCopy(copy.id).catch(() => {});
    setCopies((all) => all.filter((c) => c.id !== copy.id));
  };
  return (
    <Banner tone="info" title="Recover unsaved work">
      <p className="odx-recover__text">The app closed before this was saved. Copies stay on this device only, for {KEEP_DAYS} days.</p>
      <ul className="odx-recover__list">
        {copies.map((c) => (
          <li key={c.id} className="odx-recover__item">
            <span className="odx-recover__name">{c.name}</span>
            <span className="odx-recover__when">{when(c.at)}</span>
            <span className="odx-recover__actions">
              <Button variant="primary" disabled={busy} aria-label={`Recover ${c.name}`} onClick={() => onRecover(c)}>Recover</Button>
              <Button disabled={busy} aria-label={`Discard ${c.name}`} onClick={() => void discard(c)}>Discard</Button>
            </span>
          </li>
        ))}
      </ul>
    </Banner>
  );
}
