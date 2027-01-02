import {
  isProfileServerConfigured,
  resolveSupabaseServerUrl,
  verifySupabaseUserFromRequest,
} from './profileService.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const userDailyAiUsage = new Map();

export function resetAiQuotasForTest() {
  userDailyAiUsage.clear();
}

/**
 * Enforces a rolling 24-hour per-user AI generation quota so even an authenticated
 * account cannot exhaust the server's Gemini API budget or quota.
 */
export function enforceUserAiQuota({
  userId,
  isAdmin = false,
  dailyLimit = Number(process.env.AI_DAILY_QUOTA_PER_USER) || 20,
  adminDailyLimit = Number(process.env.AI_DAILY_QUOTA_ADMIN) || 120,
  nowMs = Date.now(),
}) {
  const key = String(userId || 'anonymous');
  const limit = Math.max(1, isAdmin ? adminDailyLimit : dailyLimit);
  const cutoff = nowMs - DAY_MS;

  const prev = userDailyAiUsage.get(key) || [];
  const active = prev.filter((ts) => ts > cutoff);

  if (active.length >= limit) {
    const oldest = active[0] || nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + DAY_MS - nowMs) / 1000));
    userDailyAiUsage.set(key, active);
    const err = new Error(
      `일일 AI 채보 생성 한도(${limit}회/24시간)를 초과했습니다. 잠시 후 다시 시도하거나 수동 편집기·로컬 DSP를 이용해 주세요.`
    );
    err.status = 429;
    err.code = 'AI_DAILY_QUOTA_EXCEEDED';
    err.retryAfterSec = retryAfterSec;
    throw err;
  }

  active.push(nowMs);
  userDailyAiUsage.set(key, active);

  // Opportunistic map size guard against unbounded memory growth
  if (userDailyAiUsage.size > 5000) {
    for (const [k, list] of userDailyAiUsage.entries()) {
      const kept = list.filter((ts) => ts > cutoff);
      if (kept.length === 0) userDailyAiUsage.delete(k);
      else userDailyAiUsage.set(k, kept);
    }
  }

  return {
    allowed: true,
    used: active.length,
    remaining: Math.max(0, limit - active.length),
    limit,
  };
}

/**
 * Verifies authenticated Supabase user, checks active ban status, and enforces
 * per-user daily AI quota before ANY paid Gemini API request executes.
 *
 * Strictly requires authentication in production or whenever Supabase is configured.
 */
export async function verifyAiGenerationAccess(req, { fetchImpl = fetch } = {}) {
  const supabaseConfigured = isProfileServerConfigured();
  const isProd = process.env.NODE_ENV === 'production';

  if (!supabaseConfigured && !isProd && !req.headers?.authorization) {
    // Local dev without Supabase: still enforce strict IP-scoped daily quota
    const ipKey = `local:${String(req.ip || req.socket?.remoteAddress || 'localhost')}`;
    const quota = enforceUserAiQuota({ userId: ipKey, isAdmin: false });
    return { userId: ipKey, isAdmin: false, quota, devBypass: true };
  }

  const authUser = await verifySupabaseUserFromRequest(req, fetchImpl);

  // Inspect profile ban & admin flags via service_role
  let isAdmin = false;
  if (supabaseConfigured) {
    const url = resolveSupabaseServerUrl();
    const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '')
      .trim()
      .replace(/^['"]+|['"]+$/g, '');
    try {
      const res = await fetchImpl(
        `${url}/rest/v1/profiles?id=eq.${encodeURIComponent(authUser.userId)}&select=id,is_admin,is_banned,banned_until&limit=1`,
        {
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
          },
        }
      );
      if (res.ok) {
        const rows = await res.json().catch(() => []);
        const prof = Array.isArray(rows) ? rows[0] : null;
        if (prof?.is_banned) {
          const until = prof.banned_until ? new Date(prof.banned_until).getTime() : null;
          if (!until || until > Date.now()) {
            const err = new Error('이용 정지된 계정은 AI 채보 생성을 이용할 수 없습니다.');
            err.status = 403;
            err.code = 'USER_BANNED';
            throw err;
          }
        }
        isAdmin = Boolean(prof?.is_admin);
      }
    } catch (err) {
      if (err?.code === 'USER_BANNED') throw err;
    }
  }

  const quota = enforceUserAiQuota({ userId: authUser.userId, isAdmin });
  return {
    userId: authUser.userId,
    isAdmin,
    quota,
    devBypass: false,
  };
}

/**
 * Normalizes duplicate slashes in API paths (preventing `/api//admin` route-guard bypasses)
 * and rejects path traversal (`..`, `%2e%2e`, null bytes, backslashes).
 */
export function inspectAndNormalizeApiPath(rawUrl) {
  const str = String(rawUrl || '/');
  const qIdx = str.indexOf('?');
  const rawPath = qIdx >= 0 ? str.slice(0, qIdx) : str;
  const query = qIdx >= 0 ? str.slice(qIdx) : '';

  const lowerPath = rawPath.toLowerCase();
  if (
    rawPath.includes('\0') ||
    lowerPath.includes('%00') ||
    rawPath.includes('\\') ||
    lowerPath.includes('%5c') ||
    /(?:^|\/)\.\.(?:\/|$)/.test(rawPath) ||
    /%2e%2e/i.test(rawPath)
  ) {
    return { valid: false, normalizedUrl: rawUrl, reason: '허용되지 않는 경로 형식입니다.' };
  }

  const collapsedPath = rawPath.replace(/\/{2,}/g, '/');
  return { valid: true, normalizedUrl: `${collapsedPath}${query}` };
}

/**
 * Minimal, non-fingerprinting public `/api/health` payload.
 * Never exposes app version, internal Gemini model names, admin-key flags,
 * storage backend details, Supabase server config, or exact rate-limit tuning.
 */
export function buildPublicHealthPayload({ geminiConfigured }) {
  return {
    ok: true,
    apiReachable: true,
    geminiConfigured: Boolean(geminiConfigured),
  };
}
