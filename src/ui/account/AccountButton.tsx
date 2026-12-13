import { CircleUserRound, LogOut } from 'lucide-react';
import { Menu } from '../kit';
import { useAccount } from './context';

/** In the header: Sign in, or who is signed in with a way out. */
export function AccountButton() {
  const account = useAccount();
  if (!account) return null;
  const { user } = account;
  if (!user) {
    return (
      <button type="button" className="odx-btn odx-btn--subtle" onClick={account.signIn} title="Sign in with Google to sync reports between devices">
        <CircleUserRound size={16} aria-hidden="true" />
        <span>Sign in</span>
      </button>
    );
  }
  return (
    <Menu
      align="end"
      items={[{ label: 'Sign out', icon: <LogOut size={16} aria-hidden="true" />, onSelect: () => void account.signOut() }]}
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
  );
}
