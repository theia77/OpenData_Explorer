import { useState } from 'react';
import { CircleUserRound, LogOut, UserRound } from 'lucide-react';
import { Menu } from '../kit';
import { useAccount } from './context';
import { ProfileDialog } from './ProfileDialog';

/** In the header: Sign in, or who is signed in with a way out. */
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
      items={[{ label: 'Profile', icon: <UserRound size={16} aria-hidden="true" />, onSelect: () => setProfile(true) }, { label: 'Sign out', icon: <LogOut size={16} aria-hidden="true" />, onSelect: () => void account.signOut() }]}
      trigger={({ open, toggle, ref }) => (
        <button
          ref={ref} type="button" className="odx-btn odx-btn--subtle" onClick={toggle} aria-haspopup="menu" aria-expanded={open}
          aria-label={`Account ${user.email}`} title={`Signed in as ${user.email}`}
        >
          <CircleUserRound size={16} aria-hidden="true" />
          <span className="odx-account__email odx-hide-narrow">{user.email}</span>
        </button>
      )}
    />
    </>
  );
}
