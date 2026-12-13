import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { messageOf } from '../../app/loadProject';
import type { Role, Share } from '../../sync/reports';
import { Banner, Button, Dialog, IconButton } from '../kit';
import { useAccount } from './context';

/** The owner's list of who else may open a report. */
export function ShareDialog({ reportId, name, onClose }: { reportId: string; name: string; onClose: () => void }) {
  const account = useAccount()!;
  const [shares, setShares] = useState<Share[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('viewer');
  const [error, setError] = useState<string>();

  const run = useCallback(async (change?: () => Promise<void>) => {
    try {
      await change?.();
      setShares(await (await account.backend()).shares(reportId));
      setError(undefined);
    } catch (e) {
      setError(messageOf(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId]);
  useEffect(() => { void run(); }, [run]);

  const add = (e: FormEvent) => {
    e.preventDefault();
    const address = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+$/.test(address)) return setError('Enter the email of their Google account.');
    if (address === account.user?.email.toLowerCase()) return setError('That is your own address.');
    return void run(async () => {
      await (await account.backend()).addShare({ report_id: reportId, email: address, role });
      setEmail('');
    });
  };

  return (
    <Dialog open title={`Share ${name}`} onClose={onClose} actions={<Button variant="primary" onClick={onClose}>Done</Button>}>
      <p className="odx-share__note">
        People you add see this report, with all its rows, under Shared with me after they sign in with that Google
        account. No email is sent, so tell them.
      </p>
      <form className="odx-share__form" onSubmit={add} noValidate>
        <label className="odx-share__email">
          Google email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </label>
        <label>
          Can
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="viewer">view</option>
            <option value="editor">edit</option>
          </select>
        </label>
        <Button type="submit">Add</Button>
      </form>
      {error && <Banner tone="error">{error}</Banner>}
      <ul className="odx-share__list">
        {shares.map((s) => (
          <li key={s.email}>
            <span>{s.email}</span>
            <span className="odx-profile__when">{s.role === 'editor' ? 'Can edit' : 'Can view'}</span>
            <IconButton
              label={`Stop sharing with ${s.email}`} icon={<X size={16} aria-hidden="true" />}
              onClick={() => void run(async () => (await account.backend()).removeShare(reportId, s.email))}
            />
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
