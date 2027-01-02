import { useEffect, useState } from 'react';
import { CheckCircle2, FileAudio, Film, Globe, Layers, Lock, ShieldAlert, Upload } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { validateAndRepairChart } from '../../lib/chartValidator';
import type { LocalMediaAsset } from '../../lib/localMedia';
import { resolveSongMainTitle } from '../../lib/songTitle';
import { resolveThumbnailUrl } from '../../lib/youtube';
import type { Chart, Visibility } from '../../types/game';
import { Button } from '../ui/Button';
import { DifficultyBadge } from '../ui/Badge';
import { Modal } from '../ui/Modal';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function PublishModal({
  open,
  onClose,
  chart,
  localMedia,
  hasTestPlayed,
  onPublish,
}: {
  open: boolean;
  onClose: () => void;
  chart: Chart;
  localMedia?: LocalMediaAsset | null;
  hasTestPlayed: boolean;
  onPublish: (updatedMeta: {
    songTitle?: string;
    title: string;
    description: string;
    visibility: Visibility;
    levelRating: number;
    thumbnailUrl: string;
    versionSummary: string;
    publishAsNewDifficulty?: boolean;
  }) => Promise<void>;
}) {
  const { isConfigured, user, profile, setAuthModalOpen } = useAuth();
  const isExistingPublished = UUID_RE.test(chart.id);
  const isAddingDifficultyToSong = !isExistingPublished && UUID_RE.test(chart.songId);

  const [publishMode, setPublishMode] = useState<'update_version' | 'new_difficulty'>(
    'update_version'
  );
  const [songTitle, setSongTitle] = useState(() => resolveSongMainTitle(chart));
  const [title, setTitle] = useState(chart.title);
  const [description, setDescription] = useState(chart.description);
  const [visibility, setVisibility] = useState<Visibility>(chart.visibility);
  const [levelRating, setLevelRating] = useState(chart.levelRating);
  const [thumbnailUrl, setThumbnailUrl] = useState(() =>
    chart.thumbnailUrl?.startsWith('data:image/svg+xml') ? '' : chart.thumbnailUrl
  );
  const [versionSummary, setVersionSummary] = useState(
    isExistingPublished ? '패턴 및 싱크 개선' : '최초 게시'
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPublishMode('update_version');
    setSongTitle(resolveSongMainTitle(chart));
    setTitle(chart.title);
    setDescription(chart.description);
    setVisibility(chart.visibility);
    setLevelRating(chart.levelRating);
    const resolved =
      resolveThumbnailUrl(chart.thumbnailUrl, chart.youtubeId || chart.youtubeUrl) ||
      chart.thumbnailUrl;
    setThumbnailUrl(
      resolved?.startsWith('data:image/svg+xml') || resolved?.startsWith('data:image/jpeg')
        ? ''
        : resolved
    );
    setVersionSummary(UUID_RE.test(chart.id) ? '패턴 및 싱크 개선' : '최초 게시');
    setError(null);
  }, [open, chart]);

  const resolvedPreviewUrl =
    resolveThumbnailUrl(thumbnailUrl, chart.youtubeId || chart.youtubeUrl) ||
    localMedia?.posterDataUrl ||
    resolveThumbnailUrl(chart.thumbnailUrl || chart.song?.coverUrl, chart.youtubeId || chart.youtubeUrl);

  const hasCloudOrLocalMedia = Boolean(
    localMedia?.objectUrl || chart.mediaUrl || chart.song?.mediaUrl
  );
  const willUploadLocalMedia = Boolean(localMedia?.objectUrl && !localMedia.isRemote);
  const hasAnyAudioSource = Boolean(
    hasCloudOrLocalMedia || chart.youtubeId || chart.song?.youtubeId
  );

  const check = validateAndRepairChart(
    chart.notes,
    {
      keyCount: chart.keyCount,
      durationMs: Math.max(5000, (chart.endTimeSec - chart.startTimeSec) * 1000),
      bpm: chart.bpm,
      difficulty: chart.difficulty,
    },
    false
  );

  const handleConfirm = async () => {
    if (submitting) return;
    setError(null);
    if (!title.trim()) {
      setError('맵 제목을 입력해 주세요.');
      return;
    }
    if (chart.notes.length < 5) {
      setError('최소 5개 이상의 노트가 필요합니다.');
      return;
    }
    setSubmitting(true);
    try {
      await onPublish({
        songTitle: songTitle.trim() || resolveSongMainTitle(chart) || title.trim(),
        title: title.trim(),
        description: description.trim(),
        visibility,
        levelRating,
        thumbnailUrl: resolvedPreviewUrl || thumbnailUrl.trim(),
        versionSummary: versionSummary.trim() || '업데이트',
        publishAsNewDifficulty: isExistingPublished && publishMode === 'new_difficulty',
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '게시 중 오류가 발생했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="커뮤니티 맵 게시"
      subtitle="게시 전 채보 정보, 검증 결과, 공개 범위를 최종 확인합니다."
      maxWidth="max-w-xl"
    >
      {!isConfigured || !user ? (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-[#FFBE3B]/40 bg-[#FFBE3B]/10 p-4 text-xs text-[var(--bv-text-muted)]">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#FFBE3B]" />
            <div className="space-y-1">
              <p className="font-semibold text-[#FFBE3B]">커뮤니티 게시는 Supabase 로그인이 필요합니다</p>
              <p>
                {!isConfigured
                  ? '현재 Supabase가 연결되지 않아 로컬 임시 저장만 가능합니다. 연결 후 실제 커뮤니티에 공개할 수 있습니다.'
                  : '먼저 로그인하여 본인 계정으로 맵을 게시해 주세요.'}
              </p>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              닫기
            </Button>
            {isConfigured && (
              <Button
                onClick={() => {
                  onClose();
                  setAuthModalOpen(true);
                }}
              >
                로그인하기
              </Button>
            )}
          </div>
        </div>
      ) : profile.isBanned ? (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-[#FF3B6B]/45 bg-[#FF1E56]/12 p-4 text-xs text-[#FF9BB4]">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#FF3B6B]" />
            <div className="space-y-1">
              <p className="font-semibold text-white">계정이 이용 정지(밴) 상태입니다</p>
              <p>정지 기간 중에는 커뮤니티에 새 맵을 게시할 수 없습니다.</p>
              {profile.banReason && <p className="text-white/80">사유: {profile.banReason}</p>}
            </div>
          </div>
          <div className="flex justify-end">
            <Button variant="secondary" onClick={onClose}>
              닫기
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4 text-xs">
          {/* Admin Official Original Auto-Verification Notice */}
          {profile.isAdmin && (
            <div className="flex items-center gap-2 rounded-xl border border-[#34D399]/35 bg-[#34D399]/12 px-3 py-2 text-[#A7F3D0]">
              <CheckCircle2 className="h-4 w-4 shrink-0 fill-[#34D399] text-[#081018]" />
              <span>
                관리자 계정으로 게시 시 <strong>공식 오리지널 · 인증 곡</strong>으로 자동 등록됩니다.
              </span>
            </div>
          )}

          {/* Publish Mode Selector for existing published charts / new difficulty */}
          {isExistingPublished && (
            <div className="space-y-1.5 rounded-xl border border-white/10 bg-black/30 p-3">
              <div className="flex items-center gap-1.5 font-semibold text-white/85">
                <Layers className="h-3.5 w-3.5 text-white/65" />
                <span>게시 방식</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPublishMode('update_version');
                    setVersionSummary('패턴 및 싱크 개선');
                  }}
                  className={`rounded-lg border px-3 py-2 text-left transition ${
                    publishMode === 'update_version'
                      ? 'border-white/30 bg-white/12 text-white'
                      : 'border-white/10 bg-black/30 text-white/55 hover:text-white'
                  }`}
                >
                  <div className="font-bold">v{chart.version + 1} 업데이트</div>
                  <div className="text-[10px] text-white/55">기존 게시물에 새 버전 저장</div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPublishMode('new_difficulty');
                    setVersionSummary('신규 난이도 추가');
                  }}
                  className={`rounded-lg border px-3 py-2 text-left transition ${
                    publishMode === 'new_difficulty'
                      ? 'border-white/30 bg-white/12 text-white'
                      : 'border-white/10 bg-black/30 text-white/55 hover:text-white'
                  }`}
                >
                  <div className="font-bold">새 난이도로 추가</div>
                  <div className="text-[10px] text-white/55">같은 곡에 별도 시트(v1) 생성</div>
                </button>
              </div>
            </div>
          )}

          {isAddingDifficultyToSong && (
            <div className="flex items-center gap-2 rounded-xl border border-[#34D399]/30 bg-[#34D399]/10 px-3 py-2 text-[#A7F3D0]">
              <Layers className="h-4 w-4 shrink-0 text-[#34D399]" />
              <span>
                기존 곡(<strong>{chart.song?.title || chart.title}</strong>)의 새 난이도 시트로
                게시됩니다.
              </span>
            </div>
          )}

          {/* Audio / Video Source Status Banner */}
          {willUploadLocalMedia && localMedia ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/10 px-3 py-2.5 text-[#BAE6FD]">
              {localMedia.hasVideo ? (
                <Film className="mt-0.5 h-4 w-4 shrink-0 text-[#38BDF8]" />
              ) : (
                <FileAudio className="mt-0.5 h-4 w-4 shrink-0 text-[#38BDF8]" />
              )}
              <div className="min-w-0 space-y-0.5">
                <div className="truncate font-semibold text-white">
                  {localMedia.hasVideo ? '로컬 MP4 영상 · 음원 첨부됨' : '로컬 오디오 파일 첨부됨'} ·{' '}
                  {localMedia.fileName}
                </div>
                <p className="text-[11px] text-[#BAE6FD]/90">
                  게시 시 클라우드 스토리지에 함께 업로드되어 게시 후 플레이 및 다른 기기에서도 노래와
                  {localMedia.hasVideo ? ' 배경 영상이' : ' 배경 화면이'} 정상 재생됩니다.
                  {localMedia.file && localMedia.file.size > 0
                    ? ` (${(localMedia.file.size / 1024 / 1024).toFixed(1)} MB)`
                    : ''}
                </p>
              </div>
            </div>
          ) : !hasAnyAudioSource ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-[#FFBE3B]/40 bg-[#FFBE3B]/10 px-3 py-2.5 text-[#FDE68A]">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#FFBE3B]" />
              <div className="space-y-0.5">
                <div className="font-semibold text-[#FDE68A]">연결된 음악/영상 소스가 없습니다</div>
                <p className="text-[11px] text-[#FDE68A]/85">
                  에디터 좌측에서 YouTube 링크 또는 오디오/MP4 파일을 연결한 뒤 게시하면 노래와 배경이 함께 재생됩니다.
                </p>
              </div>
            </div>
          ) : null}

          {/* Checklist */}
          <div className="grid gap-2 rounded-xl bg-black/30 p-3 sm:grid-cols-2">
            <div className="flex items-center gap-2">
              <CheckCircle2
                className={`h-4 w-4 ${hasTestPlayed ? 'text-[#2DE0A0]' : 'text-[#FFBE3B]'}`}
              />
              <span>{hasTestPlayed ? '테스트 플레이 완료' : '테스트 플레이 권장'}</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2
                className={`h-4 w-4 ${check.report.valid ? 'text-[#2DE0A0]' : 'text-[#FF4F7D]'}`}
              />
              <span>
                검증 점수 {check.report.score}/100 ({chart.notes.length} 노트)
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <DifficultyBadge difficulty={chart.difficulty} rating={levelRating} />
            <span className="font-display text-[var(--bv-secondary)]">{chart.keyCount}K</span>
            <span className="text-[var(--bv-text-subtle)]">{chart.bpm} BPM</span>
          </div>

          {!isAddingDifficultyToSong && !isExistingPublished && (
            <label className="block space-y-1">
              <span className="text-[var(--bv-text-muted)]">
                곡 대제목 (YouTube 음악 이름 / MP3 파일 이름)
              </span>
              <input
                value={songTitle}
                onChange={(e) => setSongTitle(e.target.value)}
                placeholder="YouTube 영상 제목 또는 MP3 파일명"
                className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
              />
            </label>
          )}

          <label className="block space-y-1">
            <span className="text-[var(--bv-text-muted)]">채보 제목 (난이도 시트에 표시)</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="예: 곡명-normal, 하드 패턴"
              className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[var(--bv-text-muted)]">설명</span>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="패턴 특징이나 제작 코멘트를 작성해 주세요."
              className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[var(--bv-text-muted)]">난이도 레벨 (1~20)</span>
              <input
                type="number"
                min={1}
                max={20}
                value={levelRating}
                onChange={(e) => setLevelRating(Number(e.target.value) || 5)}
                className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[var(--bv-text-muted)]">버전 요약</span>
              <input
                value={versionSummary}
                onChange={(e) => setVersionSummary(e.target.value)}
                className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[var(--bv-text-muted)]">
              썸네일 URL (이미지 주소 또는 YouTube 링크 입력 시 자동 변환)
            </span>
            <input
              value={thumbnailUrl}
              onChange={(e) => setThumbnailUrl(e.target.value)}
              placeholder="https://i.ytimg.com/... 또는 https://youtu.be/..."
              className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
            />
            {resolvedPreviewUrl && (
              <div className="mt-2 overflow-hidden rounded-xl border border-[var(--bv-border)] bg-black/40">
                <img
                  src={resolvedPreviewUrl}
                  alt="썸네일 미리보기"
                  className="h-28 w-full object-cover"
                />
              </div>
            )}
          </label>

          <div className="space-y-1.5">
            <span className="text-[var(--bv-text-muted)]">공개 범위</span>
            <div className="grid grid-cols-3 gap-2">
              {([
                { id: 'public', label: '전체 공개', icon: Globe },
                { id: 'unlisted', label: '링크 공개', icon: Globe },
                { id: 'private', label: '비공개', icon: Lock },
              ] as const).map((opt) => {
                const Icon = opt.icon;
                const active = visibility === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setVisibility(opt.id)}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 font-semibold transition ${
                      active
                        ? 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)] text-[var(--bv-text)]'
                        : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-[#FF4F7D]/40 bg-[#FF4F7D]/10 p-3 text-[#FF88A8]">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button loading={submitting} icon={<Upload className="h-4 w-4" />} onClick={handleConfirm}>
              {submitting && willUploadLocalMedia
                ? '음원/영상 업로드 및 게시 중...'
                : isExistingPublished && publishMode === 'update_version'
                  ? `v${chart.version + 1} 업데이트 게시`
                  : isAddingDifficultyToSong || (isExistingPublished && publishMode === 'new_difficulty')
                    ? '새 난이도 게시'
                    : '게시하기'}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
