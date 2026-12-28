-- Account storage for OpenData Explorer. Run once in the Supabase SQL editor. Running it again is harmless.

create table if not exists public.reports (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  path text not null,
  size bigint not null check (size >= 0),
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  -- A row can only point into its owner's folder.
  check (starts_with(path, user_id::text || '/'))
);
create index if not exists reports_owner on public.reports (user_id, updated_at desc);

alter table public.reports enable row level security;
revoke all on public.reports from anon;
grant select, insert, update, delete on public.reports to authenticated;

drop policy if exists "own reports: read" on public.reports;
create policy "own reports: read" on public.reports for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "own reports: add" on public.reports;
create policy "own reports: add" on public.reports for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "own reports: change" on public.reports;
create policy "own reports: change" on public.reports for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "own reports: remove" on public.reports;
create policy "own reports: remove" on public.reports for delete to authenticated
  using ((select auth.uid()) = user_id);

-- The files: private, 50 MB each, in a folder named after the owner. They are never overwritten, so no update rule.
insert into storage.buckets (id, name, public, file_size_limit)
values ('reports', 'reports', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "own report files: read" on storage.objects;
create policy "own report files: read" on storage.objects for select to authenticated
  using (bucket_id = 'reports' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "own report files: add" on storage.objects;
create policy "own report files: add" on storage.objects for insert to authenticated
  with check (bucket_id = 'reports' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "own report files: remove" on storage.objects;
create policy "own report files: remove" on storage.objects for delete to authenticated
  using (bucket_id = 'reports' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------------------------------------------------
-- Profile: the browsers a person has signed in on.
create table if not exists public.devices (
  id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  label text not null check (char_length(label) between 1 and 100),
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.devices enable row level security;
revoke all on public.devices from anon;
grant select, insert, update, delete on public.devices to authenticated;
drop policy if exists "own devices" on public.devices;
create policy "own devices" on public.devices for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------------------------------------------
-- Sharing: an owner lets other Google accounts view or edit a report.
alter table public.reports add column if not exists owner_email text;
-- Reports saved before this script had no sender recorded. (The guard below is re-created further down.)
drop trigger if exists keep_owner on public.reports;
update public.reports r set owner_email = u.email from auth.users u where u.id = r.user_id and r.owner_email is null;

create table if not exists public.report_shares (
  report_id uuid not null references public.reports (id) on delete cascade,
  email text not null check (email = lower(email) and email like '%_@_%' and char_length(email) <= 320),
  role text not null check (role in ('viewer', 'editor')),
  created_at timestamptz not null default now(),
  primary key (report_id, email)
);
create index if not exists report_shares_email on public.report_shares (email);

-- These look past row-level security, so they live where the API cannot call them, and each asks who is calling.
create schema if not exists private;
grant usage on schema private to authenticated;

-- The caller's address, only when Google vouches for it.
create or replace function private.my_email() returns text language sql stable set search_path = '' as $$
  select case when auth.jwt() -> 'app_metadata' ->> 'provider' = 'google' then lower(auth.jwt() ->> 'email') end
$$;
create or replace function private.owns(report uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.reports r where r.id = report and r.user_id = auth.uid())
$$;
create or replace function private.shared_role(report uuid) returns text language sql stable security definer set search_path = '' as $$
  select s.role from public.report_shares s where s.report_id = report and s.email = private.my_email()
$$;
-- A file is `<owner>/<report>/<name>.odx`. What the caller's share allows on it.
create or replace function private.file_role(object text) returns table (role text, current boolean)
  language sql stable security definer set search_path = '' as $$
  select s.role, r.path = object from public.reports r join public.report_shares s on s.report_id = r.id
  where s.email = private.my_email() and r.user_id::text = split_part(object, '/', 1) and r.id::text = split_part(object, '/', 2)
$$;
revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated;

alter table public.report_shares enable row level security;
revoke all on public.report_shares from anon;
grant select, insert, update, delete on public.report_shares to authenticated;
drop policy if exists "shares: owner manages" on public.report_shares;
create policy "shares: owner manages" on public.report_shares for all to authenticated
  using (private.owns(report_id)) with check (private.owns(report_id));
drop policy if exists "shares: mine to see" on public.report_shares;
create policy "shares: mine to see" on public.report_shares for select to authenticated using (email = private.my_email());
drop policy if exists "shares: mine to leave" on public.report_shares;
create policy "shares: mine to leave" on public.report_shares for delete to authenticated using (email = private.my_email());

drop policy if exists "shared reports: read" on public.reports;
create policy "shared reports: read" on public.reports for select to authenticated using (private.shared_role(id) is not null);
drop policy if exists "shared reports: change" on public.reports;
create policy "shared reports: change" on public.reports for update to authenticated
  using (private.shared_role(id) = 'editor') with check (private.shared_role(id) = 'editor');

-- The sender shown under "Shared with me" is taken from the sign-in, whatever the app sends.
create or replace function private.stamp_owner() returns trigger language plpgsql set search_path = '' as $$
begin
  new.owner_email := auth.jwt() ->> 'email';
  return new;
end $$;
drop trigger if exists stamp_owner on public.reports;
create trigger stamp_owner before insert on public.reports for each row execute function private.stamp_owner();

-- Whoever saves, a report never changes hands, and its file stays in its own folder.
create or replace function private.keep_owner() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.id <> old.id or new.user_id <> old.user_id or new.owner_email is distinct from old.owner_email then
    raise exception 'a report cannot change owner';
  end if;
  if not starts_with(new.path, old.user_id::text || '/' || old.id::text || '/') then
    raise exception 'a report file stays in its own folder';
  end if;
  return new;
end $$;
drop trigger if exists keep_owner on public.reports;
create trigger keep_owner before update on public.reports for each row execute function private.keep_owner();

drop policy if exists "shared report files: read" on storage.objects;
create policy "shared report files: read" on storage.objects for select to authenticated
  using (bucket_id = 'reports' and exists (select 1 from private.file_role(name)));
drop policy if exists "shared report files: add" on storage.objects;
create policy "shared report files: add" on storage.objects for insert to authenticated
  with check (bucket_id = 'reports' and exists (select 1 from private.file_role(name) f where f.role = 'editor'));
-- An editor clears away replaced or failed uploads, never the file the report points at.
drop policy if exists "shared report files: tidy" on storage.objects;
create policy "shared report files: tidy" on storage.objects for delete to authenticated
  using (bucket_id = 'reports' and exists (select 1 from private.file_role(name) f where f.role = 'editor' and not f.current));

-- ---------------------------------------------------------------------------------------------------------------
-- Live: who else has a report open, and word that it was saved. The live channel of a report is `report:<its id>`.
-- Also switch off "Allow public access" under Realtime > Settings in the dashboard, so these rules are always asked.
create or replace function private.topic_role(topic text) returns text language sql stable security definer set search_path = '' as $$
  select case
    when r.user_id = auth.uid() then 'owner'
    else (select s.role from public.report_shares s where s.report_id = r.id and s.email = private.my_email())
  end
  from public.reports r
  where r.id = case
    when topic ~ '^report:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then substring(topic from 8)::uuid
  end
$$;
revoke all on function private.topic_role(text) from public;
grant execute on function private.topic_role(text) to authenticated;

drop policy if exists "report live: hear" on realtime.messages;
create policy "report live: hear" on realtime.messages for select to authenticated
  using (extension in ('presence', 'broadcast') and private.topic_role((select realtime.topic())) is not null);
drop policy if exists "report live: be seen" on realtime.messages;
create policy "report live: be seen" on realtime.messages for insert to authenticated
  with check (extension = 'presence' and private.topic_role((select realtime.topic())) is not null);
-- Only someone who can save says that they saved.
drop policy if exists "report live: say saved" on realtime.messages;
create policy "report live: say saved" on realtime.messages for insert to authenticated
  with check (extension = 'broadcast' and private.topic_role((select realtime.topic())) in ('owner', 'editor'));

-- Ask AI: how many questions each person has asked today. Nobody reads or writes this table directly; only the
-- function below does, so the count cannot be reset from the app.
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  questions integer not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;

-- Counts one question for the signed-in person and returns how many are left today, or -1 when all 20 are used.
create or replace function public.take_ai_question() returns integer
language plpgsql security definer set search_path = '' as $$
declare used integer;
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  insert into public.ai_usage as u (user_id, day, questions) values ((select auth.uid()), current_date, 1)
  on conflict (user_id, day) do update set questions = u.questions + 1 where u.questions < 20
  returning u.questions into used;
  return coalesce(20 - used, -1);
end $$;
revoke execute on function public.take_ai_question() from public, anon;
grant execute on function public.take_ai_question() to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Version history: earlier files of a report that are still kept. The app decides how many (src/sync/reports.ts).
alter table public.reports add column if not exists updated_by text;

create table if not exists public.report_versions (
  path text primary key,
  report_id uuid not null references public.reports (id) on delete cascade,
  size bigint not null,
  saved_at timestamptz not null,
  saved_by text
);
create index if not exists report_versions_report on public.report_versions (report_id, saved_at desc);

-- Who saved is taken from the sign-in, whatever the app sends.
create or replace function private.stamp_saver() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.path <> old.path then
    new.updated_by := auth.jwt() ->> 'email';
  else
    new.updated_by := old.updated_by;
  end if;
  return new;
end $$;
drop trigger if exists stamp_saver on public.reports;
create trigger stamp_saver before insert or update on public.reports for each row execute function private.stamp_saver();

-- A version is what the report points at just before it is replaced; its details come from there, not from the app.
create or replace function private.stamp_version() returns trigger language plpgsql set search_path = '' as $$
begin
  select r.size, r.updated_at, r.updated_by into new.size, new.saved_at, new.saved_by
  from public.reports r where r.id = new.report_id and r.path = new.path;
  if not found then raise exception 'only the current file of a report can be kept'; end if;
  return new;
end $$;
drop trigger if exists stamp_version on public.report_versions;
create trigger stamp_version before insert on public.report_versions for each row execute function private.stamp_version();

create or replace function private.can_save(report uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.owns(report) or coalesce(private.shared_role(report) = 'editor', false)
$$;
revoke all on function private.can_save(uuid), private.stamp_saver(), private.stamp_version() from public;
grant execute on function private.can_save(uuid) to authenticated;

alter table public.report_versions enable row level security;
revoke all on public.report_versions from anon, authenticated;
grant select, insert, delete on public.report_versions to authenticated;
drop policy if exists "versions: read" on public.report_versions;
create policy "versions: read" on public.report_versions for select to authenticated using (private.can_save(report_id));
drop policy if exists "versions: keep" on public.report_versions;
create policy "versions: keep" on public.report_versions for insert to authenticated with check (private.can_save(report_id));
drop policy if exists "versions: drop" on public.report_versions;
create policy "versions: drop" on public.report_versions for delete to authenticated using (private.can_save(report_id));

-- Someone who may only view gets the report as it is now, not what used to be in it.
drop policy if exists "shared report files: read" on storage.objects;
create policy "shared report files: read" on storage.objects for select to authenticated
  using (bucket_id = 'reports' and exists (select 1 from private.file_role(name) f where f.current or f.role = 'editor'));

-- ---------------------------------------------------------------------------------------------------------------
-- Comments: anyone who can open a report can comment on it, viewers too. They are not part of its file.
create or replace function private.can_open(report uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.owns(report) or private.shared_role(report) is not null
$$;
revoke all on function private.can_open(uuid) from public;
grant execute on function private.can_open(uuid) to authenticated;

create table if not exists public.report_comments (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports (id) on delete cascade,
  reply_to uuid references public.report_comments (id) on delete cascade,
  -- What it is about, by the report's own names, and in words for when that is no longer there.
  page text not null check (char_length(page) <= 200),
  visual text check (char_length(visual) <= 200),
  about text not null check (char_length(about) <= 200),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  author text not null default (auth.jwt() ->> 'email'),
  created_at timestamptz not null default now(),
  resolved boolean not null default false
);
create index if not exists report_comments_report on public.report_comments (report_id, created_at);
create index if not exists report_comments_reply on public.report_comments (reply_to);
create index if not exists report_comments_user on public.report_comments (user_id);

-- A reply belongs to a first comment of the same report. A report holds at most 1000. It counts past row-level security,
-- which would ask about every comment; who may write is still decided by the rules below.
create or replace function private.check_comment() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.reply_to is not null and not exists (
    select 1 from public.report_comments c where c.id = new.reply_to and c.report_id = new.report_id and c.reply_to is null
  ) then
    raise exception 'The comment you are replying to is no longer there.';
  end if;
  if (select count(*) from public.report_comments c where c.report_id = new.report_id) >= 1000 then
    raise exception 'This report has 1000 comments, the most it can hold. Delete some first.';
  end if;
  return new;
end $$;
revoke all on function private.check_comment() from public;
drop trigger if exists check_comment on public.report_comments;
create trigger check_comment before insert on public.report_comments for each row execute function private.check_comment();

-- Who wrote it and when can't be sent, and the words can't be changed afterwards: only the listed columns are open.
alter table public.report_comments enable row level security;
revoke all on public.report_comments from anon, authenticated;
grant select, delete on public.report_comments to authenticated;
grant insert (report_id, reply_to, page, visual, about, body) on public.report_comments to authenticated;
grant update (resolved) on public.report_comments to authenticated;
drop policy if exists "comments: read" on public.report_comments;
create policy "comments: read" on public.report_comments for select to authenticated using (private.can_open(report_id));
drop policy if exists "comments: write" on public.report_comments;
create policy "comments: write" on public.report_comments for insert to authenticated
  with check (private.can_open(report_id) and user_id = (select auth.uid()));
-- Marking as done: the writer, the owner and editors. Deleting: the writer and the owner.
drop policy if exists "comments: done" on public.report_comments;
create policy "comments: done" on public.report_comments for update to authenticated
  using (private.can_save(report_id) or (private.can_open(report_id) and user_id = (select auth.uid())))
  with check (private.can_save(report_id) or (private.can_open(report_id) and user_id = (select auth.uid())));
drop policy if exists "comments: delete" on public.report_comments;
create policy "comments: delete" on public.report_comments for delete to authenticated
  using (private.owns(report_id) or (private.can_open(report_id) and user_id = (select auth.uid())));
