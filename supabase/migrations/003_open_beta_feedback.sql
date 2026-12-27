-- ============================================================================
-- BEATVERSE Open Beta Migration — Bug Reports & User Feedback (Admin-Only RLS)
-- Run after 001_initial_schema.sql and 002_phase2_hardening.sql
-- ============================================================================

-- 1. BUG REPORTS (anonymous/privacy-safe technical reports; admin-only read/update)
create table if not exists public.bug_reports (
  id uuid primary key default gen_random_uuid(),
  category text not null check (
    category in ('gameplay_sync', 'audio_youtube', 'studio_ai', 'account_community', 'ui_mobile', 'other')
  ),
  title text not null check (char_length(title) between 3 and 120),
  description text not null check (char_length(description) between 10 and 2000),
  page_route text not null default '/',
  browser_info text not null default '',
  viewport text not null default '',
  theme text not null default 'dark',
  app_version text not null default '0.9.0-beta',
  status text not null default 'received' check (status in ('received', 'investigating', 'resolved')),
  admin_note text not null default '',
  content_hash text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_bug_reports_status_created on public.bug_reports (status, created_at desc);
create index if not exists idx_bug_reports_hash_created on public.bug_reports (content_hash, created_at desc);

-- 2. USER FEEDBACK (post-play satisfaction + optional improvement comment; deduped by play_session_id)
create table if not exists public.user_feedback (
  id uuid primary key default gen_random_uuid(),
  play_session_id text not null unique check (char_length(play_session_id) between 4 and 120),
  chart_id text not null default '',
  chart_title text not null default '',
  difficulty text not null default 'normal',
  key_count integer not null default 4 check (key_count in (4, 6, 7, 8)),
  rating smallint not null check (rating between 1 and 5),
  tags text[] not null default '{}',
  comment text not null default '' check (char_length(comment) <= 1000),
  app_version text not null default '0.9.0-beta',
  created_at timestamptz not null default now()
);

create index if not exists idx_user_feedback_created on public.user_feedback (created_at desc);
create index if not exists idx_user_feedback_rating on public.user_feedback (rating);

-- ============================================================================
-- STRICT ADMIN-ONLY RLS POLICIES
-- Inserts go through backend API (service role) with rate-limiting & sanitization.
-- Direct browser reads/updates are strictly restricted to profiles.is_admin = true.
-- ============================================================================
alter table public.bug_reports enable row level security;
alter table public.user_feedback enable row level security;

drop policy if exists "bug_reports_admin_select" on public.bug_reports;
create policy "bug_reports_admin_select" on public.bug_reports
  for select using (
    exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );

drop policy if exists "bug_reports_admin_update" on public.bug_reports;
create policy "bug_reports_admin_update" on public.bug_reports
  for update using (
    exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  )
  with check (
    exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );

drop policy if exists "bug_reports_admin_delete" on public.bug_reports;
create policy "bug_reports_admin_delete" on public.bug_reports
  for delete using (
    exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );

drop policy if exists "user_feedback_admin_select" on public.user_feedback;
create policy "user_feedback_admin_select" on public.user_feedback
  for select using (
    exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );

drop policy if exists "user_feedback_admin_delete" on public.user_feedback;
create policy "user_feedback_admin_delete" on public.user_feedback
  for delete using (
    exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );
