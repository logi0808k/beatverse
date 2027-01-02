import type {
  AiChartGenerationRequest,
  AiChartGenerationResponse,
  BackendHealth,
  YouTubeAiChartGenerationRequest,
} from '../types/ai';
import type {
  AdminModerationOverview,
  BugReportCategory,
  BugReportItem,
  BugReportStatus,
  CommentReportReason,
  OwnModerationNotice,
  UserFeedbackItem,
} from '../types/beta';

const API_BASE = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') || '';

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 20000,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      window.clearTimeout(timer);
      throw new DOMException('Request cancelled by user.', 'AbortError');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (externalSignal?.aborted) {
      throw new DOMException('Request cancelled by user.', 'AbortError');
    }
    if (err instanceof DOMException && err.name === 'AbortError' && timedOut) {
      throw new Error('서버 응답 시간이 초과되었습니다. 네트워크 연결을 확인한 뒤 다시 시도해 주세요.');
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error('서버에 연결할 수 없습니다. 인터넷 연결 또는 서버 실행 상태를 확인해 주세요.');
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function buildFriendlyApiError(status: number, body: unknown, fallback: string): Error & {
  status?: number;
  code?: string;
} {
  const obj = (body && typeof body === 'object' ? body : {}) as {
    error?: string;
    message?: string;
    code?: string;
  };
  let msg = obj.error || obj.message || '';
  if (!msg) {
    if (status === 400) msg = '입력한 내용을 다시 확인해 주세요.';
    else if (status === 401) msg = '인증이 필요합니다. 다시 로그인하거나 관리자 키를 확인해 주세요.';
    else if (status === 403) msg = '접근 권한이 없습니다.';
    else if (status === 404) msg = '요청한 항목을 찾을 수 없습니다.';
    else if (status === 409) msg = '이미 동일한 요청이 처리되었습니다.';
    else if (status === 429) msg = '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.';
    else if (status === 503) msg = '현재 해당 서버 기능이 비활성화되어 있거나 점검 중입니다.';
    else if (status >= 500) msg = '서버 처리 중 일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
    else msg = `${fallback} (HTTP ${status})`;
  }
  const err = new Error(msg) as Error & { status?: number; code?: string };
  err.status = status;
  err.code = obj.code;
  return err;
}

function buildAdminHeaders(opts: { accessToken?: string | null; adminKey?: string | null }): HeadersInit {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.accessToken) headers.Authorization = `Bearer ${opts.accessToken}`;
  if (opts.adminKey) headers['X-Beta-Admin-Key'] = opts.adminKey;
  return headers;
}

export async function fetchBackendHealth(): Promise<BackendHealth> {
  try {
    const res = await fetchWithTimeout(`${API_BASE}/api/health`, {}, 6000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return {
      ok: Boolean(data.ok),
      apiReachable: true,
      appVersion: String(data.appVersion || '0.9.0-beta'),
      betaMode: Boolean(data.betaMode ?? true),
      betaStorageMode: data.betaStorageMode === 'supabase' ? 'supabase' : 'local_file',
      betaAdminKeyConfigured: Boolean(data.betaAdminKeyConfigured),
      geminiConfigured: Boolean(data.geminiConfigured),
      geminiModel: String(data.geminiModel || 'gemini-helium'),
      geminiChartModel: data.geminiChartModel
        ? String(data.geminiChartModel)
        : 'gemini-3.5-flash-lite',
      hybridMode: data.hybridMode !== undefined ? Boolean(data.hybridMode) : true,
      thinkingLevel: data.thinkingLevel ? String(data.thinkingLevel) : 'MINIMAL',
      supabaseServerConfigured: Boolean(data.supabaseServerConfigured),
      rateLimit: data.rateLimit ?? { max: 10, windowMs: 60000 },
    };
  } catch {
    return {
      ok: false,
      apiReachable: false,
      appVersion: '0.9.0-beta',
      betaMode: true,
      betaStorageMode: 'local_file',
      betaAdminKeyConfigured: false,
      geminiConfigured: false,
      geminiModel: 'gemini-helium',
      geminiChartModel: 'gemini-3.5-flash-lite',
      hybridMode: true,
      thinkingLevel: 'MINIMAL',
      supabaseServerConfigured: false,
      rateLimit: { max: 10, windowMs: 60000 },
    };
  }
}

export async function fetchAiModelStatus(accessToken?: string | null): Promise<{
  geminiConfigured: boolean;
  geminiModel: string;
  geminiChartModel?: string;
  hybridMode?: boolean;
  thinkingLevel?: string | null;
} | null> {
  try {
    const headers: Record<string, string> = {};
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
    const res = await fetchWithTimeout(`${API_BASE}/api/ai/status`, { headers }, 5000);
    if (!res.ok) return null;
    const data = await res.json();
    return {
      geminiConfigured: Boolean(data.geminiConfigured),
      geminiModel: String(data.geminiModel || 'gemini-helium'),
      geminiChartModel: data.geminiChartModel ? String(data.geminiChartModel) : undefined,
      hybridMode: Boolean(data.hybridMode),
      thinkingLevel: data.thinkingLevel ? String(data.thinkingLevel) : null,
    };
  } catch {
    return null;
  }
}

export async function requestGeminiChartGeneration(
  payload: AiChartGenerationRequest | YouTubeAiChartGenerationRequest,
  signal?: AbortSignal,
  accessToken?: string | null
): Promise<AiChartGenerationResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  const res = await fetchWithTimeout(
    `${API_BASE}/api/ai/analyze-and-chart`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    },
    180000,
    signal
  );

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(
      res.status,
      data,
      res.status === 401
        ? 'AI 채보 생성은 로그인 후 이용할 수 있습니다.'
        : res.status === 503
          ? 'Gemini AI 서버 키가 설정되지 않았습니다. 수동 편집기 또는 로컬 DSP 자동 채보(베타)를 이용해 주세요.'
          : 'AI 채보 생성 요청 실패'
    );
  }
  return data as AiChartGenerationResponse;
}

export async function checkGeminiServerKey(
  accessToken?: string | null
): Promise<{ ok: boolean; message: string }> {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
    const res = await fetchWithTimeout(
      `${API_BASE}/api/ai/check-key`,
      { method: 'POST', headers, body: '{}' },
      12000
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      message?: string;
      error?: string;
    };
    return {
      ok: Boolean(res.ok && data.ok),
      message:
        data.message ||
        data.error ||
        (res.ok ? 'Gemini API 연결 정상' : `키 확인 실패 (HTTP ${res.status})`),
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : '백엔드 API 서버에 연결할 수 없습니다.',
    };
  }
}

// --- Open Beta Public Submission APIs ---

export async function submitBugReport(payload: {
  category: BugReportCategory;
  title: string;
  description: string;
  stepsToReproduce?: string;
  pageRoute: string;
  browserInfo: string;
  viewport: string;
  theme: 'dark' | 'light';
  appVersion: string;
}): Promise<{ id: string; status: BugReportStatus; createdAt: string; storageMode: 'supabase' | 'local_file' }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/beta/bug-reports`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    15000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '버그 제보 저장에 실패했습니다.');
  }
  return data as { id: string; status: BugReportStatus; createdAt: string; storageMode: 'supabase' | 'local_file' };
}

export async function fetchBugReportPublicStatus(reportId: string): Promise<{
  id: string;
  category: BugReportCategory;
  title: string;
  status: BugReportStatus;
  adminNote: string;
  createdAt: string;
  updatedAt: string;
}> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/beta/bug-reports/${encodeURIComponent(reportId.trim())}/status`,
    {},
    10000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '제보 상태를 조회할 수 없습니다.');
  }
  return data as {
    id: string;
    category: BugReportCategory;
    title: string;
    status: BugReportStatus;
    adminNote: string;
    createdAt: string;
    updatedAt: string;
  };
}

export async function submitUserFeedback(payload: {
  playSessionId: string;
  chartId: string;
  chartTitle: string;
  difficulty: 'easy' | 'normal' | 'hard' | 'expert';
  keyCount: 4 | 6 | 7 | 8;
  rating: number;
  tags: string[];
  comment: string;
  appVersion: string;
}): Promise<{ id: string; createdAt: string; storageMode: 'supabase' | 'local_file' }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/beta/feedback`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    15000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '피드백 저장에 실패했습니다.');
  }
  return data as { id: string; createdAt: string; storageMode: 'supabase' | 'local_file' };
}

// --- Open Beta Admin APIs (Server-Verified) ---

export async function checkAdminStatus(auth: {
  accessToken?: string | null;
  adminKey?: string | null;
}): Promise<{
  authorized: boolean;
  method?: string;
  adminLabel?: string;
  storageMode?: 'supabase' | 'local_file';
  adminKeyConfigured?: boolean;
  error?: string;
}> {
  try {
    const res = await fetchWithTimeout(
      `${API_BASE}/api/admin/beta/status`,
      { headers: buildAdminHeaders(auth) },
      10000
    );
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      authorized: Boolean(res.ok && data.authorized),
      method: data.method as string | undefined,
      adminLabel: data.adminLabel as string | undefined,
      storageMode: data.storageMode as 'supabase' | 'local_file' | undefined,
      adminKeyConfigured: Boolean(data.adminKeyConfigured),
      error: (data.error as string | undefined) || undefined,
    };
  } catch (err) {
    return {
      authorized: false,
      error: err instanceof Error ? err.message : '관리자 권한 확인 중 오류가 발생했습니다.',
    };
  }
}

export async function fetchAdminBugReports(auth: {
  accessToken?: string | null;
  adminKey?: string | null;
}): Promise<{ reports: BugReportItem[]; storageMode: 'supabase' | 'local_file' }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/admin/beta/reports`,
    { headers: buildAdminHeaders(auth) },
    15000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '버그 제보 목록 조회에 실패했습니다.');
  }
  return data as { reports: BugReportItem[]; storageMode: 'supabase' | 'local_file' };
}

export async function updateAdminBugReport(
  id: string,
  patch: { status: BugReportStatus; adminNote: string },
  auth: { accessToken?: string | null; adminKey?: string | null }
): Promise<{ id: string; status: BugReportStatus; adminNote: string; updatedAt: string }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/admin/beta/reports/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      headers: buildAdminHeaders(auth),
      body: JSON.stringify(patch),
    },
    15000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '제보 상태 업데이트에 실패했습니다.');
  }
  return data as { id: string; status: BugReportStatus; adminNote: string; updatedAt: string };
}

export async function fetchAdminFeedback(auth: {
  accessToken?: string | null;
  adminKey?: string | null;
}): Promise<{ feedback: UserFeedbackItem[]; storageMode: 'supabase' | 'local_file' }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/admin/beta/feedback`,
    { headers: buildAdminHeaders(auth) },
    15000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '피드백 목록 조회에 실패했습니다.');
  }
  return data as { feedback: UserFeedbackItem[]; storageMode: 'supabase' | 'local_file' };
}

// --- Authenticated Profile APIs (Server-Verified JWT) ---

export async function precheckServerSignup(payload: {
  email?: string;
  username?: string;
}): Promise<{
  ok: boolean;
  emailRegistered: boolean;
  usernameAvailable: boolean | null;
  code?: string;
  reason?: string;
}> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/auth/precheck-signup`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    8000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '가입 가능 여부 확인에 실패했습니다.');
  }
  return data as {
    ok: boolean;
    emailRegistered: boolean;
    usernameAvailable: boolean | null;
    code?: string;
    reason?: string;
  };
}

export async function checkServerUsernameAvailability(
  username: string,
  accessToken?: string | null
): Promise<{ available: boolean; code?: string; reason?: string; normalized?: string }> {
  const headers: Record<string, string> = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  const res = await fetchWithTimeout(
    `${API_BASE}/api/auth/check-username?username=${encodeURIComponent(username)}`,
    { headers },
    8000
  );
  const data = await res.json().catch(() => null);
  if (res.status === 400 && data && typeof data === 'object' && data.available === false) {
    return data as { available: boolean; code?: string; reason?: string; normalized?: string };
  }
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '닉네임 중복 확인에 실패했습니다.');
  }
  return data as { available: boolean; code?: string; reason?: string; normalized?: string };
}

export interface RawProfileRow {
  id: string;
  username: string;
  avatar_url: string | null;
  bio: string | null;
  level: number;
  total_xp: number;
  total_plays: number;
  total_clears: number;
  best_score: number;
  average_accuracy: number;
  max_combo_ever: number;
  settings?: Record<string, unknown> | null;
  is_admin?: boolean;
  warning_count?: number;
  is_banned?: boolean;
  banned_until?: string | null;
  ban_reason?: string;
  created_at: string;
}

export async function fetchServerProfileMe(accessToken: string): Promise<{
  profile: RawProfileRow;
  skins: string[];
  achievements: string[];
}> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/profile/me`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    12000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '프로필 정보를 불러오지 못했습니다.');
  }
  return data as { profile: RawProfileRow; skins: string[]; achievements: string[] };
}

export async function patchServerProfileMe(
  accessToken: string,
  patch: {
    username?: string;
    bio?: string;
    avatarUrl?: string | null;
    settings?: Record<string, unknown>;
  }
): Promise<{ profile: RawProfileRow }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/profile/me`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(patch),
    },
    15000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '프로필 저장에 실패했습니다.');
  }
  return data as { profile: RawProfileRow };
}

export async function uploadServerProfileAvatar(
  accessToken: string,
  payload: { dataBase64: string; mimeType: string }
): Promise<{ avatarUrl: string; profile: RawProfileRow }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/profile/avatar`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(payload),
    },
    25000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '프로필 이미지 업로드에 실패했습니다.');
  }
  return data as { avatarUrl: string; profile: RawProfileRow };
}

export interface ServerChartUpdatePayload {
  title?: string;
  description?: string;
  difficulty?: 'easy' | 'normal' | 'hard' | 'expert';
  levelRating?: number;
  keyCount?: 4 | 6 | 7 | 8;
  bpm?: number;
  startTimeSec?: number;
  endTimeSec?: number;
  visibility?: 'public' | 'unlisted' | 'private';
  thumbnailUrl?: string | null;
  youtubeUrl?: string | null;
  youtubeId?: string | null;
  tags?: string[];
  notes?: Array<{
    id?: string;
    lane: number;
    timeMs: number;
    durationMs: number;
    type: 'tap' | 'hold';
    accent?: boolean;
  }>;
  versionSummary?: string;
}

export async function updateServerChart(
  chartId: string,
  payload: ServerChartUpdatePayload,
  accessToken: string
): Promise<{ updated: boolean; chartId: string; version: number; noteCount: number; byAdmin: boolean }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/charts/${encodeURIComponent(chartId)}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(payload),
    },
    30000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(
      res.status,
      data,
      '맵 수정 중 오류가 발생했습니다. 제작자 본인 또는 관리자 권한을 확인해 주세요.'
    );
  }
  return data as {
    updated: boolean;
    chartId: string;
    version: number;
    noteCount: number;
    byAdmin: boolean;
  };
}

export async function deleteServerChart(
  chartId: string,
  accessToken: string
): Promise<{ deleted: boolean; chartId: string; byAdmin: boolean }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/charts/${encodeURIComponent(chartId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    15000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(
      res.status,
      data,
      '이 맵을 삭제할 권한이 없습니다. 제작자 본인 또는 관리자만 삭제할 수 있습니다.'
    );
  }
  return data as { deleted: boolean; chartId: string; byAdmin: boolean };
}

// --- Moderation APIs (Comment Report, Warnings, Bans, Admin Actions) ---

export async function submitCommentReportApi(
  commentId: string,
  payload: { reason: CommentReportReason; details: string },
  accessToken: string
): Promise<{ id: string }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/comments/${encodeURIComponent(commentId)}/report`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(payload),
    },
    15000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '댓글 신고 접수에 실패했습니다.');
  }
  return data as { id: string };
}

export async function fetchOwnModerationNotice(accessToken: string): Promise<OwnModerationNotice> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/profile/warnings`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    10000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '계정 알림 조회 실패');
  }
  return data as OwnModerationNotice;
}

export async function acknowledgeOwnWarningApi(warningId: string, accessToken: string): Promise<void> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/profile/warnings/${encodeURIComponent(warningId)}/ack`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    10000
  );
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw buildFriendlyApiError(res.status, data, '경고 확인 처리 실패');
  }
}

export async function fetchAdminModerationOverview(auth: {
  accessToken?: string | null;
  adminKey?: string | null;
}): Promise<AdminModerationOverview> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/admin/moderation/overview`,
    { headers: buildAdminHeaders(auth) },
    15000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '신고/제재 목록 조회에 실패했습니다.');
  }
  return data as AdminModerationOverview;
}

export async function resolveAdminMapReport(
  reportId: string,
  body: {
    action: 'delete_chart' | 'warn_creator' | 'delete_and_warn' | 'ban_creator' | 'delete_and_ban' | 'dismiss';
    reason?: string;
    banDays?: number | null;
  },
  auth: { accessToken?: string | null; adminKey?: string | null }
): Promise<{ ok: boolean; status: string; adminAction: string; chartDeleted: boolean }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/admin/moderation/map-reports/${encodeURIComponent(reportId)}/action`,
    {
      method: 'POST',
      headers: buildAdminHeaders(auth),
      body: JSON.stringify(body),
    },
    15000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '맵 신고 조치에 실패했습니다.');
  }
  return data as { ok: boolean; status: string; adminAction: string; chartDeleted: boolean };
}

export async function resolveAdminCommentReport(
  reportId: string,
  body: {
    action: 'delete_comment' | 'warn_author' | 'delete_and_warn' | 'delete_and_ban' | 'dismiss';
    reason?: string;
    banDays?: number | null;
  },
  auth: { accessToken?: string | null; adminKey?: string | null }
): Promise<{ ok: boolean; status: string; adminAction: string }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/admin/moderation/comment-reports/${encodeURIComponent(reportId)}/action`,
    {
      method: 'POST',
      headers: buildAdminHeaders(auth),
      body: JSON.stringify(body),
    },
    15000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '댓글 신고 조치에 실패했습니다.');
  }
  return data as { ok: boolean; status: string; adminAction: string };
}

export async function adminDeleteCommentApi(
  commentId: string,
  auth: { accessToken?: string | null; adminKey?: string | null }
): Promise<void> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/admin/comments/${encodeURIComponent(commentId)}`,
    {
      method: 'DELETE',
      headers: buildAdminHeaders(auth),
    },
    15000
  );
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw buildFriendlyApiError(res.status, data, '댓글 강제 삭제에 실패했습니다.');
  }
}

export async function adminWarnUserApi(
  userId: string,
  body: { reason: string; targetType?: 'chart' | 'comment' | 'account'; targetId?: string },
  auth: { accessToken?: string | null; adminKey?: string | null }
): Promise<{ warningCount: number; username: string }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/admin/users/${encodeURIComponent(userId)}/warn`,
    {
      method: 'POST',
      headers: buildAdminHeaders(auth),
      body: JSON.stringify(body),
    },
    15000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '경고 부여에 실패했습니다.');
  }
  return data as { warningCount: number; username: string };
}

export async function uploadChartMediaApi(
  file: Blob,
  opts: {
    fileName: string;
    mimeType?: string;
    hasVideo?: boolean;
    accessToken: string;
  }
): Promise<{
  mediaUrl: string;
  publicUrl: string;
  hasVideo: boolean;
  isImage: boolean;
  mimeType: string;
  sizeBytes: number;
  ext: string;
}> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.accessToken}`,
    'Content-Type': opts.mimeType || file.type || 'application/octet-stream',
    'X-File-Name': encodeURIComponent(opts.fileName || 'media.mp3'),
  };
  if (typeof opts.hasVideo === 'boolean') {
    headers['X-Has-Video'] = opts.hasVideo ? '1' : '0';
  }

  const res = await fetchWithTimeout(
    `${API_BASE}/api/charts/media`,
    {
      method: 'POST',
      headers,
      body: file,
    },
    120000
  );

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(
      res.status,
      data,
      '오디오/영상 파일 클라우드 업로드에 실패했습니다.'
    );
  }
  return data as {
    mediaUrl: string;
    publicUrl: string;
    hasVideo: boolean;
    isImage: boolean;
    mimeType: string;
    sizeBytes: number;
    ext: string;
  };
}

export async function adminSetUserBanApi(
  userId: string,
  body: { banned: boolean; reason?: string; banDays?: number | null },
  auth: { accessToken?: string | null; adminKey?: string | null }
): Promise<{ userId: string; username: string; isBanned: boolean; bannedUntil: string | null }> {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/admin/users/${encodeURIComponent(userId)}/ban`,
    {
      method: 'POST',
      headers: buildAdminHeaders(auth),
      body: JSON.stringify(body),
    },
    15000
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw buildFriendlyApiError(res.status, data, '계정 정지 상태 변경에 실패했습니다.');
  }
  return data as { userId: string; username: string; isBanned: boolean; bannedUntil: string | null };
}
