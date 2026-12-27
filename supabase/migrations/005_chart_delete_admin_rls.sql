-- ============================================================================
-- BEATVERSE Migration 005 — Owner + Admin Chart Deletion RLS Policy
-- Ensures ONLY the chart creator (creator_id = auth.uid()) OR an admin
-- (profiles.is_admin = true) can delete a chart. Other users are blocked.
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
