-- ============================================================================
-- BEATVERSE ALL-IN-ONE SUPABASE SETUP SQL (Copy ALL and click Run once!)
-- ============================================================================

-- >>> FILE: migrations\001_initial_schema.sql <<<
-- ============================================================================
-- BEATVERSE — Supabase PostgreSQL Initial Schema, Indexes, RLS & Server RPCs
-- Run in Supabase SQL Editor or via `supabase db push`
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. PROFILES
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (char_length(username) between 2 and 24),
  avatar_url text,
  bio text default '',
  level integer not null default 1 check (level >= 1),
  total_xp bigint not null default 0 check (total_xp >= 0),
  total_plays integer not null default 0 check (total_plays >= 0),
  total_clears integer not null default 0 check (total_clears >= 0),
  best_score integer not null default 0 check (best_score >= 0 and best_score <= 1000000),
  average_accuracy numeric(5,2) not null default 0 check (average_accuracy >= 0 and average_accuracy <= 100),
  max_combo_ever integer not null default 0 check (max_combo_ever >= 0),
  settings jsonb not null default '{}'::jsonb,
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. SONGS
create table if not exists public.songs (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  artist text not null,
  cover_url text,
  youtube_url text,
  youtube_id text,
  duration_sec numeric(8,2) not null check (duration_sec > 0),
  bpm numeric(6,2) not null check (bpm between 40 and 300),
  tags text[] not null default '{}',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_songs_title on public.songs using gin (to_tsvector('simple', title || ' ' || artist));
create index if not exists idx_songs_youtube_id on public.songs (youtube_id);

-- 3. CHARTS
create table if not exists public.charts (
  id uuid primary key default gen_random_uuid(),
  song_id uuid not null references public.songs(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  description text not null default '',
  difficulty text not null check (difficulty in ('easy', 'normal', 'hard', 'expert')),
  level_rating integer not null default 5 check (level_rating between 1 and 20),
  key_count integer not null check (key_count in (4, 6, 7, 8)),
  bpm numeric(6,2) not null check (bpm between 40 and 300),
  start_time_sec numeric(8,2) not null default 0 check (start_time_sec >= 0),
  end_time_sec numeric(8,2) not null check (end_time_sec > start_time_sec),
  source text not null default 'manual' check (source in ('builtin', 'manual', 'ai', 'dsp')),
  visibility text not null default 'public' check (visibility in ('public', 'unlisted', 'private')),
  version integer not null default 1 check (version >= 1),
  thumbnail_url text,
  youtube_url text,
  youtube_id text,
  tags text[] not null default '{}',
  note_count integer not null default 0 check (note_count >= 0),
  play_count integer not null default 0 check (play_count >= 0),
  like_count integer not null default 0 check (like_count >= 0),
  favorite_count integer not null default 0 check (favorite_count >= 0),
  comment_count integer not null default 0 check (comment_count >= 0),
  featured boolean not null default false,
  is_hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_charts_song on public.charts (song_id);
create index if not exists idx_charts_creator on public.charts (creator_id);
create index if not exists idx_charts_visibility_created on public.charts (visibility, created_at desc);
create index if not exists idx_charts_likes on public.charts (like_count desc);
create index if not exists idx_charts_plays on public.charts (play_count desc);
create index if not exists idx_charts_filter on public.charts (difficulty, key_count, source);

-- 4. CHART NOTES (stored normalized for validation & querying)
create table if not exists public.chart_notes (
  id uuid primary key default gen_random_uuid(),
  chart_id uuid not null references public.charts(id) on delete cascade,
  lane smallint not null check (lane between 0 and 7),
  time_ms integer not null check (time_ms >= 0),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  note_type text not null default 'tap' check (note_type in ('tap', 'hold')),
  accent boolean not null default false
);
create index if not exists idx_chart_notes_chart_time on public.chart_notes (chart_id, time_ms);

-- 5. CHART VERSIONS (version history when creator updates a published chart)
create table if not exists public.chart_versions (
  id uuid primary key default gen_random_uuid(),
  chart_id uuid not null references public.charts(id) on delete cascade,
  version integer not null check (version >= 1),
  summary text not null default '업데이트',
  notes_snapshot jsonb not null,
  note_count integer not null default 0,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (chart_id, version)
);
create index if not exists idx_chart_versions_chart on public.chart_versions (chart_id, version desc);

-- 6. PLAY RECORDS (server-verified via submit_play_record RPC!)
create table if not exists public.play_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  chart_id text not null, -- supports both UUID community charts & builtin string IDs
  song_id text not null,
  difficulty text not null check (difficulty in ('easy', 'normal', 'hard', 'expert')),
  key_count integer not null check (key_count in (4, 6, 7, 8)),
  score integer not null check (score between 0 and 1000000),
  accuracy numeric(5,2) not null check (accuracy between 0 and 100),
  grade text not null check (grade in ('S+', 'S', 'A', 'B', 'C', 'D', 'F')),
  max_combo integer not null check (max_combo >= 0),
  perfect_count integer not null default 0 check (perfect_count >= 0),
  good_count integer not null default 0 check (good_count >= 0),
  offbeat_count integer not null default 0 check (offbeat_count >= 0),
  miss_count integer not null default 0 check (miss_count >= 0),
  cleared boolean not null default false,
  full_combo boolean not null default false,
  xp_earned integer not null default 0 check (xp_earned >= 0),
  duration_played_sec numeric(8,2) not null default 0 check (duration_played_sec >= 0),
  source text not null default 'manual',
  played_at timestamptz not null default now()
);
create index if not exists idx_play_records_user on public.play_records (user_id, played_at desc);
create index if not exists idx_play_records_chart_score on public.play_records (chart_id, score desc);
create index if not exists idx_play_records_antifarm on public.play_records (user_id, chart_id, played_at desc);

-- 7. SKINS CATALOG
create table if not exists public.skins (
  id text primary key,
  name text not null,
  description text not null default '',
  unlock_level integer not null default 1 check (unlock_level >= 1),
  rarity text not null default 'common' check (rarity in ('common', 'rare', 'epic', 'legendary')),
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 8. USER SKINS
create table if not exists public.user_skins (
  user_id uuid not null references public.profiles(id) on delete cascade,
  skin_id text not null references public.skins(id) on delete cascade,
  unlocked_at timestamptz not null default now(),
  primary key (user_id, skin_id)
);

-- 9. ACHIEVEMENTS CATALOG
create table if not exists public.achievements (
  id text primary key,
  code text not null unique,
  title text not null,
  description text not null,
  xp_reward integer not null default 0 check (xp_reward >= 0),
  category text not null default 'play',
  created_at timestamptz not null default now()
);

-- 10. USER ACHIEVEMENTS
create table if not exists public.user_achievements (
  user_id uuid not null references public.profiles(id) on delete cascade,
  achievement_id text not null references public.achievements(id) on delete cascade,
  unlocked_at timestamptz not null default now(),
  primary key (user_id, achievement_id)
);

-- 11. FAVORITES
create table if not exists public.favorites (
  user_id uuid not null references public.profiles(id) on delete cascade,
  chart_id uuid not null references public.charts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, chart_id)
);
create index if not exists idx_favorites_chart on public.favorites (chart_id);

-- 12. LIKES
create table if not exists public.likes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  chart_id uuid not null references public.charts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, chart_id)
);
create index if not exists idx_likes_chart on public.likes (chart_id);

-- 13. COMMENTS
create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  chart_id uuid not null references public.charts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  content text not null check (char_length(content) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists idx_comments_chart on public.comments (chart_id, created_at desc);

-- 14. REPORTS
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  chart_id uuid not null references public.charts(id) on delete cascade,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (reason in ('inappropriate', 'copyright', 'broken_chart', 'spam', 'other')),
  details text default '',
  status text not null default 'open' check (status in ('open', 'reviewing', 'resolved', 'dismissed')),
  created_at timestamptz not null default now()
);
create index if not exists idx_reports_status on public.reports (status, created_at desc);

-- ============================================================================
-- HELPER FUNCTIONS & TRIGGERS
-- ============================================================================

create or replace function public.xp_required_for_level(lvl integer)
returns integer language sql immutable as $$
  select round(140 + greatest(1, lvl) * 60 + power(greatest(1, lvl), 1.75) * 18)::integer;
$$;

create or replace function public.level_from_total_xp(total bigint)
returns integer language plpgsql immutable as $$
declare
  rem bigint := greatest(0, total);
  lvl integer := 1;
  req integer;
begin
  while lvl < 200 loop
    req := public.xp_required_for_level(lvl);
    exit when rem < req;
    rem := rem - req;
    lvl := lvl + 1;
  end loop;
  return lvl;
end;
$$;

-- Auto-create profile and default skin on new Auth user
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  base_name text;
  final_name text;
begin
  base_name := coalesce(nullif(trim(new.raw_user_meta_data->>'username'), ''), split_part(new.email, '@', 1));
  base_name := left(regexp_replace(base_name, '[^a-zA-Z0-9가-힣_-]', '', 'g'), 18);
  if char_length(base_name) < 2 then
    base_name := 'Player';
  end if;
  final_name := base_name;
  if exists (select 1 from public.profiles where username = final_name) then
    final_name := left(base_name, 16) || '_' || substr(md5(new.id::text), 1, 4);
  end if;

  insert into public.profiles (id, username)
  values (new.id, final_name)
  on conflict (id) do nothing;

  insert into public.user_skins (user_id, skin_id)
  values (new.id, 'default')
  on conflict do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep chart counters synchronized
create or replace function public.sync_chart_like_count()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.charts set like_count = like_count + 1 where id = new.chart_id;
  elsif tg_op = 'DELETE' then
    update public.charts set like_count = greatest(0, like_count - 1) where id = old.chart_id;
  end if;
  return null;
end;
$$;
drop trigger if exists trg_likes_count on public.likes;
create trigger trg_likes_count after insert or delete on public.likes
  for each row execute function public.sync_chart_like_count();

create or replace function public.sync_chart_fav_count()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.charts set favorite_count = favorite_count + 1 where id = new.chart_id;
  elsif tg_op = 'DELETE' then
    update public.charts set favorite_count = greatest(0, favorite_count - 1) where id = old.chart_id;
  end if;
  return null;
end;
$$;
drop trigger if exists trg_favs_count on public.favorites;
create trigger trg_favs_count after insert or delete on public.favorites
  for each row execute function public.sync_chart_fav_count();

create or replace function public.sync_chart_comment_count()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.charts set comment_count = comment_count + 1 where id = new.chart_id;
  elsif tg_op = 'DELETE' then
    update public.charts set comment_count = greatest(0, comment_count - 1) where id = old.chart_id;
  end if;
  return null;
end;
$$;
drop trigger if exists trg_comments_count on public.comments;
create trigger trg_comments_count after insert or delete on public.comments
  for each row execute function public.sync_chart_comment_count();

-- ============================================================================
-- SERVER-VERIFIED PLAY RECORD & PROGRESSION RPC
-- Prevents client-side XP/score/level spoofing & repetitive XP farming
-- ============================================================================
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

  -- Server-side canonical accuracy & score calculation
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

  -- Check anti-farm window (10 minutes)
  select count(*) into v_recent_cnt
    from public.play_records
    where user_id = v_user
      and chart_id = p_chart_id
      and played_at > now() - interval '10 minutes';

  if p_duration_played_sec < 12 or v_total < 5 or v_actual_inputs = 0 then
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
    v_xp, p_duration_played_sec, coalesce(p_source, 'manual')
  ) returning id into v_rec_id;

  -- Increment play count if community UUID chart
  if p_chart_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    update public.charts set play_count = play_count + 1 where id = p_chart_id::uuid;
  end if;

  -- Evaluate server achievements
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
  if p_source = 'ai' and not exists (select 1 from public.user_achievements where user_id = v_user and achievement_id = 'ai_map_play') then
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

  -- Unlock eligible skins for reached level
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

-- ============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================
alter table public.profiles enable row level security;
alter table public.songs enable row level security;
alter table public.charts enable row level security;
alter table public.chart_notes enable row level security;
alter table public.chart_versions enable row level security;
alter table public.play_records enable row level security;
alter table public.skins enable row level security;
alter table public.user_skins enable row level security;
alter table public.achievements enable row level security;
alter table public.user_achievements enable row level security;
alter table public.favorites enable row level security;
alter table public.likes enable row level security;
alter table public.comments enable row level security;
alter table public.reports enable row level security;

-- Profiles: public read, owner update of SAFE fields only (XP/level modified ONLY by server RPC!)
drop policy if exists "profiles_read" on public.profiles;
create policy "profiles_read" on public.profiles for select using (true);
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles for update
  using (auth.uid() = id)
  with check (
    auth.uid() = id
    and level = (select p.level from public.profiles p where p.id = auth.uid())
    and total_xp = (select p.total_xp from public.profiles p where p.id = auth.uid())
    and is_admin = (select p.is_admin from public.profiles p where p.id = auth.uid())
  );

-- Songs: public read, authenticated insert
drop policy if exists "songs_read" on public.songs;
create policy "songs_read" on public.songs for select using (true);
drop policy if exists "songs_insert" on public.songs;
create policy "songs_insert" on public.songs for insert with check (auth.uid() is not null);

-- Charts: public charts visible to all, own charts visible to owner, owner edit/delete
drop policy if exists "charts_read" on public.charts;
create policy "charts_read" on public.charts for select
  using (
    (visibility = 'public' and is_hidden = false)
    or auth.uid() = creator_id
    or exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );
drop policy if exists "charts_insert" on public.charts;
create policy "charts_insert" on public.charts for insert
  with check (auth.uid() = creator_id);
drop policy if exists "charts_update_own" on public.charts;
create policy "charts_update_own" on public.charts for update
  using (auth.uid() = creator_id) with check (auth.uid() = creator_id);
drop policy if exists "charts_delete_own" on public.charts;
create policy "charts_delete_own" on public.charts for delete
  using (auth.uid() = creator_id);

-- Chart notes: follow parent chart visibility / ownership
drop policy if exists "notes_read" on public.chart_notes;
create policy "notes_read" on public.chart_notes for select using (
  exists (
    select 1 from public.charts c
    where c.id = chart_notes.chart_id
      and ((c.visibility = 'public' and c.is_hidden = false) or c.creator_id = auth.uid())
  )
);
drop policy if exists "notes_write_own" on public.chart_notes;
create policy "notes_write_own" on public.chart_notes for all using (
  exists (select 1 from public.charts c where c.id = chart_notes.chart_id and c.creator_id = auth.uid())
) with check (
  exists (select 1 from public.charts c where c.id = chart_notes.chart_id and c.creator_id = auth.uid())
);

-- Chart versions
drop policy if exists "versions_read" on public.chart_versions;
create policy "versions_read" on public.chart_versions for select using (
  exists (
    select 1 from public.charts c
    where c.id = chart_versions.chart_id
      and (c.visibility = 'public' or c.creator_id = auth.uid())
  )
);
drop policy if exists "versions_insert_own" on public.chart_versions;
create policy "versions_insert_own" on public.chart_versions for insert with check (
  exists (select 1 from public.charts c where c.id = chart_versions.chart_id and c.creator_id = auth.uid())
);

-- Play records: read own or public aggregate, NO direct client inserts (use submit_play_record RPC!)
drop policy if exists "play_records_read" on public.play_records;
create policy "play_records_read" on public.play_records for select using (true);

-- Catalogs: read-only
drop policy if exists "skins_read" on public.skins;
create policy "skins_read" on public.skins for select using (true);
drop policy if exists "achievements_read" on public.achievements;
create policy "achievements_read" on public.achievements for select using (true);

-- User skins & achievements: read own, NO direct client insert (server RPC only!)
drop policy if exists "user_skins_read" on public.user_skins;
create policy "user_skins_read" on public.user_skins for select using (auth.uid() = user_id);
drop policy if exists "user_ach_read" on public.user_achievements;
create policy "user_ach_read" on public.user_achievements for select using (auth.uid() = user_id);

-- Favorites & Likes
drop policy if exists "favorites_read_own" on public.favorites;
create policy "favorites_read_own" on public.favorites for select using (auth.uid() = user_id);
drop policy if exists "favorites_write_own" on public.favorites;
create policy "favorites_write_own" on public.favorites for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "likes_read" on public.likes;
create policy "likes_read" on public.likes for select using (true);
drop policy if exists "likes_write_own" on public.likes;
create policy "likes_write_own" on public.likes for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Comments
drop policy if exists "comments_read" on public.comments;
create policy "comments_read" on public.comments for select using (true);
drop policy if exists "comments_insert_own" on public.comments;
create policy "comments_insert_own" on public.comments for insert with check (auth.uid() = user_id);
drop policy if exists "comments_delete_own" on public.comments;
create policy "comments_delete_own" on public.comments for delete using (auth.uid() = user_id);

-- Reports: insert own, admins read
drop policy if exists "reports_insert_own" on public.reports;
create policy "reports_insert_own" on public.reports for insert with check (auth.uid() = reporter_id);
drop policy if exists "reports_read_admin" on public.reports;
create policy "reports_read_admin" on public.reports for select using (
  auth.uid() = reporter_id
  or exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
);


-- >>> FILE: migrations\002_phase2_hardening.sql <<<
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


-- >>> FILE: migrations\003_open_beta_feedback.sql <<<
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


-- >>> FILE: seed.sql <<<
-- ============================================================================
-- BEATVERSE Seed Data — Skins & Achievements Catalog
-- ============================================================================

insert into public.skins (id, name, description, unlock_level, rarity, config) values
  ('default', '기본 스킨', 'BEATVERSE 시그니처 보라·시안 네온 밸런스 스타일', 1, 'common', '{"noteShape":"rounded"}'::jsonb),
  ('neon', '네온 스킨', '고대비 일렉트릭 마젠타 & 시안 아케이드 감성', 2, 'common', '{"noteShape":"pill"}'::jsonb),
  ('minimal', '미니멀 스킨', '가독성에 집중한 클린 모노크롬 디자인', 3, 'common', '{"noteShape":"bar"}'::jsonb),
  ('blue', '블루 스킨', '심해 사파이어와 아이스 블루 파장', 4, 'rare', '{"noteShape":"rounded"}'::jsonb),
  ('purple', '퍼플 스킨', '딥 바이올렛과 라벤더 오로라 테마', 5, 'rare', '{"noteShape":"diamond"}'::jsonb),
  ('cyber', '사이버 스킨', '샤프한 사이버펑크 라임·핫핑크 인터페이스', 7, 'epic', '{"noteShape":"sharp"}'::jsonb),
  ('glow', '글로우 스킨', '프리미엄 오로라 골드·로즈 발광 레전더리 스킨', 10, 'legendary', '{"noteShape":"pill"}'::jsonb)
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  unlock_level = excluded.unlock_level,
  rarity = excluded.rarity;

insert into public.achievements (id, code, title, description, xp_reward, category) values
  ('first_play', 'FIRST_PLAY', '첫 비트', 'BEATVERSE에서 첫 곡을 끝까지 플레이하세요.', 100, 'play'),
  ('first_clear', 'FIRST_CLEAR', '첫 클리어', '정확도 60% 이상으로 곡을 클리어하세요.', 150, 'play'),
  ('combo_100', 'COMBO_100', '리듬을 타다', '한 곡에서 100 콤보 이상 달성하세요.', 200, 'combo'),
  ('combo_300', 'COMBO_300', '플로우 상태', '한 곡에서 300 콤보 이상 달성하세요.', 350, 'combo'),
  ('combo_1000', 'COMBO_1000', '천재의 집중력', '누적 또는 단일 1,000 콤보를 달성하세요.', 600, 'combo'),
  ('full_combo', 'FULL_COMBO', '풀 콤보', 'MISS 없이 모든 노트를 성공적으로 처리하세요.', 300, 'skill'),
  ('expert_clear', 'EXPERT_CLEAR', '마스터 도전', '전문가(EXPERT) 난이도 곡을 클리어하세요.', 450, 'skill'),
  ('easy_all_clear', 'EASY_ALL_CLEAR', '워밍업 완료', '내장 곡의 쉬움(EASY) 난이도를 모두 클리어하세요.', 250, 'play'),
  ('ai_map_play', 'AI_MAP_PLAY', 'AI와 합주', 'AI가 생성한 맵을 플레이해 완료하세요.', 200, 'ai'),
  ('publish_map', 'PUBLISH_MAP', '차트 크리에이터', '직접 제작한 맵을 커뮤니티에 게시하세요.', 400, 'creator')
on conflict (id) do update set
  title = excluded.title,
  description = excluded.description,
  xp_reward = excluded.xp_reward;




-- >>> FILE: migrations\004_table_grants_and_backfill.sql <<<
-- ============================================================================
-- BEATVERSE Migration 004 — Explicit Table/RPC GRANTs & Existing User Backfill
-- ============================================================================

grant usage on schema public to anon, authenticated;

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

grant select on public.play_records to anon, authenticated;
grant select on public.skins to anon, authenticated;
grant select on public.achievements to anon, authenticated;
grant select on public.user_skins to authenticated;
grant select on public.user_achievements to authenticated;

grant select, update, delete on public.bug_reports to authenticated;
grant select, delete on public.user_feedback to authenticated;

grant execute on function public.submit_play_record(
  text, text, text, integer, integer, integer, integer, integer, integer, numeric, text
) to authenticated;
grant execute on function public.xp_required_for_level(integer) to anon, authenticated;
grant execute on function public.level_from_total_xp(bigint) to anon, authenticated;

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


-- >>> FILE: migrations\005_chart_delete_admin_rls.sql <<<
-- ============================================================================
-- BEATVERSE Migration 005 — Owner + Admin Chart Deletion RLS Policy
-- ============================================================================

drop policy if exists "charts_delete_own" on public.charts;
create policy "charts_delete_own" on public.charts for delete
  using (
    auth.uid() = creator_id
    or exists (
      select 1 from public.profiles
      where id = auth.uid() and is_admin = true
    )
  );


-- >>> FILE: migrations\006_moderation_system.sql <<<
-- ============================================================================
-- BEATVERSE Migration 006 — Admin Moderation Suite
-- ============================================================================

alter table public.profiles
  add column if not exists warning_count integer not null default 0 check (warning_count >= 0),
  add column if not exists is_banned boolean not null default false,
  add column if not exists banned_until timestamptz,
  add column if not exists ban_reason text not null default '';

alter table public.reports
  add column if not exists admin_action text not null default '',
  add column if not exists updated_at timestamptz not null default now();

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

create or replace function public.is_user_currently_banned(uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = uid
      and is_banned = true
      and (banned_until is null or banned_until > now())
  );
$$;

alter table public.comment_reports enable row level security;
alter table public.user_warnings enable row level security;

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

drop policy if exists "reports_update_admin" on public.reports;
create policy "reports_update_admin" on public.reports for update
  using (exists (select 1 from public.profiles where id = auth.uid() and is_admin = true))
  with check (exists (select 1 from public.profiles where id = auth.uid() and is_admin = true));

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

grant select, insert on public.comment_reports to authenticated;
grant update on public.comment_reports to authenticated;
grant update on public.reports to authenticated;
grant select, update on public.user_warnings to authenticated;
grant execute on function public.is_user_currently_banned(uuid) to anon, authenticated;


-- >>> FILE: migrations\007_unique_username_ci.sql <<<
-- ============================================================================
-- BEATVERSE Migration 007 — Case-Insensitive Unique Nicknames & Signup Guard
-- ============================================================================

do $$
declare
  dup record;
  r record;
  idx integer;
begin
  for dup in
    select lower(username) as uname
    from public.profiles
    group by lower(username)
    having count(*) > 1
  loop
    idx := 0;
    for r in
      select id, username
      from public.profiles
      where lower(username) = dup.uname
      order by is_admin desc, created_at asc
    loop
      idx := idx + 1;
      if idx > 1 then
        update public.profiles
        set username = left(r.username, 18) || '_' || substr(md5(r.id::text), 1, 4)
        where id = r.id;
      end if;
    end loop;
  end loop;
end $$;

create unique index if not exists idx_profiles_username_lower
  on public.profiles (lower(username));

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  explicit_name text;
  base_name text;
  final_name text;
begin
  explicit_name := nullif(trim(coalesce(new.raw_user_meta_data->>'username', '')), '');

  if explicit_name is not null then
    final_name := left(explicit_name, 24);
    if char_length(final_name) < 2 then
      raise exception '닉네임은 2자 이상 24자 이하로 입력해 주세요.' using errcode = '23514';
    end if;
    if exists (select 1 from public.profiles where lower(username) = lower(final_name)) then
      raise exception '이미 사용 중인 닉네임입니다.' using errcode = '23505';
    end if;
  else
    base_name := left(
      regexp_replace(split_part(coalesce(new.email, ''), '@', 1), '[^a-zA-Z0-9가-힣_-]', '', 'g'),
      18
    );
    if char_length(base_name) < 2 then
      base_name := 'Player';
    end if;
    final_name := base_name;
    if exists (select 1 from public.profiles where lower(username) = lower(final_name)) then
      final_name := left(base_name, 16) || '_' || substr(md5(new.id::text), 1, 4);
    end if;
  end if;

  insert into public.profiles (id, username)
  values (new.id, final_name)
  on conflict (id) do nothing;

  insert into public.user_skins (user_id, skin_id)
  values (new.id, 'default')
  on conflict do nothing;

  return new;
end;
$$;


-- >>> FILE: migrations\008_prevent_duplicate_signup.sql <<<
-- ============================================================================
-- BEATVERSE Migration 008 — Existing Account Email Precheck Helper (Service Role Only)
-- ============================================================================

create or replace function public.check_email_registered(target_email text)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from auth.users
    where lower(email) = lower(trim(coalesce(target_email, '')))
  );
$$;

revoke all on function public.check_email_registered(text) from public, anon, authenticated;
grant execute on function public.check_email_registered(text) to service_role;


-- >>> FILE: migrations\009_service_role_grants.sql <<<
-- ============================================================================
-- BEATVERSE Migration 009 — Explicit service_role Schema/Table/Function GRANTs
-- ============================================================================

grant usage on schema public to anon, authenticated, service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
grant select on public.profiles to anon, authenticated;
