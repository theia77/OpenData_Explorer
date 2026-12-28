import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { SESSION_KEY, SUPABASE_KEY, SUPABASE_URL } from './config';
import { supabaseRooms, type JoinRoom } from './live';
import type { ReportComment } from './comments';
import type { Backend, Device, ReportRow, ReportVersion, Share } from './reports';

export interface User {
  id: string;
  email: string;
  name?: string;
  /** The Google account's picture. */
  picture?: string;
  joined?: string;
  lastSignIn?: string;
}
export interface Connection {
  user(): Promise<User | undefined>;
  onChange(listener: (user: User | undefined) => void): () => void;
  signInUrl(redirectTo: string): Promise<string>;
  /** Finishes a sign-in made in another program (the browser, for the Windows and Android apps). */
  finishSignIn(code: string): Promise<void>;
  signOut(): Promise<void>;
  signOutOthers(): Promise<void>;
  joinRoom: JoinRoom;
  /** Calls the `ask` function (supabase/functions/ask) as the signed-in person. */
  ask(request: unknown): Promise<unknown>;
  backend: Backend;
}

const userOf = (session: Session | null): User | undefined => {
  if (!session) return undefined;
  const { id, email, created_at, last_sign_in_at, user_metadata: about } = session.user;
  // Name and picture are only shown to their owner; nothing is allowed or refused by them.
  return {
    id, email: email ?? 'your account', joined: created_at, lastSignIn: last_sign_in_at,
    name: about?.full_name, picture: about?.avatar_url,
  };
};

const COLUMNS = 'id,name,path,size,version,updated_at,user_id,owner_email';
const COMMENT_COLUMNS = 'id,report_id,reply_to,page,visual,about,body,user_id,author,created_at,resolved';
const NOT_SET_UP = 'Account storage isn\u2019t set up yet: supabase/schema.sql has not been run in the Supabase project.';

function check<T>({ data, error }: { data: T; error: { message: string; code?: string } | null }): T {
  if (error) throw new Error(error.code === 'PGRST205' || /bucket not found/i.test(error.message) ? NOT_SET_UP : error.message);
  return data;
}

/** A change the rules leave out touches no row and gives no error. */
function touched(rows: unknown[] | null): void {
  if (!rows?.length) throw new Error('That comment is no longer there, or is not yours to change.');
}

function backendOf(client: SupabaseClient): Backend {
  const table = () => client.from('reports');
  const files = () => client.storage.from('reports');
  return {
    list: async () => check(await table().select(COLUMNS).order('updated_at', { ascending: false })) as ReportRow[],
    get: async (id) => check(await table().select(COLUMNS).eq('id', id).maybeSingle()) as ReportRow | null,
    insert: async (row) => { check(await table().insert(row)); },
    update: async (id, version, patch) => (check(await table().update(patch).eq('id', id).eq('version', version).select('id')) ?? []).length > 0,
    remove: async (id) => { check(await table().delete().eq('id', id)); },
    putFile: async (path, bytes) => {
      check(await files().upload(path, new Blob([bytes as BlobPart]), { contentType: 'application/zip', upsert: false }));
    },
    getFile: async (path) => new Uint8Array(await (check(await files().download(path)) as Blob).arrayBuffer()),
    removeFile: async (path) => { check(await files().remove([path])); },
    versions: async (reportId) => check(await client.from('report_versions').select('report_id,path,size,saved_at,saved_by').eq('report_id', reportId)) as ReportVersion[],
    keepVersion: async (reportId, path) => {
      check(await client.from('report_versions').upsert({ report_id: reportId, path }, { onConflict: 'path', ignoreDuplicates: true }));
    },
    removeVersion: async (path) => { check(await client.from('report_versions').delete().eq('path', path)); },
    shares: async (reportId) => check(await client.from('report_shares').select('report_id,email,role').eq('report_id', reportId).order('email')) as Share[],
    sharedWith: async (email) => check(await client.from('report_shares').select('report_id,email,role').eq('email', email.toLowerCase())) as Share[],
    addShare: async (share) => { check(await client.from('report_shares').upsert(share, { onConflict: 'report_id,email' })); },
    removeShare: async (reportId, email) => { check(await client.from('report_shares').delete().eq('report_id', reportId).eq('email', email)); },
    devices: async () => check(await client.from('devices').select('id,label,created_at,last_seen').order('last_seen', { ascending: false })) as Device[],
    saveDevice: async (device) => { check(await client.from('devices').upsert(device, { onConflict: 'user_id,id' })); },
    removeDevices: async (ids) => { check(await client.from('devices').delete().in('id', ids)); },
    comments: async (reportId) => check(await client.from('report_comments').select(COMMENT_COLUMNS).eq('report_id', reportId).order('created_at')) as ReportComment[],
    addComment: async ({ report_id, reply_to, page, visual, about, body }) => {
      check(await client.from('report_comments').insert({ report_id, reply_to: reply_to ?? null, page, visual: visual ?? null, about: about.slice(0, 200), body }));
    },
    finishComment: async (id, done) => { touched(check(await client.from('report_comments').update({ resolved: done }).eq('id', id).select('id'))); },
    removeComment: async (id) => { touched(check(await client.from('report_comments').delete().eq('id', id).select('id'))); },
  };
}

let pending: Promise<Connection> | undefined;

/** Loads the Supabase library the first time it is needed: someone who never signs in never downloads it. */
export function connect(): Promise<Connection> {
  pending ??= import('@supabase/supabase-js').then(({ createClient }) => {
    const client = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { flowType: 'pkce', storageKey: SESSION_KEY, persistSession: true, detectSessionInUrl: true },
    });
    return {
      user: async () => userOf((await client.auth.getSession()).data.session),
      onChange: (listener) => {
        const { data } = client.auth.onAuthStateChange((_event, session) => listener(userOf(session)));
        return () => data.subscription.unsubscribe();
      },
      signInUrl: async (redirectTo) => {
        const { data, error } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo, skipBrowserRedirect: true } });
        if (error || !data.url) throw new Error(error?.message ?? 'Sign-in could not be started.');
        return data.url;
      },
      finishSignIn: async (code) => {
        const { error } = await client.auth.exchangeCodeForSession(code);
        if (error) throw new Error(error.message);
      },
      signOut: async () => { check({ data: null, ...(await client.auth.signOut({ scope: 'local' })) }); },
      ask: async (request) => {
        const { data, error } = await client.functions.invoke('ask', { body: request as Record<string, unknown> });
        if (!error) return data;
        // The function's own words; without them it did not answer at all (not deployed, or no connection).
        const said = await (error as { context?: Response }).context?.json?.().catch(() => undefined) as { error?: string } | undefined;
        throw new Error(said?.error ?? 'Ask AI could not be reached. Check your connection and try again.');
      },
      signOutOthers: async () => { check({ data: null, ...(await client.auth.signOut({ scope: 'others' })) }); },
      joinRoom: supabaseRooms(client),
      backend: backendOf(client),
    } satisfies Connection;
  });
  pending.catch(() => { pending = undefined; }); // a failed download can be tried again
  return pending;
}
