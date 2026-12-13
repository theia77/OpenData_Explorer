import { createContext, useContext } from 'react';
import type { Backend } from '../../sync/reports';
import type { User } from '../../sync/supabase';

export interface Account {
  /** Undefined while signed out. */
  user?: User;
  backend: () => Promise<Backend>;
  signIn: () => void;
  signOut: () => Promise<void>;
  signOutOthers: () => Promise<void>;
}

/** Null where the app has no account service (the screens then show nothing about accounts). */
export const AccountContext = createContext<Account | null>(null);
export const useAccount = () => useContext(AccountContext);
