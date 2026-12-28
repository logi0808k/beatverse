import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveSupabaseServerUrl } from './profileService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'beta-store.json');

export const BUG_CATEGORIES = [
  'gameplay_sync',
  'audio_youtube',
  'studio_ai',
  'account_community',
  'ui_mobile',
  'other',
];

export const BUG_STATUSES = [
  'received',
  'investigating',
  'fixing',
  'resolved',
  'cannot_reproduce',
  'deferred',
];

/**
 * Redacts accidentally pasted sensitive values (emails, JWTs, API keys, Bearer tokens)
 * so bug reports and feedback never store credentials or personal identifiers.
 */
export function sanitizeSensitiveText(input) {
  let text = String(input || '').trim();
  // Email addresses
  text = text.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]');
  // Bearer tokens
  text = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [REDACTED_TOKEN]');
  // JWT tokens
  text = text.replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}/g, '[REDACTED_JWT]');
  // Google / Gemini API keys
  text = text.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]');
  // Generic sk-/sb_ secret keys
  text = text.replace(/\b(?:sk|sb)_[A-Za-z0-9_-]{16,}/g, '[REDACTED_SECRET]');
  return text;
}

export function sanitizeRoute(route) {
  const raw = String(route || '/').trim().slice(0, 140);
  // Strip any query string or auth hash tokens
  return raw.split('?')[0].replace(/access_token=[^&]*/gi, '').slice(0, 120) || '/';
}

export function computeContentHash(parts) {
  return crypto
    .createHash('sha256')
    .update(parts.map((p) => String(p || '').toLowerCase().replace(/\s+/g, ' ').trim()).join('|'))
    .digest('hex')
    .slice(0, 32);
}

function getSupabaseServerConfig() {
  const url = resolveSupabaseServerUrl();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim().replace(/^['"]+|['"]+$/g, '');
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || '').trim().replace(/^['"]+|['"]+$/g, '');
  return {
    url,
    serviceKey,
    anonKey,
    hasServiceStorage: Boolean(url && serviceKey),
  };
}

export function getBetaStorageMode() {
  return getSupabaseServerConfig().hasServiceStorage ? 'supabase' : 'local_file';
}

function readLocalStore() {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return { bugReports: [], feedback: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    return {
      bugReports: Array.isArray(parsed.bugReports) ? parsed.bugReports : [],
      feedback: Array.isArray(parsed.feedback) ? parsed.feedback : [],
    };
  } catch {
    return { bugReports: [], feedback: [] };
  }
}

function writeLocalStore(store) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

async function supabaseServiceFetch(tablePath, init = {}) {
  const cfg = getSupabaseServerConfig();
  if (!cfg.hasServiceStorage) {
    throw new Error('Supabase service role is not configured');
  }
  const res = await fetch(`${cfg.url}/rest/v1/${tablePath}`, {
    ...init,
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`Supabase 저장소 오류 (HTTP ${res.status}): ${body.slice(0, 180)}`);
    err.status = res.status >= 400 && res.status < 500 ? res.status : 502;
    throw err;
  }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/**
 * Constant-time string compare for BETA_ADMIN_KEY verification.
 */
function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/**
 * Strictly verifies admin privileges on the server using:
 * 1) X-Beta-Admin-Key matching server env BETA_ADMIN_KEY (if configured, >= 8 chars), OR
 * 2) Supabase Bearer JWT -> verified via Supabase Auth /auth/v1/user + public.profiles.is_admin = true.
 */
export async function verifyAdminRequest(req) {
  const configuredAdminKey = (process.env.BETA_ADMIN_KEY || '').trim();
  const providedAdminKey = String(req.headers['x-beta-admin-key'] || '').trim();

  if (configuredAdminKey.length >= 8 && providedAdminKey.length > 0) {
    if (safeEqual(providedAdminKey, configuredAdminKey)) {
      return { authorized: true, method: 'admin_key', adminLabel: 'Beta Operator' };
    }
    return {
      authorized: false,
      status: 403,
      code: 'INVALID_ADMIN_KEY',
      error: '관리자 키가 올바르지 않습니다.',
    };
  }

  const authHeader = String(req.headers.authorization || '');
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const cfg = getSupabaseServerConfig();

  if (bearerMatch && cfg.url && (cfg.serviceKey || cfg.anonKey)) {
    const token = bearerMatch[1].trim();
    const apiKey = cfg.serviceKey || cfg.anonKey;
    try {
      const userRes = await fetch(`${cfg.url}/auth/v1/user`, {
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${token}`,
        },
      });
      if (!userRes.ok) {
        return {
          authorized: false,
          status: 401,
          code: 'INVALID_SESSION',
          error: '세션 인증이 만료되었거나 유효하지 않습니다.',
        };
      }
      const user = await userRes.json();
      if (!user?.id) {
        return { authorized: false, status: 401, code: 'INVALID_SESSION', error: '유효한 사용자 세션이 아닙니다.' };
      }

      const profRes = await fetch(
        `${cfg.url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=username,is_admin`,
        {
          headers: {
            apikey: apiKey,
            Authorization: `Bearer ${cfg.serviceKey || token}`,
          },
        }
      );
      if (!profRes.ok) {
        return { authorized: false, status: 502, code: 'PROFILE_CHECK_FAILED', error: '관리자 권한 조회에 실패했습니다.' };
      }
      const rows = await profRes.json();
      const prof = Array.isArray(rows) ? rows[0] : null;
      if (prof && prof.is_admin === true) {
        return {
          authorized: true,
          method: 'supabase_admin',
          adminUserId: String(user.id),
          adminLabel: String(prof.username || 'Admin'),
        };
      }
      return {
        authorized: false,
        status: 403,
        code: 'ADMIN_REQUIRED',
        error: '관리자 권한이 없는 계정입니다. (profiles.is_admin = true 필요)',
      };
    } catch {
      return {
        authorized: false,
        status: 502,
        code: 'AUTH_VERIFY_ERROR',
        error: 'Supabase 관리자 인증 서버 연결 중 오류가 발생했습니다.',
      };
    }
  }

  return {
    authorized: false,
    status: 401,
    code: 'ADMIN_AUTH_REQUIRED',
    error: configuredAdminKey
      ? '관리자 인증이 필요합니다. (Supabase 관리자 로그인 또는 운영자 키 입력)'
      : '관리자 인증이 필요합니다. 서버에 BETA_ADMIN_KEY 또는 Supabase 관리자 계정을 설정해 주세요.',
  };
}

export async function createBugReport(payload) {
  const title = sanitizeSensitiveText(payload.title).slice(0, 120);
  const rawSteps = sanitizeSensitiveText(payload.stepsToReproduce || '').slice(0, 1000);
  const baseDesc = sanitizeSensitiveText(payload.description).slice(0, 2000);
  const description = rawSteps
    ? `${baseDesc}\n\n[재현 단계]\n${rawSteps}`.slice(0, 2000)
    : baseDesc;
  const pageRoute = sanitizeRoute(payload.pageRoute);
  const browserInfo = sanitizeSensitiveText(payload.browserInfo || '').slice(0, 180);
  const viewport = String(payload.viewport || '').slice(0, 40);
  const theme = payload.theme === 'light' ? 'light' : 'dark';
  const appVersion = String(payload.appVersion || '0.9.0-beta').slice(0, 32);
  const contentHash = computeContentHash([payload.category, title, description]);

  const now = new Date();
  const dedupWindowIso = new Date(now.getTime() - 15 * 60 * 1000).toISOString();

  if (getBetaStorageMode() === 'supabase') {
    const existing = await supabaseServiceFetch(
      `bug_reports?content_hash=eq.${encodeURIComponent(contentHash)}&created_at=gte.${encodeURIComponent(dedupWindowIso)}&select=id&limit=1`
    );
    if (Array.isArray(existing) && existing.length > 0) {
      const err = new Error('이미 동일한 버그 제보가 최근 15분 내에 접수되었습니다.');
      err.status = 409;
      err.code = 'DUPLICATE_REPORT';
      throw err;
    }

    const inserted = await supabaseServiceFetch('bug_reports', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        category: payload.category,
        title,
        description,
        page_route: pageRoute,
        browser_info: browserInfo,
        viewport,
        theme,
        app_version: appVersion,
        status: 'received',
        admin_note: '',
        content_hash: contentHash,
      }),
    });
    const row = Array.isArray(inserted) ? inserted[0] : inserted;
    return {
      id: row.id,
      status: row.status,
      createdAt: row.created_at,
      storageMode: 'supabase',
    };
  }

  const store = readLocalStore();
  const dup = store.bugReports.find(
    (r) => r.contentHash === contentHash && r.createdAt >= dedupWindowIso
  );
  if (dup) {
    const err = new Error('이미 동일한 버그 제보가 최근 15분 내에 접수되었습니다.');
    err.status = 409;
    err.code = 'DUPLICATE_REPORT';
    throw err;
  }

  const item = {
    id: `bug_${crypto.randomUUID().slice(0, 12)}`,
    category: payload.category,
    title,
    description,
    pageRoute,
    browserInfo,
    viewport,
    theme,
    appVersion,
    status: 'received',
    adminNote: '',
    contentHash,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  store.bugReports.unshift(item);
  store.bugReports = store.bugReports.slice(0, 500);
  writeLocalStore(store);

  return {
    id: item.id,
    status: item.status,
    createdAt: item.createdAt,
    storageMode: 'local_file',
  };
}

export async function createUserFeedback(payload) {
  const playSessionId = String(payload.playSessionId || '').trim().slice(0, 120);
  const comment = sanitizeSensitiveText(payload.comment || '').slice(0, 1000);
  const tags = Array.isArray(payload.tags)
    ? payload.tags.slice(0, 8).map((t) => String(t).slice(0, 40))
    : [];
  const nowIso = new Date().toISOString();

  if (getBetaStorageMode() === 'supabase') {
    const existing = await supabaseServiceFetch(
      `user_feedback?play_session_id=eq.${encodeURIComponent(playSessionId)}&select=id&limit=1`
    );
    if (Array.isArray(existing) && existing.length > 0) {
      const err = new Error('이번 플레이에 대한 피드백은 이미 제출되었습니다.');
      err.status = 409;
      err.code = 'DUPLICATE_FEEDBACK';
      throw err;
    }

    const inserted = await supabaseServiceFetch('user_feedback', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        play_session_id: playSessionId,
        chart_id: String(payload.chartId || '').slice(0, 120),
        chart_title: sanitizeSensitiveText(payload.chartTitle || '').slice(0, 140),
        difficulty: String(payload.difficulty || 'normal').slice(0, 20),
        key_count: Number(payload.keyCount) || 4,
        rating: Number(payload.rating),
        tags,
        comment,
        app_version: String(payload.appVersion || '0.9.0-beta').slice(0, 32),
      }),
    });
    const row = Array.isArray(inserted) ? inserted[0] : inserted;
    return { id: row.id, createdAt: row.created_at, storageMode: 'supabase' };
  }

  const store = readLocalStore();
  if (store.feedback.some((f) => f.playSessionId === playSessionId)) {
    const err = new Error('이번 플레이에 대한 피드백은 이미 제출되었습니다.');
    err.status = 409;
    err.code = 'DUPLICATE_FEEDBACK';
    throw err;
  }

  const item = {
    id: `fb_${crypto.randomUUID().slice(0, 12)}`,
    playSessionId,
    chartId: String(payload.chartId || '').slice(0, 120),
    chartTitle: sanitizeSensitiveText(payload.chartTitle || '').slice(0, 140),
    difficulty: String(payload.difficulty || 'normal').slice(0, 20),
    keyCount: Number(payload.keyCount) || 4,
    rating: Number(payload.rating),
    tags,
    comment,
    appVersion: String(payload.appVersion || '0.9.0-beta').slice(0, 32),
    createdAt: nowIso,
  };
  store.feedback.unshift(item);
  store.feedback = store.feedback.slice(0, 1000);
  writeLocalStore(store);

  return { id: item.id, createdAt: item.createdAt, storageMode: 'local_file' };
}

export async function listBugReports() {
  if (getBetaStorageMode() === 'supabase') {
    const rows = await supabaseServiceFetch('bug_reports?order=created_at.desc&limit=200');
    return (rows || []).map((r) => ({
      id: r.id,
      category: r.category,
      title: r.title,
      description: r.description,
      pageRoute: r.page_route,
      browserInfo: r.browser_info,
      viewport: r.viewport,
      theme: r.theme,
      appVersion: r.app_version,
      status: r.status,
      adminNote: r.admin_note || '',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }
  return readLocalStore().bugReports.map(({ contentHash: _h, ...rest }) => rest);
}

export async function updateBugReportStatus(id, { status, adminNote }) {
  const safeNote = sanitizeSensitiveText(adminNote ?? '').slice(0, 500);
  const nowIso = new Date().toISOString();

  if (getBetaStorageMode() === 'supabase') {
    const rows = await supabaseServiceFetch(`bug_reports?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        status,
        admin_note: safeNote,
        updated_at: nowIso,
      }),
    });
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) {
      const err = new Error('해당 버그 제보를 찾을 수 없습니다.');
      err.status = 404;
      throw err;
    }
    return {
      id: row.id,
      status: row.status,
      adminNote: row.admin_note || '',
      updatedAt: row.updated_at,
    };
  }

  const store = readLocalStore();
  const idx = store.bugReports.findIndex((r) => r.id === id);
  if (idx === -1) {
    const err = new Error('해당 버그 제보를 찾을 수 없습니다.');
    err.status = 404;
    throw err;
  }
  store.bugReports[idx] = {
    ...store.bugReports[idx],
    status,
    adminNote: safeNote,
    updatedAt: nowIso,
  };
  writeLocalStore(store);
  return {
    id: store.bugReports[idx].id,
    status: store.bugReports[idx].status,
    adminNote: store.bugReports[idx].adminNote,
    updatedAt: nowIso,
  };
}

export async function listUserFeedback() {
  if (getBetaStorageMode() === 'supabase') {
    const rows = await supabaseServiceFetch('user_feedback?order=created_at.desc&limit=200');
    return (rows || []).map((r) => ({
      id: r.id,
      playSessionId: r.play_session_id,
      chartId: r.chart_id,
      chartTitle: r.chart_title,
      difficulty: r.difficulty,
      keyCount: r.key_count,
      rating: r.rating,
      tags: Array.isArray(r.tags) ? r.tags : [],
      comment: r.comment || '',
      appVersion: r.app_version,
      createdAt: r.created_at,
    }));
  }
  return readLocalStore().feedback;
}

/**
 * Privacy-safe public lookup of a single bug report's status by exact report receipt ID.
 * Exposes ONLY status, category, sanitized title, and adminNote (no browser/system metadata).
 */
export async function getBugReportPublicStatus(reportId) {
  const cleanId = String(reportId || '').trim();
  if (!cleanId || cleanId.length < 6 || cleanId.length > 64) {
    const err = new Error('올바른 접수 번호를 입력해 주세요.');
    err.status = 400;
    err.code = 'INVALID_RECEIPT_ID';
    throw err;
  }

  if (getBetaStorageMode() === 'supabase') {
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRe.test(cleanId)) {
      const err = new Error('해당 접수 번호의 버그 제보를 찾을 수 없습니다.');
      err.status = 404;
      throw err;
    }
    const rows = await supabaseServiceFetch(
      `bug_reports?id=eq.${encodeURIComponent(cleanId)}&select=id,category,title,status,admin_note,created_at,updated_at&limit=1`
    );
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) {
      const err = new Error('해당 접수 번호의 버그 제보를 찾을 수 없습니다.');
      err.status = 404;
      throw err;
    }
    return {
      id: row.id,
      category: row.category,
      title: row.title,
      status: row.status,
      adminNote: row.admin_note || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  const found = readLocalStore().bugReports.find((r) => r.id === cleanId);
  if (!found) {
    const err = new Error('해당 접수 번호의 버그 제보를 찾을 수 없습니다.');
    err.status = 404;
    throw err;
  }
  return {
    id: found.id,
    category: found.category,
    title: found.title,
    status: found.status,
    adminNote: found.adminNote || '',
    createdAt: found.createdAt,
    updatedAt: found.updatedAt,
  };
}
