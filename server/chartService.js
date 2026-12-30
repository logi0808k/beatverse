import { resolveSupabaseServerUrl, verifySupabaseUserFromRequest } from './profileService.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
      `charts?id=eq.${encodeURIComponent(cleanId)}&select=id,creator_id,version,key_count,bpm,start_time_sec,end_time_sec,note_count&limit=1`,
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
