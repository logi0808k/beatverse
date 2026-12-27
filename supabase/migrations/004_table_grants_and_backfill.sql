-- ============================================================================
-- BEATVERSE Migration 004 — Explicit Table/RPC GRANTs & Existing User Backfill
-- Fixes "permission denied for table songs / charts / profiles / ..." in
-- Supabase projects where default public schema privileges are restricted.
-- All row-level restrictions remain strictly enforced by RLS policies.
-- ============================================================================

grant usage on schema public to anon, authenticated;

-- Public read + owner-restricted write (protected by RLS)
grant select on public.profiles to anon, authenticated;
grant update on public.profiles to authenticated;

grant select on public.songs to anon, authenticated;
grant insert on public.songs to authenticated;

grant select on public.charts to anon, authenticated;
grant insert, update, delete on public.charts to authenticated;

grant select on public.chart_notes to anon, authenticated;
grant insert, update, delete on public.chart_notes to authenticated;

grant select on public.chart_versions to anon, authenticated;
grant insert on public.chart_versions to authenticated;

grant select, insert, delete on public.favorites to authenticated;

grant select on public.likes to anon, authenticated;
grant insert, delete on public.likes to authenticated;

grant select on public.comments to anon, authenticated;
grant insert, delete on public.comments to authenticated;

grant select, insert on public.reports to authenticated;

-- Server-managed tables: browser read-only (writes strictly via RPC / service_role)
grant select on public.play_records to anon, authenticated;
grant select on public.skins to anon, authenticated;
grant select on public.achievements to anon, authenticated;
grant select on public.user_skins to authenticated;
grant select on public.user_achievements to authenticated;

-- Admin-only Open Beta tables (strictly gated by is_admin = true RLS)
grant select, update, delete on public.bug_reports to authenticated;
grant select, delete on public.user_feedback to authenticated;

-- Server-verified RPC execute permissions
grant execute on function public.submit_play_record(
  text, text, text, integer, integer, integer, integer, integer, integer, numeric, text
) to authenticated;
grant execute on function public.xp_required_for_level(integer) to anon, authenticated;
grant execute on function public.level_from_total_xp(bigint) to anon, authenticated;

-- Backfill profiles & default skin for any auth.users created before triggers were installed
insert into public.profiles (id, username)
select
  u.id,
  left(
    case
      when char_length(regexp_replace(coalesce(nullif(trim(u.raw_user_meta_data->>'username'), ''), split_part(u.email, '@', 1)), '[^a-zA-Z0-9가-힣_-]', '', 'g')) >= 2
        then regexp_replace(coalesce(nullif(trim(u.raw_user_meta_data->>'username'), ''), split_part(u.email, '@', 1)), '[^a-zA-Z0-9가-힣_-]', '', 'g')
      else 'Player'
    end,
    16
  ) || '_' || substr(md5(u.id::text), 1, 4)
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null
on conflict (id) do nothing;

insert into public.user_skins (user_id, skin_id)
select p.id, 'default'
from public.profiles p
on conflict do nothing;
