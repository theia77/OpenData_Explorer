import { createContext, useContext } from 'react';
import type { JoinRoom } from '../../sync/live';
import type { TableInfo } from '../../ai/plan';
import type { Backend } from '../../sync/reports';
import type { User } from '../../sync/supabase';

/** `today` (YYYY-MM-DD) also tells the server that this version can draw filters, a top N and dates by month or year. */
export interface AskRequest { question: string; tables: TableInfo[]; today: string; newer: boolean }
/** The visuals the AI chose, and how many questions this person has left today. */
export interface AskReply { plan: unknown; left: number }

export interface Account {
  /** Undefined while signed out. */
  user?: User;
  backend: () => Promise<Backend>;
  signIn: () => void;
  signOut: () => Promise<void>;
  signOutOthers: () => Promise<void>;
  /** Live word of who else has a report open. Left out where there is none: reports are then only looked at now and then. */
  joinRoom?: () => Promise<JoinRoom>;
  /** Asks the AI for visuals. Absent where there is no AI service (the Ask AI button is then not shown). */
  ask?: (request: AskRequest) => Promise<AskReply>;
}

/** Null where the app has no account service (the screens then show nothing about accounts). */
export const AccountContext = createContext<Account | null>(null);
export const useAccount = () => useContext(AccountContext);
