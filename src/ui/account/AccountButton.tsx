import { useState } from 'react';
import { CircleUserRound, LogOut, UserRound } from '../icons';
import { Menu } from '../kit';
import { useAccount } from './context';
import { ProfileDialog } from './ProfileDialog';

/** The first letter or digit of an email address, for the round account button. */
export const initial = (email: string): string => (email.match(/[a-z0-9]/i)?.[0] ?? '?').toUpperCase();

/** In the header: Sign in, or who is signed in (a round initial) with a menu for the profile and signing out. */
export function AccountButton() {
  const account = useAccount();
  const [profile, setProfile] = useState(false);
  if (!account) return null;
  const { user } = account;
  if (!user) {
    return (
      <button type="button" className="odx-btn odx-btn--subtle" onClick={account.signIn} aria-label="Sign in" title="Sign in with Google to sync reports between devices">
        <CircleUserRound size={16} aria-hidden="true" />
        <span className="odx-hide-narrow">Sign in</span>
      </button>
    );
  }
  return (
    <>
    {profile && <ProfileDialog onClose={() => setProfile(false)} />}
    <Menu
      align="end"
      header={<><span className="odx-menu__header-label">Signed in as</span><span className="odx-menu__header-value">{user.email}</span></>}
      items={[{ label: 'Profile', icon: <UserRound size={16} aria-hidden="true" />, onSelect: () => setProfile(true) }, { label: 'Sign out', icon: <LogOut size={16} aria-hidden="true" />, onSelect: () => void account.signOut() }]}
      trigger={({ open, toggle, ref }) => (
        <button
          ref={ref} type="button" className="odx-avatarbtn" onClick={toggle} aria-haspopup="menu" aria-expanded={open}
          aria-label={`Account ${user.email}`} title={`Signed in as ${user.email}`}
        >
          <span className="odx-avatar" aria-hidden="true">{initial(user.email)}</span>
        </button>
      )}
    />
    </>
  );
}
