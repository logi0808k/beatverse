-- ============================================================================
-- BEATVERSE Migration 011 — Fix RLS Infinite Recursion on charts & profiles
--
-- Root cause:
--   Migration 002 used self-referencing subqueries (`SELECT ... FROM public.charts`
--   and `SELECT ... FROM public.profiles`) inside UPDATE `WITH CHECK` policies,
--   which PostgreSQL rejects with:
--     ERROR 42P17: infinite recursion detected in policy for relation "charts"
--
-- Fix:
--   1. Replace self-referencing `WITH CHECK` policies with clean non-recursive
--      ownership/admin policies using a SECURITY DEFINER `is_current_user_admin()`.
--   2. Enforce immutable server-managed columns (play_count, like_count, featured,
--      is_hidden, level, total_xp, is_admin, etc.) via BEFORE UPDATE triggers
--      which inspect OLD vs NEW directly with ZERO subquery recursion.
-- ============================================================================

create or replace function public.is_current_user_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and is_admin = true
  );
$$;

grant execute on function public.is_current_user_admin() to anon, authenticated;

-- 1. Non-recursive charts_update_own policy + column-protection trigger
drop policy if exists "charts_update_own" on public.charts;
create policy "charts_update_own" on public.charts for update
  using (auth.uid() = creator_id or public.is_current_user_admin())
  with check (auth.uid() = creator_id or public.is_current_user_admin());

create or replace function public.protect_chart_server_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Allow service_role / postgres internal RPCs & triggers full access
  if current_user in ('service_role', 'postgres', 'supabase_admin') then
    return new;
  end if;

  -- Preserve server-managed counters regardless of caller
  new.play_count := old.play_count;
  new.like_count := old.like_count;
  new.favorite_count := old.favorite_count;
  new.comment_count := old.comment_count;

  -- Only verified admins may change featured / is_hidden
  if not public.is_current_user_admin() then
    new.featured := old.featured;
    new.is_hidden := old.is_hidden;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_protect_chart_server_columns on public.charts;
create trigger trg_protect_chart_server_columns
  before update on public.charts
  for each row execute function public.protect_chart_server_columns();

-- 2. Non-recursive profiles_update_own policy + column-protection trigger
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

create or replace function public.protect_profile_server_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_user in ('service_role', 'postgres', 'supabase_admin') then
    return new;
  end if;

  new.level := old.level;
  new.total_xp := old.total_xp;
  new.total_plays := old.total_plays;
  new.total_clears := old.total_clears;
  new.best_score := old.best_score;
  new.average_accuracy := old.average_accuracy;
  new.max_combo_ever := old.max_combo_ever;
  new.is_admin := old.is_admin;
  return new;
end;
$$;

drop trigger if exists trg_protect_profile_server_columns on public.profiles;
create trigger trg_protect_profile_server_columns
  before update on public.profiles
  for each row execute function public.protect_profile_server_columns();
