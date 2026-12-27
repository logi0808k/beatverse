-- ============================================================================
-- BEATVERSE Migration 007 — Case-Insensitive Unique Nicknames & Signup Guard
-- Prevents anyone from registering or renaming with an already-taken nickname
-- regardless of uppercase/lowercase (e.g. "Admin" / "ADMIN" vs "admin").
-- ============================================================================

-- 1. Safely deduplicate any legacy case-colliding usernames (keeps admins & earliest accounts intact)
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

-- 2. Enforce case-insensitive unique index on profiles.username
create unique index if not exists idx_profiles_username_lower
  on public.profiles (lower(username));

-- 3. Update handle_new_user() trigger so explicit duplicate nicknames are REJECTED on sign-up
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
