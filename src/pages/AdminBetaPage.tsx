import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Bug,
  CheckCircle2,
  Database,
  KeyRound,
  MessageSquareHeart,
  RefreshCw,
  Save,
  Shield,
  Star,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import {
  checkAdminStatus,
  fetchAdminBugReports,
  fetchAdminFeedback,
  updateAdminBugReport,
} from '../services/apiClient';
import { formatRelativeDate } from '../lib/utils';
import {
  BUG_CATEGORY_LABELS,
  BUG_STATUS_META,
  type BugReportCategory,
  type BugReportItem,
  type BugReportStatus,
  type UserFeedbackItem,
} from '../types/beta';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';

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

  const [tab, setTab] = useState<'bugs' | 'feedback'>('bugs');
  const [statusFilter, setStatusFilter] = useState<BugReportStatus | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<BugReportCategory | 'all'>('all');

  const [reports, setReports] = useState<BugReportItem[]>([]);
  const [feedbackList, setFeedbackList] = useState<UserFeedbackItem[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [draftEdits, setDraftEdits] = useState<
    Record<string, { status: BugReportStatus; adminNote: string }>
  >({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const accessToken = session?.access_token ?? null;

  const loadAdminData = useCallback(
    async (auth: { accessToken?: string | null; adminKey?: string | null }) => {
      setLoadingData(true);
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
      const authPayload = {
        accessToken,
        adminKey: keyOverride !== undefined ? keyOverride : activeAdminKey,
      };
      const status = await checkAdminStatus(authPayload);
      setStorageMode(status.storageMode ?? 'local_file');
      setAdminKeyConfigured(Boolean(status.adminKeyConfigured));

      if (status.authorized) {
        setAuthorized(true);
        setAuthMethod(status.method || '');
        setAdminLabel(status.adminLabel || 'Admin');
        await loadAdminData(authPayload);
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
      const updated = await updateAdminBugReport(id, edit, {
        accessToken,
        adminKey: activeAdminKey,
      });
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

  const filteredReports = useMemo(() => {
    return reports.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      return true;
    });
  }, [categoryFilter, reports, statusFilter]);

  const stats = useMemo(() => {
    const received = reports.filter((r) => r.status === 'received').length;
    const investigating = reports.filter((r) => r.status === 'investigating').length;
    const resolved = reports.filter((r) => r.status === 'resolved').length;
    const avgRating =
      feedbackList.length > 0
        ? feedbackList.reduce((s, f) => s + f.rating, 0) / feedbackList.length
        : 0;
    return { received, investigating, resolved, avgRating };
  }, [feedbackList, reports]);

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
                베타 운영자 콘솔 (관리자 전용)
              </h1>
              <p className="mt-1 text-xs text-[var(--bv-text-muted)]">
                버그 제보 및 사용자 피드백은 서버 측 관리자 검증을 통과한 운영자만 열람할 수 있습니다.
              </p>
            </div>
          </div>

          {authError && (
            <div className="flex items-start gap-2 rounded-xl border border-[#FF4F7D]/40 bg-[#FF4F7D]/10 p-3 text-xs text-[#FF88A8]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          {/* Method 1: Supabase Admin Account */}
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

          {/* Method 2: Server BETA_ADMIN_KEY */}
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
            <p className="text-[var(--bv-text-muted)]">
              서버 환경변수 <code>BETA_ADMIN_KEY</code>(8자 이상)를 설정한 경우 운영자 키를 입력해
              인증할 수 있습니다. 입력된 키는 브라우저 저장소에 보관되지 않습니다.
            </p>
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
              베타 운영자 콘솔
            </h1>
            <Badge className="bg-[#2DE0A0]/15 text-[#2DE0A0]">
              서버 인증됨 ({adminLabel} · {authMethod})
            </Badge>
            <Badge className="bg-white/8 text-[var(--bv-text-muted)]">
              <Database className="h-3 w-3" />
              저장소: {storageMode === 'supabase' ? 'Supabase DB' : '서버 로컬 파일'}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-[var(--bv-text-muted)]">
            오픈 베타 기간 접수된 버그 제보 상태를 관리하고 플레이어 피드백을 확인합니다.
          </p>
        </div>

        <Button
          size="sm"
          variant="secondary"
          loading={loadingData}
          icon={<RefreshCw className="h-3.5 w-3.5" />}
          onClick={() => loadAdminData({ accessToken, adminKey: activeAdminKey })}
        >
          새로고침
        </Button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Card className="p-4">
          <div className="text-xs text-[var(--bv-text-subtle)]">전체 제보</div>
          <div className="mt-1 font-display text-2xl font-black text-[var(--bv-text)]">
            {reports.length}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#FFBE3B]">접수</div>
          <div className="mt-1 font-display text-2xl font-black text-[#FFBE3B]">
            {stats.received}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#00D9FF]">확인 중</div>
          <div className="mt-1 font-display text-2xl font-black text-[#00D9FF]">
            {stats.investigating}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#2DE0A0]">수정 완료</div>
          <div className="mt-1 font-display text-2xl font-black text-[#2DE0A0]">
            {stats.resolved}
          </div>
        </Card>
        <Card className="col-span-2 p-4 lg:col-span-1">
          <div className="text-xs text-[var(--bv-text-subtle)]">평균 만족도 ({feedbackList.length})</div>
          <div className="mt-1 flex items-center gap-1 font-display text-2xl font-black text-[#FFE066]">
            <Star className="h-5 w-5 fill-current" />
            {stats.avgRating.toFixed(1)}
          </div>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTab('bugs')}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-bold transition ${
            tab === 'bugs'
              ? 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)] text-[var(--bv-text)]'
              : 'border-[var(--bv-border)] bg-[var(--bv-panel)] text-[var(--bv-text-muted)]'
          }`}
        >
          <Bug className="h-4 w-4" /> 버그 제보 ({reports.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('feedback')}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-bold transition ${
            tab === 'feedback'
              ? 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)] text-[var(--bv-text)]'
              : 'border-[var(--bv-border)] bg-[var(--bv-panel)] text-[var(--bv-text-muted)]'
          }`}
        >
          <MessageSquareHeart className="h-4 w-4" /> 플레이 피드백 ({feedbackList.length})
        </button>
      </div>

      {/* Bug Reports Tab */}
      {tab === 'bugs' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 text-xs">
            <select
              aria-label="상태 필터"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as BugReportStatus | 'all')}
              className="rounded-xl border border-[var(--bv-border)] bg-[var(--bv-panel)] px-3 py-2 text-[var(--bv-text)]"
            >
              <option value="all">모든 상태</option>
              <option value="received">접수</option>
              <option value="investigating">확인 중</option>
              <option value="resolved">수정 완료</option>
            </select>
            <select
              aria-label="유형 필터"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as BugReportCategory | 'all')}
              className="rounded-xl border border-[var(--bv-border)] bg-[var(--bv-panel)] px-3 py-2 text-[var(--bv-text)]"
            >
              <option value="all">모든 유형</option>
              {(Object.entries(BUG_CATEGORY_LABELS) as [BugReportCategory, string][]).map(
                ([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                )
              )}
            </select>
          </div>

          {filteredReports.length === 0 ? (
            <Card className="p-10 text-center text-sm text-[var(--bv-text-muted)]">
              조건에 해당하는 버그 제보가 없습니다.
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredReports.map((rep) => {
                const edit = draftEdits[rep.id] ?? {
                  status: rep.status,
                  adminNote: rep.adminNote || '',
                };
                const stMeta = BUG_STATUS_META[rep.status];
                return (
                  <Card key={rep.id} className="space-y-3 p-5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge style={{ color: stMeta.color, backgroundColor: stMeta.bg }}>
                            {stMeta.label}
                          </Badge>
                          <Badge className="bg-white/8 text-[var(--bv-text-muted)]">
                            {BUG_CATEGORY_LABELS[rep.category]}
                          </Badge>
                          <span className="font-mono text-[10px] text-[var(--bv-text-subtle)]">
                            {rep.id}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-[var(--bv-text)]">{rep.title}</h3>
                      </div>
                      <span className="text-[11px] text-[var(--bv-text-subtle)]">
                        {formatRelativeDate(rep.createdAt)}
                      </span>
                    </div>

                    <p className="whitespace-pre-wrap rounded-xl bg-black/25 p-3 text-sm leading-relaxed text-[var(--bv-text-muted)]">
                      {rep.description}
                    </p>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--bv-text-subtle)]">
                      <span>페이지: {rep.pageRoute}</span>
                      <span>환경: {rep.browserInfo}</span>
                      <span>화면: {rep.viewport}</span>
                      <span>버전: {rep.appVersion}</span>
                    </div>

                    <div className="flex flex-col gap-2 border-t border-[var(--bv-border)] pt-3 sm:flex-row sm:items-center">
                      <select
                        aria-label="제보 상태 변경"
                        value={edit.status}
                        onChange={(e) =>
                          setDraftEdits((prev) => ({
                            ...prev,
                            [rep.id]: { ...edit, status: e.target.value as BugReportStatus },
                          }))
                        }
                        className="rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-xs font-semibold text-[var(--bv-text)]"
                      >
                        <option value="received">접수</option>
                        <option value="investigating">확인 중</option>
                        <option value="resolved">수정 완료</option>
                      </select>
                      <input
                        value={edit.adminNote}
                        onChange={(e) =>
                          setDraftEdits((prev) => ({
                            ...prev,
                            [rep.id]: { ...edit, adminNote: e.target.value },
                          }))
                        }
                        placeholder="운영자 메모 (원인, 수정 커밋 등)"
                        className="flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-xs text-[var(--bv-text)]"
                      />
                      <Button
                        size="sm"
                        loading={savingId === rep.id}
                        icon={<Save className="h-3.5 w-3.5" />}
                        onClick={() => handleSaveReport(rep.id)}
                      >
                        저장
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* User Feedback Tab */}
      {tab === 'feedback' && (
        <div className="space-y-3">
          {feedbackList.length === 0 ? (
            <Card className="p-10 text-center text-sm text-[var(--bv-text-muted)]">
              아직 제출된 플레이 피드백이 없습니다.
            </Card>
          ) : (
            feedbackList.map((fb) => (
              <Card key={fb.id} className="space-y-2 p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#FFE066]/15 px-2 py-0.5 font-display font-bold text-[#FFE066]">
                      <Star className="h-3.5 w-3.5 fill-current" /> {fb.rating}.0
                    </span>
                    <strong className="text-sm text-[var(--bv-text)]">
                      {fb.chartTitle || fb.chartId}
                    </strong>
                    <span className="text-[var(--bv-text-subtle)]">
                      {fb.difficulty.toUpperCase()} · {fb.keyCount}K
                    </span>
                  </div>
                  <span className="text-[11px] text-[var(--bv-text-subtle)]">
                    {formatRelativeDate(fb.createdAt)}
                  </span>
                </div>

                {fb.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {fb.tags.map((t, i) => (
                      <span
                        key={i}
                        className="rounded-md bg-[#00D9FF]/12 px-2 py-0.5 text-[10px] font-semibold text-[#00D9FF]"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                )}

                {fb.comment && (
                  <p className="rounded-xl bg-black/25 p-3 text-sm text-[var(--bv-text-muted)]">
                    {fb.comment}
                  </p>
                )}

                <div className="flex items-center gap-1.5 text-[10px] text-[#2DE0A0]">
                  <CheckCircle2 className="h-3 w-3" /> 세션 중복 검증 완료 ({fb.playSessionId})
                </div>
              </Card>
            ))
          )}
        </div>
      )}
    </div>
  );
}
