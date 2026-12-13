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
