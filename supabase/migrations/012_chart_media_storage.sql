-- ============================================================================
-- BEATVERSE Migration 012: Public Chart Media Storage Bucket (Optional)
-- Note: The BEATVERSE backend automatically creates the `chart-media` bucket
-- via service_role on first upload and stores direct media URLs compatibly
-- without requiring a schema change. Running this SQL pre-provisions the bucket.
-- ============================================================================

insert into storage.buckets (id, name, public, file_size_limit)
values ('chart-media', 'chart-media', true, 52428800)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit;
