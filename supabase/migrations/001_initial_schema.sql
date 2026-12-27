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
