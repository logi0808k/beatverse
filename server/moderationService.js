import { verifySupabaseUserFromRequest } from './profileService.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const COMMENT_REPORT_REASONS = ['profanity', 'spam_link', 'harassment', 'other'];
export const MAP_MOD_ACTIONS = [
  'delete_chart',
  'warn_creator',
  'delete_and_warn',
  'ban_creator',
  'delete_and_ban',
  'dismiss',
];
export const COMMENT_MOD_ACTIONS = [
  'delete_comment',
  'warn_author',
  'delete_and_warn',
  'delete_and_ban',
  'dismiss',
];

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
    const rawMsg = parsed?.message || text || res.statusText;
    if (/does not exist|relation .* does not exist|column .* does not exist/i.test(String(rawMsg))) {
      const err = new Error(
        '신고/경고/밴 DB 테이블이 아직 생성되지 않았습니다. Supabase SQL Editor에서 006_moderation_system.sql을 실행해 주세요.'
      );
      err.status = 503;
      err.code = 'MODERATION_SCHEMA_MISSING';
      throw err;
    }
    const err = new Error(`모더레이션 처리 오류 (HTTP ${res.status}): ${String(rawMsg).slice(0, 180)}`);
    err.status = res.status >= 400 && res.status < 500 ? res.status : 502;
    throw err;
  }

  return parsed;
}

function assertUuid(id, label = 'ID') {
  const clean = String(id || '').trim();
  if (!UUID_RE.test(clean)) {
    const err = new Error(`올바른 ${label} 형식이 아닙니다.`);
    err.status = 400;
    err.code = 'INVALID_ID';
    throw err;
  }
  return clean;
}

export function isBanActive(profile) {
  if (!profile?.is_banned) return false;
  if (!profile.banned_until) return true; // permanent ban
  return new Date(profile.banned_until).getTime() > Date.now();
}

export async function issueUserWarning(
  { userId, reason, targetType = 'account', targetId = '', adminAuth },
  fetchImpl = fetch
) {
  const targetUid = assertUuid(userId, '사용자 ID');
  const cleanReason = String(reason || '').trim().slice(0, 500);
  if (cleanReason.length < 2) {
    const err = new Error('경고 사유를 2자 이상 입력해 주세요.');
    err.status = 400;
    throw err;
  }

  const profRows = await serviceRest(
    `profiles?id=eq.${encodeURIComponent(targetUid)}&select=id,username,warning_count,is_admin&limit=1`,
    {},
    fetchImpl
  );
  const prof = Array.isArray(profRows) ? profRows[0] : null;
  if (!prof) {
    const err = new Error('대상 사용자를 찾을 수 없습니다.');
    err.status = 404;
    throw err;
  }

  const nextWarnings = (Number(prof.warning_count) || 0) + 1;
  const inserted = await serviceRest(
    'user_warnings',
    {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        user_id: targetUid,
        issued_by: adminAuth?.adminUserId && UUID_RE.test(adminAuth.adminUserId) ? adminAuth.adminUserId : null,
        issued_by_name: String(adminAuth?.adminLabel || 'Admin'),
        target_type: ['chart', 'comment', 'account'].includes(targetType) ? targetType : 'account',
        target_id: String(targetId || '').slice(0, 120),
        reason: cleanReason,
      }),
    },
    fetchImpl
  );

  await serviceRest(
    `profiles?id=eq.${encodeURIComponent(targetUid)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        warning_count: nextWarnings,
        updated_at: new Date().toISOString(),
      }),
    },
    fetchImpl
  );

  return {
    warning: Array.isArray(inserted) ? inserted[0] : inserted,
    warningCount: nextWarnings,
    username: prof.username,
  };
}

export async function setUserBanStatus(
  { userId, banned, reason = '', banDays = null },
  fetchImpl = fetch
) {
  const targetUid = assertUuid(userId, '사용자 ID');
  const profRows = await serviceRest(
    `profiles?id=eq.${encodeURIComponent(targetUid)}&select=id,username,is_admin&limit=1`,
    {},
    fetchImpl
  );
  const prof = Array.isArray(profRows) ? profRows[0] : null;
  if (!prof) {
    const err = new Error('대상 사용자를 찾을 수 없습니다.');
    err.status = 404;
    throw err;
  }

  if (banned && prof.is_admin === true) {
    const err = new Error('관리자 계정은 정지(밴)할 수 없습니다.');
    err.status = 400;
    err.code = 'CANNOT_BAN_ADMIN';
    throw err;
  }

  const cleanReason = String(reason || '').trim().slice(0, 400);
  let bannedUntil = null;
  if (banned && banDays !== null && banDays !== undefined && Number(banDays) > 0) {
    const days = Math.min(3650, Math.max(1, Number(banDays)));
    bannedUntil = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  }

  const patch = banned
    ? {
        is_banned: true,
        banned_until: bannedUntil,
        ban_reason: cleanReason || '운영 정책 위반으로 계정이 정지되었습니다.',
        updated_at: new Date().toISOString(),
      }
    : {
        is_banned: false,
        banned_until: null,
        ban_reason: '',
        updated_at: new Date().toISOString(),
      };

  const updated = await serviceRest(
    `profiles?id=eq.${encodeURIComponent(targetUid)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(patch),
    },
    fetchImpl
  );

  const row = Array.isArray(updated) ? updated[0] : updated;
  return {
    userId: targetUid,
    username: prof.username,
    isBanned: Boolean(row?.is_banned ?? banned),
    bannedUntil: row?.banned_until ?? bannedUntil,
    banReason: String(row?.ban_reason ?? patch.ban_reason),
  };
}

/**
 * Logged-in user reports an abusive or spam-link comment.
 * Server captures the real comment text & author from DB so reporters cannot spoof snapshots.
 */
export async function submitCommentReport(req, commentId, body, fetchImpl = fetch) {
  const cleanCommentId = assertUuid(commentId, '댓글 ID');
  const authUser = await verifySupabaseUserFromRequest(req, fetchImpl);

  const reason = String(body?.reason || '').trim();
  if (!COMMENT_REPORT_REASONS.includes(reason)) {
    const err = new Error('올바른 댓글 신고 사유를 선택해 주세요.');
    err.status = 400;
    throw err;
  }
  const details = String(body?.details || '').trim().slice(0, 500);

  const commentRows = await serviceRest(
    `comments?id=eq.${encodeURIComponent(cleanCommentId)}&select=id,chart_id,user_id,content&limit=1`,
    {},
    fetchImpl
  );
  const comment = Array.isArray(commentRows) ? commentRows[0] : null;
  if (!comment) {
    const err = new Error('이미 삭제되었거나 존재하지 않는 댓글입니다.');
    err.status = 404;
    throw err;
  }

  // Prevent duplicate open report by same user on same comment
  const dup = await serviceRest(
    `comment_reports?comment_id=eq.${encodeURIComponent(cleanCommentId)}&reporter_id=eq.${encodeURIComponent(authUser.userId)}&status=in.(open,reviewing)&select=id&limit=1`,
    {},
    fetchImpl
  );
  if (Array.isArray(dup) && dup.length > 0) {
    const err = new Error('이미 이 댓글을 신고하셨습니다. 관리자가 검토 중입니다.');
    err.status = 409;
    err.code = 'DUPLICATE_REPORT';
    throw err;
  }

  const inserted = await serviceRest(
    'comment_reports',
    {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        comment_id: comment.id,
        chart_id: comment.chart_id,
        comment_author_id: comment.user_id,
        comment_snapshot: String(comment.content || '').slice(0, 500),
        reporter_id: authUser.userId,
        reason,
        details,
        status: 'open',
      }),
    },
    fetchImpl
  );

  return Array.isArray(inserted) ? inserted[0] : inserted;
}

/**
 * Admin fetches full moderation dashboard overview:
 * map reports, comment reports, sanctioned users (warned/banned), and recent warnings.
 */
export async function getAdminModerationOverview(fetchImpl = fetch) {
  const [mapReportsRaw, commentReportsRaw, profilesRaw, warningsRaw] = await Promise.all([
    serviceRest(
      'reports?select=id,chart_id,reporter_id,reason,details,status,admin_action,created_at,updated_at,charts(id,title,creator_id,difficulty,key_count)&order=created_at.desc&limit=100',
      {},
      fetchImpl
    ).catch(() => []),
    serviceRest(
      'comment_reports?select=id,comment_id,chart_id,comment_author_id,comment_snapshot,reporter_id,reason,details,status,admin_action,created_at,updated_at,charts(id,title)&order=created_at.desc&limit=100',
      {},
      fetchImpl
    ).catch(() => []),
    serviceRest(
      'profiles?select=id,username,level,is_admin,warning_count,is_banned,banned_until,ban_reason,created_at&order=created_at.desc&limit=200',
      {},
      fetchImpl
    ).catch(() => []),
    serviceRest(
      'user_warnings?select=id,user_id,issued_by_name,target_type,target_id,reason,acknowledged,created_at&order=created_at.desc&limit=80',
      {},
      fetchImpl
    ).catch(() => []),
  ]);

  const profileMap = new Map();
  for (const p of Array.isArray(profilesRaw) ? profilesRaw : []) {
    profileMap.set(String(p.id), p);
  }

  const mapReports = (Array.isArray(mapReportsRaw) ? mapReportsRaw : []).map((r) => {
    const ch = Array.isArray(r.charts) ? r.charts[0] : r.charts;
    const creatorId = ch?.creator_id ? String(ch.creator_id) : null;
    const creatorProf = creatorId ? profileMap.get(creatorId) : null;
    const reporterProf = profileMap.get(String(r.reporter_id));
    return {
      id: String(r.id),
      chartId: String(r.chart_id),
      chartTitle: ch?.title ? String(ch.title) : '(삭제된 맵)',
      chartExists: Boolean(ch?.id),
      chartDifficulty: ch?.difficulty || null,
      chartKeyCount: ch?.key_count || null,
      creatorId,
      creatorName: creatorProf?.username || '알 수 없음',
      creatorWarningCount: Number(creatorProf?.warning_count || 0),
      creatorIsBanned: isBanActive(creatorProf),
      reporterId: String(r.reporter_id),
      reporterName: reporterProf?.username || '사용자',
      reason: String(r.reason),
      details: String(r.details || ''),
      status: String(r.status || 'open'),
      adminAction: String(r.admin_action || ''),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at || r.created_at),
    };
  });

  const commentReports = (Array.isArray(commentReportsRaw) ? commentReportsRaw : []).map((r) => {
    const ch = Array.isArray(r.charts) ? r.charts[0] : r.charts;
    const authorId = r.comment_author_id ? String(r.comment_author_id) : null;
    const authorProf = authorId ? profileMap.get(authorId) : null;
    const reporterProf = profileMap.get(String(r.reporter_id));
    return {
      id: String(r.id),
      commentId: r.comment_id ? String(r.comment_id) : null,
      commentDeleted: !r.comment_id,
      chartId: String(r.chart_id),
      chartTitle: ch?.title ? String(ch.title) : '(삭제된 맵)',
      authorId,
      authorName: authorProf?.username || '알 수 없음',
      authorWarningCount: Number(authorProf?.warning_count || 0),
      authorIsBanned: isBanActive(authorProf),
      commentSnapshot: String(r.comment_snapshot || ''),
      reporterId: String(r.reporter_id),
      reporterName: reporterProf?.username || '사용자',
      reason: String(r.reason),
      details: String(r.details || ''),
      status: String(r.status || 'open'),
      adminAction: String(r.admin_action || ''),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at || r.created_at),
    };
  });

  const users = (Array.isArray(profilesRaw) ? profilesRaw : []).map((p) => ({
    id: String(p.id),
    username: String(p.username),
    level: Number(p.level || 1),
    isAdmin: Boolean(p.is_admin),
    warningCount: Number(p.warning_count || 0),
    isBanned: isBanActive(p),
    bannedUntil: p.banned_until || null,
    banReason: String(p.ban_reason || ''),
    createdAt: String(p.created_at),
  }));

  const warnings = (Array.isArray(warningsRaw) ? warningsRaw : []).map((w) => ({
    id: String(w.id),
    userId: String(w.user_id),
    username: profileMap.get(String(w.user_id))?.username || '사용자',
    issuedByName: String(w.issued_by_name || 'Admin'),
    targetType: String(w.target_type),
    targetId: String(w.target_id || ''),
    reason: String(w.reason),
    acknowledged: Boolean(w.acknowledged),
    createdAt: String(w.created_at),
  }));

  return { mapReports, commentReports, users, warnings };
}

/**
 * Admin resolves a map report: delete chart, warn creator, both, ban creator, or dismiss.
 */
export async function resolveMapReportAction(reportId, body, adminAuth, fetchImpl = fetch) {
  const cleanId = assertUuid(reportId, '신고 ID');
  const action = String(body?.action || '').trim();
  if (!MAP_MOD_ACTIONS.includes(action)) {
    const err = new Error('올바른 관리자 조치 유형이 아닙니다.');
    err.status = 400;
    throw err;
  }

  const rows = await serviceRest(
    `reports?id=eq.${encodeURIComponent(cleanId)}&select=id,chart_id,reason,details,charts(id,title,creator_id)&limit=1`,
    {},
    fetchImpl
  );
  const rep = Array.isArray(rows) ? rows[0] : null;
  if (!rep) {
    const err = new Error('해당 맵 신고를 찾을 수 없습니다.');
    err.status = 404;
    throw err;
  }

  const ch = Array.isArray(rep.charts) ? rep.charts[0] : rep.charts;
  const creatorId = ch?.creator_id ? String(ch.creator_id) : null;
  const customReason = String(body?.reason || '').trim();
  const effectiveReason =
    customReason || `맵 신고 조치 (${ch?.title || '커뮤니티 맵'} · 사유: ${rep.reason})`;

  const actionsTaken = [];

  if (
    (action === 'warn_creator' || action === 'delete_and_warn' || action === 'ban_creator' || action === 'delete_and_ban') &&
    creatorId
  ) {
    await issueUserWarning(
      {
        userId: creatorId,
        reason: effectiveReason,
        targetType: 'chart',
        targetId: String(rep.chart_id),
        adminAuth,
      },
      fetchImpl
    );
    actionsTaken.push('제작자 경고');
  }

  if ((action === 'ban_creator' || action === 'delete_and_ban') && creatorId) {
    await setUserBanStatus(
      {
        userId: creatorId,
        banned: true,
        reason: effectiveReason,
        banDays: body?.banDays ?? null,
      },
      fetchImpl
    );
    actionsTaken.push(body?.banDays ? `${body.banDays}일 정지` : '영구 정지');
  }

  if (action === 'delete_chart' || action === 'delete_and_warn' || action === 'delete_and_ban') {
    if (ch?.id) {
      await serviceRest(
        `charts?id=eq.${encodeURIComponent(String(ch.id))}`,
        { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
        fetchImpl
      );
    }
    actionsTaken.push('맵 삭제');
    // Note: deleting chart cascades reports referencing chart_id; nothing left to patch!
    return {
      ok: true,
      reportId: cleanId,
      status: 'resolved',
      adminAction: actionsTaken.join(' + '),
      chartDeleted: true,
    };
  }

  const nextStatus = action === 'dismiss' ? 'dismissed' : 'resolved';
  const actionLabel = action === 'dismiss' ? '신고 기각' : actionsTaken.join(' + ') || '처리 완료';

  await serviceRest(
    `reports?id=eq.${encodeURIComponent(cleanId)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        status: nextStatus,
        admin_action: actionLabel,
        updated_at: new Date().toISOString(),
      }),
    },
    fetchImpl
  );

  return {
    ok: true,
    reportId: cleanId,
    status: nextStatus,
    adminAction: actionLabel,
    chartDeleted: false,
  };
}

/**
 * Admin resolves a comment report: force-delete comment, warn author, ban author, or dismiss.
 */
export async function resolveCommentReportAction(reportId, body, adminAuth, fetchImpl = fetch) {
  const cleanId = assertUuid(reportId, '댓글 신고 ID');
  const action = String(body?.action || '').trim();
  if (!COMMENT_MOD_ACTIONS.includes(action)) {
    const err = new Error('올바른 댓글 조치 유형이 아닙니다.');
    err.status = 400;
    throw err;
  }

  const rows = await serviceRest(
    `comment_reports?id=eq.${encodeURIComponent(cleanId)}&select=*&limit=1`,
    {},
    fetchImpl
  );
  const rep = Array.isArray(rows) ? rows[0] : null;
  if (!rep) {
    const err = new Error('해당 댓글 신고를 찾을 수 없습니다.');
    err.status = 404;
    throw err;
  }

  const authorId = rep.comment_author_id ? String(rep.comment_author_id) : null;
  const customReason = String(body?.reason || '').trim();
  const effectiveReason =
    customReason || `댓글 운영 정책 위반 (${rep.reason}: "${String(rep.comment_snapshot || '').slice(0, 60)}")`;

  const actionsTaken = [];

  if (
    (action === 'delete_comment' || action === 'delete_and_warn' || action === 'delete_and_ban') &&
    rep.comment_id
  ) {
    await serviceRest(
      `comments?id=eq.${encodeURIComponent(String(rep.comment_id))}`,
      { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
      fetchImpl
    );
    actionsTaken.push('댓글 강제 삭제');
  }

  if ((action === 'warn_author' || action === 'delete_and_warn' || action === 'delete_and_ban') && authorId) {
    await issueUserWarning(
      {
        userId: authorId,
        reason: effectiveReason,
        targetType: 'comment',
        targetId: String(rep.comment_id || rep.id),
        adminAuth,
      },
      fetchImpl
    );
    actionsTaken.push('작성자 경고');
  }

  if (action === 'delete_and_ban' && authorId) {
    await setUserBanStatus(
      {
        userId: authorId,
        banned: true,
        reason: effectiveReason,
        banDays: body?.banDays ?? null,
      },
      fetchImpl
    );
    actionsTaken.push(body?.banDays ? `${body.banDays}일 정지` : '영구 정지');
  }

  const nextStatus = action === 'dismiss' ? 'dismissed' : 'resolved';
  const actionLabel = action === 'dismiss' ? '신고 기각' : actionsTaken.join(' + ') || '처리 완료';

  await serviceRest(
    `comment_reports?id=eq.${encodeURIComponent(cleanId)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        status: nextStatus,
        admin_action: actionLabel,
        updated_at: new Date().toISOString(),
      }),
    },
    fetchImpl
  );

  return {
    ok: true,
    reportId: cleanId,
    status: nextStatus,
    adminAction: actionLabel,
  };
}

/**
 * Admin force-deletes a comment directly from a song page.
 */
export async function adminForceDeleteComment(commentId, fetchImpl = fetch) {
  const cleanId = assertUuid(commentId, '댓글 ID');
  await serviceRest(
    `comments?id=eq.${encodeURIComponent(cleanId)}`,
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
    fetchImpl
  );
  return { deleted: true, commentId: cleanId };
}

/**
 * Logged-in user fetches their own active warnings & ban status.
 */
export async function getOwnModerationNotice(req, fetchImpl = fetch) {
  const authUser = await verifySupabaseUserFromRequest(req, fetchImpl);
  const [profRows, warnRows] = await Promise.all([
    serviceRest(
      `profiles?id=eq.${encodeURIComponent(authUser.userId)}&select=warning_count,is_banned,banned_until,ban_reason&limit=1`,
      {},
      fetchImpl
    ).catch(() => []),
    serviceRest(
      `user_warnings?user_id=eq.${encodeURIComponent(authUser.userId)}&order=created_at.desc&limit=20`,
      {},
      fetchImpl
    ).catch(() => []),
  ]);

  const prof = Array.isArray(profRows) ? profRows[0] : null;
  const warnings = (Array.isArray(warnRows) ? warnRows : []).map((w) => ({
    id: String(w.id),
    targetType: String(w.target_type),
    reason: String(w.reason),
    issuedByName: String(w.issued_by_name || 'Admin'),
    acknowledged: Boolean(w.acknowledged),
    createdAt: String(w.created_at),
  }));

  return {
    warningCount: Number(prof?.warning_count || 0),
    isBanned: isBanActive(prof),
    bannedUntil: prof?.banned_until || null,
    banReason: String(prof?.ban_reason || ''),
    warnings,
  };
}

export async function acknowledgeOwnWarning(req, warningId, fetchImpl = fetch) {
  const cleanId = assertUuid(warningId, '경고 ID');
  const authUser = await verifySupabaseUserFromRequest(req, fetchImpl);
  await serviceRest(
    `user_warnings?id=eq.${encodeURIComponent(cleanId)}&user_id=eq.${encodeURIComponent(authUser.userId)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ acknowledged: true }),
    },
    fetchImpl
  );
  return { ok: true, id: cleanId };
}
