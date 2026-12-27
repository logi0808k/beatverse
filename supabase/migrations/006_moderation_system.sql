-- ============================================================================
-- BEATVERSE Migration 006 — Admin Moderation Suite
-- Adds:
--   1. Profile warning & ban columns (warning_count, is_banned, banned_until, ban_reason)
--   2. public.comment_reports (profanity / spam_link / harassment / other)
--   3. public.user_warnings (persistent warning history with acknowledgement)
--   4. Hardened RLS: banned users cannot post comments/charts; admins can delete
--      inappropriate comments/charts & manage all reports; users cannot clear own bans.
-- ============================================================================

-- 1. Extend profiles with moderation fields
alter table public.profiles
  add column if not exists warning_count integer not null default 0 check (warning_count >= 0),
  add column if not exists is_banned boolean not null default false,
  add column if not exists banned_until timestamptz,
  add column if not exists ban_reason text not null default '';

-- Extend map reports with admin action & updated_at
alter table public.reports
  add column if not exists admin_action text not null default '',
  add column if not exists updated_at timestamptz not null default now();

-- 2. COMMENT REPORTS
create table if not exists public.comment_reports (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid references public.comments(id) on delete set null,
  chart_id uuid not null references public.charts(id) on delete cascade,
  comment_author_id uuid references public.profiles(id) on delete set null,
  comment_snapshot text not null default '',
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (reason in ('profanity', 'spam_link', 'harassment', 'other')),
  details text not null default '',
  status text not null default 'open' check (status in ('open', 'reviewing', 'resolved', 'dismissed')),
  admin_action text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_comment_reports_status on public.comment_reports (status, created_at desc);
create index if not exists idx_comment_reports_chart on public.comment_reports (chart_id);

-- 3. USER WARNINGS
create table if not exists public.user_warnings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  issued_by uuid references public.profiles(id) on delete set null,
  issued_by_name text not null default 'Admin',
  target_type text not null check (target_type in ('chart', 'comment', 'account')),
  target_id text not null default '',
  reason text not null check (char_length(reason) between 2 and 500),
  acknowledged boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_user_warnings_user on public.user_warnings (user_id, created_at desc);

-- Helper: check if a user is currently banned
create or replace function public.is_user_currently_banned(uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = uid
      and is_banned = true
      and (banned_until is null or banned_until > now())
  );
$$;

-- 4. Tighten RLS policies
alter table public.comment_reports enable row level security;
alter table public.user_warnings enable row level security;

-- Profiles: lock moderation columns too so users cannot self-unban or clear warnings
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles for update
  using (auth.uid() = id)
  with check (
    auth.uid() = id
    and level = (select p.level from public.profiles p where p.id = auth.uid())
    and total_xp = (select p.total_xp from public.profiles p where p.id = auth.uid())
    and total_plays = (select p.total_plays from public.profiles p where p.id = auth.uid())
    and total_clears = (select p.total_clears from public.profiles p where p.id = auth.uid())
    and best_score = (select p.best_score from public.profiles p where p.id = auth.uid())
    and average_accuracy = (select p.average_accuracy from public.profiles p where p.id = auth.uid())
    and max_combo_ever = (select p.max_combo_ever from public.profiles p where p.id = auth.uid())
    and is_admin = (select p.is_admin from public.profiles p where p.id = auth.uid())
    and warning_count = (select p.warning_count from public.profiles p where p.id = auth.uid())
    and is_banned = (select p.is_banned from public.profiles p where p.id = auth.uid())
    and coalesce(banned_until, '1970-01-01'::timestamptz) = coalesce((select p.banned_until from public.profiles p where p.id = auth.uid()), '1970-01-01'::timestamptz)
    and ban_reason = (select p.ban_reason from public.profiles p where p.id = auth.uid())
  );

-- Charts: block banned users from inserting new charts; allow owner OR admin to delete
drop policy if exists "charts_insert" on public.charts;
create policy "charts_insert" on public.charts for insert
  with check (
    auth.uid() = creator_id
    and not public.is_user_currently_banned(auth.uid())
  );

drop policy if exists "charts_delete_own" on public.charts;
create policy "charts_delete_own" on public.charts for delete
  using (
    auth.uid() = creator_id
    or exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );

-- Comments: block banned users from posting; allow owner OR admin to force-delete
drop policy if exists "comments_insert_own" on public.comments;
create policy "comments_insert_own" on public.comments for insert
  with check (
    auth.uid() = user_id
    and not public.is_user_currently_banned(auth.uid())
  );

drop policy if exists "comments_delete_own" on public.comments;
create policy "comments_delete_own" on public.comments for delete
  using (
    auth.uid() = user_id
    or exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );

-- Reports (maps): admin can update status/action
drop policy if exists "reports_update_admin" on public.reports;
create policy "reports_update_admin" on public.reports for update
  using (exists (select 1 from public.profiles where id = auth.uid() and is_admin = true))
  with check (exists (select 1 from public.profiles where id = auth.uid() and is_admin = true));

-- Comment reports: any logged-in user can insert; reporter sees own, admin sees/updates all
drop policy if exists "comment_reports_insert_own" on public.comment_reports;
create policy "comment_reports_insert_own" on public.comment_reports for insert
  with check (auth.uid() = reporter_id);

drop policy if exists "comment_reports_select" on public.comment_reports;
create policy "comment_reports_select" on public.comment_reports for select
  using (
    auth.uid() = reporter_id
    or exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );

drop policy if exists "comment_reports_update_admin" on public.comment_reports;
create policy "comment_reports_update_admin" on public.comment_reports for update
  using (exists (select 1 from public.profiles where id = auth.uid() and is_admin = true))
  with check (exists (select 1 from public.profiles where id = auth.uid() and is_admin = true));

-- User warnings: user can read & acknowledge own warnings; admin can read/insert all
drop policy if exists "user_warnings_select" on public.user_warnings;
create policy "user_warnings_select" on public.user_warnings for select
  using (
    auth.uid() = user_id
    or exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );

drop policy if exists "user_warnings_ack_own" on public.user_warnings;
create policy "user_warnings_ack_own" on public.user_warnings for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and acknowledged = true);

-- 5. Explicit GRANTs for authenticated role
grant select, insert on public.comment_reports to authenticated;
grant update on public.comment_reports to authenticated;
grant update on public.reports to authenticated;
grant select, update on public.user_warnings to authenticated;
grant execute on function public.is_user_currently_banned(uuid) to anon, authenticated;
