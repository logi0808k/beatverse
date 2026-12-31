import { useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, Bug, CheckCircle2, Search, Send, ShieldCheck } from 'lucide-react';
import { useSettings } from '../../contexts/SettingsContext';
import { useToast } from '../../contexts/ToastContext';
import { appendBugReceipt, loadBugReceipts, type LocalBugReceipt } from '../../lib/localStore';
import { fetchBugReportPublicStatus, submitBugReport } from '../../services/apiClient';
import {
  APP_BETA_VERSION,
  BUG_CATEGORY_LABELS,
  BUG_STATUS_META,
  type BugReportCategory,
  type BugReportStatus,
} from '../../types/beta';
import type { AppRoute } from '../../types/game';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { SlidingHighlight } from '../ui/SlidingHighlight';

function getSafeBrowserSummary(): string {
  if (typeof navigator === 'undefined') return 'Unknown';
  const ua = navigator.userAgent;
  let browser = 'Browser';
  if (/Edg\//.test(ua)) browser = 'Edge';
  else if (/Chrome\//.test(ua)) browser = 'Chrome';
  else if (/Firefox\//.test(ua)) browser = 'Firefox';
  else if (/Safari\//.test(ua)) browser = 'Safari';

  let os = 'Unknown OS';
  if (/Windows/.test(ua)) os = 'Windows';
  else if (/Mac OS X/.test(ua)) os = 'macOS';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/iPhone|iPad/.test(ua)) os = 'iOS';
  else if (/Linux/.test(ua)) os = 'Linux';

  const lang = navigator.language || 'ko';
  return `${browser} / ${os} (${lang})`;
}

export function BugReportModal({
  open,
  currentRoute,
  onClose,
}: {
  open: boolean;
  currentRoute: AppRoute;
  onClose: () => void;
}) {
  const { settings } = useSettings();
  const { pushToast } = useToast();

  const [modeTab, setModeTab] = useState<'submit' | 'status'>('submit');
  const modeTabRef = useRef<HTMLDivElement | null>(null);
  const [category, setCategory] = useState<BugReportCategory>('gameplay_sync');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [stepsToReproduce, setStepsToReproduce] = useState('');
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  // Status Lookup State
  const [receipts, setReceipts] = useState<LocalBugReceipt[]>(() => loadBugReceipts());
  const [lookupId, setLookupId] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<{
    id: string;
    category: BugReportCategory;
    title: string;
    status: BugReportStatus;
    adminNote: string;
    createdAt: string;
    updatedAt: string;
  } | null>(null);

  const safeDiagnostics = useMemo(() => {
    const rawHash =
      typeof window !== 'undefined'
        ? window.location.hash.split('?')[0] || `#/${currentRoute}`
        : `#/${currentRoute}`;
    const cleanRoute = rawHash.replace(/access_token=[^&]*/gi, '').slice(0, 100);
    const viewport =
      typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : 'unknown';
    return {
      pageRoute: cleanRoute,
      browserInfo: getSafeBrowserSummary(),
      viewport,
      theme: settings.theme,
      appVersion: APP_BETA_VERSION,
    };
  }, [currentRoute, settings.theme, open]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (title.trim().length < 3) {
      setError('제목은 3자 이상 입력해 주세요.');
      return;
    }
    if (description.trim().length < 10) {
      setError('오류 상황을 10자 이상 자세히 적어 주세요.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitBugReport({
        category,
        title: title.trim(),
        description: description.trim(),
        stepsToReproduce: stepsToReproduce.trim() || undefined,
        pageRoute: includeDiagnostics ? safeDiagnostics.pageRoute : '/',
        browserInfo: includeDiagnostics ? safeDiagnostics.browserInfo : '비공개 선택',
        viewport: includeDiagnostics ? safeDiagnostics.viewport : '비공개 선택',
        theme: safeDiagnostics.theme,
        appVersion: safeDiagnostics.appVersion,
      });
      setSubmittedId(res.id);
      const nextReceipts = appendBugReceipt({
        id: res.id,
        receiptCode: res.id,
        title: title.trim(),
        createdAt: res.createdAt,
      });
      setReceipts(nextReceipts);
      setTitle('');
      setDescription('');
      setStepsToReproduce('');
      pushToast('success', '버그 제보가 접수되었습니다', `접수 번호: ${res.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '버그 제보 전송에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookup = async (targetId?: string) => {
    const idToCheck = (targetId ?? lookupId).trim();
    if (!idToCheck) return;
    setLookupId(idToCheck);
    setLookupError(null);
    setLookingUp(true);
    try {
      const info = await fetchBugReportPublicStatus(idToCheck);
      setLookupResult(info);
    } catch (err) {
      setLookupResult(null);
      setLookupError(err instanceof Error ? err.message : '제보 상태를 조회할 수 없습니다.');
    } finally {
      setLookingUp(false);
    }
  };

  const handleClose = () => {
    setError(null);
    setLookupError(null);
    setSubmittedId(null);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="버그 제보 및 처리 현황"
      subtitle="발견하신 오류를 제보하거나 내 제보의 처리 상태(접수·확인·수정·완료)를 조회합니다."
      maxWidth="max-w-lg"
    >
      {/* Mode Switcher */}
      <div
        ref={modeTabRef}
        className="relative mb-4 grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--bv-bg-elevated)] p-1 text-xs"
      >
        <SlidingHighlight
          containerRef={modeTabRef}
          activeKey={modeTab}
          className="rounded-lg bg-[var(--bv-surface)] shadow-sm"
        />
        <button
          type="button"
          data-slide-active={modeTab === 'submit' ? 'true' : undefined}
          onClick={() => setModeTab('submit')}
          className={`relative z-10 rounded-lg py-2 font-semibold transition-colors duration-150 ${
            modeTab === 'submit'
              ? 'text-[var(--bv-text)]'
              : 'text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
          }`}
        >
          새 버그 제보
        </button>
        <button
          type="button"
          data-slide-active={modeTab === 'status' ? 'true' : undefined}
          onClick={() => setModeTab('status')}
          className={`relative z-10 rounded-lg py-2 font-semibold transition-colors duration-150 ${
            modeTab === 'status'
              ? 'text-[var(--bv-text)]'
              : 'text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
          }`}
        >
          내 제보 상태 조회 {receipts.length > 0 ? `(${receipts.length})` : ''}
        </button>
      </div>

      {modeTab === 'status' ? (
        <div className="space-y-4 text-xs">
          <div className="flex gap-2">
            <input
              type="text"
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
              placeholder="접수 번호(ID) 입력..."
              className="flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3.5 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
            />
            <Button
              size="md"
              loading={lookingUp}
              icon={<Search className="h-4 w-4" />}
              onClick={() => handleLookup()}
            >
              조회
            </Button>
          </div>

          {receipts.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold text-[var(--bv-text-subtle)]">
                이 기기에서 최근 접수한 제보:
              </span>
              <div className="max-h-32 space-y-1 overflow-y-auto">
                {receipts.map((rc) => (
                  <button
                    key={rc.id}
                    type="button"
                    onClick={() => handleLookup(rc.id)}
                    className="flex w-full items-center justify-between rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-left transition hover:border-[var(--bv-border-strong)]"
                  >
                    <span className="truncate font-semibold text-[var(--bv-text)]">{rc.title}</span>
                    <code className="ml-2 shrink-0 text-[10px] text-[var(--bv-primary)]">
                      {rc.id.slice(0, 12)}
                    </code>
                  </button>
                ))}
              </div>
            </div>
          )}

          {lookupError && (
            <div className="flex items-start gap-2 rounded-xl border border-[var(--bv-danger)]/40 bg-[var(--bv-danger)]/10 p-3 text-[var(--bv-danger)]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{lookupError}</span>
            </div>
          )}

          {lookupResult && (
            <div className="space-y-2.5 rounded-2xl border border-[var(--bv-border-strong)] bg-[var(--bv-bg-elevated)] p-4">
              <div className="flex items-center justify-between gap-2">
                <span
                  className="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                  style={{
                    color: (BUG_STATUS_META[lookupResult.status] ?? BUG_STATUS_META.received).color,
                    backgroundColor: (
                      BUG_STATUS_META[lookupResult.status] ?? BUG_STATUS_META.received
                    ).bg,
                  }}
                >
                  {(BUG_STATUS_META[lookupResult.status] ?? BUG_STATUS_META.received).label}
                </span>
                <span className="text-[11px] text-[var(--bv-text-subtle)]">
                  {BUG_CATEGORY_LABELS[lookupResult.category] ?? lookupResult.category}
                </span>
              </div>
              <div className="text-sm font-bold text-[var(--bv-text)]">{lookupResult.title}</div>
              {lookupResult.adminNote && (
                <div className="rounded-xl bg-black/25 p-2.5 text-xs text-[var(--bv-text-muted)]">
                  <strong className="text-[var(--bv-primary)]">운영팀 답변:</strong>{' '}
                  {lookupResult.adminNote}
                </div>
              )}
            </div>
          )}
        </div>
      ) : submittedId ? (
        <div className="space-y-4 py-2 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--bv-success)]/15 text-[var(--bv-success)]">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-[var(--bv-text)]">제보가 정상 접수되었습니다!</h3>
            <p className="text-xs text-[var(--bv-text-muted)]">
              접수 번호 <code className="font-display text-[var(--bv-primary)]">{submittedId}</code> ·
              [내 제보 상태 조회] 탭에서 처리 현황을 확인하실 수 있습니다.
            </p>
          </div>
          <div className="flex justify-center gap-2 pt-2">
            <Button variant="secondary" onClick={() => setSubmittedId(null)}>
              추가 제보하기
            </Button>
            <Button onClick={handleClose}>닫기</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <label className="block space-y-1">
            <span className="font-semibold text-[var(--bv-text-muted)]">오류 유형</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as BugReportCategory)}
              className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2.5 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
            >
              {(Object.entries(BUG_CATEGORY_LABELS) as [BugReportCategory, string][]).map(
                ([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                )
              )}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-[var(--bv-text-muted)]">제목</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="예: 롱 노트 해제 시 콤보가 가끔 끊깁니다"
              maxLength={120}
              required
              className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3.5 py-2.5 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-[var(--bv-text-muted)]">상세 설명</span>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="어떤 화면에서 어떤 오류가 발생했는지 적어 주세요. (최소 10자)"
              maxLength={2000}
              required
              className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3.5 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-[var(--bv-text-muted)]">재현 단계 (선택)</span>
            <textarea
              rows={2}
              value={stepsToReproduce}
              onChange={(e) => setStepsToReproduce(e.target.value)}
              placeholder="1. 곡 선택 → 2. 일시정지 클릭 → 3. 다시 시작 클릭 시 현상 발생"
              maxLength={1000}
              className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3.5 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
            />
          </label>

          <div className="space-y-2 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-3">
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-[var(--bv-text)]">
                <Bug className="h-3.5 w-3.5 text-[var(--bv-primary)]" />
                기본 환경 정보 함께 보내기
              </span>
              <input
                type="checkbox"
                checked={includeDiagnostics}
                onChange={(e) => setIncludeDiagnostics(e.target.checked)}
                className="accent-[var(--bv-primary)]"
              />
            </label>
            {includeDiagnostics && (
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-black/25 p-2 text-[11px] text-[var(--bv-text-muted)]">
                <div>페이지: {safeDiagnostics.pageRoute}</div>
                <div>화면: {safeDiagnostics.viewport}</div>
                <div className="col-span-2">
                  환경: {safeDiagnostics.browserInfo} · {safeDiagnostics.appVersion}
                </div>
              </div>
            )}
            <div className="flex items-start gap-1.5 text-[10px] text-[var(--bv-success)]">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                이메일·비밀번호·세션 토큰·API 키 등 민감 정보는 자동 수집하지 않으며 서버에서 자동 마스킹됩니다.
              </span>
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-[var(--bv-danger)]/40 bg-[var(--bv-danger)]/10 p-3 text-[var(--bv-danger)]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={handleClose}>
              취소
            </Button>
            <Button type="submit" loading={submitting} icon={<Send className="h-4 w-4" />}>
              제보 제출
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
