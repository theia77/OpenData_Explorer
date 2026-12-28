import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from '../../app/loadProject';
import type { NewComment, ReportComment } from '../../sync/comments';
import type { Backend } from '../../sync/reports';
import type { useCloudReport } from './useCloudReport';

/** How often comments are looked at without live word of them. */
const CHECK_MS = 60_000;

/** The comments of the open account report, kept up to date. Undefined for a report that is not in an account. */
export function useComments({ account, link, watched, gone, onComment, commented }: ReturnType<typeof useCloudReport>) {
  const [comments, setComments] = useState<ReportComment[]>();
  const [error, setError] = useState<string>();
  const id = watched && !gone ? link?.id : undefined;
  const latest = useRef({ account, id });
  latest.current = { account, id };
  /** Only the answer to the newest question counts. */
  const asked = useRef(0);

  const refresh = useCallback(async () => {
    const { account: who, id: report } = latest.current;
    if (!who || !report) return;
    const mine = ++asked.current;
    try {
      const found = await (await who.backend()).comments(report);
      if (mine === asked.current && latest.current.id === report) { setComments(found); setError(undefined); }
    } catch (e) {
      if (mine === asked.current) setError(messageOf(e));
    }
  }, []);
  useEffect(() => {
    if (!id) return undefined;
    const look = () => void refresh();
    look();
    onComment.current = look;
    const timer = setInterval(look, CHECK_MS);
    window.addEventListener('focus', look);
    return () => {
      asked.current++;
      onComment.current = () => {};
      clearInterval(timer);
      window.removeEventListener('focus', look);
    };
  }, [id, refresh, onComment]);

  if (!id || !account?.user) return undefined;
  /** Makes a change, tells the others, and shows how things are now. Throws what went wrong. */
  const change = async (work: (backend: Backend) => Promise<void>) => {
    await work(await account.backend());
    commented();
    await refresh();
  };
  return {
    comments: comments ?? [], loaded: comments !== undefined, error, me: account.user.id, rights: link?.role ?? 'owner' as const, reportId: id,
    add: (c: Omit<NewComment, 'report_id'>) => change((b) => b.addComment({ ...c, report_id: id })),
    finish: (comment: string, done: boolean) => change((b) => b.finishComment(comment, done)),
    remove: (comment: string) => change((b) => b.removeComment(comment)),
  };
}
export type Comments = NonNullable<ReturnType<typeof useComments>>;
