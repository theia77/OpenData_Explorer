import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { canDelete, canFinish, openCount, threadsOf, type ReportComment } from '../../src/sync/comments';

const c = (id: string, at: number, more: Partial<ReportComment> = {}): ReportComment => ({
  id, report_id: 'r', page: 'p', about: 'Page 1', body: id, user_id: 'ann', author: 'ann@example.com', resolved: false,
  created_at: new Date(Date.UTC(2026, 0, at)).toISOString(), ...more,
});

test('conversationsWithTheNewestWordComeFirst', () => {
  const all = [c('a', 1), c('b', 2, { visual: 'v1' }), c('a2', 5, { reply_to: 'a' }), c('a1', 3, { reply_to: 'a' }), c('lost', 9, { reply_to: 'gone' })];
  expect(threadsOf(all).map((t) => [t.first.id, t.replies.map((r) => r.id)])).toEqual([['a', ['a1', 'a2']], ['b', []]]);
  expect([openCount(all), openCount(all, 'v1'), openCount([c('d', 1, { resolved: true })])]).toEqual([2, 1, 0]);
});

test('theScreenOffersWhatTheDatabaseAllows', () => {
  const mine = c('m', 1);
  const theirs = c('t', 1, { user_id: 'bob' });
  expect((['owner', 'editor', 'viewer'] as const).map((r) => [canFinish(mine, 'ann', r), canDelete(mine, 'ann', r), canFinish(theirs, 'ann', r), canDelete(theirs, 'ann', r)])).toEqual([
    [true, true, true, true], [true, true, true, false], [true, true, false, false],
  ]);
});

test('theDatabaseOpensOnlyTheColumnsAPersonMayWrite', () => {
  const sql = readFileSync('supabase/schema.sql', 'utf8');
  expect(sql).toContain('grant insert (report_id, reply_to, page, visual, about, body) on public.report_comments to authenticated;');
  expect(sql).toContain('grant update (resolved) on public.report_comments to authenticated;');
  expect(sql).toContain('alter table public.report_comments enable row level security;');
});
