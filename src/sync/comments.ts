/** Comments on an account report. They live beside its file, so people who may only view it can write them too. */

/** What a comment is about, by the report's own names; `about` says it in words. */
export interface CommentPlace {
  page: string;
  /** Left out (or null) for the page as a whole. */
  visual?: string | null;
  about: string;
}
export interface NewComment extends CommentPlace {
  report_id: string;
  /** The first comment of the conversation this answers. */
  reply_to?: string | null;
  body: string;
}
export interface ReportComment extends NewComment {
  id: string;
  user_id: string;
  /** The writer's address, taken from their sign-in by the database. */
  author: string;
  created_at: string;
  resolved: boolean;
}
export interface Thread { first: ReportComment; replies: ReportComment[] }

/** The longest comment the database takes. */
export const MAX_COMMENT = 2000;

const time = (c: ReportComment) => new Date(c.created_at).getTime();

/** Conversations, the one with the newest word first; replies oldest first. */
export function threadsOf(comments: ReportComment[]): Thread[] {
  const replies = new Map<string, ReportComment[]>();
  for (const c of comments) if (c.reply_to) replies.set(c.reply_to, [...(replies.get(c.reply_to) ?? []), c]);
  const last = (t: Thread) => Math.max(...[t.first, ...t.replies].map(time));
  return comments.filter((c) => !c.reply_to)
    .map((first) => ({ first, replies: (replies.get(first.id) ?? []).sort((a, b) => time(a) - time(b)) }))
    .sort((a, b) => last(b) - last(a));
}

/** How many conversations are not done, in all or about one visual. */
export const openCount = (comments: ReportComment[], visual?: string) =>
  comments.filter((c) => !c.reply_to && !c.resolved && (visual === undefined || c.visual === visual)).length;

export type Rights = 'owner' | 'editor' | 'viewer';
/** What the database allows this person on a comment (see supabase/schema.sql); the screen offers no more. */
export const canFinish = (c: ReportComment, me: string, rights: Rights) => rights !== 'viewer' || c.user_id === me;
export const canDelete = (c: ReportComment, me: string, rights: Rights) => rights === 'owner' || c.user_id === me;
