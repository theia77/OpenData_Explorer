import { useEffect, useState } from 'react';
import { messageOf } from '../../app/loadProject';
import { listVersions, type ReportVersion } from '../../sync/reports';
import { Banner, Button, confirmDialog, Dialog, Spinner } from '../kit';
import { useAccount } from './context';
import { sizeOf, whenOf } from './text';

/** The earlier versions of an account report, for its owner and editors. */
export function HistoryDialog({ reportId, name, onRestore, onClose }: {
  reportId: string; name: string; onRestore: (version: ReportVersion) => Promise<void>; onClose: () => void;
}) {
  const account = useAccount()!;
  const [versions, setVersions] = useState<ReportVersion[]>();
  const [error, setError] = useState<string>();
  /** The path of the version being restored. */
  const [busy, setBusy] = useState<string>();
  useEffect(() => {
    let left = false;
    account.backend().then((b) => listVersions(b, reportId)).then(
      (found) => { if (!left) setVersions(found); },
      (e) => { if (!left) setError(messageOf(e)); },
    );
    return () => { left = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId]);

  const restore = async (v: ReportVersion) => {
    if (!(await confirmDialog(
      `The report goes back to how it was on ${whenOf(v.saved_at)}, for everyone who can open it. What you have now is kept in the history.`,
      { title: 'Restore this version?', confirmLabel: 'Restore' },
    ))) return;
    setBusy(v.path);
    setError(undefined);
    try {
      await onRestore(v);
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setBusy(undefined);
    }
  };

  return (
    <Dialog open title={`Version history of ${name}`} onClose={() => { if (!busy) onClose(); }} actions={<Button variant="primary" disabled={busy !== undefined} onClick={onClose}>Done</Button>}>
      <p className="odx-share__note">Earlier versions from your account, newest first. Up to 5 are kept; quick saves in a row count as one.</p>
      {error && <Banner tone="error">{error}</Banner>}
      {!versions && !error && <Spinner size={16} label="Loading the versions" />}
      {versions?.length === 0 && <p className="odx-share__note">No earlier versions yet. They appear here as the report is changed and saved.</p>}
      {versions && versions.length > 0 && (
        <ul className="odx-share__list">
          {versions.map((v) => (
            <li key={v.path}>
              <span className="odx-history__when">
                <span>{whenOf(v.saved_at)}</span>
                <span className="odx-profile__when">{[v.saved_by, sizeOf(v.size)].filter(Boolean).join(', ')}</span>
              </span>
              <Button disabled={busy !== undefined} busy={busy === v.path} aria-label={`Restore the version of ${whenOf(v.saved_at)}`} onClick={() => void restore(v)}>Restore</Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
