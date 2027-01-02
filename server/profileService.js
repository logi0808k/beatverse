import crypto from 'node:crypto';

const ALLOWED_AVATAR_MIMES = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
]);

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export function normalizeSupabaseProjectUrl(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
  if (!cleaned) return '';

  // Recover project ref if user accidentally pasted a Supabase Dashboard URL
  const dashMatch = cleaned.match(/supabase\.com\/dashboard\/project\/([a-z0-9-]+)/i);
  if (dashMatch?.[1]) {
    return `https://${dashMatch[1]}.supabase.co`;
  }

  try {
    const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    const parsed = new URL(withProto);
    // Always return pure origin (strips accidental /rest/v1, /auth/v1, trailing slashes, queries)
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return cleaned
      .replace(/\/+(?:rest|auth|storage|functions)\/v1.*$/i, '')
      .replace(/\/+$/, '');
  }
}

export function resolveSupabaseServerUrl(
  primaryRaw = process.env.SUPABASE_URL,
  fallbackRaw = process.env.VITE_SUPABASE_URL
) {
  const primary = normalizeSupabaseProjectUrl(primaryRaw);
  const fallback = normalizeSupabaseProjectUrl(fallbackRaw);
  if (primary && /\.supabase\.(?:co|in)$/i.test(primary)) return primary;
  if (fallback && /\.supabase\.(?:co|in)$/i.test(fallback)) return fallback;
  return primary || fallback;
}

function cleanEnvSecret(raw) {
  return String(raw || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

function getSupabaseServerConfig() {
  const url = resolveSupabaseServerUrl();
  const serviceKey = cleanEnvSecret(process.env.SUPABASE_SERVICE_ROLE_KEY);
  return {
    url,
    serviceKey,
    configured: Boolean(url && serviceKey),
  };
}

export function isProfileServerConfigured() {
  return getSupabaseServerConfig().configured;
}

function escapeIlikeExact(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_')
    .replace(/\*/g, '');
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Strict character allowlist for usernames (blocks ALL SQL/PostgREST/XSS metacharacters: ' " ` ; , ( ) * = < > \ % etc.)
export const VALID_USERNAME_RE =
  /^[a-zA-Z0-9가-힣ㄱ-ㅎㅏ-ㅣ_-]+(?: [a-zA-Z0-9가-힣ㄱ-ㅎㅏ-ㅣ_-]+)*$/;

export function validateUsernameFormat(rawUsername) {
  const clean = String(rawUsername || '').trim();
  if (clean.length < 2 || clean.length > 24) {
    return {
      valid: false,
      normalized: '',
      code: 'INVALID_USERNAME',
      reason: '닉네임은 2자 이상 24자 이하로 입력해 주세요.',
    };
  }
  if (/[\r\n\t\0]/.test(clean) || !VALID_USERNAME_RE.test(clean)) {
    return {
      valid: false,
      normalized: '',
      code: 'INVALID_USERNAME',
      reason: '닉네임은 한글, 영문, 숫자, 밑줄(_), 하이픈(-), 공백만 사용할 수 있습니다.',
    };
  }
  return { valid: true, normalized: clean };
}

export async function checkEmailRegistered(rawEmail, fetchImpl = fetch) {
  const cleanEmail = String(rawEmail || '').trim().toLowerCase();
  if (!EMAIL_RE.test(cleanEmail) || cleanEmail.length > 254) {
    return {
      valid: false,
      registered: false,
      code: 'INVALID_EMAIL',
      reason: '올바른 이메일 주소를 입력해 주세요.',
    };
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg.configured) {
    const err = new Error('서버 Supabase 환경변수가 설정되지 않았습니다.');
    err.status = 503;
    err.code = 'SUPABASE_SERVER_UNCONFIGURED';
    throw err;
  }

  // Path 1: Fast indexed RPC check_email_registered (Migration 008+)
  try {
    const rpcRes = await fetchImpl(`${cfg.url}/rest/v1/rpc/check_email_registered`, {
      method: 'POST',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ target_email: cleanEmail }),
    });
    if (rpcRes.ok) {
      const exists = await rpcRes.json().catch(() => false);
      return {
        valid: true,
        registered: Boolean(exists),
      };
    }
  } catch {
    // Fall through to GoTrue Admin API fallback
  }

  // Path 2: Zero-migration fallback via Supabase GoTrue Admin API
  const adminRes = await fetchImpl(`${cfg.url}/auth/v1/admin/users?page=1&per_page=1000`, {
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
    },
  });

  if (adminRes.ok) {
    const payload = await adminRes.json().catch(() => null);
    const users = Array.isArray(payload?.users)
      ? payload.users
      : Array.isArray(payload)
        ? payload
        : [];
    const found = users.some(
      (u) => String(u?.email || '').trim().toLowerCase() === cleanEmail
    );
    return {
      valid: true,
      registered: found,
    };
  }

  return {
    valid: true,
    registered: false,
  };
}

export async function precheckSignupCredentials({ email, username } = {}, fetchImpl = fetch) {
  if (email !== undefined && String(email).trim() !== '') {
    const emailCheck = await checkEmailRegistered(email, fetchImpl);
    if (!emailCheck.valid) {
      return {
        ok: false,
        emailRegistered: false,
        usernameAvailable: null,
        code: emailCheck.code || 'INVALID_EMAIL',
        reason: emailCheck.reason || '올바른 이메일 주소를 입력해 주세요.',
      };
    }
    if (emailCheck.registered) {
      return {
        ok: false,
        emailRegistered: true,
        usernameAvailable: null,
        code: 'EMAIL_ALREADY_EXISTS',
        reason: '이미 가입된 계정입니다. 회원가입할 수 없으니 로그인해 주세요.',
      };
    }
  }

  if (username !== undefined && String(username).trim() !== '') {
    const nameCheck = await checkUsernameAvailability(username, {}, fetchImpl);
    if (!nameCheck.available) {
      return {
        ok: false,
        emailRegistered: false,
        usernameAvailable: false,
        code: nameCheck.code || 'USERNAME_TAKEN',
        reason: nameCheck.reason || '이미 사용 중인 닉네임입니다. 다른 닉네임을 입력해 주세요.',
      };
    }
  }

  return {
    ok: true,
    emailRegistered: false,
    usernameAvailable: true,
  };
}

export async function checkUsernameAvailability(
  rawUsername,
  { excludeUserId = null } = {},
  fetchImpl = fetch
) {
  const fmt = validateUsernameFormat(rawUsername);
  if (!fmt.valid) {
    return {
      available: false,
      code: fmt.code,
      reason: fmt.reason,
    };
  }
  const clean = fmt.normalized;

  const escaped = escapeIlikeExact(clean);
  let rows;
  try {
    rows = await serviceRest(
      `profiles?username=ilike.${encodeURIComponent(escaped)}&select=id,username&limit=20`,
      {},
      fetchImpl
    );
  } catch (err) {
    // If service_role lacks table GRANT (403 permission denied), try public anon read on profiles
    const anonKey = cleanEnvSecret(process.env.VITE_SUPABASE_ANON_KEY);
    const cfg = getSupabaseServerConfig();
    if ((err?.status === 403 || err?.status === 401) && anonKey && cfg.url) {
      const anonRes = await fetchImpl(
        `${cfg.url}/rest/v1/profiles?username=ilike.${encodeURIComponent(escaped)}&select=id,username&limit=20`,
        {
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${anonKey}`,
          },
        }
      );
      if (anonRes.ok) {
        rows = await anonRes.json().catch(() => []);
      } else {
        throw err;
      }
    } else {
      throw err;
    }
  }

  const takenByOther = Array.isArray(rows)
    ? rows.some((row) => {
        const sameName =
          String(row?.username || '')
            .trim()
            .toLowerCase() === clean.toLowerCase();
        const sameUser = Boolean(excludeUserId && String(row?.id) === String(excludeUserId));
        return sameName && !sameUser;
      })
    : false;

  if (takenByOther) {
    return {
      available: false,
      code: 'USERNAME_TAKEN',
      reason: '이미 사용 중인 닉네임입니다. 다른 닉네임을 입력해 주세요.',
    };
  }

  return {
    available: true,
    normalized: clean,
  };
}

export function validateProfilePatch(input) {
  const patch = {};

  if (input.username !== undefined) {
    const fmt = validateUsernameFormat(input.username);
    if (!fmt.valid) {
      const err = new Error(fmt.reason);
      err.status = 400;
      err.code = fmt.code;
      throw err;
    }
    patch.username = fmt.normalized;
  }

  if (input.bio !== undefined) {
    const cleanBio = String(input.bio ?? '').trim();
    if (cleanBio.length > 240) {
      const err = new Error('자기소개는 240자 이하로 입력해 주세요.');
      err.status = 400;
      err.code = 'INVALID_BIO';
      throw err;
    }
    patch.bio = cleanBio;
  }

  if (input.avatarUrl !== undefined) {
    if (input.avatarUrl === null || input.avatarUrl === '') {
      patch.avatar_url = null;
    } else {
      const urlStr = String(input.avatarUrl).trim();
      if (!/^https?:\/\/.+/i.test(urlStr) || urlStr.length > 500) {
        const err = new Error('올바른 프로필 이미지 URL 형식이 아닙니다.');
        err.status = 400;
        err.code = 'INVALID_AVATAR_URL';
        throw err;
      }
      patch.avatar_url = urlStr;
    }
  }

  if (input.settings !== undefined) {
    if (!input.settings || typeof input.settings !== 'object' || Array.isArray(input.settings)) {
      const err = new Error('설정 형식이 올바르지 않습니다.');
      err.status = 400;
      err.code = 'INVALID_SETTINGS';
      throw err;
    }
    patch.settings = input.settings;
  }

  if (Object.keys(patch).length === 0) {
    const err = new Error('변경할 프로필 항목이 없습니다.');
    err.status = 400;
    err.code = 'EMPTY_PATCH';
    throw err;
  }

  patch.updated_at = new Date().toISOString();
  return patch;
}

export function validateAvatarPayload({ dataBase64, mimeType }) {
  const cleanMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
  const ext = ALLOWED_AVATAR_MIMES.get(cleanMime);
  if (!ext) {
    const err = new Error('지원되는 이미지 형식(PNG, JPG, WEBP, GIF)만 업로드할 수 있습니다.');
    err.status = 400;
    err.code = 'INVALID_IMAGE_TYPE';
    throw err;
  }

  const rawB64 = String(dataBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!rawB64) {
    const err = new Error('이미지 데이터가 비어 있습니다.');
    err.status = 400;
    err.code = 'EMPTY_IMAGE';
    throw err;
  }

  const buffer = Buffer.from(rawB64, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_AVATAR_BYTES) {
    const err = new Error('프로필 이미지는 2MB 이하만 업로드할 수 있습니다.');
    err.status = 400;
    err.code = 'IMAGE_TOO_LARGE';
    throw err;
  }

  return { buffer, mimeType: cleanMime, ext };
}

function deriveDefaultUsername(authUser) {
  const metaName = String(authUser.userMetadata?.username || '').trim();
  const emailPrefix = String(authUser.email || '').split('@')[0] || '';
  let base = (metaName || emailPrefix || 'Player')
    .replace(/[^a-zA-Z0-9가-힣_-]/g, '')
    .slice(0, 18);
  if (base.length < 2) base = 'Player';
  return base;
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

  const text = await res.text().catch(() => '');
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const pgCode = parsed?.code;
    const rawMsg = parsed?.message || text || res.statusText;
    if (pgCode === '23505' || /duplicate key/i.test(rawMsg)) {
      const err = new Error('이미 사용 중인 닉네임입니다. 다른 닉네임을 입력해 주세요.');
      err.status = 409;
      err.code = 'USERNAME_TAKEN';
      throw err;
    }
    if (pgCode === '23514' || /check constraint/i.test(rawMsg)) {
      const err = new Error('입력 값이 허용 범위를 벗어났습니다. 닉네임은 2~24자로 입력해 주세요.');
      err.status = 400;
      err.code = 'CONSTRAINT_VIOLATION';
      throw err;
    }
    if (pgCode === '42501' || /permission denied/i.test(rawMsg)) {
      const err = new Error(
        `데이터베이스 권한 오류 (HTTP ${res.status}): ${String(rawMsg).slice(0, 180)}`
      );
      err.status = 403;
      err.code = 'DB_PERMISSION_DENIED';
      throw err;
    }
    const err = new Error(`프로필 저장 오류 (HTTP ${res.status}): ${String(rawMsg).slice(0, 180)}`);
    err.status = res.status >= 400 && res.status < 500 ? res.status : 502;
    throw err;
  }

  return parsed;
}

export async function verifySupabaseUserFromRequest(req, fetchImpl = fetch) {
  const cfg = getSupabaseServerConfig();
  if (!cfg.configured) {
    const err = new Error('서버 Supabase 환경변수가 설정되지 않았습니다.');
    err.status = 503;
    err.code = 'SUPABASE_SERVER_UNCONFIGURED';
    throw err;
  }

  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) {
    const err = new Error('로그인이 필요합니다.');
    err.status = 401;
    err.code = 'AUTH_REQUIRED';
    throw err;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    const err = new Error('인증 토큰이 비어 있습니다.');
    err.status = 401;
    err.code = 'AUTH_REQUIRED';
    throw err;
  }

  const res = await fetchImpl(`${cfg.url}/auth/v1/user`, {
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    const err = new Error('로그인 세션이 만료되었거나 유효하지 않습니다. 다시 로그인해 주세요.');
    err.status = 401;
    err.code = 'INVALID_SESSION';
    throw err;
  }

  const user = await res.json();
  if (!user?.id) {
    const err = new Error('사용자 정보를 확인할 수 없습니다.');
    err.status = 401;
    err.code = 'INVALID_SESSION';
    throw err;
  }

  return {
    userId: String(user.id),
    email: String(user.email || ''),
    userMetadata: user.user_metadata && typeof user.user_metadata === 'object' ? user.user_metadata : {},
  };
}

export async function ensureProfileRow(authUser, fetchImpl = fetch) {
  const rows = await serviceRest(
    `profiles?id=eq.${encodeURIComponent(authUser.userId)}&select=*&limit=1`,
    {},
    fetchImpl
  );
  if (Array.isArray(rows) && rows[0]) {
    return rows[0];
  }

  // Auto-bootstrap missing profile row (e.g. account created before SQL trigger was installed)
  const baseName = deriveDefaultUsername(authUser);
  const candidates = [
    baseName,
    `${baseName.slice(0, 16)}_${crypto.createHash('md5').update(authUser.userId).digest('hex').slice(0, 4)}`,
    `Player_${crypto.randomBytes(3).toString('hex')}`,
  ];

  let created = null;
  for (const name of candidates) {
    try {
      const avail = await checkUsernameAvailability(
        name,
        { excludeUserId: authUser.userId },
        fetchImpl
      );
      if (!avail.available) continue;

      const inserted = await serviceRest(
        'profiles',
        {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ id: authUser.userId, username: name }),
        },
        fetchImpl
      );
      created = Array.isArray(inserted) ? inserted[0] : inserted;
      if (created) break;
    } catch (err) {
      if (err?.code === 'USERNAME_TAKEN') continue;
      throw err;
    }
  }

  if (!created) {
    const err = new Error('프로필 초기화에 실패했습니다. 잠시 후 다시 시도해 주세요.');
    err.status = 500;
    throw err;
  }

  // Ensure default skin is granted
  await serviceRest(
    'user_skins?on_conflict=user_id,skin_id',
    {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: authUser.userId, skin_id: 'default' }),
    },
    fetchImpl
  ).catch(() => {});

  return created;
}

export async function getAuthenticatedProfileBundle(req, fetchImpl = fetch) {
  const authUser = await verifySupabaseUserFromRequest(req, fetchImpl);
  const profile = await ensureProfileRow(authUser, fetchImpl);
  const [skins, achievements] = await Promise.all([
    serviceRest(
      `user_skins?user_id=eq.${encodeURIComponent(authUser.userId)}&select=skin_id`,
      {},
      fetchImpl
    ).catch(() => []),
    serviceRest(
      `user_achievements?user_id=eq.${encodeURIComponent(authUser.userId)}&select=achievement_id`,
      {},
      fetchImpl
    ).catch(() => []),
  ]);

  return {
    profile,
    skins: Array.isArray(skins) ? skins.map((s) => s.skin_id) : [],
    achievements: Array.isArray(achievements) ? achievements.map((a) => a.achievement_id) : [],
  };
}

export async function updateAuthenticatedProfile(req, body, fetchImpl = fetch) {
  const authUser = await verifySupabaseUserFromRequest(req, fetchImpl);
  await ensureProfileRow(authUser, fetchImpl);
  const patch = validateProfilePatch(body || {});

  if (patch.username !== undefined) {
    const avail = await checkUsernameAvailability(
      patch.username,
      { excludeUserId: authUser.userId },
      fetchImpl
    );
    if (!avail.available) {
      const err = new Error(avail.reason || '이미 사용 중인 닉네임입니다. 다른 닉네임을 입력해 주세요.');
      err.status = avail.code === 'USERNAME_TAKEN' ? 409 : 400;
      err.code = avail.code || 'USERNAME_TAKEN';
      throw err;
    }
  }

  const updated = await serviceRest(
    `profiles?id=eq.${encodeURIComponent(authUser.userId)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(patch),
    },
    fetchImpl
  );

  const row = Array.isArray(updated) ? updated[0] : updated;
  if (!row) {
    const err = new Error('프로필을 찾을 수 없어 저장하지 못했습니다.');
    err.status = 404;
    throw err;
  }
  return { profile: row };
}

export async function uploadAuthenticatedAvatar(req, body, fetchImpl = fetch) {
  const cfg = getSupabaseServerConfig();
  const authUser = await verifySupabaseUserFromRequest(req, fetchImpl);
  await ensureProfileRow(authUser, fetchImpl);
  const { buffer, mimeType, ext } = validateAvatarPayload(body || {});

  // Ensure public avatars bucket exists (safe no-op if already present)
  await fetchImpl(`${cfg.url}/storage/v1/bucket`, {
    method: 'POST',
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ id: 'avatars', name: 'avatars', public: true }),
  }).catch(() => {});

  const objectPath = `${authUser.userId}/avatar_${Date.now()}.${ext}`;
  const upRes = await fetchImpl(`${cfg.url}/storage/v1/object/avatars/${objectPath}`, {
    method: 'POST',
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': mimeType,
      'x-upsert': 'true',
    },
    body: buffer,
  });

  if (!upRes.ok) {
    const errText = await upRes.text().catch(() => '');
    const err = new Error(`프로필 이미지 업로드 실패 (HTTP ${upRes.status}): ${errText.slice(0, 140)}`);
    err.status = 502;
    throw err;
  }

  const avatarUrl = `${cfg.url}/storage/v1/object/public/avatars/${objectPath}`;
  const updated = await serviceRest(
    `profiles?id=eq.${encodeURIComponent(authUser.userId)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ avatar_url: avatarUrl, updated_at: new Date().toISOString() }),
    },
    fetchImpl
  );

  return {
    avatarUrl,
    profile: Array.isArray(updated) ? updated[0] : updated,
  };
}
