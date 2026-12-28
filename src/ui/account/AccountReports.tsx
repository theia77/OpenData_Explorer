import { useCallback, useEffect, useState } from 'react';
import { FileChartColumn, Trash2 } from '../icons';
import { messageOf } from '../../app/loadProject';
import { deleteReport, type ReportRow, type Role } from '../../sync/reports';
import { sizeOf, whenOf } from './text';
import { Banner, confirmDialog, IconButton, Spinner } from '../kit';
import { useAccount } from './context';

/** The start page's list of what is in the account. */
export function AccountReports({ busy, onOpen }: { busy: boolean; onOpen: (row: ReportRow, role?: Role) => void }) {
  const account = useAccount();
  const userId = account?.user?.id;
  const [rows, setRows] = useState<ReportRow[]>();
  const [error, setError] = useState<string>();
  const [roles, setRoles] = useState(new Map<string, Role>());
  const backend = account?.backend;

  const load = useCallback(async () => {
    if (!backend) return;
    try {
      const b = await backend();
      const list = await b.list();
      const me = account?.user?.email.toLowerCase();
      if (me) setRoles(new Map((await b.sharedWith(me)).map((x) => [x.report_id, x.role])));
      setRows(list);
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
      `${row.name} is removed from your account on every device, with its earlier versions. Copies saved on your computer stay. This can't be undone.`,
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

  const address = account.user!.email.toLowerCase();
  const mine = rows?.filter((r) => !r.user_id || r.user_id === userId) ?? [];
  const shared = rows?.filter((r) => r.user_id && r.user_id !== userId) ?? [];

  const leave = async (row: ReportRow) => {
    const ok = await confirmDialog(`${row.name} leaves your list. The owner keeps it and can share it with you again.`, {
      title: `Remove ${row.name}?`, confirmLabel: 'Remove',
    });
    if (!ok) return;
    try {
      await (await account.backend()).removeShare(row.id, address);
    } catch (e) {
      setError(messageOf(e));
      return;
    }
    await load();
  };

  const item = (row: ReportRow, detail: string, role: Role | undefined, away: { label: string; run: () => void }) => (
    <li key={row.id} className="odx-account__row">
      <button type="button" className="odx-project" onClick={() => onOpen(row, role)} disabled={busy} aria-label={`Open ${row.name}, ${detail}`}>
        <FileChartColumn className="odx-project__icon" size={20} aria-hidden="true" />
        <span className="odx-project__text">
          <span className="odx-project__name">{row.name}</span>
          <span className="odx-project__path">{detail}</span>
        </span>
      </button>
      <IconButton label={away.label} icon={<Trash2 size={16} aria-hidden="true" />} onClick={away.run} />
    </li>
  );
  const detailOf = (row: ReportRow) => `${sizeOf(row.size)}, changed ${whenOf(row.updated_at)}`;

  return (
    <>
      <section className="odx-landing__section" aria-labelledby="odx-account-title">
        <h2 id="odx-account-title" className="odx-landing__subtitle">In your account</h2>
        {error && <Banner tone="error" title="Could not reach your account">{error}</Banner>}
        {!error && !rows && <Spinner size={16} label="Loading your reports" />}
        {rows && mine.length === 0 && <p className="odx-account__none">Nothing saved yet. Open a report and choose Save to account.</p>}
        {mine.length > 0 && (
          <ul className="odx-projects">
            {mine.map((row) => item(row, detailOf(row), undefined, { label: `Delete ${row.name} from your account`, run: () => void remove(row) }))}
          </ul>
        )}
      </section>
      {shared.length > 0 && (
        <section className="odx-landing__section" aria-labelledby="odx-shared-title">
          <h2 id="odx-shared-title" className="odx-landing__subtitle">Shared with me</h2>
          <ul className="odx-projects">
            {shared.map((row) => {
              const role = roles.get(row.id) ?? 'viewer';
              const detail = `from ${row.owner_email ?? 'someone'}, ${role === 'editor' ? 'you can edit' : 'view only'}, ${detailOf(row)}`;
              return item(row, detail, role, { label: `Remove ${row.name} from your list`, run: () => void leave(row) });
            })}
          </ul>
        </section>
      )}
    </>
  );
}
