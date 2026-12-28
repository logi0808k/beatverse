import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Bug,
  CheckCircle2,
  Database,
  Flag,
  KeyRound,
  MessageSquareHeart,
  MessageSquareWarning,
  RefreshCw,
  Save,
  Search,
  Shield,
  ShieldCheck,
  Star,
  Trash2,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import {
  adminSetUserBanApi,
  adminWarnUserApi,
  checkAdminStatus,
  fetchAdminBugReports,
  fetchAdminFeedback,
  fetchAdminModerationOverview,
  resolveAdminCommentReport,
  resolveAdminMapReport,
  updateAdminBugReport,
} from '../services/apiClient';
import { formatRelativeDate } from '../lib/utils';
import {
  BUG_CATEGORY_LABELS,
  BUG_STATUS_META,
  COMMENT_REPORT_REASON_LABELS,
  MAP_REPORT_REASON_LABELS,
  type AdminCommentReportItem,
  type AdminMapReportItem,
  type BugReportCategory,
  type BugReportItem,
  type BugReportStatus,
  type CommentReportReason,
  type MapReportReason,
  type ModerationUserItem,
  type UserFeedbackItem,
  type UserWarningItem,
} from '../types/beta';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';

const REPORT_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  open: { label: '미처리', cls: 'bg-[#FFBE3B]/15 text-[#FFBE3B]' },
  reviewing: { label: '검토 중', cls: 'bg-[#00D9FF]/15 text-[#00D9FF]' },
  resolved: { label: '조치 완료', cls: 'bg-[#2DE0A0]/15 text-[#2DE0A0]' },
  dismissed: { label: '기각됨', cls: 'bg-white/10 text-[var(--bv-text-subtle)]' },
};

const BAN_DAY_OPTIONS = [
  { label: '1일 정지', value: '1' },
  { label: '7일 정지', value: '7' },
  { label: '30일 정지', value: '30' },
  { label: '영구 정지', value: 'permanent' },
];

export function AdminBetaPage() {
  const { session, user, isConfigured, setAuthModalOpen } = useAuth();
  const { pushToast } = useToast();

  // Operator key kept strictly in React memory (never saved in localStorage)
  const [adminKeyInput, setAdminKeyInput] = useState('');
  const [activeAdminKey, setActiveAdminKey] = useState<string | null>(null);

  const [checking, setChecking] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [authMethod, setAuthMethod] = useState<string>('');
  const [adminLabel, setAdminLabel] = useState<string>('');
  const [storageMode, setStorageMode] = useState<'supabase' | 'local_file'>('local_file');
  const [adminKeyConfigured, setAdminKeyConfigured] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [tab, setTab] = useState<'bugs' | 'map_reports' | 'comment_reports' | 'users' | 'feedback'>('bugs');
  const [statusFilter, setStatusFilter] = useState<BugReportStatus | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<BugReportCategory | 'all'>('all');
  const [userSearch, setUserSearch] = useState('');

  const [reports, setReports] = useState<BugReportItem[]>([]);
  const [feedbackList, setFeedbackList] = useState<UserFeedbackItem[]>([]);
  const [mapReports, setMapReports] = useState<AdminMapReportItem[]>([]);
  const [commentReports, setCommentReports] = useState<AdminCommentReportItem[]>([]);
  const [modUsers, setModUsers] = useState<ModerationUserItem[]>([]);
  const [warnings, setWarnings] = useState<UserWarningItem[]>([]);
  const [moderationWarning, setModerationWarning] = useState<string | null>(null);

  const [loadingData, setLoadingData] = useState(false);
  const [draftEdits, setDraftEdits] = useState<
    Record<string, { status: BugReportStatus; adminNote: string }>
  >({});
  const [actionNotes, setActionNotes] = useState<Record<string, string>>({});
  const [banDurations, setBanDurations] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const accessToken = session?.access_token ?? null;
  const authPayload = useMemo(
    () => ({ accessToken, adminKey: activeAdminKey }),
    [accessToken, activeAdminKey]
  );

  const loadAdminData = useCallback(
    async (auth: { accessToken?: string | null; adminKey?: string | null }) => {
      setLoadingData(true);
      setModerationWarning(null);
      try {
        const [repRes, fbRes] = await Promise.all([
          fetchAdminBugReports(auth),
          fetchAdminFeedback(auth),
        ]);
        setReports(repRes.reports);
        setFeedbackList(fbRes.feedback);
        setStorageMode(repRes.storageMode);
        const initEdits: Record<string, { status: BugReportStatus; adminNote: string }> = {};
        for (const r of repRes.reports) {
          initEdits[r.id] = { status: r.status, adminNote: r.adminNote || '' };
        }
        setDraftEdits(initEdits);

        try {
          const modRes = await fetchAdminModerationOverview(auth);
          setMapReports(modRes.mapReports);
          setCommentReports(modRes.commentReports);
          setModUsers(modRes.users);
          setWarnings(modRes.warnings);
        } catch (modErr) {
          setModerationWarning(
            modErr instanceof Error
              ? modErr.message
              : '신고/경고/밴 목록을 불러오지 못했습니다.'
          );
        }
      } catch (err) {
        pushToast(
          'error',
          '운영자 데이터 로드 실패',
          err instanceof Error ? err.message : undefined
        );
      } finally {
        setLoadingData(false);
      }
    },
    [pushToast]
  );

  const verifyAccess = useCallback(
    async (keyOverride?: string | null) => {
      setChecking(true);
      setAuthError(null);
      const auth = {
        accessToken,
        adminKey: keyOverride !== undefined ? keyOverride : activeAdminKey,
      };
      const status = await checkAdminStatus(auth);
      setStorageMode(status.storageMode ?? 'local_file');
      setAdminKeyConfigured(Boolean(status.adminKeyConfigured));

      if (status.authorized) {
        setAuthorized(true);
        setAuthMethod(status.method || '');
        setAdminLabel(status.adminLabel || 'Admin');
        await loadAdminData(auth);
      } else {
        setAuthorized(false);
        setAuthError(status.error || '관리자 권한이 확인되지 않았습니다.');
      }
      setChecking(false);
    },
    [accessToken, activeAdminKey, loadAdminData]
  );

  useEffect(() => {
    verifyAccess();
  }, [verifyAccess]);

  const handleAdminKeySubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = adminKeyInput.trim();
    if (!trimmed) return;
    setActiveAdminKey(trimmed);
    await verifyAccess(trimmed);
  };

  const handleSaveReport = async (id: string) => {
    const edit = draftEdits[id];
    if (!edit) return;
    setSavingId(id);
    try {
      const updated = await updateAdminBugReport(id, edit, authPayload);
      setReports((prev) =>
        prev.map((r) =>
          r.id === id
            ? { ...r, status: updated.status, adminNote: updated.adminNote, updatedAt: updated.updatedAt }
            : r
        )
      );
      pushToast('success', '제보 상태가 업데이트되었습니다', BUG_STATUS_META[updated.status].label);
    } catch (err) {
      pushToast('error', '상태 변경 실패', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingId(null);
    }
  };

  const parseBanDays = (key: string): number | null => {
    const raw = banDurations[key] ?? '7';
    if (raw === 'permanent') return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 7;
  };

  const handleMapReportAction = async (
    rep: AdminMapReportItem,
    action: 'delete_chart' | 'warn_creator' | 'delete_and_warn' | 'ban_creator' | 'delete_and_ban' | 'dismiss'
  ) => {
    const labelMap = {
      delete_chart: '이 맵을 삭제',
      warn_creator: `"${rep.creatorName}"님에게 경고를 부여`,
      delete_and_warn: `이 맵을 삭제하고 "${rep.creatorName}"님에게 경고를 부여`,
      ban_creator: `"${rep.creatorName}" 계정을 정지(밴)`,
      delete_and_ban: `이 맵을 삭제하고 "${rep.creatorName}" 계정을 정지(밴)`,
      dismiss: '이 신고를 기각',
    };
    if (!window.confirm(`${labelMap[action]}하시겠습니까?`)) return;

    setSavingId(rep.id);
    try {
      const res = await resolveAdminMapReport(
        rep.id,
        {
          action,
          reason: actionNotes[rep.id]?.trim() || undefined,
          banDays: action === 'ban_creator' || action === 'delete_and_ban' ? parseBanDays(rep.id) : undefined,
        },
        authPayload
      );
      pushToast('success', '맵 신고 조치 완료', res.adminAction);
      await loadAdminData(authPayload);
    } catch (err) {
      pushToast('error', '조치 실패', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingId(null);
    }
  };

  const handleCommentReportAction = async (
    rep: AdminCommentReportItem,
    action: 'delete_comment' | 'warn_author' | 'delete_and_warn' | 'delete_and_ban' | 'dismiss'
  ) => {
    const labelMap = {
      delete_comment: '이 댓글을 강제 삭제',
      warn_author: `"${rep.authorName}"님에게 경고를 부여`,
      delete_and_warn: `이 댓글을 강제 삭제하고 "${rep.authorName}"님에게 경고를 부여`,
      delete_and_ban: `이 댓글을 강제 삭제하고 "${rep.authorName}" 계정을 정지(밴)`,
      dismiss: '이 댓글 신고를 기각',
    };
    if (!window.confirm(`${labelMap[action]}하시겠습니까?`)) return;

    setSavingId(rep.id);
    try {
      const res = await resolveAdminCommentReport(
        rep.id,
        {
          action,
          reason: actionNotes[rep.id]?.trim() || undefined,
          banDays: action === 'delete_and_ban' ? parseBanDays(rep.id) : undefined,
        },
        authPayload
      );
      pushToast('success', '댓글 신고 조치 완료', res.adminAction);
      await loadAdminData(authPayload);
    } catch (err) {
      pushToast('error', '조치 실패', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingId(null);
    }
  };

  const handleDirectWarnUser = async (u: ModerationUserItem) => {
    const reason = (
      actionNotes[u.id]?.trim() ||
      window.prompt(`"${u.username}"님에게 부여할 경고 사유를 입력하세요:`, '운영 정책 위반 (욕설/부적절한 게시물)') ||
      ''
    ).trim();
    if (!reason) return;
    setSavingId(u.id);
    try {
      const res = await adminWarnUserApi(u.id, { reason, targetType: 'account' }, authPayload);
      pushToast('success', `${res.username}님에게 경고를 부여했습니다`, `누적 경고 ${res.warningCount}회`);
      await loadAdminData(authPayload);
    } catch (err) {
      pushToast('error', '경고 부여 실패', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingId(null);
    }
  };

  const handleDirectBanToggle = async (u: ModerationUserItem, shouldBan: boolean) => {
    if (shouldBan) {
      const days = parseBanDays(u.id);
      const reason =
        actionNotes[u.id]?.trim() ||
        window.prompt(
          `"${u.username}" 계정의 정지(밴) 사유를 입력하세요 (${days ? `${days}일 정지` : '영구 정지'}):`,
          '욕설 및 스팸 링크 게시로 인한 이용 정지'
        ) ||
        '';
      if (!reason.trim()) return;
      setSavingId(u.id);
      try {
        await adminSetUserBanApi(u.id, { banned: true, reason: reason.trim(), banDays: days }, authPayload);
        pushToast('success', `${u.username} 계정을 정지했습니다`, days ? `${days}일 정지` : '영구 정지');
        await loadAdminData(authPayload);
      } catch (err) {
        pushToast('error', '계정 정지 실패', err instanceof Error ? err.message : undefined);
      } finally {
        setSavingId(null);
      }
    } else {
      if (!window.confirm(`"${u.username}" 계정의 정지를 해제하시겠습니까?`)) return;
      setSavingId(u.id);
      try {
        await adminSetUserBanApi(u.id, { banned: false }, authPayload);
        pushToast('success', `${u.username} 계정의 정지가 해제되었습니다`);
        await loadAdminData(authPayload);
      } catch (err) {
        pushToast('error', '정지 해제 실패', err instanceof Error ? err.message : undefined);
      } finally {
        setSavingId(null);
      }
    }
  };

  const filteredReports = useMemo(() => {
    return reports.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      return true;
    });
  }, [categoryFilter, reports, statusFilter]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    const list = q
      ? modUsers.filter((u) => u.username.toLowerCase().includes(q) || u.id.toLowerCase().includes(q))
      : modUsers;
    return [...list].sort(
      (a, b) =>
        Number(b.isBanned) - Number(a.isBanned) ||
        b.warningCount - a.warningCount ||
        Number(b.isAdmin) - Number(a.isAdmin)
    );
  }, [modUsers, userSearch]);

  const stats = useMemo(() => {
    const openBugs = reports.filter((r) => r.status !== 'resolved').length;
    const openMapReports = mapReports.filter((r) => r.status === 'open' || r.status === 'reviewing').length;
    const openCommentReports = commentReports.filter((r) => r.status === 'open' || r.status === 'reviewing').length;
    const bannedUsers = modUsers.filter((u) => u.isBanned).length;
    const avgRating =
      feedbackList.length > 0
        ? feedbackList.reduce((s, f) => s + f.rating, 0) / feedbackList.length
        : 0;
    return { openBugs, openMapReports, openCommentReports, bannedUsers, avgRating };
  }, [commentReports, feedbackList, mapReports, modUsers, reports]);

  if (checking) {
    return (
      <Card className="p-12 text-center text-sm text-[var(--bv-text-muted)]">
        서버에서 관리자 권한을 검증하는 중...
      </Card>
    );
  }

  if (!authorized) {
    return (
      <div className="mx-auto max-w-lg space-y-5">
        <Card className="space-y-5 p-6 sm:p-8">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#9B6CFF]/15 text-[#C1A3FF]">
              <Shield className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-[var(--bv-text)]">
                관리자 콘솔 (관리자 전용)
              </h1>
              <p className="mt-1 text-xs text-[var(--bv-text-muted)]">
                버그 제보, 맵·댓글 신고 관리, 경고 및 계정 밴 기능은 서버 검증을 통과한 관리자만 접근할 수 있습니다.
              </p>
            </div>
          </div>

          {authError && (
            <div className="flex items-start gap-2 rounded-xl border border-[#FF4F7D]/40 bg-[#FF4F7D]/10 p-3 text-xs text-[#FF88A8]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          <div className="space-y-2 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-4 text-xs">
            <div className="font-bold text-[var(--bv-text)]">방법 1. Supabase 관리자 계정 로그인</div>
            <p className="text-[var(--bv-text-muted)]">
              <code>profiles.is_admin = true</code>로 지정된 Supabase 계정으로 로그인하면 서버가 JWT를
              검증해 자동으로 접근을 허용합니다.
            </p>
            {!user && isConfigured && (
              <Button size="sm" variant="secondary" onClick={() => setAuthModalOpen(true)}>
                Supabase 로그인
              </Button>
            )}
          </div>

          <form
            onSubmit={handleAdminKeySubmit}
            className="space-y-3 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-[var(--bv-text)]">방법 2. 서버 운영자 키 인증</span>
              <Badge
                className={
                  adminKeyConfigured
                    ? 'bg-[#2DE0A0]/15 text-[#2DE0A0]'
                    : 'bg-[#FFBE3B]/15 text-[#FFBE3B]'
                }
              >
                {adminKeyConfigured ? 'BETA_ADMIN_KEY 설정됨' : 'BETA_ADMIN_KEY 미설정'}
              </Badge>
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={adminKeyInput}
                onChange={(e) => setAdminKeyInput(e.target.value)}
                placeholder="서버 BETA_ADMIN_KEY 입력"
                className="flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-panel)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
              />
              <Button type="submit" icon={<KeyRound className="h-4 w-4" />}>
                인증
              </Button>
            </div>
          </form>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="flex items-center gap-2 text-2xl font-extrabold text-[var(--bv-text)]">
              <Shield className="h-6 w-6 text-[#00D9FF]" />
              BEATVERSE 관리자 콘솔
            </h1>
            <Badge className="bg-[#2DE0A0]/15 text-[#2DE0A0]">
              서버 인증됨 ({adminLabel} · {authMethod})
            </Badge>
            <Badge className="bg-white/8 text-[var(--bv-text-muted)]">
              <Database className="h-3 w-3" />
              {storageMode === 'supabase' ? 'Supabase DB' : '로컬 파일'}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-[var(--bv-text-muted)]">
            버그 제보, 맵 신고 삭제/경고, 댓글 신고 강제 삭제 및 계정 경고·정지(밴)를 한 곳에서 관리합니다.
          </p>
        </div>

        <Button
          size="sm"
          variant="secondary"
          loading={loadingData}
          icon={<RefreshCw className="h-3.5 w-3.5" />}
          onClick={() => loadAdminData(authPayload)}
        >
          새로고침
        </Button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Card className="p-4">
          <div className="text-xs text-[var(--bv-text-subtle)]">미처리 버그 제보</div>
          <div className="mt-1 font-display text-2xl font-black text-[#FFBE3B]">{stats.openBugs}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--bv-text-subtle)]">미처리 맵 신고</div>
          <div className="mt-1 font-display text-2xl font-black text-[#FF7A9C]">
            {stats.openMapReports}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--bv-text-subtle)]">미처리 댓글 신고</div>
          <div className="mt-1 font-display text-2xl font-black text-[#C1A3FF]">
            {stats.openCommentReports}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--bv-text-subtle)]">정지(밴) 계정</div>
          <div className="mt-1 font-display text-2xl font-black text-[#FF4F7D]">
            {stats.bannedUsers}
          </div>
        </Card>
        <Card className="col-span-2 p-4 lg:col-span-1">
          <div className="text-xs text-[var(--bv-text-subtle)]">플레이 평균 별점</div>
          <div className="mt-1 font-display text-2xl font-black text-[#00D9FF]">
            {stats.avgRating > 0 ? stats.avgRating.toFixed(1) : '—'}
          </div>
        </Card>
      </div>

      {moderationWarning && (
        <div className="flex items-start gap-2 rounded-xl border border-[#FFBE3B]/45 bg-[#FFBE3B]/10 p-3 text-xs text-[#FFE08A]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{moderationWarning}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-panel)] p-1.5">
        {[
          { id: 'bugs', label: `버그 제보 (${reports.length})`, icon: Bug },
          { id: 'map_reports', label: `맵 신고 (${mapReports.length})`, icon: Flag },
          { id: 'comment_reports', label: `댓글 신고 (${commentReports.length})`, icon: MessageSquareWarning },
          { id: 'users', label: `유저 경고·밴 (${modUsers.length})`, icon: Users },
          { id: 'feedback', label: `피드백 (${feedbackList.length})`, icon: MessageSquareHeart },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                active
                  ? 'bg-[var(--bv-primary)] text-white shadow-sm'
                  : 'text-[var(--bv-text-muted)] hover:bg-white/5 hover:text-[var(--bv-text)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Bug Reports */}
      {tab === 'bugs' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as BugReportStatus | 'all')}
              className="rounded-xl border border-[var(--bv-border)] bg-[var(--bv-panel)] px-3 py-2 text-xs text-[var(--bv-text)]"
            >
              <option value="all">전체 상태</option>
              {(Object.keys(BUG_STATUS_META) as BugReportStatus[]).map((st) => (
                <option key={st} value={st}>
                  {BUG_STATUS_META[st].label}
                </option>
              ))}
            </select>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as BugReportCategory | 'all')}
              className="rounded-xl border border-[var(--bv-border)] bg-[var(--bv-panel)] px-3 py-2 text-xs text-[var(--bv-text)]"
            >
              <option value="all">전체 유형</option>
              {(Object.keys(BUG_CATEGORY_LABELS) as BugReportCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {BUG_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
          </div>

          {filteredReports.length === 0 ? (
            <Card className="p-10 text-center text-sm text-[var(--bv-text-muted)]">
              조건에 해당하는 버그 제보가 없습니다.
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredReports.map((r) => {
                const stMeta = BUG_STATUS_META[r.status] ?? BUG_STATUS_META.received;
                const edit = draftEdits[r.id] ?? { status: r.status, adminNote: r.adminNote || '' };
                return (
                  <Card key={r.id} className="space-y-3 p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                            style={{ color: stMeta.color, backgroundColor: stMeta.bg }}
                          >
                            {stMeta.label}
                          </span>
                          <Badge className="bg-white/8 text-[var(--bv-text-muted)]">
                            {BUG_CATEGORY_LABELS[r.category] ?? r.category}
                          </Badge>
                          <span className="font-mono text-[11px] text-[var(--bv-text-subtle)]">
                            {r.pageRoute} · {r.viewport || '-'} · {r.appVersion}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-[var(--bv-text)]">{r.title}</h3>
                      </div>
                      <span className="text-xs text-[var(--bv-text-subtle)]">
                        {formatRelativeDate(r.createdAt)}
                      </span>
                    </div>

                    <p className="whitespace-pre-wrap rounded-xl bg-black/25 p-3 text-xs leading-relaxed text-[var(--bv-text-muted)]">
                      {r.description}
                    </p>

                    <div className="flex flex-col gap-2 border-t border-[var(--bv-border)] pt-3 sm:flex-row sm:items-center">
                      <select
                        value={edit.status}
                        onChange={(e) =>
                          setDraftEdits((prev) => ({
                            ...prev,
                            [r.id]: { ...edit, status: e.target.value as BugReportStatus },
                          }))
                        }
                        className="rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-xs font-semibold text-[var(--bv-text)]"
                      >
                        {(Object.keys(BUG_STATUS_META) as BugReportStatus[]).map((st) => (
                          <option key={st} value={st}>
                            {BUG_STATUS_META[st].label}
                          </option>
                        ))}
                      </select>
                      <input
                        value={edit.adminNote}
                        onChange={(e) =>
                          setDraftEdits((prev) => ({
                            ...prev,
                            [r.id]: { ...edit, adminNote: e.target.value },
                          }))
                        }
                        placeholder="관리자 메모..."
                        className="flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-xs text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                      />
                      <Button
                        size="sm"
                        loading={savingId === r.id}
                        icon={
                          edit.status === 'resolved' ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            <Save className="h-3.5 w-3.5" />
                          )
                        }
                        onClick={() => handleSaveReport(r.id)}
                      >
                        상태 저장
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Map Reports Moderation */}
      {tab === 'map_reports' && (
        <div className="space-y-3">
          {mapReports.length === 0 ? (
            <Card className="p-10 text-center text-sm text-[var(--bv-text-muted)]">
              접수된 맵 신고가 없습니다.
            </Card>
          ) : (
            mapReports.map((rep) => {
              const st = REPORT_STATUS_BADGE[rep.status] ?? REPORT_STATUS_BADGE.open;
              const reasonLabel =
                MAP_REPORT_REASON_LABELS[rep.reason as MapReportReason] ?? rep.reason;
              const busy = savingId === rep.id;
              return (
                <Card key={rep.id} className="space-y-3 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge className={st.cls}>{st.label}</Badge>
                        <Badge className="bg-[#FF4F7D]/15 text-[#FF7A9C]">{reasonLabel}</Badge>
                        {rep.adminAction && (
                          <Badge className="bg-[#2DE0A0]/15 text-[#2DE0A0]">{rep.adminAction}</Badge>
                        )}
                      </div>
                      <h3 className="text-base font-bold text-[var(--bv-text)]">
                        맵: {rep.chartTitle}
                        {!rep.chartExists && (
                          <span className="ml-2 text-xs font-normal text-[var(--bv-text-subtle)]">
                            (삭제됨)
                          </span>
                        )}
                      </h3>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--bv-text-muted)]">
                        <span>
                          제작자: <strong className="text-[var(--bv-text)]">{rep.creatorName}</strong>
                          {rep.creatorWarningCount > 0 && (
                            <span className="ml-1 text-[#FFBE3B]">(경고 {rep.creatorWarningCount}회)</span>
                          )}
                          {rep.creatorIsBanned && (
                            <span className="ml-1 font-bold text-[#FF4F7D]">[정지됨]</span>
                          )}
                        </span>
                        <span>신고자: {rep.reporterName}</span>
                      </div>
                    </div>
                    <span className="text-xs text-[var(--bv-text-subtle)]">
                      {formatRelativeDate(rep.createdAt)}
                    </span>
                  </div>

                  {rep.details && (
                    <p className="rounded-xl bg-black/25 p-3 text-xs text-[var(--bv-text-muted)]">
                      {rep.details}
                    </p>
                  )}

                  <div className="space-y-2 border-t border-[var(--bv-border)] pt-3">
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        value={actionNotes[rep.id] ?? ''}
                        onChange={(e) =>
                          setActionNotes((prev) => ({ ...prev, [rep.id]: e.target.value }))
                        }
                        placeholder="경고/정지 사유 입력 (비워두면 신고 사유로 자동 기록)"
                        className="flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-xs text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                      />
                      <select
                        value={banDurations[rep.id] ?? '7'}
                        onChange={(e) =>
                          setBanDurations((prev) => ({ ...prev, [rep.id]: e.target.value }))
                        }
                        className="rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-xs text-[var(--bv-text)]"
                      >
                        {BAN_DAY_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {rep.chartExists && (
                        <Button
                          size="sm"
                          variant="danger"
                          loading={busy}
                          icon={<Trash2 className="h-3.5 w-3.5" />}
                          onClick={() => handleMapReportAction(rep, 'delete_chart')}
                        >
                          맵 삭제
                        </Button>
                      )}
                      {rep.creatorId && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={busy}
                          icon={<AlertTriangle className="h-3.5 w-3.5 text-[#FFBE3B]" />}
                          onClick={() => handleMapReportAction(rep, 'warn_creator')}
                        >
                          제작자 경고
                        </Button>
                      )}
                      {rep.chartExists && rep.creatorId && (
                        <Button
                          size="sm"
                          variant="danger"
                          loading={busy}
                          onClick={() => handleMapReportAction(rep, 'delete_and_warn')}
                        >
                          맵 삭제 + 경고
                        </Button>
                      )}
                      {rep.creatorId && (
                        <Button
                          size="sm"
                          variant="danger"
                          loading={busy}
                          icon={<Ban className="h-3.5 w-3.5" />}
                          onClick={() =>
                            handleMapReportAction(rep, rep.chartExists ? 'delete_and_ban' : 'ban_creator')
                          }
                        >
                          {rep.chartExists ? '맵 삭제 + 제작자 밴' : '제작자 밴'}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busy}
                        onClick={() => handleMapReportAction(rep, 'dismiss')}
                      >
                        신고 기각
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: Comment Reports Moderation */}
      {tab === 'comment_reports' && (
        <div className="space-y-3">
          {commentReports.length === 0 ? (
            <Card className="p-10 text-center text-sm text-[var(--bv-text-muted)]">
              접수된 댓글 신고가 없습니다.
            </Card>
          ) : (
            commentReports.map((rep) => {
              const st = REPORT_STATUS_BADGE[rep.status] ?? REPORT_STATUS_BADGE.open;
              const reasonLabel =
                COMMENT_REPORT_REASON_LABELS[rep.reason as CommentReportReason] ?? rep.reason;
              const busy = savingId === rep.id;
              return (
                <Card key={rep.id} className="space-y-3 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge className={st.cls}>{st.label}</Badge>
                        <Badge className="bg-[#FF4F7D]/15 text-[#FF7A9C]">{reasonLabel}</Badge>
                        {rep.commentDeleted && (
                          <Badge className="bg-white/10 text-[var(--bv-text-subtle)]">댓글 삭제됨</Badge>
                        )}
                        {rep.adminAction && (
                          <Badge className="bg-[#2DE0A0]/15 text-[#2DE0A0]">{rep.adminAction}</Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--bv-text-muted)]">
                        <span>
                          작성자: <strong className="text-[var(--bv-text)]">{rep.authorName}</strong>
                          {rep.authorWarningCount > 0 && (
                            <span className="ml-1 text-[#FFBE3B]">(경고 {rep.authorWarningCount}회)</span>
                          )}
                          {rep.authorIsBanned && (
                            <span className="ml-1 font-bold text-[#FF4F7D]">[정지됨]</span>
                          )}
                        </span>
                        <span>맵: {rep.chartTitle}</span>
                        <span>신고자: {rep.reporterName}</span>
                      </div>
                    </div>
                    <span className="text-xs text-[var(--bv-text-subtle)]">
                      {formatRelativeDate(rep.createdAt)}
                    </span>
                  </div>

                  <div className="rounded-xl border border-[#FF4F7D]/25 bg-black/30 p-3">
                    <div className="text-[10px] font-semibold text-[#FF88A8]">신고된 댓글 원문</div>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--bv-text)]">
                      “{rep.commentSnapshot}”
                    </p>
                    {rep.details && (
                      <p className="mt-2 border-t border-white/10 pt-2 text-xs text-[var(--bv-text-muted)]">
                        신고자 메모: {rep.details}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2 border-t border-[var(--bv-border)] pt-3">
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        value={actionNotes[rep.id] ?? ''}
                        onChange={(e) =>
                          setActionNotes((prev) => ({ ...prev, [rep.id]: e.target.value }))
                        }
                        placeholder="경고/밴 사유 입력 (예: 욕설 댓글 게시 / 외부 링크 스팸)"
                        className="flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-xs text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                      />
                      <select
                        value={banDurations[rep.id] ?? '7'}
                        onChange={(e) =>
                          setBanDurations((prev) => ({ ...prev, [rep.id]: e.target.value }))
                        }
                        className="rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-xs text-[var(--bv-text)]"
                      >
                        {BAN_DAY_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {!rep.commentDeleted && (
                        <Button
                          size="sm"
                          variant="danger"
                          loading={busy}
                          icon={<Trash2 className="h-3.5 w-3.5" />}
                          onClick={() => handleCommentReportAction(rep, 'delete_comment')}
                        >
                          댓글 강제 삭제
                        </Button>
                      )}
                      {rep.authorId && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={busy}
                          icon={<AlertTriangle className="h-3.5 w-3.5 text-[#FFBE3B]" />}
                          onClick={() => handleCommentReportAction(rep, 'warn_author')}
                        >
                          작성자 경고
                        </Button>
                      )}
                      {rep.authorId && (
                        <Button
                          size="sm"
                          variant="danger"
                          loading={busy}
                          onClick={() => handleCommentReportAction(rep, 'delete_and_warn')}
                        >
                          댓글 삭제 + 경고
                        </Button>
                      )}
                      {rep.authorId && (
                        <Button
                          size="sm"
                          variant="danger"
                          loading={busy}
                          icon={<Ban className="h-3.5 w-3.5" />}
                          onClick={() => handleCommentReportAction(rep, 'delete_and_ban')}
                        >
                          댓글 삭제 + 계정 밴
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busy}
                        onClick={() => handleCommentReportAction(rep, 'dismiss')}
                      >
                        신고 기각
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* TAB 4: User Warnings & Bans */}
      {tab === 'users' && (
        <div className="space-y-6">
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--bv-text-subtle)]" />
            <input
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="닉네임으로 사용자 검색..."
              className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-panel)] py-2.5 pl-10 pr-4 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
            />
          </div>

          <div className="space-y-2.5">
            {filteredUsers.map((u) => {
              const busy = savingId === u.id;
              return (
                <Card key={u.id} className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-extrabold text-[var(--bv-text)]">{u.username}</span>
                      <span className="font-display text-xs text-[var(--bv-secondary)]">Lv.{u.level}</span>
                      {u.isAdmin && (
                        <Badge className="bg-[#00D9FF]/15 text-[#00D9FF]">
                          <ShieldCheck className="h-3 w-3" /> 관리자
                        </Badge>
                      )}
                      {u.warningCount > 0 && (
                        <Badge className="bg-[#FFBE3B]/15 text-[#FFBE3B]">
                          경고 {u.warningCount}회
                        </Badge>
                      )}
                      {u.isBanned && (
                        <Badge className="bg-[#FF4F7D]/20 text-[#FF7A9C]">
                          <Ban className="h-3 w-3" />
                          {u.bannedUntil
                            ? `정지 (~${new Date(u.bannedUntil).toLocaleDateString('ko-KR')})`
                            : '영구 정지'}
                        </Badge>
                      )}
                    </div>
                    <span className="text-[11px] text-[var(--bv-text-subtle)]">
                      가입 {formatRelativeDate(u.createdAt)}
                    </span>
                  </div>

                  {u.isBanned && u.banReason && (
                    <p className="rounded-lg bg-[#FF1E56]/10 px-3 py-1.5 text-xs text-[#FF9BB4]">
                      정지 사유: {u.banReason}
                    </p>
                  )}

                  {!u.isAdmin && (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={actionNotes[u.id] ?? ''}
                        onChange={(e) =>
                          setActionNotes((prev) => ({ ...prev, [u.id]: e.target.value }))
                        }
                        placeholder="경고/정지 사유 입력..."
                        className="min-w-[180px] flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-1.5 text-xs text-[var(--bv-text)]"
                      />
                      <select
                        value={banDurations[u.id] ?? '7'}
                        onChange={(e) =>
                          setBanDurations((prev) => ({ ...prev, [u.id]: e.target.value }))
                        }
                        className="rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--bv-text)]"
                      >
                        {BAN_DAY_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={busy}
                        icon={<AlertTriangle className="h-3.5 w-3.5 text-[#FFBE3B]" />}
                        onClick={() => handleDirectWarnUser(u)}
                      >
                        경고
                      </Button>
                      {u.isBanned ? (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={busy}
                          onClick={() => handleDirectBanToggle(u, false)}
                        >
                          정지 해제
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="danger"
                          loading={busy}
                          icon={<Ban className="h-3.5 w-3.5" />}
                          onClick={() => handleDirectBanToggle(u, true)}
                        >
                          계정 밴
                        </Button>
                      )}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>

          {warnings.length > 0 && (
            <Card className="space-y-3 p-5">
              <h3 className="text-sm font-bold text-[var(--bv-text)]">최근 경고 발송 내역 ({warnings.length})</h3>
              <div className="space-y-2">
                {warnings.slice(0, 20).map((w) => (
                  <div
                    key={w.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bv-bg-elevated)] px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <strong className="text-[var(--bv-text)]">{w.username}</strong>
                      <span className="mx-1.5 text-[var(--bv-text-subtle)]">·</span>
                      <span className="text-[var(--bv-text-muted)]">{w.reason}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-[var(--bv-text-subtle)]">
                      <span>{w.acknowledged ? '유저 확인됨' : '미확인'}</span>
                      <span>{formatRelativeDate(w.createdAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* TAB 5: User Feedback */}
      {tab === 'feedback' && (
        <div className="space-y-3">
          {feedbackList.length === 0 ? (
            <Card className="p-10 text-center text-sm text-[var(--bv-text-muted)]">
              아직 접수된 플레이 피드백이 없습니다.
            </Card>
          ) : (
            feedbackList.map((fb) => (
              <Card key={fb.id} className="space-y-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-0.5">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Star
                          key={n}
                          className={`h-3.5 w-3.5 ${
                            n <= fb.rating ? 'fill-[#FFE066] text-[#FFE066]' : 'text-white/20'
                          }`}
                        />
                      ))}
                    </div>
                    <span className="text-sm font-bold text-[var(--bv-text)]">
                      {fb.chartTitle || fb.chartId}
                    </span>
                    <span className="font-display text-xs text-[var(--bv-secondary)]">
                      {fb.difficulty.toUpperCase()} · {fb.keyCount}K
                    </span>
                  </div>
                  <span className="text-xs text-[var(--bv-text-subtle)]">
                    {formatRelativeDate(fb.createdAt)}
                  </span>
                </div>
                {fb.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {fb.tags.map((t) => (
                      <span
                        key={t}
                        className="rounded-md bg-white/8 px-2 py-0.5 text-[11px] text-[var(--bv-text-muted)]"
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
                {fb.comment && (
                  <p className="rounded-xl bg-black/25 p-2.5 text-xs text-[var(--bv-text-muted)]">
                    {fb.comment}
                  </p>
                )}
              </Card>
            ))
          )}
        </div>
      )}
    </div>
  );
}
