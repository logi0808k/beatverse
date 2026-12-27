import { verifySupabaseUserFromRequest } from './profileService.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getSupabaseServerConfig() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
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
    const err = new Error(`맵 삭제 처리 오류 (HTTP ${res.status}): ${String(parsed?.message || text).slice(0, 160)}`);
    err.status = res.status >= 400 && res.status < 500 ? res.status : 502;
    throw err;
  }

  return parsed;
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
