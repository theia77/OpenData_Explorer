import { useCallback, useEffect, useState } from 'react';
import { messageOf } from '../../app/loadProject';
import { deviceId } from '../../sync/device';
import type { Device } from '../../sync/reports';
import { Banner, Button, confirmDialog, Dialog, Spinner } from '../kit';
import { useAccount } from './context';
import { sizeOf, whenOf } from './text';

export function ProfileDialog({ onClose }: { onClose: () => void }) {
  const account = useAccount()!;
  const user = account.user!;
  const [devices, setDevices] = useState<Device[]>();
  const [used, setUsed] = useState<string>();
  const [error, setError] = useState<string>();
  const here = deviceId();

  const load = useCallback(async () => {
    try {
      const b = await account.backend();
      const [list, rows] = await Promise.all([b.devices(), b.list()]);
      const own = rows.filter((r) => !r.user_id || r.user_id === user.id);
      setDevices(list);
      setUsed(`${own.length} report${own.length === 1 ? '' : 's'}, ${sizeOf(own.reduce((n, r) => n + r.size, 0))}`);
      setError(undefined);
    } catch (e) {
      setError(messageOf(e));
    }
    // Once per person: the account object changes identity whenever the provider renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id]);
  useEffect(() => { void load(); }, [load]);

  const others = devices?.filter((d) => d.id !== here) ?? [];
  const signOutOthers = async () => {
    const ok = await confirmDialog(
      'Every other phone and computer signed in to this account is signed out, within an hour at the latest.',
      { title: 'Sign out other devices?', confirmLabel: 'Sign out' },
    );
    if (!ok) return;
    try {
      await account.signOutOthers();
      await (await account.backend()).removeDevices(others.map((d) => d.id));
    } catch (e) {
      setError(messageOf(e));
      return;
    }
    await load();
  };

  const facts: [string, string | undefined][] = [
    ['Name', user.name], ['Email', user.email], ['Signed in with', 'Google'],
    ['Joined', user.joined && whenOf(user.joined)], ['Last sign-in', user.lastSignIn && whenOf(user.lastSignIn)],
    ['In your account', used],
  ];

  return (
    <Dialog
      open title="Your profile" onClose={onClose}
      actions={(
        <>
          <Button onClick={() => { onClose(); void account.signOut(); }}>Sign out</Button>
          <Button variant="primary" onClick={onClose}>Done</Button>
        </>
      )}
    >
      {user.picture && <img className="odx-profile__picture" src={user.picture} alt="" referrerPolicy="no-referrer" />}
      <dl className="odx-profile__facts">
        {facts.filter(([, value]) => value).map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      <h3 className="odx-profile__subtitle">Signed-in devices</h3>
      {error && <Banner tone="error">{error}</Banner>}
      {!error && !devices && <Spinner size={16} label="Loading devices" />}
      {devices && (
        <ul className="odx-profile__devices">
          {devices.map((d) => (
            <li key={d.id}>
              <span>{d.label}</span>
              <span className="odx-profile__when">{d.id === here ? 'This device' : `Last used ${whenOf(d.last_seen)}`}</span>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && <Button onClick={() => void signOutOthers()}>Sign out all other devices</Button>}
    </Dialog>
  );
}
