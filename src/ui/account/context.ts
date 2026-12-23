import { createContext, useContext } from 'react';
import type { JoinRoom } from '../../sync/live';
import type { Backend } from '../../sync/reports';
import type { User } from '../../sync/supabase';

export interface Account {
  /** Undefined while signed out. */
  user?: User;
  backend: () => Promise<Backend>;
  signIn: () => void;
  signOut: () => Promise<void>;
  signOutOthers: () => Promise<void>;
  /** Live word of who else has a report open. Left out where there is none: reports are then only looked at now and then. */
  joinRoom?: () => Promise<JoinRoom>;
}

/** Null where the app has no account service (the screens then show nothing about accounts). */
export const AccountContext = createContext<Account | null>(null);
export const useAccount = () => useContext(AccountContext);
