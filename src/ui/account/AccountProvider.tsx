import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { messageOf } from '../../app/loadProject';
import { isNative, onSignInReturn, openInBrowser, SIGN_IN_RETURN } from '../../app/native';
import { SESSION_KEY } from '../../sync/config';
import { deviceId, registerDevice } from '../../sync/device';
import { connect, type User } from '../../sync/supabase';
import { Banner } from '../kit';
import { AccountContext, type Account, type AskReply } from './context';

const params = () => new URLSearchParams(window.location.search);

/** False where the browser keeps nothing (storage blocked): no session can be there either. */
const hasSession = () => {
  try {
    return localStorage.getItem(SESSION_KEY) !== null;
  } catch {
    return false;
  }
};

/** What the sign-in window shows once Google sends it back: it closes itself, leaving the app's tab as it was. */
function SignInDone() {
  const [result, setResult] = useState('Finishing sign-in\u2026');
  useEffect(() => {
    connect().then((c) => c.user()).then((user) => {
      setResult(user ? 'You are signed in. You can close this window.' : 'Sign-in didn\u2019t finish. Close this window and try again.');
      if (user) window.close();
    }, (e) => setResult(`Sign-in didn\u2019t finish: ${messageOf(e)}`));
  }, []);
  return <main className="odx-signindone" role="status">
    <div>
      <p>{result}</p>
      {/* On a phone the installed app may open this page itself, with no window to close. */}
      {result.startsWith('You are') && <a href="./">Open the app</a>}
    </div>
  </main>;
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const inSignInWindow = useRef(params().get('signin') === 'window').current;
  const [user, setUser] = useState<User>();
  const [error, setError] = useState<string>();
  const watching = useRef(false);

  const refresh = useCallback(async () => {
    const connection = await connect();
    if (!watching.current) {
      watching.current = true;
      connection.onChange(setUser);
    }
    setUser(await connection.user());
    return connection;
  }, []);

  useEffect(() => {
    if (inSignInWindow) return undefined;
    // Only someone with a session here makes a request.
    const restore = () => {
      if (hasSession()) void refresh().catch((e) => setError(messageOf(e)));
      else setUser(undefined);
    };
    restore();
    // The sign-in window writes the session; this tab hears about it here.
    const onStorage = (e: StorageEvent) => { if (e.key === SESSION_KEY) restore(); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [inSignInWindow, refresh]);

  // In the Windows and Android apps the browser hands the answer back through a link that opens the app.
  useEffect(() => {
    if (!isNative()) return undefined;
    return onSignInReturn((answer) => {
      setError(undefined);
      const done = 'error' in answer
        ? Promise.reject(new Error(answer.error))
        : connect().then((c) => c.finishSignIn(answer.code)).then(refresh);
      done.catch((e) => setError(`Sign-in didn\u2019t finish: ${messageOf(e)}`));
    });
  }, [refresh]);

  // Notes this browser under the person's devices once they are known.
  const userId = user?.id;
  useEffect(() => {
    if (userId) void refresh().then((c) => registerDevice(c.backend)).catch(() => {});
  }, [userId, refresh]);

  const signIn = useCallback(() => {
    setError(undefined);
    if (isNative()) {
      // Google refuses to sign anyone in inside an app's own window.
      refresh().then((c) => c.signInUrl(SIGN_IN_RETURN)).then(openInBrowser).catch((e) => setError(messageOf(e)));
      return;
    }
    // Opened while the click still counts, before anything is awaited.
    const popup = window.open('', 'odx-signin', 'width=480,height=640');
    if (!popup) {
      setError('Your browser blocked the sign-in window. Allow pop-ups for this site, then try again.');
      return;
    }
    refresh()
      .then((c) => c.signInUrl(`${window.location.origin}${window.location.pathname}?signin=window`))
      .then((url) => { popup.location.href = url; })
      .catch((e) => {
        popup.close();
        setError(messageOf(e));
      });
  }, [refresh]);

  const account = useMemo<Account>(() => ({
    user,
    backend: async () => (await refresh()).backend,
    signIn,
    signOut: async () => {
      try {
        const connection = await refresh();
        const id = deviceId();
        // While still signed in: afterwards the list can't be changed. It is only informative, so a failure is passed over.
        if (id) await connection.backend.removeDevices([id]).catch(() => {});
        await connection.signOut();
        setUser(undefined);
      } catch (e) {
        setError(messageOf(e));
      }
    },
    signOutOthers: async () => (await refresh()).signOutOthers(),
    joinRoom: async () => (await connect()).joinRoom,
    ask: async (request) => (await (await refresh()).ask(request)) as AskReply,
  }), [user, signIn, refresh]);

  if (inSignInWindow) return <SignInDone />;
  return (
    <AccountContext.Provider value={account}>
      {children}
      {error && (
        <div className="odx-accounterror">
          <Banner tone="error" title="Account" onDismiss={() => setError(undefined)}>{error}</Banner>
        </div>
      )}
    </AccountContext.Provider>
  );
}
