import { useMemo, useState, type FormEvent } from 'react';
import { AlertCircle, Bug, CheckCircle2, Send, ShieldCheck } from 'lucide-react';
import { useSettings } from '../../contexts/SettingsContext';
import { useToast } from '../../contexts/ToastContext';
import { submitBugReport } from '../../services/apiClient';
import {
  APP_BETA_VERSION,
  BUG_CATEGORY_LABELS,
  type BugReportCategory,
} from '../../types/beta';
import type { AppRoute } from '../../types/game';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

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

  const [category, setCategory] = useState<BugReportCategory>('gameplay_sync');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  const safeDiagnostics = useMemo(() => {
    const rawHash =
      typeof window !== 'undefined' ? window.location.hash.split('?')[0] || `#/${currentRoute}` : `#/${currentRoute}`;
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
      setError('재현 방법이나 오류 상황을 10자 이상 자세히 적어 주세요.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitBugReport({
        category,
        title: title.trim(),
        description: description.trim(),
        pageRoute: includeDiagnostics ? safeDiagnostics.pageRoute : '/',
        browserInfo: includeDiagnostics ? safeDiagnostics.browserInfo : '비공개 선택',
        viewport: includeDiagnostics ? safeDiagnostics.viewport : '비공개 선택',
        theme: safeDiagnostics.theme,
        appVersion: safeDiagnostics.appVersion,
      });
      setSubmittedId(res.id);
      setTitle('');
      setDescription('');
      pushToast('success', '버그 제보가 접수되었습니다', `접수 번호: ${res.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '버그 제보 전송에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    setError(null);
    setSubmittedId(null);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="버그 제보"
      subtitle="발견하신 오류를 알려주시면 오픈 베타 품질 개선에 바로 반영됩니다."
      maxWidth="max-w-lg"
    >
      {submittedId ? (
        <div className="space-y-4 py-2 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#2DE0A0]/15 text-[#2DE0A0]">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-[var(--bv-text)]">제보가 정상 접수되었습니다!</h3>
            <p className="text-xs text-[var(--bv-text-muted)]">
              접수 번호 <code className="font-display text-[#00D9FF]">{submittedId}</code> · 운영팀이
              확인 후 순차적으로 수정하겠습니다.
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
        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <label className="block space-y-1.5">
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

          <label className="block space-y-1.5">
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

          <label className="block space-y-1.5">
            <span className="font-semibold text-[var(--bv-text-muted)]">상세 설명</span>
            <textarea
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="어떤 곡/화면에서 어떤 동작을 했을 때 문제가 발생했는지 적어 주세요. (최소 10자)"
              maxLength={2000}
              required
              className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3.5 py-2.5 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
            />
            <div className="text-right text-[10px] text-[var(--bv-text-subtle)]">
              {description.length} / 2000
            </div>
          </label>

          {/* Privacy-safe diagnostics preview */}
          <div className="space-y-2 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-3.5">
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-[var(--bv-text)]">
                <Bug className="h-3.5 w-3.5 text-[#00D9FF]" />
                기본 환경 정보 함께 보내기 (해결 속도 향상)
              </span>
              <input
                type="checkbox"
                checked={includeDiagnostics}
                onChange={(e) => setIncludeDiagnostics(e.target.checked)}
                className="accent-[#9B6CFF]"
              />
            </label>
            {includeDiagnostics && (
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-black/25 p-2.5 text-[11px] text-[var(--bv-text-muted)]">
                <div>페이지: {safeDiagnostics.pageRoute}</div>
                <div>화면: {safeDiagnostics.viewport}</div>
                <div className="col-span-2">환경: {safeDiagnostics.browserInfo} · {safeDiagnostics.appVersion}</div>
              </div>
            )}
            <div className="flex items-start gap-1.5 text-[10px] text-[#2DE0A0]">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                이메일·비밀번호·세션 토큰·API 키 등 민감 정보는 수집하지 않으며, 실수로 본문에
                입력되어도 서버에서 자동 마스킹 처리됩니다.
              </span>
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-[#FF4F7D]/40 bg-[#FF4F7D]/10 p-3 text-[#FF88A8]">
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
