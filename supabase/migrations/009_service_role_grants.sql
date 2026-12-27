-- ============================================================================
-- BEATVERSE Migration 009 — Explicit service_role Schema/Table/Function GRANTs
-- Fixes "permission denied for table profiles" (HTTP 403) when backend server
-- calls PostgREST with SUPABASE_SERVICE_ROLE_KEY on hardened Postgres schemas.
-- ============================================================================

grant usage on schema public to anon, authenticated, service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Ensure public profile read for nickname duplicate check & leaderboards
grant select on public.profiles to anon, authenticated;
