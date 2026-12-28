import { useState, type KeyboardEvent } from 'react';
import { messageOf } from '../../app/loadProject';
import { canDelete, canFinish, MAX_COMMENT, openCount, threadsOf, type CommentPlace, type ReportComment, type Thread } from '../../sync/comments';
import { MessageSquare } from '../icons';
import { Banner, Button, confirmDialog, Spinner } from '../kit';
import { whenOf } from './text';
import type { Comments } from './useComments';

/** Words not posted yet, by report and conversation: loading a newer version of the report starts the screen afresh. */
const drafts = new Map<string, string>();

function Writer({ id, label, action, autoFocus, onPost, onCancel }: {
  id: string; label: string; action: string; autoFocus?: boolean; onPost: (body: string) => Promise<void>; onCancel?: () => void;
}) {
  const [text, setText] = useState(drafts.get(id) ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const write = (t: string) => { setText(t); if (t) drafts.set(id, t); else drafts.delete(id); };
  const post = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await onPost(text.trim());
      write('');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void post(); }
    if (e.key === 'Escape' && onCancel) { e.stopPropagation(); onCancel(); }
  };
  return (
    <div className="odx-comments__writer">
      <textarea
        className="odx-input" aria-label={label} placeholder={label} rows={3} maxLength={MAX_COMMENT} value={text} autoFocus={autoFocus} disabled={busy}
        onChange={(e) => write(e.target.value)} onKeyDown={onKeyDown}
      />
      {error && <Banner tone="error">{error}</Banner>}
      <div className="odx-comments__acts">
        <Button size="sm" variant="primary" busy={busy} disabled={!text.trim()} title={`${action} (Ctrl+Enter)`} onClick={() => void post()}>{action}</Button>
        {onCancel && <Button size="sm" variant="subtle" disabled={busy} onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  );
}

interface Props {
  data: Comments;
  /** What a new comment is about: the selected visual, or the page. */
  target: CommentPlace;
  /** Takes the person to what a comment is about; false when it is no longer in the report. */
  exists: (place: CommentPlace) => boolean;
  onGo: (place: CommentPlace) => void;
}

/** The conversations about an account report. */
export function CommentsPane({ data, target, exists, onGo }: Props) {
  const [showDone, setShowDone] = useState(false);
  const all = threadsOf(data.comments);
  const done = all.length - openCount(data.comments);
  const shown = all.filter((t) => showDone || !t.first.resolved);
  return (
    <div className="odx-viewpane odx-comments">
      <p className="odx-comments__about">About <b>{target.about}</b></p>
      <Writer id={`${data.reportId} new`} label="Write a comment" action="Comment" onPost={(body) => data.add({ ...target, body })} />
      <p className="odx-pane-hint">Everyone who can open this report sees it, with your email address. Select a visual first to comment on it.</p>
      {data.error && <Banner tone="error">{data.error}</Banner>}
      {!data.loaded && !data.error && <Spinner size={16} label="Loading the comments" />}
      {done > 0 && (
        <label className="odx-fmt__check"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />Show done ({done})</label>
      )}
      {data.loaded && shown.length === 0 && <p className="odx-pane-hint">{done > 0 ? 'Everything is done.' : 'No comments yet.'}</p>}
      <ul className="odx-comments__list">
        {shown.map((t) => <Conversation key={t.first.id} thread={t} data={data} here={exists(t.first)} onGo={() => onGo(t.first)} />)}
      </ul>
    </div>
  );
}

function Conversation({ thread: { first, replies }, data, here, onGo }: { thread: Thread; data: Comments; here: boolean; onGo: () => void }) {
  const draft = `${data.reportId} ${first.id}`;
  const [replying, setReplying] = useState(drafts.has(draft));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try { await work(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  const remove = async (c: ReportComment) => {
    const more = c === first && replies.length > 0 ? ` and its ${replies.length === 1 ? 'reply' : `${replies.length} replies`}` : '';
    if (await confirmDialog(`The comment${more} will be gone for everyone. This can't be undone.`, { title: 'Delete this comment?', confirmLabel: 'Delete', danger: true })) await run(() => data.remove(c.id));
  };
  const said = (c: ReportComment) => (
    <div className="odx-comments__said" key={c.id}>
      <div className="odx-comments__who"><b title={c.author}>{c.user_id === data.me ? 'You' : c.author}</b> <span>{whenOf(c.created_at)}</span></div>
      <p>{c.body}</p>
      {canDelete(c, data.me, data.rights) && (
        <button type="button" className="odx-comments__link" disabled={busy} aria-label={`Delete the comment "${c.body.slice(0, 40)}"`} onClick={() => void remove(c)}>Delete</button>
      )}
    </div>
  );
  return (
    <li className={first.resolved ? 'odx-comments__thread odx-comments__thread--done' : 'odx-comments__thread'}>
      {here
        ? <button type="button" className="odx-comments__place" title={`Go to ${first.about}`} onClick={onGo}><MessageSquare size={14} aria-hidden="true" />{first.about}</button>
        : <span className="odx-comments__place">{first.about} (no longer in the report)</span>}
      {said(first)}
      {replies.length > 0 && <div className="odx-comments__replies">{replies.map(said)}</div>}
      {error && <Banner tone="error">{error}</Banner>}
      {replying
        ? (
          <Writer
            id={draft} label="Write a reply" action="Reply" autoFocus onCancel={() => { drafts.delete(draft); setReplying(false); }}
            onPost={async (body) => { await data.add({ page: first.page, visual: first.visual, about: first.about, reply_to: first.id, body }); setReplying(false); }}
          />
        )
        : (
          <div className="odx-comments__acts">
            <Button size="sm" variant="subtle" disabled={busy} onClick={() => setReplying(true)}>Reply</Button>
            {canFinish(first, data.me, data.rights) && (
              <Button size="sm" variant="subtle" busy={busy} onClick={() => void run(() => data.finish(first.id, !first.resolved))}>{first.resolved ? 'Open again' : 'Mark as done'}</Button>
            )}
          </div>
        )}
    </li>
  );
}
