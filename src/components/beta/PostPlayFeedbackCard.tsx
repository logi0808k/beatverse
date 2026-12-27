import { useState } from 'react';
import { AlertCircle, CheckCircle2, MessageSquareHeart, Send, Star } from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import { hasSubmittedFeedback, markFeedbackSubmitted } from '../../lib/localStore';
import { submitUserFeedback } from '../../services/apiClient';
import { APP_BETA_VERSION } from '../../types/beta';
import type { PlayResult } from '../../types/game';
import { Button } from '../ui/Button';

const FEEDBACK_TAGS = [
  '싱크 정확함',
  '판정이 어색함',
  '노트 패턴 재밌음',
  '렉/끊김 발생',
  'UI 보기 편함',
  '난이도 조절 필요',
];

const RATING_LABELS: Record<number, string> = {
  1: '매우 아쉬워요',
  2: '조금 불편했어요',
  3: '보통이에요',
  4: '재미있었어요',
  5: '최고예요!',
};

export function PostPlayFeedbackCard({ result }: { result: PlayResult }) {
  const { pushToast } = useToast();
  const [rating, setRating] = useState<number>(0);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(() => hasSubmittedFeedback(result.id));
  const [error, setError] = useState<string | null>(null);

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev.slice(0, 4), tag]
    );
  };

  const handleSubmit = async () => {
    setError(null);
    if (submitted) return;
    if (rating < 1 || rating > 5) {
      setError('별점(1~5점)을 먼저 선택해 주세요.');
      return;
    }

    setSubmitting(true);
    try {
      await submitUserFeedback({
        playSessionId: result.id,
        chartId: result.chartId,
        chartTitle: result.chartTitle,
        difficulty: result.difficulty,
        keyCount: result.keyCount,
        rating,
        tags: selectedTags,
        comment: comment.trim(),
        appVersion: APP_BETA_VERSION,
      });
      markFeedbackSubmitted(result.id);
      setSubmitted(true);
      pushToast('success', '소중한 피드백 감사합니다!', '베타 개선에 반영하겠습니다.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '피드백 제출 중 오류가 발생했습니다.';
      if (msg.includes('이미 제출')) {
        markFeedbackSubmitted(result.id);
        setSubmitted(true);
      }
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="mt-5 flex items-center justify-center gap-2 rounded-2xl border border-[#2DE0A0]/35 bg-[#2DE0A0]/10 p-4 text-xs font-semibold text-[#2DE0A0]">
        <CheckCircle2 className="h-4 w-4" />
        이번 플레이 피드백이 제출되었습니다. 참여해 주셔서 감사합니다!
      </div>
    );
  }

  const activeStars = hoverRating || rating;

  return (
    <div className="mt-5 space-y-3.5 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-bold text-[var(--bv-text)]">
          <MessageSquareHeart className="h-4 w-4 text-[#00D9FF]" />
          오픈 베타 플레이 만족도 평가
        </div>
        <span className="text-[11px] text-[var(--bv-text-subtle)]">
          {activeStars > 0 ? RATING_LABELS[activeStars] : '별점을 눌러 평가해 주세요'}
        </span>
      </div>

      {/* Star Rating */}
      <div className="flex items-center gap-1.5" role="radiogroup" aria-label="플레이 만족도">
        {[1, 2, 3, 4, 5].map((star) => {
          const filled = star <= activeStars;
          return (
            <button
              key={star}
              type="button"
              aria-label={`${star}점`}
              onMouseEnter={() => setHoverRating(star)}
              onMouseLeave={() => setHoverRating(0)}
              onClick={() => setRating(star)}
              className="rounded-lg p-1 transition hover:scale-110"
            >
              <Star
                className={`h-6 w-6 transition ${
                  filled ? 'fill-[#FFE066] text-[#FFE066]' : 'text-white/25'
                }`}
              />
            </button>
          );
        })}
      </div>

      {/* Quick tags */}
      <div className="flex flex-wrap gap-1.5">
        {FEEDBACK_TAGS.map((tag) => {
          const active = selectedTags.includes(tag);
          return (
            <button
              key={tag}
              type="button"
              onClick={() => toggleTag(tag)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                active
                  ? 'border-[#00D9FF]/60 bg-[#00D9FF]/15 text-[#00D9FF]'
                  : 'border-[var(--bv-border)] bg-black/20 text-[var(--bv-text-muted)] hover:border-white/20'
              }`}
            >
              {tag}
            </button>
          );
        })}
      </div>

      {/* Optional comment */}
      <textarea
        rows={2}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        maxLength={1000}
        placeholder="불편했던 점이나 개선 아이디어를 자유롭게 적어 주세요 (선택)"
        className="w-full rounded-xl border border-[var(--bv-border)] bg-black/25 px-3 py-2 text-xs text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
      />

      {error && (
        <div className="flex items-center gap-1.5 text-[#FF88A8]">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] text-[var(--bv-text-subtle)]">
          플레이 1회당 1번만 제출 가능 · 민감 정보 미수집
        </span>
        <Button
          size="sm"
          loading={submitting}
          disabled={rating === 0}
          icon={<Send className="h-3.5 w-3.5" />}
          onClick={handleSubmit}
        >
          피드백 보내기
        </Button>
      </div>
    </div>
  );
}
