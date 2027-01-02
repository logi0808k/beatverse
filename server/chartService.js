import crypto from 'node:crypto';
import { resolveSupabaseServerUrl, verifySupabaseUserFromRequest } from './profileService.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHART_MEDIA_BUCKET = 'chart-media';
const MAX_CHART_MEDIA_BYTES = 45 * 1024 * 1024; // 45MB (safely below Supabase 50MB per-object limit)
const MAX_CHART_IMAGE_BYTES = 4 * 1024 * 1024;

const ALLOWED_MEDIA_MIMES = new Map([
  ['audio/mpeg', { ext: 'mp3', hasVideo: false, isImage: false }],
  ['audio/mp3', { ext: 'mp3', hasVideo: false, isImage: false }],
  ['audio/wav', { ext: 'wav', hasVideo: false, isImage: false }],
  ['audio/x-wav', { ext: 'wav', hasVideo: false, isImage: false }],
  ['audio/wave', { ext: 'wav', hasVideo: false, isImage: false }],
  ['audio/ogg', { ext: 'ogg', hasVideo: false, isImage: false }],
  ['audio/mp4', { ext: 'm4a', hasVideo: false, isImage: false }],
  ['audio/x-m4a', { ext: 'm4a', hasVideo: false, isImage: false }],
  ['audio/m4a', { ext: 'm4a', hasVideo: false, isImage: false }],
  ['audio/aac', { ext: 'aac', hasVideo: false, isImage: false }],
  ['audio/flac', { ext: 'flac', hasVideo: false, isImage: false }],
  ['audio/x-flac', { ext: 'flac', hasVideo: false, isImage: false }],
  ['audio/webm', { ext: 'webm', hasVideo: false, isImage: false }],
  ['audio/opus', { ext: 'opus', hasVideo: false, isImage: false }],
  ['video/mp4', { ext: 'mp4', hasVideo: true, isImage: false }],
  ['video/webm', { ext: 'webm', hasVideo: true, isImage: false }],
  ['video/quicktime', { ext: 'mov', hasVideo: true, isImage: false }],
  ['video/ogg', { ext: 'ogv', hasVideo: true, isImage: false }],
  ['image/jpeg', { ext: 'jpg', hasVideo: false, isImage: true }],
  ['image/jpg', { ext: 'jpg', hasVideo: false, isImage: true }],
  ['image/png', { ext: 'png', hasVideo: false, isImage: true }],
  ['image/webp', { ext: 'webp', hasVideo: false, isImage: true }],
]);

const EXT_TO_FALLBACK_MIME = new Map([
  ['mp3', 'audio/mpeg'],
  ['wav', 'audio/wav'],
  ['ogg', 'audio/ogg'],
  ['m4a', 'audio/mp4'],
  ['aac', 'audio/aac'],
  ['flac', 'audio/flac'],
  ['opus', 'audio/opus'],
  ['mp4', 'video/mp4'],
  ['m4v', 'video/mp4'],
  ['webm', 'video/webm'],
  ['mov', 'video/quicktime'],
  ['ogv', 'video/ogg'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['webp', 'image/webp'],
]);

export function validateChartMediaPayload({ buffer, contentType, fileName, hasVideoHint }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const err = new Error('업로드할 오디오/영상 파일 데이터가 비어 있습니다.');
    err.status = 400;
    err.code = 'EMPTY_MEDIA';
    throw err;
  }

  let cleanMime = String(contentType || '').split(';')[0].trim().toLowerCase();
  const extFromName = String(fileName || '')
    .trim()
    .toLowerCase()
    .match(/\.([a-z0-9]{2,5})$/)?.[1];

  if (!ALLOWED_MEDIA_MIMES.has(cleanMime) && extFromName && EXT_TO_FALLBACK_MIME.has(extFromName)) {
    cleanMime = EXT_TO_FALLBACK_MIME.get(extFromName);
  }

  const meta = ALLOWED_MEDIA_MIMES.get(cleanMime);
  if (!meta) {
    const err = new Error(
      '지원되는 오디오/영상 형식(MP3, WAV, OGG, M4A, FLAC, MP4, WebM) 또는 썸네일 이미지(JPG, PNG, WEBP)만 업로드할 수 있습니다.'
    );
    err.status = 400;
    err.code = 'INVALID_MEDIA_TYPE';
    throw err;
  }

  const limit = meta.isImage ? MAX_CHART_IMAGE_BYTES : MAX_CHART_MEDIA_BYTES;
  if (buffer.length > limit) {
    const err = new Error(
      meta.isImage
        ? '썸네일 이미지는 4MB 이하만 업로드할 수 있습니다.'
        : '오디오/영상 파일은 45MB 이하만 클라우드에 게시할 수 있습니다.'
    );
    err.status = 413;
    err.code = 'MEDIA_TOO_LARGE';
    throw err;
  }

  const hasVideo = meta.isImage
    ? false
    : hasVideoHint === '1' || hasVideoHint === true
      ? true
      : hasVideoHint === '0' || hasVideoHint === false
        ? false
        : meta.hasVideo;

  return {
    buffer,
    mimeType: cleanMime === 'audio/mp3' ? 'audio/mpeg' : cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime,
    ext: meta.ext,
    hasVideo,
    isImage: meta.isImage,
  };
}

/**
 * Authenticated raw binary upload of audio / MP4 video / poster image to Supabase Storage
 * (`chart-media` public bucket) so published charts play music & video background on every device.
 */
export async function uploadChartMediaAuthorized(req, fetchImpl = fetch) {
  const cfg = getSupabaseServerConfig();
  if (!cfg.configured) {
    const err = new Error('서버 Supabase 환경변수가 설정되지 않아 음원/영상 파일을 저장할 수 없습니다.');
    err.status = 503;
    err.code = 'SUPABASE_SERVER_UNCONFIGURED';
    throw err;
  }

  const authUser = await verifySupabaseUserFromRequest(req, fetchImpl);

  // Reject banned users from uploading files
  const profileRows = await serviceRest(
    `profiles?id=eq.${encodeURIComponent(authUser.userId)}&select=id,is_banned,banned_until&limit=1`,
    {},
    fetchImpl
  ).catch(() => []);
  const profile = Array.isArray(profileRows) ? profileRows[0] : null;
  if (profile?.is_banned) {
    const until = profile.banned_until ? new Date(profile.banned_until).getTime() : null;
    if (!until || until > Date.now()) {
      const err = new Error('계정이 정지 상태여서 미디어를 업로드할 수 없습니다.');
      err.status = 403;
      err.code = 'USER_BANNED';
      throw err;
    }
  }

  let rawFileName = '';
  try {
    rawFileName = decodeURIComponent(String(req.headers['x-file-name'] || ''));
  } catch {
    rawFileName = String(req.headers['x-file-name'] || '');
  }
  const hasVideoHint = req.headers['x-has-video'];

  const validated = validateChartMediaPayload({
    buffer: req.body,
    contentType: req.headers['content-type'],
    fileName: rawFileName,
    hasVideoHint: typeof hasVideoHint === 'string' ? hasVideoHint : undefined,
  });

  // Ensure public chart-media bucket exists (safe no-op if already present)
  await fetchImpl(`${cfg.url}/storage/v1/bucket`, {
    method: 'POST',
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      id: CHART_MEDIA_BUCKET,
      name: CHART_MEDIA_BUCKET,
      public: true,
      file_size_limit: 52428800,
    }),
  }).catch(() => {});

  const prefix = validated.isImage ? 'poster' : validated.hasVideo ? 'video' : 'audio';
  const rand = crypto.randomBytes(4).toString('hex');
  const objectPath = `${authUser.userId}/${prefix}_${Date.now()}_${rand}.${validated.ext}`;

  const upRes = await fetchImpl(
    `${cfg.url}/storage/v1/object/${CHART_MEDIA_BUCKET}/${objectPath}`,
    {
      method: 'POST',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': validated.mimeType,
        'cache-control': '31536000',
        'x-upsert': 'true',
      },
      body: validated.buffer,
    }
  );

  if (!upRes.ok) {
    const errText = await upRes.text().catch(() => '');
    const err = new Error(
      `오디오/영상 클라우드 업로드 실패 (HTTP ${upRes.status}): ${errText.slice(0, 160)}`
    );
    err.status = upRes.status === 413 ? 413 : 502;
    err.code = 'STORAGE_UPLOAD_FAILED';
    throw err;
  }

  const publicUrl = `${cfg.url}/storage/v1/object/public/${CHART_MEDIA_BUCKET}/${objectPath}`;
  const mediaUrl = validated.isImage
    ? publicUrl
    : `${publicUrl}#${validated.hasVideo ? 'bv_video=1' : 'bv_audio=1'}`;

  return {
    mediaUrl,
    publicUrl,
    hasVideo: validated.hasVideo,
    isImage: validated.isImage,
    mimeType: validated.mimeType,
    sizeBytes: validated.buffer.length,
    ext: validated.ext,
  };
}

function getSupabaseServerConfig() {
  const url = resolveSupabaseServerUrl();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim().replace(/^['"]+|['"]+$/g, '');
  return {
    url,
    serviceKey,
    configured: Boolean(url && serviceKey),
  };
}

async function serviceRest(pathAndQuery, init = {}, fetchImpl = fetch) {
  const cfg = getSupabaseServerConfig();
  if (!cfg.configured) {
    const err = new Error('서버 Supabase 환경변수가 설정되지 않았습니다.');
    err.status = 503;
    err.code = 'SUPABASE_SERVER_UNCONFIGURED';
    throw err;
  }

  const res = await fetchImpl(`${cfg.url}/rest/v1/${pathAndQuery}`, {
    ...init,
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });

  if (res.status === 204) return null;
  const text = await res.text().catch(() => '');
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const err = new Error(`맵 처리 오류 (HTTP ${res.status}): ${String(parsed?.message || text).slice(0, 160)}`);
    err.status = res.status >= 400 && res.status < 500 ? res.status : 502;
    throw err;
  }

  return parsed;
}

const VALID_DIFFICULTIES = new Set(['easy', 'normal', 'hard', 'expert']);
const VALID_KEY_COUNTS = new Set([4, 6, 7, 8]);
const VALID_VISIBILITIES = new Set(['public', 'unlisted', 'private']);

/**
 * Strictly enforces that ONLY the chart creator OR a verified admin (profiles.is_admin = true)
 * can update a published chart (metadata-only OR full notes + new version snapshot).
 * Runs with service_role after server-side JWT verification so it bypasses the recursive
 * PostgREST RLS WITH CHECK on `public.charts` while still strictly locking counters & flags.
 */
export async function updateChartAuthorized(req, chartId, rawPayload = {}, fetchImpl = fetch) {
  const cleanId = String(chartId || '').trim();
  if (!UUID_RE.test(cleanId)) {
    const err = new Error('수정할 수 없는 맵 ID입니다.');
    err.status = 400;
    err.code = 'INVALID_CHART_ID';
    throw err;
  }

  const authUser = await verifySupabaseUserFromRequest(req, fetchImpl);

  const [chartRows, profileRows] = await Promise.all([
    serviceRest(
      `charts?id=eq.${encodeURIComponent(cleanId)}&select=id,song_id,creator_id,version,key_count,bpm,start_time_sec,end_time_sec,note_count&limit=1`,
      {},
      fetchImpl
    ),
    serviceRest(
      `profiles?id=eq.${encodeURIComponent(authUser.userId)}&select=id,is_admin&limit=1`,
      {},
      fetchImpl
    ),
  ]);

  const existing = Array.isArray(chartRows) ? chartRows[0] : null;
  if (!existing) {
    const err = new Error('존재하지 않거나 이미 삭제된 맵입니다.');
    err.status = 404;
    err.code = 'CHART_NOT_FOUND';
    throw err;
  }

  const profile = Array.isArray(profileRows) ? profileRows[0] : null;
  const isOwner = String(existing.creator_id) === authUser.userId;
  const isAdmin = Boolean(profile?.is_admin);

  if (!isOwner && !isAdmin) {
    const err = new Error('이 맵을 수정할 권한이 없습니다. 제작자 본인 또는 관리자만 수정할 수 있습니다.');
    err.status = 403;
    err.code = 'UPDATE_FORBIDDEN';
    throw err;
  }

  const body = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
  const updateBody = {
    updated_at: new Date().toISOString(),
  };

  if (typeof body.title === 'string') {
    const t = body.title.trim().slice(0, 140);
    if (!t) {
      const err = new Error('맵 제목을 입력해 주세요.');
      err.status = 400;
      throw err;
    }
    updateBody.title = t;
  }
  if (typeof body.description === 'string') {
    updateBody.description = body.description.trim().slice(0, 2000);
  }
  if (typeof body.difficulty === 'string' && VALID_DIFFICULTIES.has(body.difficulty)) {
    updateBody.difficulty = body.difficulty;
  }
  if (body.levelRating !== undefined && Number.isFinite(Number(body.levelRating))) {
    updateBody.level_rating = Math.max(1, Math.min(20, Math.round(Number(body.levelRating))));
  }

  let effectiveKeyCount = Number(existing.key_count) || 4;
  if (body.keyCount !== undefined && VALID_KEY_COUNTS.has(Number(body.keyCount))) {
    effectiveKeyCount = Number(body.keyCount);
    updateBody.key_count = effectiveKeyCount;
  }

  if (body.bpm !== undefined && Number.isFinite(Number(body.bpm))) {
    updateBody.bpm = Math.max(40, Math.min(300, Math.round(Number(body.bpm) * 100) / 100));
  }

  const nextStart =
    body.startTimeSec !== undefined && Number.isFinite(Number(body.startTimeSec))
      ? Math.max(0, Number(body.startTimeSec))
      : Number(existing.start_time_sec || 0);
  const nextEnd =
    body.endTimeSec !== undefined && Number.isFinite(Number(body.endTimeSec))
      ? Math.max(nextStart + 1, Number(body.endTimeSec))
      : Math.max(nextStart + 1, Number(existing.end_time_sec || nextStart + 60));

  if (body.startTimeSec !== undefined) updateBody.start_time_sec = nextStart;
  if (body.endTimeSec !== undefined) updateBody.end_time_sec = nextEnd;

  if (typeof body.visibility === 'string' && VALID_VISIBILITIES.has(body.visibility)) {
    updateBody.visibility = body.visibility;
  }
  if (body.thumbnailUrl !== undefined) {
    updateBody.thumbnail_url =
      typeof body.thumbnailUrl === 'string' && body.thumbnailUrl.trim()
        ? body.thumbnailUrl.trim().slice(0, 1000)
        : null;
  }
  if (body.youtubeUrl !== undefined) {
    updateBody.youtube_url =
      typeof body.youtubeUrl === 'string' && body.youtubeUrl.trim()
        ? body.youtubeUrl.trim().slice(0, 500)
        : null;
  }
  if (body.youtubeId !== undefined) {
    updateBody.youtube_id =
      typeof body.youtubeId === 'string' && body.youtubeId.trim()
        ? body.youtubeId.trim().slice(0, 32)
        : null;
  }
  if (Array.isArray(body.tags)) {
    updateBody.tags = body.tags
      .map((t) => String(t || '').trim().slice(0, 32))
      .filter(Boolean)
      .slice(0, 15);
  }

  const hasNotesUpdate = Array.isArray(body.notes);
  let nextVersion = Number(existing.version || 1);
  let finalNoteCount = Number(existing.note_count || 0);
  let sanitizedNotes = null;

  if (hasNotesUpdate) {
    if (body.notes.length > 15000) {
      const err = new Error('노트 개수가 최대 허용치(15,000개)를 초과했습니다.');
      err.status = 400;
      throw err;
    }

    sanitizedNotes = body.notes.map((n, idx) => {
      const lane = Math.max(0, Math.min(effectiveKeyCount - 1, Math.floor(Number(n?.lane) || 0)));
      const timeMs = Math.max(0, Math.round(Number(n?.timeMs) || 0));
      const durationMs = Math.max(0, Math.round(Number(n?.durationMs) || 0));
      const type = n?.type === 'hold' && durationMs > 0 ? 'hold' : 'tap';
      return {
        id: typeof n?.id === 'string' && n.id.trim() ? n.id.trim().slice(0, 64) : `n_${idx}_${timeMs}`,
        lane,
        timeMs,
        durationMs: type === 'hold' ? durationMs : 0,
        type,
        accent: Boolean(n?.accent),
      };
    });

    // Check latest version in chart_versions so version numbers NEVER collide
    const verRows = await serviceRest(
      `chart_versions?chart_id=eq.${encodeURIComponent(cleanId)}&select=version&order=version.desc&limit=1`,
      {},
      fetchImpl
    ).catch(() => []);
    const maxStoredVer = Array.isArray(verRows) && verRows[0] ? Number(verRows[0].version || 0) : 0;
    nextVersion = Math.max(Number(existing.version || 1), maxStoredVer) + 1;
    finalNoteCount = sanitizedNotes.length;

    updateBody.note_count = finalNoteCount;
    updateBody.version = nextVersion;
  }

  // 1. Update public.charts row via service_role (no RLS recursion)
  await serviceRest(
    `charts?id=eq.${encodeURIComponent(cleanId)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(updateBody),
    },
    fetchImpl
  );

  // Sync updated audio/MP4 media URL or cover onto parent song when provided so sibling sheets stay in sync
  if (existing.song_id && (updateBody.youtube_url !== undefined || updateBody.thumbnail_url !== undefined)) {
    const songPatch = {};
    if (typeof updateBody.youtube_url === 'string' && updateBody.youtube_url.includes('/chart-media/')) {
      songPatch.youtube_url = updateBody.youtube_url;
    }
    if (typeof updateBody.thumbnail_url === 'string' && updateBody.thumbnail_url.includes('/chart-media/')) {
      songPatch.cover_url = updateBody.thumbnail_url;
    }
    if (Object.keys(songPatch).length > 0) {
      await serviceRest(
        `songs?id=eq.${encodeURIComponent(String(existing.song_id))}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify(songPatch),
        },
        fetchImpl
      ).catch(() => {});
    }
  }

  // 2. Replace chart_notes and record version snapshot if notes were edited
  if (hasNotesUpdate && sanitizedNotes) {
    await serviceRest(
      `chart_notes?chart_id=eq.${encodeURIComponent(cleanId)}`,
      {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
      },
      fetchImpl
    );

    const BATCH_SIZE = 500;
    for (let i = 0; i < sanitizedNotes.length; i += BATCH_SIZE) {
      const slice = sanitizedNotes.slice(i, i + BATCH_SIZE).map((n) => ({
        chart_id: cleanId,
        lane: n.lane,
        time_ms: n.timeMs,
        duration_ms: n.durationMs,
        note_type: n.type,
        accent: n.accent,
      }));
      await serviceRest(
        'chart_notes',
        {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify(slice),
        },
        fetchImpl
      );
    }

    const versionSummary =
      typeof body.versionSummary === 'string' && body.versionSummary.trim()
        ? body.versionSummary.trim().slice(0, 200)
        : '패턴 및 싱크 개선';

    await serviceRest(
      'chart_versions',
      {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          chart_id: cleanId,
          version: nextVersion,
          summary: versionSummary,
          notes_snapshot: sanitizedNotes,
          note_count: sanitizedNotes.length,
          created_by: authUser.userId,
        }),
      },
      fetchImpl
    );
  }

  return {
    updated: true,
    chartId: cleanId,
    version: nextVersion,
    noteCount: finalNoteCount,
    byAdmin: !isOwner && isAdmin,
  };
}

/**
 * Strictly enforces that ONLY the chart creator OR a verified admin (profiles.is_admin = true)
 * can delete a published community chart. All other users receive HTTP 403.
 */
export async function deleteChartAuthorized(req, chartId, fetchImpl = fetch) {
  const cleanId = String(chartId || '').trim();
  if (!UUID_RE.test(cleanId)) {
    const err = new Error('삭제할 수 없는 맵 ID입니다.');
    err.status = 400;
    err.code = 'INVALID_CHART_ID';
    throw err;
  }

  const authUser = await verifySupabaseUserFromRequest(req, fetchImpl);

  const [chartRows, profileRows] = await Promise.all([
    serviceRest(
      `charts?id=eq.${encodeURIComponent(cleanId)}&select=id,creator_id,title&limit=1`,
      {},
      fetchImpl
    ),
    serviceRest(
      `profiles?id=eq.${encodeURIComponent(authUser.userId)}&select=id,is_admin&limit=1`,
      {},
      fetchImpl
    ),
  ]);

  const chart = Array.isArray(chartRows) ? chartRows[0] : null;
  if (!chart) {
    const err = new Error('존재하지 않거나 이미 삭제된 맵입니다.');
    err.status = 404;
    err.code = 'CHART_NOT_FOUND';
    throw err;
  }

  const profile = Array.isArray(profileRows) ? profileRows[0] : null;
  const isOwner = String(chart.creator_id) === authUser.userId;
  const isAdmin = Boolean(profile?.is_admin);

  if (!isOwner && !isAdmin) {
    const err = new Error('이 맵을 삭제할 권한이 없습니다. 제작자 본인 또는 관리자만 삭제할 수 있습니다.');
    err.status = 403;
    err.code = 'DELETE_FORBIDDEN';
    throw err;
  }

  await serviceRest(
    `charts?id=eq.${encodeURIComponent(cleanId)}`,
    {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    },
    fetchImpl
  );

  return {
    deleted: true,
    chartId: cleanId,
    byAdmin: !isOwner && isAdmin,
  };
}
