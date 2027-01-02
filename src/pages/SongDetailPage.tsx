import { useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Flag,
  Heart,
  History,
  MessageSquare,
  Music2,
  Pause,
  Play,
  Send,
  Share2,
  Trash2,
  User,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { usePreviewPlayer } from '../contexts/PreviewPlayerContext';
import { useToast } from '../contexts/ToastContext';
import { sharedAudioEngine } from '../lib/audioSynth';
import { useDeviceMode } from '../lib/device';
import { SPRING_CHEWY, SPRING_FLUID, SPRING_SNAPPY } from '../lib/motion';
import {
  getRecommendedSiblingChartId,
  getSimilarSongsForDetail,
} from '../lib/recommendations';
import { resolveSongMainTitle } from '../lib/songTitle';
import {
  addComment,
  deleteOwnComment,
  deletePublishedChart,
  fetchChartVersions,
  fetchComments,
  submitReport,
} from '../services/repository';
import { adminDeleteCommentApi, submitCommentReportApi } from '../services/apiClient';
import { COMMENT_REPORT_REASON_LABELS, type CommentReportReason } from '../types/beta';
import { formatRelativeDate, formatTime } from '../lib/utils';
import type { ChartVersionItem, CommentItem } from '../types/database';
import { isOfficialChart, type Chart, type PlayResult } from '../types/game';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ChartArtwork } from '../components/ui/ChartArtwork';
import { DifficultyBadge, SourceBadge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';

export function SongDetailPage({
  chart,
  siblingCharts,
  allCharts = [],
  recentRecords = [],
  liked,
  favorited,
  onToggleLike,
  onToggleFavorite,
  onSelectChart,
  onPlay,
  onEditInStudio,
  onOpenCreator,
  onBack,
  onDeleted,
}: {
  chart: Chart;
  siblingCharts: Chart[];
  allCharts?: Chart[];
  recentRecords?: PlayResult[];
  liked: boolean;
  favorited: boolean;
  onToggleLike: (chartId: string) => void;
  onToggleFavorite: (chartId: string) => void;
  onSelectChart: (c: Chart) => void;
  onPlay: (c: Chart) => void;
  onEditInStudio: (c: Chart) => void;
  onOpenCreator?: (creatorId: string) => void;
  onBack: () => void;
  onDeleted: () => void;
}) {
  const { user, session, profile, isConfigured, setAuthModalOpen } = useAuth();
  const { currentChart: previewingChart, isPlaying: previewPlaying, togglePreviewChart, stopPreview } =
    usePreviewPlayer();
  const { pushToast } = useToast();
  const { isMobileUi } = useDeviceMode();

  const [comments, setComments] = useState<CommentItem[]>([]);
  const [versions, setVersions] = useState<ChartVersionItem[]>([]);
  const [commentText, setCommentText] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<
    'inappropriate' | 'copyright' | 'broken_chart' | 'spam' | 'other'
  >('broken_chart');
  const [reportDetails, setReportDetails] = useState('');
  const [reportingComment, setReportingComment] = useState<CommentItem | null>(null);
  const [commentReportReason, setCommentReportReason] = useState<CommentReportReason>('profanity');
  const [commentReportDetails, setCommentReportDetails] = useState('');
  const [submittingCommentReport, setSubmittingCommentReport] = useState(false);

  const isOwner = Boolean(user && chart.creatorId === user.id);
  const isAdmin = Boolean(user && profile.isAdmin);
  const canDelete = !chart.isBuiltin && (isOwner || isAdmin);
  const isThisPreviewing = previewingChart?.id === chart.id && previewPlaying;
  const recommendedSiblingId = getRecommendedSiblingChartId(
    siblingCharts,
    recentRecords,
    profile.level
  );
  const similarSongs = getSimilarSongsForDetail(chart, allCharts, 4);

  useEffect(() => {
    fetchComments(chart.id).then(setComments);
    fetchChartVersions(chart.id).then(setVersions);
  }, [chart.id]);

  // Desktop Enter shortcut to launch play right from Song Detail (ignored while typing in inputs/modals)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey || reportOpen || reportingComment) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        tag === 'BUTTON' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      sharedAudioEngine.playClickSfx(true);
      stopPreview();
      onPlay(chart);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chart, onPlay, reportOpen, reportingComment, stopPreview]);

  const handleCommentSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    if (!user || !isConfigured) {
      setAuthModalOpen(true);
      return;
    }
    if (profile.isBanned) {
      pushToast('error', '계정 정지 중에는 댓글을 작성할 수 없습니다', profile.banReason || undefined);
      return;
    }
    try {
      await addComment(chart.id, user.id, commentText.trim());
      setCommentText('');
      const updated = await fetchComments(chart.id);
      setComments(updated);
      pushToast('success', '댓글이 등록되었습니다');
    } catch (err) {
      pushToast('error', '댓글 등록 실패', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDeleteComment = async (cm: CommentItem) => {
    const isAdminForce = isAdmin && cm.userId !== user?.id;
    const ok = window.confirm(
      isAdminForce
        ? `[관리자 권한] "${cm.username}"님의 댓글을 강제 삭제하시겠습니까?`
        : '이 댓글을 삭제하시겠습니까?'
    );
    if (!ok) return;
    try {
      if (isAdminForce && session?.access_token) {
        await adminDeleteCommentApi(cm.id, { accessToken: session.access_token });
      } else {
        await deleteOwnComment(cm.id);
      }
      setComments((prev) => prev.filter((c) => c.id !== cm.id));
      pushToast('success', isAdminForce ? '관리자 권한으로 댓글을 강제 삭제했습니다' : '댓글이 삭제되었습니다');
    } catch (err) {
      pushToast('error', '댓글 삭제 실패', err instanceof Error ? err.message : undefined);
    }
  };

  const handleCommentReportSubmit = async () => {
    if (!reportingComment) return;
    if (!user || !session?.access_token || !isConfigured) {
      setReportingComment(null);
      setAuthModalOpen(true);
      return;
    }
    setSubmittingCommentReport(true);
    try {
      await submitCommentReportApi(
        reportingComment.id,
        { reason: commentReportReason, details: commentReportDetails.trim() },
        session.access_token
      );
      setReportingComment(null);
      setCommentReportDetails('');
      pushToast('success', '댓글 신고가 접수되었습니다', '관리자가 확인 후 삭제·경고·정지 조치를 진행합니다.');
    } catch (err) {
      pushToast('error', '댓글 신고 실패', err instanceof Error ? err.message : undefined);
    } finally {
      setSubmittingCommentReport(false);
    }
  };

  const handleReportSubmit = async () => {
    if (!user || !isConfigured) {
      setReportOpen(false);
      setAuthModalOpen(true);
      return;
    }
    try {
      await submitReport(chart.id, user.id, reportReason, reportDetails);
      setReportOpen(false);
      setReportDetails('');
      pushToast('success', '신고가 접수되었습니다', '운영팀이 검토 후 조치합니다.');
    } catch (err) {
      pushToast('error', '신고 접수 실패', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDelete = async () => {
    if (!canDelete) return;
    const msg =
      isAdmin && !isOwner
        ? '[관리자 권한] 다른 사용자가 제작한 이 맵을 정말 삭제하시겠습니까?'
        : '이 맵을 정말 삭제하시겠습니까?';
    if (!window.confirm(msg)) return;
    try {
      await deletePublishedChart(chart.id, session?.access_token);
      pushToast('success', isAdmin && !isOwner ? '관리자 권한으로 맵이 삭제되었습니다' : '맵이 삭제되었습니다');
      onDeleted();
    } catch (err) {
      pushToast('error', '삭제 실패', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" icon={<ArrowLeft className="h-4 w-4" />} onClick={onBack}>
        목록으로 돌아가기
      </Button>

      {/* Main Hero Detail */}
      <Card className="overflow-hidden p-0">
        <div className="grid lg:grid-cols-5">
          <div className="relative min-h-[240px] overflow-hidden bg-black/40 lg:col-span-2">
            <AnimatePresence mode="wait">
              <motion.div
                key={chart.id}
                initial={{ opacity: 0, scale: 1.04 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.985 }}
                transition={SPRING_FLUID}
                className="h-full w-full"
              >
                <ChartArtwork
                  chart={chart}
                  fallbackCharts={siblingCharts}
                  alt={resolveSongMainTitle(chart)}
                  className="h-full w-full"
                />
              </motion.div>
            </AnimatePresence>
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#090A0D] via-transparent to-transparent" />
          </div>

          <div className="flex flex-col justify-between p-6 sm:p-8 lg:col-span-3">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <DifficultyBadge difficulty={chart.difficulty} rating={chart.levelRating} />
                <span className="rounded-lg bg-[var(--bv-secondary-soft)] px-2.5 py-0.5 font-display text-xs font-bold text-[var(--bv-secondary)]">
                  {chart.keyCount}K
                </span>
                <SourceBadge source={chart.source} isOfficial={isOfficialChart(chart)} />
                <span className="rounded-lg bg-white/6 px-2 py-0.5 text-[11px] text-[var(--bv-text-subtle)]">
                  v{chart.version}
                </span>
              </div>

              <div>
                <div className="flex items-center gap-2">
                  {isOfficialChart(chart) && (
                    <CheckCircle2
                      aria-label="인증된 공식 오리지널"
                      className="h-6 w-6 shrink-0 fill-[#34D399] text-[#081018]"
                    />
                  )}
                  <h1 className="text-3xl font-black text-[var(--bv-text)]">
                    {resolveSongMainTitle(chart)}
                  </h1>
                </div>
                {chart.title.trim() !== resolveSongMainTitle(chart) && (
                  <p className="mt-1 text-xs font-semibold text-white/75">
                    채보: <span className="text-white">{chart.title}</span>
                  </p>
                )}
                <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-[var(--bv-text-muted)]">
                  <Music2 className="h-4 w-4 text-[var(--bv-primary)]" />
                  <span>{chart.song?.artist || 'BEATVERSE Artist'}</span>
                  <span>·</span>
                  <User className="h-4 w-4 text-[var(--bv-secondary)]" />
                  {onOpenCreator && !chart.isBuiltin ? (
                    <button
                      type="button"
                      onClick={() => onOpenCreator(chart.creatorId)}
                      className="font-semibold text-[var(--bv-secondary)] hover:underline"
                    >
                      제작자 {chart.creatorName}
                    </button>
                  ) : (
                    <span>제작자 {chart.creatorName}</span>
                  )}
                </p>
              </div>

              <p className="text-sm leading-relaxed text-[var(--bv-text-muted)]">
                {chart.description || '설명 정보가 없습니다.'}
              </p>

              <div className="grid grid-cols-2 gap-3 rounded-2xl bg-[var(--bv-bg-elevated)] p-4 text-xs sm:grid-cols-4">
                <div>
                  <div className="text-[var(--bv-text-subtle)]">곡 길이</div>
                  <div className="mt-0.5 flex items-center gap-1 font-display text-sm font-bold text-[var(--bv-text)]">
                    <Clock className="h-3.5 w-3.5" />
                    {formatTime(chart.endTimeSec - chart.startTimeSec)}
                  </div>
                </div>
                <div>
                  <div className="text-[var(--bv-text-subtle)]">BPM</div>
                  <div className="mt-0.5 font-display text-sm font-bold text-[#00D9FF]">
                    {chart.bpm}
                  </div>
                </div>
                <div>
                  <div className="text-[var(--bv-text-subtle)]">노트 개수</div>
                  <div className="mt-0.5 font-display text-sm font-bold text-[var(--bv-text)]">
                    {chart.noteCount}
                  </div>
                </div>
                <div>
                  <div className="text-[var(--bv-text-subtle)]">플레이 / 좋아요</div>
                  <div className="mt-0.5 font-display text-sm font-bold text-[#C1A3FF]">
                    {chart.playCount} / {chart.likeCount + (liked && chart.isBuiltin ? 1 : 0)}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <Button
                size="lg"
                variant="play"
                icon={<Play className="h-4 w-4 fill-current" />}
                onClick={() => {
                  sharedAudioEngine.playClickSfx(true);
                  stopPreview();
                  onPlay(chart);
                }}
              >
                <span>플레이</span>
                {!isMobileUi && (
                  <span className="ml-1 rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white/90">
                    Enter
                  </span>
                )}
              </Button>
              <Button
                size="md"
                variant="secondary"
                icon={
                  isThisPreviewing ? (
                    <Pause className="h-4 w-4" />
                  ) : (
                    <Volume2 className="h-4 w-4 text-[var(--bv-primary)]" />
                  )
                }
                onClick={() => {
                  sharedAudioEngine.playClickSfx(false);
                  togglePreviewChart(chart);
                }}
              >
                {isThisPreviewing ? '미리듣기 정지' : '미리듣기'}
              </Button>
              <Button
                size="md"
                variant={liked ? 'danger' : 'secondary'}
                icon={
                  <motion.span
                    key={liked ? 'liked' : 'unliked'}
                    initial={{ scale: 0.7 }}
                    animate={{ scale: 1 }}
                    transition={SPRING_SNAPPY}
                    className="inline-flex"
                  >
                    <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
                  </motion.span>
                }
                onClick={() => {
                  sharedAudioEngine.playClickSfx(false);
                  onToggleLike(chart.id);
                }}
              >
                좋아요
              </Button>
              <Button
                size="md"
                variant={favorited ? 'outline' : 'secondary'}
                icon={
                  <motion.span
                    key={favorited ? 'fav' : 'unfav'}
                    initial={{ scale: 0.7 }}
                    animate={{ scale: 1 }}
                    transition={SPRING_SNAPPY}
                    className="inline-flex"
                  >
                    <Bookmark className={`h-4 w-4 ${favorited ? 'fill-current' : ''}`} />
                  </motion.span>
                }
                onClick={() => {
                  sharedAudioEngine.playClickSfx(false);
                  onToggleFavorite(chart.id);
                }}
              >
                즐겨찾기
              </Button>
              <Button
                size="md"
                variant="ghost"
                icon={<Edit3 className="h-4 w-4" />}
                onClick={() => onEditInStudio(chart)}
              >
                스튜디오에서 열기
              </Button>
              <Button
                size="icon"
                variant="secondary"
                aria-label="공유 링크 복사"
                title="맵 공유 링크 복사"
                onClick={() => {
                  const shareUrl = `${window.location.origin}/#/song/${encodeURIComponent(chart.id)}`;
                  navigator.clipboard
                    ?.writeText(shareUrl)
                    .then(() => pushToast('success', '공유 링크 복사됨', shareUrl))
                    .catch(() => pushToast('info', '공유 링크', shareUrl));
                }}
              >
                <Share2 className="h-4 w-4" />
              </Button>
              <Button
                size="icon"
                variant="secondary"
                aria-label="채보 JSON 다운로드"
                title="채보 JSON 다운로드"
                onClick={() => {
                  const blob = new Blob([JSON.stringify(chart, null, 2)], {
                    type: 'application/json',
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${chart.title.replace(/[^a-zA-Z0-9가-힣_-]/g, '_') || 'beatverse_chart'}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                  pushToast('success', 'JSON 다운로드 완료');
                }}
              >
                <Download className="h-4 w-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label="신고"
                onClick={() => setReportOpen(true)}
              >
                <Flag className="h-4 w-4" />
              </Button>
              {canDelete && (
                <Button
                  size={isAdmin && !isOwner ? 'sm' : 'icon'}
                  variant="danger"
                  aria-label="맵 삭제"
                  title={isAdmin && !isOwner ? '관리자 권한으로 삭제' : '내 맵 삭제'}
                  icon={<Trash2 className="h-4 w-4" />}
                  onClick={handleDelete}
                >
                  {isAdmin && !isOwner ? '관리자 삭제' : undefined}
                </Button>
              )}
            </div>
          </div>
        </div>
      </Card>

      {/* Other difficulties / key modes for same song */}
      {siblingCharts.length > 1 && (
        <section className="space-y-3">
          <h2 className="text-base font-bold text-[var(--bv-text)]">이 곡의 다른 난이도 · 키 모드</h2>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {siblingCharts.map((s) => {
              const active = s.id === chart.id;
              return (
                <motion.button
                  key={s.id}
                  type="button"
                  whileHover={{ y: -2 }}
                  whileTap={{ scale: 0.985 }}
                  transition={SPRING_CHEWY}
                  onClick={() => {
                    sharedAudioEngine.playClickSfx(false);
                    onSelectChart(s);
                  }}
                  className={`relative flex min-w-0 flex-col gap-1.5 rounded-xl border px-3.5 py-2.5 text-left text-xs transition ${
                    active
                      ? 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)] shadow-md'
                      : 'border-[var(--bv-border)] bg-[var(--bv-panel)] hover:border-white/25'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <DifficultyBadge difficulty={s.difficulty} rating={s.levelRating} />
                      <span className="font-display font-bold text-[var(--bv-secondary)]">
                        {s.keyCount}K
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-[var(--bv-text-subtle)] bv-tabular">
                        {s.noteCount} 노트
                      </span>
                      {recommendedSiblingId === s.id && (
                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-white/80">
                          권장
                        </span>
                      )}
                    </div>
                  </div>
                  <div
                    title={s.title}
                    className={`truncate text-xs font-semibold ${
                      active ? 'text-white' : 'text-white/75'
                    }`}
                  >
                    {s.title}
                  </div>
                </motion.button>
              );
            })}
          </div>
        </section>
      )}

      {/* Comments & Version History */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="space-y-4 p-5 lg:col-span-2">
          <h2 className="flex items-center gap-2 text-base font-bold text-[var(--bv-text)]">
            <MessageSquare className="h-4 w-4 text-[var(--bv-primary)]" />
            댓글 ({comments.length})
          </h2>

          <form onSubmit={handleCommentSubmit} className="flex gap-2">
            <input
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              disabled={Boolean(profile.isBanned)}
              placeholder={
                profile.isBanned
                  ? '계정이 정지되어 댓글을 작성할 수 없습니다.'
                  : !chart.isBuiltin
                    ? '댓글 남기기...'
                    : '유저 제작 맵에서 댓글을 남길 수 있습니다.'
              }
              className="flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3.5 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-white/25 disabled:opacity-55"
            />
            <Button type="submit" disabled={Boolean(profile.isBanned)} icon={<Send className="h-4 w-4" />}>
              등록
            </Button>
          </form>

          {comments.length === 0 ? (
            <p className="py-4 text-center text-xs text-[var(--bv-text-subtle)]">
              {chart.isBuiltin ? '공식 곡입니다.' : '아직 등록된 댓글이 없습니다.'}
            </p>
          ) : (
            <div className="space-y-3">
              {comments.map((cm) => {
                const canDeleteComment = Boolean(user && (cm.userId === user.id || isAdmin));
                return (
                  <div
                    key={cm.id}
                    className="rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[var(--bv-text)]">{cm.username}</span>
                        <span className="text-[var(--bv-text-subtle)]">
                          {formatRelativeDate(cm.createdAt)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        {(!user || cm.userId !== user.id) && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!user) {
                                setAuthModalOpen(true);
                                return;
                              }
                              setReportingComment(cm);
                              setCommentReportReason('profanity');
                              setCommentReportDetails('');
                            }}
                            title="욕설 · 외부 링크 · 스팸 댓글 신고"
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[var(--bv-text-subtle)] transition hover:bg-[#FFBE3B]/12 hover:text-[#FFBE3B]"
                          >
                            <Flag className="h-3 w-3" />
                            <span>신고</span>
                          </button>
                        )}
                        {canDeleteComment && (
                          <button
                            type="button"
                            onClick={() => handleDeleteComment(cm)}
                            title={isAdmin && cm.userId !== user?.id ? '관리자 강제 삭제' : '내 댓글 삭제'}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[#FF7A9C] transition hover:bg-[#FF4F7D]/15"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>{isAdmin && cm.userId !== user?.id ? '강제 삭제' : '삭제'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-[var(--bv-text-muted)]">
                      {cm.content}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="space-y-3 p-5">
          <h2 className="flex items-center gap-2 text-base font-bold text-[var(--bv-text)]">
            <History className="h-4 w-4 text-[var(--bv-secondary)]" />
            버전 기록
          </h2>
          {versions.length === 0 ? (
            <div className="rounded-xl bg-[var(--bv-bg-elevated)] p-3 text-xs text-[var(--bv-text-muted)]">
              <div className="font-display font-bold text-[var(--bv-text)]">v{chart.version}</div>
              <p className="mt-1">현재 버전 · {chart.noteCount} 노트</p>
            </div>
          ) : (
            <div className="space-y-2">
              {versions.map((v) => (
                <div
                  key={v.id}
                  className="rounded-xl bg-[var(--bv-bg-elevated)] p-3 text-xs"
                >
                  <div className="flex justify-between">
                    <span className="font-display font-bold text-[var(--bv-secondary)]">
                      v{v.version}
                    </span>
                    <span className="text-[var(--bv-text-subtle)]">
                      {formatRelativeDate(v.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-[var(--bv-text)]">{v.summary}</p>
                  <p className="mt-0.5 text-[10px] text-[var(--bv-text-subtle)]">
                    노트 {v.noteCount}개
                  </p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Similar Songs Section */}
      {similarSongs.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-bold text-[var(--bv-text)]">비슷한 곡</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {similarSongs.map((item) => (
              <Card
                key={item.chart.id}
                hoverable
                onClick={() => onSelectChart(item.chart)}
                className="group flex flex-col overflow-hidden p-0"
              >
                <div className="relative aspect-video w-full overflow-hidden">
                  <ChartArtwork
                    chart={item.chart}
                    className="h-full w-full"
                    imgClassName="transition duration-300 group-hover:scale-105"
                  />
                </div>
                <div className="space-y-1.5 p-3">
                  <div className="truncate text-sm font-bold text-[var(--bv-text)]">
                    {item.chart.title}
                  </div>
                  <div className="truncate text-xs text-[var(--bv-text-muted)]">
                    {item.chart.song?.artist || item.chart.creatorName}
                  </div>
                  <div className="flex items-center justify-between pt-1 text-[11px] text-[var(--bv-text-subtle)]">
                    <DifficultyBadge
                      difficulty={item.chart.difficulty}
                      rating={item.chart.levelRating}
                    />
                    <span className="bv-tabular">
                      {item.chart.keyCount}K · {item.chart.bpm} BPM
                    </span>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </section>
      )}

      {/* Report Modal */}
      <Modal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        title="맵 신고"
        subtitle="부적절한 콘텐츠 또는 플레이 불가능한 맵을 신고합니다."
      >
        <div className="space-y-4 text-xs">
          <label className="block space-y-1">
            <span className="text-[var(--bv-text-muted)]">신고 사유</span>
            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value as typeof reportReason)}
              className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none"
            >
              <option value="broken_chart">채보 오류 / 플레이 불가</option>
              <option value="inappropriate">부적절한 콘텐츠</option>
              <option value="copyright">저작권 문제</option>
              <option value="spam">스팸 / 도배</option>
              <option value="other">기타</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[var(--bv-text-muted)]">상세 내용</span>
            <textarea
              rows={3}
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              placeholder="문제 구간이나 상세 사유를 작성해 주세요."
              className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReportOpen(false)}>
              취소
            </Button>
            <Button variant="danger" onClick={handleReportSubmit}>
              신고 접수
            </Button>
          </div>
        </div>
      </Modal>

      {/* Comment Report Modal */}
      <Modal
        open={Boolean(reportingComment)}
        onClose={() => setReportingComment(null)}
        title="댓글 신고"
        subtitle="욕설, 외부 링크 홍보, 스팸 등 부적절한 댓글을 관리자에게 신고합니다."
      >
        {reportingComment && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[var(--bv-border)] bg-black/30 p-3">
              <div className="text-[11px] font-semibold text-[var(--bv-text-subtle)]">
                작성자: {reportingComment.username}
              </div>
              <p className="mt-1 break-words text-sm text-[var(--bv-text)]">
                “{reportingComment.content}”
              </p>
            </div>

            <label className="block space-y-1">
              <span className="text-[var(--bv-text-muted)]">신고 사유</span>
              <select
                value={commentReportReason}
                onChange={(e) => setCommentReportReason(e.target.value as CommentReportReason)}
                className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none"
              >
                {(Object.keys(COMMENT_REPORT_REASON_LABELS) as CommentReportReason[]).map((k) => (
                  <option key={k} value={k}>
                    {COMMENT_REPORT_REASON_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[var(--bv-text-muted)]">상세 내용 (선택)</span>
              <textarea
                rows={3}
                value={commentReportDetails}
                onChange={(e) => setCommentReportDetails(e.target.value)}
                placeholder="욕설 표현이나 포함된 외부 링크 등 추가 설명을 작성해 주세요."
                className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none"
              />
            </label>

            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setReportingComment(null)}>
                취소
              </Button>
              <Button
                variant="danger"
                loading={submittingCommentReport}
                onClick={handleCommentReportSubmit}
              >
                댓글 신고 접수
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
