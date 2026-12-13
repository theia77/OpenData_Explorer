import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { SESSION_KEY, SUPABASE_KEY, SUPABASE_URL } from './config';
import type { Backend, ReportRow } from './reports';

export interface User {
  id: string;
  email: string;
}
export interface Connection {
  user(): Promise<User | undefined>;
  onChange(listener: (user: User | undefined) => void): () => void;
  signInUrl(redirectTo: string): Promise<string>;
  signOut(): Promise<void>;
  backend: Backend;
}

const userOf = (session: Session | null): User | undefined =>
  (session ? { id: session.user.id, email: session.user.email ?? 'your account' } : undefined);

const COLUMNS = 'id,name,path,size,version,updated_at';
const NOT_SET_UP = 'Account storage isn\u2019t set up yet: supabase/schema.sql has not been run in the Supabase project.';

function check<T>({ data, error }: { data: T; error: { message: string; code?: string } | null }): T {
  if (error) throw new Error(error.code === 'PGRST205' || /bucket not found/i.test(error.message) ? NOT_SET_UP : error.message);
  return data;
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
      signOut: async () => { check({ data: null, ...(await client.auth.signOut({ scope: 'local' })) }); },
      backend: backendOf(client),
    } satisfies Connection;
  });
  pending.catch(() => { pending = undefined; }); // a failed download can be tried again
  return pending;
}
