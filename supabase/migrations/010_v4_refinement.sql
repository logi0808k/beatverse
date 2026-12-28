-- ============================================================================
-- BEATVERSE V4 Product Refinement Migration (Non-Destructive)
-- 1. Search & Trending composite indexes on songs, charts, and profiles
-- 2. Profile privacy column (is_public) & chart_version tracking on play_records
-- 3. Extended 6-stage bug_reports workflow statuses & steps_to_reproduce
-- ============================================================================

-- 1. Non-destructive columns
alter table if exists public.profiles
  add column if not exists is_public boolean not null default true;

alter table if exists public.play_records
  add column if not exists chart_version integer not null default 1;

alter table if exists public.bug_reports
  add column if not exists steps_to_reproduce text not null default '';

-- 2. Expand bug_reports status constraint to support all 6 V4 operational states
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'bug_reports'
  ) then
    alter table public.bug_reports drop constraint if exists bug_reports_status_check;
    alter table public.bug_reports
      add constraint bug_reports_status_check
      check (status in ('received', 'investigating', 'fixing', 'resolved', 'cannot_reproduce', 'deferred'));
  end if;
end $$;

-- 3. Search, filter, and trending performance indexes
create index if not exists idx_charts_public_created
  on public.charts (visibility, is_hidden, created_at desc);

create index if not exists idx_charts_public_engagement
  on public.charts (visibility, is_hidden, play_count desc, like_count desc);

create index if not exists idx_charts_key_diff_bpm
  on public.charts (key_count, difficulty, bpm);

create index if not exists idx_songs_title_artist
  on public.songs (lower(title), lower(artist));
