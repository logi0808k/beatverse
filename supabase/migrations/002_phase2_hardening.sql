-- ============================================================================
-- BEATVERSE Phase 2 Hardening Migration
-- Fixes RLS bypass vectors found during Phase 2 security audit:
--   1. Lock profiles stat columns (total_plays, total_clears, best_score,
--      average_accuracy, max_combo_ever) so ONLY server RPC can update them.
--   2. Lock charts counter/admin columns (play_count, like_count, favorite_count,
--      comment_count, featured, is_hidden) so creators cannot spoof popularity.
--   3. Harden submit_play_record RPC input checks + combo_1000 achievement.
--   4. Add award_publish_achievement trigger on public.charts insert.
--   5. Provision `avatars` storage bucket with own-folder RLS policies.
-- ============================================================================

-- 1. Tighten profiles_update_own RLS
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
  );

-- 2. Tighten charts_update_own RLS
drop policy if exists "charts_update_own" on public.charts;
create policy "charts_update_own" on public.charts for update
  using (auth.uid() = creator_id)
  with check (
    auth.uid() = creator_id
    and play_count = (select c.play_count from public.charts c where c.id = charts.id)
    and like_count = (select c.like_count from public.charts c where c.id = charts.id)
    and favorite_count = (select c.favorite_count from public.charts c where c.id = charts.id)
    and comment_count = (select c.comment_count from public.charts c where c.id = charts.id)
    and featured = (select c.featured from public.charts c where c.id = charts.id)
    and is_hidden = (select c.is_hidden from public.charts c where c.id = charts.id)
  );

-- 3. Award publish_map achievement automatically when user publishes first public chart
create or replace function public.award_publish_achievement()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.visibility = 'public' then
    if not exists (
      select 1 from public.user_achievements
      where user_id = new.creator_id and achievement_id = 'publish_map'
    ) then
      insert into public.user_achievements (user_id, achievement_id)
      values (new.creator_id, 'publish_map')
      on conflict do nothing;

      update public.profiles
      set total_xp = total_xp + 400,
          level = public.level_from_total_xp(total_xp + 400),
          updated_at = now()
      where id = new.creator_id;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_award_publish_ach on public.charts;
create trigger trg_award_publish_ach
  after insert on public.charts
  for each row execute function public.award_publish_achievement();

-- 4. Provision public avatars bucket with owner-only write policies
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

drop policy if exists "avatars_public_read" on storage.objects;
create policy "avatars_public_read" on storage.objects
  for select using (bucket_id = 'avatars');

drop policy if exists "avatars_owner_insert" on storage.objects;
create policy "avatars_owner_insert" on storage.objects
  for insert with check (
    bucket_id = 'avatars'
    and auth.uid() is not null
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_owner_update" on storage.objects;
create policy "avatars_owner_update" on storage.objects
  for update using (
    bucket_id = 'avatars'
    and auth.uid() is not null
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_owner_delete" on storage.objects;
create policy "avatars_owner_delete" on storage.objects
  for delete using (
    bucket_id = 'avatars'
    and auth.uid() is not null
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 5. Enforce stricter key_count/source validation & combo_1000 achievement in submit_play_record
create or replace function public.submit_play_record(
  p_chart_id text,
  p_song_id text,
  p_difficulty text,
  p_key_count integer,
  p_perfect integer,
  p_good integer,
  p_offbeat integer,
  p_miss integer,
  p_max_combo integer,
  p_duration_played_sec numeric,
  p_source text
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_total integer := p_perfect + p_good + p_offbeat + p_miss;
  v_actual_inputs integer := p_perfect + p_good + p_offbeat;
  v_acc numeric(5,2);
  v_score integer;
  v_cleared boolean;
  v_fc boolean;
  v_grade text;
  v_recent_cnt integer;
  v_mult numeric := 1.0;
  v_farm_factor numeric := 1.0;
  v_xp integer := 0;
  v_prev_best integer;
  v_first_song boolean;
  v_first_diff boolean;
  v_prof public.profiles%rowtype;
  v_new_total_xp bigint;
  v_level_before integer;
  v_level_after integer;
  v_new_avg numeric(5,2);
  v_rec_id uuid;
  v_unlocked_skins text[] := '{}';
  v_unlocked_ach text[] := '{}';
  v_skin record;
  v_ach_xp integer := 0;
  v_cum_combo bigint := 0;
  v_safe_duration numeric := least(1800, greatest(0, coalesce(p_duration_played_sec, 0)));
  v_safe_source text := case when p_source in ('builtin','manual','ai','dsp') then p_source else 'manual' end;
begin
  if v_user is null then
    raise exception 'Authentication required';
  end if;
  if v_total <= 0 or p_perfect < 0 or p_good < 0 or p_offbeat < 0 or p_miss < 0 then
    raise exception 'Invalid judgement counts';
  end if;
  if p_max_combo < 0 or p_max_combo > v_actual_inputs then
    raise exception 'Invalid max combo';
  end if;
  if p_difficulty not in ('easy','normal','hard','expert') then
    raise exception 'Invalid difficulty';
  end if;
  if p_key_count not in (4, 6, 7, 8) then
    raise exception 'Invalid key count';
  end if;

  v_acc := round(((p_perfect * 1.0 + p_good * 0.7 + p_offbeat * 0.3) / v_total::numeric) * 100, 2);
  v_score := round(((p_perfect * 1.0 + p_good * 0.7 + p_offbeat * 0.3) / v_total::numeric) * 900000
                 + (p_max_combo::numeric / v_total::numeric) * 100000)::integer;
  v_cleared := v_acc >= 60;
  v_fc := (p_miss = 0 and v_total > 0);
  v_grade := case
    when not v_cleared then 'F'
    when v_acc >= 98 then 'S+'
    when v_acc >= 94 then 'S'
    when v_acc >= 88 then 'A'
    when v_acc >= 80 then 'B'
    when v_acc >= 70 then 'C'
    else 'D'
  end;

  select * into v_prof from public.profiles where id = v_user for update;
  v_level_before := v_prof.level;

  select count(*) into v_recent_cnt
    from public.play_records
    where user_id = v_user
      and chart_id = p_chart_id
      and played_at > now() - interval '10 minutes';

  if v_safe_duration < 12 or v_total < 5 or v_actual_inputs = 0 then
    v_xp := 0;
    v_farm_factor := 0;
  else
    v_mult := case p_difficulty
      when 'easy' then 1.0
      when 'normal' then 1.25
      when 'hard' then 1.55
      else 1.9
    end;
    v_farm_factor := case
      when v_recent_cnt >= 6 then 0.25
      when v_recent_cnt >= 4 then 0.5
      when v_recent_cnt >= 2 then 0.8
      else 1.0
    end;

    select max(score) into v_prev_best
      from public.play_records where user_id = v_user and chart_id = p_chart_id;
    v_first_song := not exists (
      select 1 from public.play_records where user_id = v_user and song_id = p_song_id and cleared = true
    );
    v_first_diff := not exists (
      select 1 from public.play_records where user_id = v_user and difficulty = p_difficulty and cleared = true
    );

    v_xp := (case when v_cleared then round(70 * v_mult) else round(25 * v_mult) end)::integer;
    if v_acc >= 98 then v_xp := v_xp + 90;
    elsif v_acc >= 94 then v_xp := v_xp + 65;
    elsif v_acc >= 88 then v_xp := v_xp + 40;
    elsif v_acc >= 80 then v_xp := v_xp + 20;
    end if;
    v_xp := v_xp + round((v_score / 1000000.0) * 55 * v_mult)::integer;
    if v_cleared and v_first_song then v_xp := v_xp + 80; end if;
    if v_cleared and v_first_diff then v_xp := v_xp + 60; end if;
    v_xp := round(v_xp * v_farm_factor)::integer;
  end if;

  insert into public.play_records (
    user_id, chart_id, song_id, difficulty, key_count, score, accuracy, grade, max_combo,
    perfect_count, good_count, offbeat_count, miss_count, cleared, full_combo,
    xp_earned, duration_played_sec, source
  ) values (
    v_user, p_chart_id, p_song_id, p_difficulty, p_key_count, v_score, v_acc, v_grade, p_max_combo,
    p_perfect, p_good, p_offbeat, p_miss, v_cleared, v_fc,
    v_xp, v_safe_duration, v_safe_source
  ) returning id into v_rec_id;

  if p_chart_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    update public.charts set play_count = play_count + 1 where id = p_chart_id::uuid;
  end if;

  select coalesce(sum(max_combo), 0) into v_cum_combo from public.play_records where user_id = v_user;

  if not exists (select 1 from public.user_achievements where user_id = v_user and achievement_id = 'first_play') then
    insert into public.user_achievements (user_id, achievement_id) values (v_user, 'first_play') on conflict do nothing;
    v_unlocked_ach := array_append(v_unlocked_ach, 'first_play');
    v_ach_xp := v_ach_xp + 100;
  end if;
  if v_cleared and not exists (select 1 from public.user_achievements where user_id = v_user and achievement_id = 'first_clear') then
    insert into public.user_achievements (user_id, achievement_id) values (v_user, 'first_clear') on conflict do nothing;
    v_unlocked_ach := array_append(v_unlocked_ach, 'first_clear');
    v_ach_xp := v_ach_xp + 150;
  end if;
  if p_max_combo >= 100 and not exists (select 1 from public.user_achievements where user_id = v_user and achievement_id = 'combo_100') then
    insert into public.user_achievements (user_id, achievement_id) values (v_user, 'combo_100') on conflict do nothing;
    v_unlocked_ach := array_append(v_unlocked_ach, 'combo_100');
    v_ach_xp := v_ach_xp + 200;
  end if;
  if p_max_combo >= 300 and not exists (select 1 from public.user_achievements where user_id = v_user and achievement_id = 'combo_300') then
    insert into public.user_achievements (user_id, achievement_id) values (v_user, 'combo_300') on conflict do nothing;
    v_unlocked_ach := array_append(v_unlocked_ach, 'combo_300');
    v_ach_xp := v_ach_xp + 350;
  end if;
  if (p_max_combo >= 1000 or v_cum_combo >= 1000) and not exists (select 1 from public.user_achievements where user_id = v_user and achievement_id = 'combo_1000') then
    insert into public.user_achievements (user_id, achievement_id) values (v_user, 'combo_1000') on conflict do nothing;
    v_unlocked_ach := array_append(v_unlocked_ach, 'combo_1000');
    v_ach_xp := v_ach_xp + 600;
  end if;
  if v_fc and not exists (select 1 from public.user_achievements where user_id = v_user and achievement_id = 'full_combo') then
    insert into public.user_achievements (user_id, achievement_id) values (v_user, 'full_combo') on conflict do nothing;
    v_unlocked_ach := array_append(v_unlocked_ach, 'full_combo');
    v_ach_xp := v_ach_xp + 300;
  end if;
  if p_difficulty = 'expert' and v_cleared and not exists (select 1 from public.user_achievements where user_id = v_user and achievement_id = 'expert_clear') then
    insert into public.user_achievements (user_id, achievement_id) values (v_user, 'expert_clear') on conflict do nothing;
    v_unlocked_ach := array_append(v_unlocked_ach, 'expert_clear');
    v_ach_xp := v_ach_xp + 450;
  end if;
  if v_safe_source = 'ai' and not exists (select 1 from public.user_achievements where user_id = v_user and achievement_id = 'ai_map_play') then
    insert into public.user_achievements (user_id, achievement_id) values (v_user, 'ai_map_play') on conflict do nothing;
    v_unlocked_ach := array_append(v_unlocked_ach, 'ai_map_play');
    v_ach_xp := v_ach_xp + 200;
  end if;

  v_new_total_xp := v_prof.total_xp + v_xp + v_ach_xp;
  v_level_after := public.level_from_total_xp(v_new_total_xp);
  v_new_avg := round(((v_prof.average_accuracy * v_prof.total_plays) + v_acc) / (v_prof.total_plays + 1), 2);

  update public.profiles set
    total_xp = v_new_total_xp,
    level = v_level_after,
    total_plays = total_plays + 1,
    total_clears = total_clears + (case when v_cleared then 1 else 0 end),
    best_score = greatest(best_score, v_score),
    average_accuracy = v_new_avg,
    max_combo_ever = greatest(max_combo_ever, p_max_combo),
    updated_at = now()
  where id = v_user;

  for v_skin in select id from public.skins where unlock_level <= v_level_after loop
    if not exists (select 1 from public.user_skins where user_id = v_user and skin_id = v_skin.id) then
      insert into public.user_skins (user_id, skin_id) values (v_user, v_skin.id) on conflict do nothing;
      v_unlocked_skins := array_append(v_unlocked_skins, v_skin.id);
    end if;
  end loop;

  return jsonb_build_object(
    'id', v_rec_id,
    'score', v_score,
    'accuracy', v_acc,
    'grade', v_grade,
    'cleared', v_cleared,
    'fullCombo', v_fc,
    'xpEarned', v_xp + v_ach_xp,
    'previousBestScore', v_prev_best,
    'levelBefore', v_level_before,
    'levelAfter', v_level_after,
    'unlockedSkins', v_unlocked_skins,
    'unlockedAchievements', v_unlocked_ach,
    'verifiedByServer', true
  );
end;
$$;
