-- ============================================================================
-- BEATVERSE Migration 008 — Existing Account Email Precheck Helper (Service Role Only)
-- Allows the backend server to verify in O(1) whether an email is already
-- registered in auth.users so duplicate sign-up attempts are rejected cleanly
-- and guided to the Login tab (works with both Email/Password and Google OAuth).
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

-- Strictly lock RPC execution to backend service_role only (never directly callable by anon/browser)
revoke all on function public.check_email_registered(text) from public, anon, authenticated;
grant execute on function public.check_email_registered(text) to service_role;
