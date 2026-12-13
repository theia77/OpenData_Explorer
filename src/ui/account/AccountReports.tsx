import { useCallback, useEffect, useState } from 'react';
import { FileChartColumn, Trash2 } from 'lucide-react';
import { messageOf } from '../../app/loadProject';
import { deleteReport, type ReportRow } from '../../sync/reports';
import { Banner, confirmDialog, IconButton, Spinner } from '../kit';
import { useAccount } from './context';

const sizeOf = (bytes: number) =>
  (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** The start page's list of what is in the account. */
export function AccountReports({ busy, onOpen }: { busy: boolean; onOpen: (row: ReportRow) => void }) {
  const account = useAccount();
  const userId = account?.user?.id;
  const [rows, setRows] = useState<ReportRow[]>();
  const [error, setError] = useState<string>();
  const backend = account?.backend;

  const load = useCallback(async () => {
    if (!backend) return;
    try {
      setRows(await (await backend()).list());
      setError(undefined);
    } catch (e) {
      setError(messageOf(e));
    }
  }, [backend]);

  useEffect(() => {
    setRows(undefined);
    if (userId) void load();
    // Once per person: `load` changes identity with the account object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  if (!account || !userId) return null;

  const remove = async (row: ReportRow) => {
    const ok = await confirmDialog(
      `${row.name} is removed from your account on every device. Copies saved on your computer stay. This can't be undone.`,
      { title: `Delete ${row.name}?`, confirmLabel: 'Delete', danger: true },
    );
    if (!ok) return;
    try {
      await deleteReport(await account.backend(), row);
    } catch (e) {
      setError(messageOf(e));
      return;
    }
    await load();
  };

  return (
    <section className="odx-landing__section" aria-labelledby="odx-account-title">
      <h2 id="odx-account-title" className="odx-landing__subtitle">In your account</h2>
      {error && <Banner tone="error" title="Could not reach your account">{error}</Banner>}
      {!error && !rows && <Spinner size={16} label="Loading your reports" />}
      {rows?.length === 0 && <p className="odx-account__none">Nothing saved yet. Open a report and choose Save to account.</p>}
      {rows && rows.length > 0 && (
        <ul className="odx-projects">
          {rows.map((row) => {
            const detail = `${sizeOf(row.size)}, changed ${new Date(row.updated_at).toLocaleString()}`;
            return (
              <li key={row.id} className="odx-account__row">
                <button type="button" className="odx-project" onClick={() => onOpen(row)} disabled={busy} aria-label={`Open ${row.name}, ${detail}`}>
                  <FileChartColumn className="odx-project__icon" size={20} aria-hidden="true" />
                  <span className="odx-project__text">
                    <span className="odx-project__name">{row.name}</span>
                    <span className="odx-project__path">{detail}</span>
                  </span>
                </button>
                <IconButton label={`Delete ${row.name} from your account`} icon={<Trash2 size={16} aria-hidden="true" />} onClick={() => void remove(row)} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
