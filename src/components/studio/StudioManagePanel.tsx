import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Edit3,
  ExternalLink,
  FileJson,
  FolderPlus,
  Globe,
  Heart,
  History,
  Layers,
  Link2,
  Loader2,
  Lock,
  LogIn,
  Music2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Trash2,
  Youtube,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { DIFFICULTY_META, KEY_COUNT_OPTIONS } from '../../data/keyLayouts';
import {
  groupChartsBySong,
  isLinkedNewDifficultyDraft,
  partitionDraftsForStudioGroups,
  prepareNewDifficultyDraft,
  type StudioSongGroup,
} from '../../lib/studioEditor';
import { cn, formatTime, generateCoverDataUrl, uid } from '../../lib/utils';
import {
  extractYouTubeId,
  fetchYouTubeMetadata,
  getYouTubeThumbnailUrl,
  resolveThumbnailUrl,
} from '../../lib/youtube';
import {
  deletePublishedChart,
  fetchChartVersions,
  fetchChartWithNotes,
  fetchCreatorStudioCharts,
  updatePublishedChartMetadata,
} from '../../services/repository';
import type { ChartVersionItem } from '../../types/database';
import type { Chart, DifficultyKey, KeyCount, Visibility } from '../../types/game';
import { DifficultyBadge, SourceBadge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { SlidingHighlight } from '../ui/SlidingHighlight';

const VISIBILITY_META: Record<
  Visibility,
  { label: string; icon: typeof Globe; className: string }
> = {
  public: {
    label: '전체 공개',
    icon: Globe,
    className: 'border-[#34D399]/30 bg-[#34D399]/10 text-[#34D399]',
  },
  unlisted: {
    label: '링크 공개',
    icon: Link2,
    className: 'border-[#FBBF24]/30 bg-[#FBBF24]/10 text-[#FBBF24]',
  },
  private: {
    label: '비공개',
    icon: Lock,
    className: 'border-white/15 bg-white/[0.06] text-white/65',
  },
};

export function StudioManagePanel({
  drafts,
  refreshSignal = 0,
  onOpenInEditor,
  onOpenNewDifficultyInEditor,
  onOpenNewDifficultyInAi,
  onCreateNewSongInEditor,
  onDeleteDraft,
  onPlaytestChart,
  onOpenSongDetail,
  onSwitchToAi,
  onOpenJsonImport,
  onCatalogChanged,
}: {
  drafts: Chart[];
  refreshSignal?: number;
  onOpenInEditor: (chart: Chart) => void;
  onOpenNewDifficultyInEditor: (draftChart: Chart) => void;
  onOpenNewDifficultyInAi: (params: {
    songId: string;
    songTitle: string;
    chartTitle: string;
    artist: string;
    bpm: number;
    durationSec: number;
    keyCount: KeyCount;
    difficulty: DifficultyKey;
    levelRating: number;
    startTimeSec?: number;
    youtubeUrl?: string;
    youtubeId?: string;
    thumbnailUrl?: string;
    tags?: string[];
    sourceSong?: Chart['song'];
    existingDraftId?: string;
  }) => void;
  onCreateNewSongInEditor: (draftChart: Chart) => void;
  onDeleteDraft?: (draftId: string) => void;
  onPlaytestChart: (chart: Chart) => void;
  onOpenSongDetail?: (chart: Chart) => void;
  onSwitchToAi: () => void;
  onOpenJsonImport: () => void;
  onCatalogChanged?: () => void;
}) {
  const { user, session, profile, isConfigured, setAuthModalOpen } = useAuth();
  const { pushToast } = useToast();

  const [myCharts, setMyCharts] = useState<Chart[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyChartId, setBusyChartId] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | Visibility>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const visFilterRef = useRef<HTMLDivElement | null>(null);

  // Modal 1: Create New Song Wizard (Rhythm Plus V2 style)
  const [newSongOpen, setNewSongOpen] = useState(false);
  const [nsYoutubeUrl, setNsYoutubeUrl] = useState('');
  const [nsSongTitle, setNsSongTitle] = useState('');
  const [nsTitle, setNsTitle] = useState('');
  const [nsArtist, setNsArtist] = useState('');
  const [nsBpm, setNsBpm] = useState(128);
  const [nsDurationSec, setNsDurationSec] = useState(120);
  const [nsKeyCount, setNsKeyCount] = useState<KeyCount>(4);
  const [nsDifficulty, setNsDifficulty] = useState<DifficultyKey>('normal');
  const [nsLevelRating, setNsLevelRating] = useState(8);
  const [nsLoadingYt, setNsLoadingYt] = useState(false);

  // Modal 2: Add Difficulty / Clone Sheet / AI Auto-Gen Modal
  const [addDiffGroup, setAddDiffGroup] = useState<StudioSongGroup | null>(null);
  const [adTitle, setAdTitle] = useState('');
  const [adDifficulty, setAdDifficulty] = useState<DifficultyKey>('hard');
  const [adLevelRating, setAdLevelRating] = useState(12);
  const [adKeyCount, setAdKeyCount] = useState<KeyCount>(4);
  const [adStartMode, setAdStartMode] = useState<'ai' | 'blank' | 'clone'>('ai');
  const [adCloneSourceId, setAdCloneSourceId] = useState<string>('');
  const [adSubmitting, setAdSubmitting] = useState(false);

  // Modal 3: Quick Edit Published Sheet Metadata
  const [editingMetaChart, setEditingMetaChart] = useState<Chart | null>(null);
  const [emTitle, setEmTitle] = useState('');
  const [emDesc, setEmDesc] = useState('');
  const [emDifficulty, setEmDifficulty] = useState<DifficultyKey>('normal');
  const [emLevelRating, setEmLevelRating] = useState(8);
  const [emVisibility, setEmVisibility] = useState<Visibility>('public');
  const [emThumb, setEmThumb] = useState('');
  const [emTags, setEmTags] = useState('');
  const [emSaving, setEmSaving] = useState(false);

  // Modal 4: Version History & Rollback Modal
  const [versionChart, setVersionChart] = useState<Chart | null>(null);
  const [versions, setVersions] = useState<ChartVersionItem[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);

  // Modal 5: Delete Confirmation Modal
  const [deletingChart, setDeletingChart] = useState<Chart | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const loadMyCharts = useCallback(async () => {
    if (!isConfigured || !user?.id) {
      setMyCharts([]);
      setLoadError(null);
      return;
    }
    setLoading(true);
    setLoadError(null);
    const res = await fetchCreatorStudioCharts(user.id);
    setMyCharts(res.charts);
    if (res.error) setLoadError(res.error);
    setLoading(false);
  }, [isConfigured, user?.id]);

  useEffect(() => {
    void loadMyCharts();
  }, [loadMyCharts, refreshSignal]);

  const filteredCharts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return myCharts.filter((c) => {
      if (visibilityFilter !== 'all' && c.visibility !== visibilityFilter) return false;
      if (!q) return true;
      const hay = [
        c.title,
        c.song?.title || '',
        c.song?.artist || '',
        c.description || '',
        ...(c.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [myCharts, query, visibilityFilter]);

  const songGroups = useMemo(() => groupChartsBySong(filteredCharts), [filteredCharts]);
  const { draftsBySongId, standaloneDrafts } = useMemo(
    () => partitionDraftsForStudioGroups(songGroups, drafts),
    [drafts, songGroups]
  );

  const totals = useMemo(() => {
    const uniqueSongs = new Set(myCharts.map((c) => c.songId || c.id)).size;
    const plays = myCharts.reduce((acc, c) => acc + (c.playCount || 0), 0);
    const likes = myCharts.reduce((acc, c) => acc + (c.likeCount || 0), 0);
    return {
      songs: uniqueSongs,
      sheets: myCharts.length,
      plays,
      likes,
    };
  }, [myCharts]);

  // --- Handlers ---

  const handleOpenPublishedInEditor = async (chart: Chart) => {
    setBusyChartId(chart.id);
    try {
      const full = await fetchChartWithNotes(chart.id);
      if (!full) {
        pushToast('error', '채보를 불러오지 못했습니다', '잠시 후 다시 시도해 주세요.');
        return;
      }
      onOpenInEditor(full);
    } finally {
      setBusyChartId(null);
    }
  };

  const handlePlaytestPublished = async (chart: Chart) => {
    setBusyChartId(chart.id);
    try {
      const full = await fetchChartWithNotes(chart.id);
      if (!full || full.notes.length === 0) {
        pushToast('warning', '플레이할 노트가 없습니다', '에디터에서 노트를 배치해 주세요.');
        return;
      }
      onPlaytestChart(full);
    } finally {
      setBusyChartId(null);
    }
  };

  const handleCopyShareLink = (chartId: string) => {
    const url = `${window.location.origin}${window.location.pathname}#/song/${encodeURIComponent(chartId)}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedId(chartId);
    pushToast('info', '공유 링크를 복사했습니다');
    window.setTimeout(() => setCopiedId((prev) => (prev === chartId ? null : prev)), 1800);
  };

  const openAddDifficultyModal = (group: StudioSongGroup, cloneChartId?: string) => {
    setAddDiffGroup(group);
    setAdTitle(group.title);
    const existingDiffs = new Set(group.sheets.map((s) => s.difficulty));
    const suggestedDiff: DifficultyKey =
      (['normal', 'hard', 'expert', 'easy'] as DifficultyKey[]).find((d) => !existingDiffs.has(d)) ??
      'hard';
    setAdDifficulty(suggestedDiff);
    setAdLevelRating(
      suggestedDiff === 'easy'
        ? 4
        : suggestedDiff === 'normal'
          ? 8
          : suggestedDiff === 'hard'
            ? 14
            : 18
    );
    const refSheet = group.sheets.find((s) => s.id === cloneChartId) ?? group.sheets[0];
    setAdKeyCount(refSheet?.keyCount ?? 4);
    setAdStartMode(cloneChartId ? 'clone' : 'ai');
    setAdCloneSourceId(cloneChartId ?? group.sheets[0]?.id ?? '');
  };

  const handleConfirmAddDifficulty = async () => {
    if (!addDiffGroup || adSubmitting) return;
    const baseSheet = addDiffGroup.sheets[0];
    if (!baseSheet) return;

    if (adStartMode === 'ai') {
      const targetGroup = addDiffGroup;
      setAddDiffGroup(null);
      onOpenNewDifficultyInAi({
        songId: targetGroup.songId,
        songTitle: targetGroup.title,
        chartTitle: adTitle.trim() || targetGroup.title,
        artist: targetGroup.artist,
        bpm: baseSheet.bpm,
        durationSec: Math.max(15, Math.round(baseSheet.endTimeSec - baseSheet.startTimeSec)),
        keyCount: adKeyCount,
        difficulty: adDifficulty,
        levelRating: adLevelRating,
        startTimeSec: baseSheet.startTimeSec,
        youtubeUrl: targetGroup.youtubeUrl,
        youtubeId: targetGroup.youtubeId,
        thumbnailUrl: targetGroup.coverUrl,
        tags: baseSheet.tags,
        sourceSong: baseSheet.song,
      });
      pushToast(
        'info',
        '기존 곡 정보로 자동 생성을 준비했습니다',
        `${targetGroup.title} · ${DIFFICULTY_META[adDifficulty].label} ${adKeyCount}K`
      );
      return;
    }

    setAdSubmitting(true);
    try {
      let cloneSource: Chart | null = null;
      if (adStartMode === 'clone' && adCloneSourceId) {
        cloneSource = await fetchChartWithNotes(adCloneSourceId);
      }
      const nextDraft = prepareNewDifficultyDraft(baseSheet, {
        title: adTitle.trim() || addDiffGroup.title,
        difficulty: adDifficulty,
        levelRating: adLevelRating,
        keyCount: adKeyCount,
        cloneNotesFrom: cloneSource,
      });
      setAddDiffGroup(null);
      onOpenNewDifficultyInEditor(nextDraft);
      pushToast(
        'success',
        cloneSource ? '기존 시트를 복제해 새 난이도를 준비했습니다' : '새 난이도 시트를 생성했습니다',
        `${nextDraft.title} · ${DIFFICULTY_META[nextDraft.difficulty].label} ${nextDraft.keyCount}K`
      );
    } catch (err) {
      pushToast(
        'error',
        '새 난이도 준비 실패',
        err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.'
      );
    } finally {
      setAdSubmitting(false);
    }
  };

  const openQuickEditModal = (chart: Chart) => {
    setEditingMetaChart(chart);
    setEmTitle(chart.title);
    setEmDesc(chart.description || '');
    setEmDifficulty(chart.difficulty);
    setEmLevelRating(chart.levelRating);
    setEmVisibility(chart.visibility);
    setEmThumb(chart.thumbnailUrl?.startsWith('data:image/svg+xml') ? '' : chart.thumbnailUrl || '');
    setEmTags((chart.tags || []).join(', '));
  };

  const handleSaveQuickEdit = async () => {
    if (!editingMetaChart || !user?.id || emSaving) return;
    if (!emTitle.trim()) {
      pushToast('warning', '게시물 제목을 입력해 주세요');
      return;
    }
    setEmSaving(true);
    try {
      const updated = await updatePublishedChartMetadata(editingMetaChart.id, user.id, {
        title: emTitle.trim(),
        description: emDesc.trim(),
        difficulty: emDifficulty,
        levelRating: emLevelRating,
        visibility: emVisibility,
        thumbnailUrl: emThumb.trim() || undefined,
        tags: emTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setMyCharts((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setEditingMetaChart(null);
      onCatalogChanged?.();
      pushToast('success', '게시물 정보를 수정했습니다', updated.title);
    } catch (err) {
      pushToast('error', '수정 실패', err instanceof Error ? err.message : undefined);
    } finally {
      setEmSaving(false);
    }
  };

  const openVersionModal = async (chart: Chart) => {
    setVersionChart(chart);
    setVersions([]);
    setVersionsLoading(true);
    try {
      const list = await fetchChartVersions(chart.id, true);
      setVersions(list);
    } finally {
      setVersionsLoading(false);
    }
  };

  const handleRestoreVersionToEditor = async (ver: ChartVersionItem) => {
    if (!versionChart) return;
    const full = (await fetchChartWithNotes(versionChart.id)) ?? versionChart;
    const restoredNotes = ver.notesSnapshot ?? full.notes;
    const restoredChart: Chart = {
      ...structuredClone(full),
      notes: restoredNotes,
      noteCount: restoredNotes.length,
    };
    setVersionChart(null);
    onOpenInEditor(restoredChart);
    pushToast(
      'info',
      `v${ver.version} 스냅샷을 에디터로 불러왔습니다`,
      '수정 후 게시하면 새 버전으로 저장됩니다.'
    );
  };

  const handleConfirmDelete = async () => {
    if (!deletingChart || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await deletePublishedChart(deletingChart.id, session?.access_token);
      setMyCharts((prev) => prev.filter((c) => c.id !== deletingChart.id));
      pushToast('success', '게시물을 삭제했습니다', deletingChart.title);
      setDeletingChart(null);
      onCatalogChanged?.();
    } catch (err) {
      pushToast('error', '삭제 실패', err instanceof Error ? err.message : undefined);
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleFetchNewSongYt = async (rawUrl: string) => {
    const ytId = extractYouTubeId(rawUrl);
    if (!ytId) return;
    setNsLoadingYt(true);
    try {
      const meta = await fetchYouTubeMetadata(rawUrl);
      setNsSongTitle(meta.title);
      setNsTitle((prev) => prev || meta.title);
      setNsArtist((prev) => prev || meta.authorName);
    } catch {
      // keep manual entry
    } finally {
      setNsLoadingYt(false);
    }
  };

  const handleConfirmNewSong = () => {
    const cleanSongTitle = nsSongTitle.trim() || nsTitle.trim() || '새 리듬게임 맵';
    const cleanChartTitle = nsTitle.trim() || cleanSongTitle;
    const ytId = extractYouTubeId(nsYoutubeUrl) ?? undefined;
    const now = new Date().toISOString();
    const songId = uid('song');
    const thumb = ytId
      ? getYouTubeThumbnailUrl(ytId, 'hq')
      : generateCoverDataUrl(cleanSongTitle, '#38BDF8', '#A78BFA');
    const dur = Math.max(15, Math.min(600, Math.round(nsDurationSec || 120)));

    const draft: Chart = {
      id: uid('draft'),
      songId,
      song: {
        id: songId,
        title: cleanSongTitle,
        artist: nsArtist.trim() || profile.username || 'Unknown Artist',
        coverUrl: thumb,
        youtubeUrl: nsYoutubeUrl.trim() || undefined,
        youtubeId: ytId,
        durationSec: dur,
        bpm: Math.max(40, Math.min(300, Math.round(nsBpm || 128))),
        tags: ['custom'],
        createdAt: now,
      },
      creatorId: user?.id ?? 'local-guest',
      creatorName: profile.username || '나',
      title: cleanChartTitle,
      description: '',
      difficulty: nsDifficulty,
      levelRating: Math.max(1, Math.min(20, Math.round(nsLevelRating || 8))),
      keyCount: nsKeyCount,
      bpm: Math.max(40, Math.min(300, Math.round(nsBpm || 128))),
      startTimeSec: 0,
      endTimeSec: dur,
      source: 'manual',
      visibility: 'public',
      version: 1,
      thumbnailUrl: thumb,
      youtubeUrl: nsYoutubeUrl.trim() || undefined,
      youtubeId: ytId,
      tags: ['custom'],
      notes: [],
      noteCount: 0,
      playCount: 0,
      likeCount: 0,
      favoriteCount: 0,
      commentCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    setNewSongOpen(false);
    setNsYoutubeUrl('');
    setNsSongTitle('');
    setNsTitle('');
    setNsArtist('');
    onCreateNewSongInEditor(draft);
  };

  return (
    <div className="space-y-5">
      {/* Top Toolbar (Rhythm Plus V2 My Studio Command Bar) */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[210px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/40" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="내 곡, 채보 제목, 태그 검색..."
              className="w-full rounded-xl border border-white/10 bg-[#11151E] py-2 pl-9 pr-3 text-xs text-white placeholder:text-white/35 outline-none focus:border-white/25"
            />
          </div>

          <div
            ref={visFilterRef}
            className="relative inline-flex rounded-xl border border-white/10 bg-[#11151E] p-1 text-xs"
          >
            <SlidingHighlight
              containerRef={visFilterRef}
              activeKey={visibilityFilter}
              className="rounded-lg bg-white shadow-sm"
            />
            {(
              [
                { id: 'all', label: '전체' },
                { id: 'public', label: '공개' },
                { id: 'unlisted', label: '링크' },
                { id: 'private', label: '비공개' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                data-slide-active={visibilityFilter === f.id ? 'true' : undefined}
                onClick={() => setVisibilityFilter(f.id)}
                className={cn(
                  'relative z-10 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors duration-200',
                  visibilityFilter === f.id
                    ? 'text-[#090B10]'
                    : 'text-white/55 hover:text-white'
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            icon={<Plus className="h-3.5 w-3.5" />}
            onClick={() => setNewSongOpen(true)}
          >
            새 곡 만들기
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<Cpu className="h-3.5 w-3.5" />}
            onClick={onSwitchToAi}
          >
            자동 생성
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<FileJson className="h-3.5 w-3.5" />}
            onClick={onOpenJsonImport}
          >
            JSON 가져오기
          </Button>
          {isConfigured && user && (
            <button
              type="button"
              onClick={() => void loadMyCharts()}
              disabled={loading}
              aria-label="내 작품 새로고침"
              title="새로고침"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-[#11151E] text-white/60 transition hover:border-white/25 hover:text-white disabled:opacity-40"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            </button>
          )}
        </div>
      </div>

      {/* Logged-in Creator Overview Strip */}
      {isConfigured && user && myCharts.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 bv-tabular">
          {[
            { label: '등록 곡', value: `${totals.songs}` },
            { label: '게시 채보', value: `${totals.sheets}` },
            { label: '총 플레이', value: totals.plays.toLocaleString() },
            { label: '총 좋아요', value: totals.likes.toLocaleString() },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-white/[0.08] bg-[#11151E]/85 px-4 py-3"
            >
              <div className="text-[11px] text-white/45">{stat.label}</div>
              <div className="mt-0.5 font-display text-lg font-bold text-white">{stat.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Main Content Area */}
      {!isConfigured || !user ? (
        <div className="bv-panel flex flex-col items-center justify-center gap-4 px-6 py-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-white/70">
            <Layers className="h-5 w-5" />
          </div>
          <div className="max-w-md space-y-1.5">
            <h3 className="text-base font-bold text-white">커뮤니티 게시물 관리</h3>
            <p className="text-xs leading-relaxed text-white/55">
              {isConfigured
                ? '로그인하면 내가 게시한 곡과 난이도 시트를 한곳에서 수정, 버전 관리, 난이도 추가, 삭제할 수 있습니다.'
                : '현재 로컬 체험 모드입니다. Supabase 연결 및 로그인 후 커뮤니티 게시물 관리를 사용할 수 있습니다.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {isConfigured && (
              <Button
                size="sm"
                variant="primary"
                icon={<LogIn className="h-3.5 w-3.5" />}
                onClick={() => setAuthModalOpen(true)}
              >
                로그인
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => setNewSongOpen(true)}
            >
              새 곡 만들기
            </Button>
          </div>
        </div>
      ) : loading ? (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="bv-skeleton h-40 w-full rounded-2xl" />
          ))}
        </div>
      ) : loadError ? (
        <div className="bv-panel flex flex-col items-center gap-3 p-8 text-center">
          <p className="text-sm text-[#FDA4AF]">{loadError}</p>
          <Button size="sm" variant="secondary" onClick={() => void loadMyCharts()}>
            다시 시도
          </Button>
        </div>
      ) : songGroups.length === 0 ? (
        <div className="bv-panel flex flex-col items-center justify-center gap-4 px-6 py-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-white/60">
            <Music2 className="h-5 w-5" />
          </div>
          <div className="max-w-md space-y-1">
            <h3 className="text-base font-bold text-white">
              {myCharts.length === 0
                ? '아직 커뮤니티에 게시한 곡이 없습니다'
                : '조건에 맞는 게시물이 없습니다'}
            </h3>
            <p className="text-xs text-white/55">
              {myCharts.length === 0
                ? '새 곡을 직접 만들거나 자동 생성으로 채보를 만든 뒤 게시해 보세요.'
                : '검색어 또는 공개 범위 필터를 변경해 보세요.'}
            </p>
          </div>
          {myCharts.length === 0 && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="primary"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => setNewSongOpen(true)}
              >
                새 곡 만들기
              </Button>
              <Button size="sm" variant="secondary" onClick={onSwitchToAi}>
                자동 생성
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {songGroups.map((group) => {
            const primarySheet = group.sheets[0];
            return (
              <div
                key={group.songId}
                className="overflow-hidden rounded-2xl border border-white/[0.09] bg-[#11151E]/90"
              >
                {/* Song Header Row (Rhythm Plus V2 Song Group) */}
                <div className="flex flex-col gap-3 border-b border-white/[0.07] bg-black/25 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3.5">
                    <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-black">
                      <img
                        src={group.coverUrl}
                        alt={group.title}
                        className="h-full w-full object-cover"
                      />
                      {group.youtubeId && (
                        <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 py-0.5 text-[9px] font-bold text-white/85">
                          YT
                        </span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-base font-bold text-white">{group.title}</h3>
                        <span className="rounded-md bg-white/[0.07] px-2 py-0.5 font-display text-[10px] font-semibold text-white/70 bv-tabular">
                          채보 {group.sheets.length}개
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-white/55 bv-tabular">
                        <span className="truncate">{group.artist}</span>
                        <span>{group.bpm} BPM</span>
                        <span>{formatTime(group.durationSec)}</span>
                        <span className="inline-flex items-center gap-1">
                          <Play className="h-3 w-3" /> {group.totalPlays.toLocaleString()}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Heart className="h-3 w-3" /> {group.totalLikes.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<FolderPlus className="h-3.5 w-3.5" />}
                      onClick={() => openAddDifficultyModal(group)}
                    >
                      난이도 추가
                    </Button>
                    {onOpenSongDetail && primarySheet && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<ExternalLink className="h-3.5 w-3.5" />}
                        onClick={() => onOpenSongDetail(primarySheet)}
                      >
                        곡 페이지
                      </Button>
                    )}
                  </div>
                </div>

                {/* Sheets (Difficulties) List */}
                <div className="divide-y divide-white/[0.06]">
                  {group.sheets.map((sheet) => {
                    const vis = VISIBILITY_META[sheet.visibility] ?? VISIBILITY_META.public;
                    const VisIcon = vis.icon;
                    const isBusy = busyChartId === sheet.id;
                    return (
                      <div
                        key={sheet.id}
                        className="flex flex-col gap-3 px-4 py-3.5 transition hover:bg-white/[0.02] lg:flex-row lg:items-center lg:justify-between"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <DifficultyBadge
                              difficulty={sheet.difficulty}
                              rating={sheet.levelRating}
                            />
                            <span className="rounded-md border border-white/10 bg-black/40 px-2 py-0.5 font-display text-[11px] font-bold text-white/85">
                              {sheet.keyCount}K
                            </span>
                            <span className="rounded-md border border-white/10 bg-white/[0.05] px-2 py-0.5 font-display text-[10px] font-bold text-white/80 bv-tabular">
                              v{sheet.version}
                            </span>
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold',
                                vis.className
                              )}
                            >
                              <VisIcon className="h-2.5 w-2.5" />
                              {vis.label}
                            </span>
                            <SourceBadge source={sheet.source} />
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                            <span className="truncate font-semibold text-white/90">
                              {sheet.title}
                            </span>
                            <span className="text-white/45 bv-tabular">
                              노트 {sheet.noteCount}개 · 플레이 {sheet.playCount} · 좋아요{' '}
                              {sheet.likeCount} ·{' '}
                              {new Date(sheet.updatedAt || sheet.createdAt).toLocaleDateString(
                                'ko-KR'
                              )}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={isBusy}
                            icon={
                              isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Edit3 className="h-3.5 w-3.5" />
                              )
                            }
                            onClick={() => void handleOpenPublishedInEditor(sheet)}
                          >
                            채보 수정
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<Settings2 className="h-3.5 w-3.5" />}
                            onClick={() => openQuickEditModal(sheet)}
                          >
                            정보
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<History className="h-3.5 w-3.5" />}
                            onClick={() => void openVersionModal(sheet)}
                          >
                            버전
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<Copy className="h-3.5 w-3.5" />}
                            title="이 채보를 복제해 새 난이도 추가"
                            onClick={() => openAddDifficultyModal(group, sheet.id)}
                          >
                            복제
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={isBusy}
                            icon={<Play className="h-3.5 w-3.5" />}
                            onClick={() => void handlePlaytestPublished(sheet)}
                          >
                            플레이
                          </Button>
                          <button
                            type="button"
                            onClick={() => handleCopyShareLink(sheet.id)}
                            title="공유 링크 복사"
                            aria-label="공유 링크 복사"
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-white/60 transition hover:border-white/25 hover:text-white"
                          >
                            {copiedId === sheet.id ? (
                              <Check className="h-3.5 w-3.5 text-[#34D399]" />
                            ) : (
                              <Link2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingChart(sheet)}
                            title="게시물 삭제"
                            aria-label="게시물 삭제"
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-white/55 transition hover:border-[#F43F5E]/40 hover:bg-[#F43F5E]/10 hover:text-[#FDA4AF]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {/* Linked Unpublished New-Difficulty Drafts Saved Under This Song */}
                  {(draftsBySongId[group.songId] ?? []).map((draft) => (
                    <div
                      key={draft.id}
                      className="flex flex-col gap-3 bg-[#FBBF24]/[0.04] px-4 py-3.5 transition hover:bg-[#FBBF24]/[0.07] lg:flex-row lg:items-center lg:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <DifficultyBadge
                            difficulty={draft.difficulty}
                            rating={draft.levelRating}
                          />
                          <span className="rounded-md border border-white/10 bg-black/40 px-2 py-0.5 font-display text-[11px] font-bold text-white/85">
                            {draft.keyCount}K
                          </span>
                          <span className="rounded-md border border-[#FBBF24]/35 bg-[#FBBF24]/12 px-2 py-0.5 text-[10px] font-bold text-[#FDE68A]">
                            임시 저장 · 미게시
                          </span>
                          <SourceBadge source={draft.source} />
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                          <span className="truncate font-semibold text-white/90">
                            {draft.title}
                          </span>
                          <span className="text-white/45 bv-tabular">
                            노트 {draft.notes.length}개 · 저장{' '}
                            {new Date(draft.updatedAt || draft.createdAt).toLocaleString('ko-KR')}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<Edit3 className="h-3.5 w-3.5" />}
                          onClick={() => onOpenInEditor(draft)}
                        >
                          이어서 편집
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<Cpu className="h-3.5 w-3.5" />}
                          onClick={() =>
                            onOpenNewDifficultyInAi({
                              songId: group.songId,
                              songTitle: group.title,
                              chartTitle: draft.title,
                              artist: group.artist,
                              bpm: draft.bpm,
                              durationSec: Math.max(
                                15,
                                Math.round(draft.endTimeSec - draft.startTimeSec)
                              ),
                              keyCount: draft.keyCount,
                              difficulty: draft.difficulty,
                              levelRating: draft.levelRating,
                              startTimeSec: draft.startTimeSec,
                              youtubeUrl: draft.youtubeUrl || group.youtubeUrl,
                              youtubeId: draft.youtubeId || group.youtubeId,
                              thumbnailUrl: draft.thumbnailUrl || group.coverUrl,
                              tags: draft.tags,
                              sourceSong: draft.song ?? group.sheets[0]?.song,
                              existingDraftId: draft.id,
                            })
                          }
                        >
                          AI 자동 생성
                        </Button>
                        {draft.notes.length > 0 && (
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<Play className="h-3.5 w-3.5" />}
                            onClick={() => onPlaytestChart(draft)}
                          >
                            플레이
                          </Button>
                        )}
                        {onDeleteDraft && (
                          <button
                            type="button"
                            onClick={() => onDeleteDraft(draft.id)}
                            title="임시 저장 삭제"
                            aria-label="임시 저장 삭제"
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-white/55 transition hover:border-[#F43F5E]/40 hover:bg-[#F43F5E]/10 hover:text-[#FDA4AF]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Bridge to Standalone Local Drafts */}
      {standaloneDrafts.length > 0 && (
        <div className="space-y-2.5 border-t border-white/[0.07] pt-5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-white/75">
              미게시 로컬 임시 저장 ({standaloneDrafts.length})
            </span>
            <span className="text-[11px] text-white/40">브라우저 로컬 저장 · 게시 전</span>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {standaloneDrafts.slice(0, 6).map((d) => {
              const linked = isLinkedNewDifficultyDraft(d);
              return (
                <div
                  key={d.id}
                  className="flex items-center justify-between gap-2.5 rounded-xl border border-white/[0.08] bg-[#11151E]/75 p-3 transition hover:border-white/20 hover:bg-white/[0.04]"
                >
                  <button
                    type="button"
                    onClick={() => onOpenInEditor(d)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <DifficultyBadge difficulty={d.difficulty} rating={d.levelRating} />
                      <span className="font-display text-[10px] font-bold text-white/65">
                        {d.keyCount}K
                      </span>
                      {linked && (
                        <span className="rounded bg-[#34D399]/15 px-1.5 py-0.5 text-[9px] font-bold text-[#34D399]">
                          기존 곡 연결
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate text-xs font-bold text-white">{d.title}</div>
                    <div className="text-[11px] text-white/45 bv-tabular">
                      {d.bpm} BPM · 노트 {d.notes.length}개
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      title="자동 생성으로 채우기"
                      onClick={() =>
                        onOpenNewDifficultyInAi({
                          songId: d.songId,
                          songTitle: d.song?.title || d.title,
                          chartTitle: d.title,
                          artist: d.song?.artist || profile.username || 'Unknown Artist',
                          bpm: d.bpm,
                          durationSec: Math.max(15, Math.round(d.endTimeSec - d.startTimeSec)),
                          keyCount: d.keyCount,
                          difficulty: d.difficulty,
                          levelRating: d.levelRating,
                          startTimeSec: d.startTimeSec,
                          youtubeUrl: d.youtubeUrl,
                          youtubeId: d.youtubeId,
                          thumbnailUrl: d.thumbnailUrl,
                          tags: d.tags,
                          sourceSong: d.song,
                          existingDraftId: d.id,
                        })
                      }
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-black/35 text-white/60 transition hover:border-white/25 hover:text-white"
                    >
                      <Cpu className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="에디터에서 편집"
                      onClick={() => onOpenInEditor(d)}
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-black/35 text-white/60 transition hover:border-white/25 hover:text-white"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 1: CREATE NEW SONG WIZARD (Rhythm Plus V2 style)              */}
      {/* =================================================================== */}
      <Modal
        open={newSongOpen}
        onClose={() => setNewSongOpen(false)}
        title="새 곡 만들기"
        subtitle="음원(YouTube)과 기본 정보를 설정한 뒤 에디터에서 바로 채보를 제작합니다."
        maxWidth="max-w-lg"
      >
        <div className="space-y-4 text-xs">
          <div className="space-y-1.5">
            <span className="flex items-center gap-1.5 font-semibold text-white/80">
              <Youtube className="h-3.5 w-3.5 text-[#FB7185]" /> YouTube URL (선택)
            </span>
            <div className="flex gap-2">
              <input
                type="url"
                value={nsYoutubeUrl}
                onChange={(e) => {
                  const val = e.target.value;
                  setNsYoutubeUrl(val);
                  if (extractYouTubeId(val)) void handleFetchNewSongYt(val);
                }}
                placeholder="https://www.youtube.com/watch?v=..."
                className="flex-1 rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-xs text-white placeholder:text-white/35 outline-none focus:border-white/30"
              />
              <Button
                size="sm"
                variant="secondary"
                loading={nsLoadingYt}
                onClick={() => void handleFetchNewSongYt(nsYoutubeUrl)}
              >
                불러오기
              </Button>
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-white/60">곡 대제목 (YouTube 음악 이름 / 파일명)</span>
            <input
              value={nsSongTitle}
              onChange={(e) => setNsSongTitle(e.target.value)}
              placeholder="YouTube 연결 시 자동 입력 (예: Midnight Groove)"
              className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-white/30"
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-white/60">채보 제목 (난이도 시트명)</span>
              <input
                value={nsTitle}
                onChange={(e) => setNsTitle(e.target.value)}
                placeholder="비워두면 곡 대제목과 동일"
                className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-white/30"
              />
            </label>
            <label className="space-y-1">
              <span className="text-white/60">아티스트</span>
              <input
                value={nsArtist}
                onChange={(e) => setNsArtist(e.target.value)}
                placeholder="예: Composer Name"
                className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-white/30"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-white/60">BPM</span>
              <input
                type="number"
                min={40}
                max={300}
                value={nsBpm}
                onChange={(e) => setNsBpm(Number(e.target.value) || 128)}
                className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 font-display text-xs text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-white/60">길이 (초)</span>
              <input
                type="number"
                min={15}
                max={600}
                value={nsDurationSec}
                onChange={(e) => setNsDurationSec(Number(e.target.value) || 120)}
                className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 font-display text-xs text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-white/60">레벨 (1~20)</span>
              <input
                type="number"
                min={1}
                max={20}
                value={nsLevelRating}
                onChange={(e) => setNsLevelRating(Number(e.target.value) || 8)}
                className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 font-display text-xs text-white"
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <span className="text-white/60">키 모드</span>
              <div className="grid grid-cols-4 gap-1.5">
                {KEY_COUNT_OPTIONS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setNsKeyCount(k)}
                    className={cn(
                      'rounded-lg border py-1.5 font-display text-xs font-bold transition',
                      nsKeyCount === k
                        ? 'border-white/30 bg-white/14 text-white'
                        : 'border-white/10 bg-black/35 text-white/55 hover:text-white'
                    )}
                  >
                    {k}K
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <span className="text-white/60">난이도</span>
              <div className="grid grid-cols-4 gap-1.5">
                {(['easy', 'normal', 'hard', 'expert'] as DifficultyKey[]).map((d) => {
                  const meta = DIFFICULTY_META[d];
                  const active = nsDifficulty === d;
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setNsDifficulty(d)}
                      style={{
                        borderColor: active ? meta.color : undefined,
                        backgroundColor: active ? meta.bg : undefined,
                        color: active ? meta.color : undefined,
                      }}
                      className={cn(
                        'rounded-lg border py-1.5 text-[11px] font-bold transition',
                        !active && 'border-white/10 bg-black/35 text-white/55'
                      )}
                    >
                      {meta.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setNewSongOpen(false)}>
              취소
            </Button>
            <Button variant="primary" onClick={handleConfirmNewSong}>
              에디터에서 시작
            </Button>
          </div>
        </div>
      </Modal>

      {/* =================================================================== */}
      {/* MODAL 2: ADD DIFFICULTY / CLONE SHEET TO EXISTING SONG              */}
      {/* =================================================================== */}
      <Modal
        open={Boolean(addDiffGroup)}
        onClose={() => setAddDiffGroup(null)}
        title="새 난이도 시트 추가"
        subtitle={
          addDiffGroup
            ? `${addDiffGroup.title} — 같은 곡에 다른 난이도나 키 모드 채보를 추가합니다.`
            : undefined
        }
        maxWidth="max-w-lg"
      >
        {addDiffGroup && (
          <div className="space-y-4 text-xs">
            <label className="block space-y-1">
              <span className="text-white/60">채보 제목</span>
              <input
                value={adTitle}
                onChange={(e) => setAdTitle(e.target.value)}
                className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-white/30"
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="text-white/60">난이도</span>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['easy', 'normal', 'hard', 'expert'] as DifficultyKey[]).map((d) => {
                    const meta = DIFFICULTY_META[d];
                    const active = adDifficulty === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setAdDifficulty(d)}
                        style={{
                          borderColor: active ? meta.color : undefined,
                          backgroundColor: active ? meta.bg : undefined,
                          color: active ? meta.color : undefined,
                        }}
                        className={cn(
                          'rounded-lg border py-1.5 text-[11px] font-bold transition',
                          !active && 'border-white/10 bg-black/35 text-white/55'
                        )}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <span className="text-white/60">키 모드</span>
                  <select
                    value={adKeyCount}
                    onChange={(e) => setAdKeyCount(Number(e.target.value) as KeyCount)}
                    className="w-full rounded-xl border border-white/12 bg-black/50 px-2.5 py-1.5 font-display text-xs text-white"
                  >
                    {KEY_COUNT_OPTIONS.map((k) => (
                      <option key={k} value={k}>
                        {k}K
                      </option>
                    ))}
                  </select>
                </div>
                <label className="space-y-1.5">
                  <span className="text-white/60">레벨 (1~20)</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={adLevelRating}
                    onChange={(e) => setAdLevelRating(Number(e.target.value) || 10)}
                    className="w-full rounded-xl border border-white/12 bg-black/40 px-2.5 py-1.5 font-display text-xs text-white"
                  />
                </label>
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-white/60">제작 방식</span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'ai',
                      label: 'AI 자동 생성',
                      desc: '곡 정보 자동 연결',
                      icon: Cpu,
                    },
                    {
                      id: 'blank',
                      label: '빈 채보',
                      desc: '에디터에서 직접 제작',
                      icon: Music2,
                    },
                    {
                      id: 'clone',
                      label: '기존 시트 복제',
                      desc: '노트 복사 후 수정',
                      icon: Copy,
                    },
                  ] as const
                ).map((mode) => {
                  const Icon = mode.icon;
                  const active = adStartMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setAdStartMode(mode.id)}
                      className={cn(
                        'flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition',
                        active
                          ? 'border-white/30 bg-white/14 text-white'
                          : 'border-white/10 bg-black/35 text-white/60 hover:border-white/20 hover:text-white'
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span className="font-bold">{mode.label}</span>
                      <span className="text-[10px] text-white/50">{mode.desc}</span>
                    </button>
                  );
                })}
              </div>

              {adStartMode === 'clone' && (
                <select
                  value={adCloneSourceId}
                  onChange={(e) => setAdCloneSourceId(e.target.value)}
                  className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
                >
                  {addDiffGroup.sheets.map((s) => (
                    <option key={s.id} value={s.id}>
                      복제 대상 — {DIFFICULTY_META[s.difficulty].label} Lv.{s.levelRating} (
                      {s.keyCount}K · {s.noteCount} 노트)
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setAddDiffGroup(null)}>
                취소
              </Button>
              <Button
                variant="primary"
                loading={adSubmitting}
                icon={adStartMode === 'ai' ? <Cpu className="h-3.5 w-3.5" /> : undefined}
                onClick={() => void handleConfirmAddDifficulty()}
              >
                {adStartMode === 'ai' ? '자동 생성으로 이동' : '에디터에서 편집 시작'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* =================================================================== */}
      {/* MODAL 3: QUICK EDIT PUBLISHED METADATA                              */}
      {/* =================================================================== */}
      <Modal
        open={Boolean(editingMetaChart)}
        onClose={() => setEditingMetaChart(null)}
        title="게시물 정보 수정"
        subtitle="채보 노트 없이 제목, 설명, 난이도, 공개 범위, 썸네일을 바로 수정합니다."
        maxWidth="max-w-lg"
      >
        {editingMetaChart && (
          <div className="space-y-4 text-xs">
            <label className="block space-y-1">
              <span className="text-white/60">맵 제목</span>
              <input
                value={emTitle}
                onChange={(e) => setEmTitle(e.target.value)}
                className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-white/30"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-white/60">설명</span>
              <textarea
                rows={3}
                value={emDesc}
                onChange={(e) => setEmDesc(e.target.value)}
                className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-white/30"
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="text-white/60">난이도</span>
                <div className="grid grid-cols-4 gap-1">
                  {(['easy', 'normal', 'hard', 'expert'] as DifficultyKey[]).map((d) => {
                    const meta = DIFFICULTY_META[d];
                    const active = emDifficulty === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setEmDifficulty(d)}
                        style={{
                          borderColor: active ? meta.color : undefined,
                          backgroundColor: active ? meta.bg : undefined,
                          color: active ? meta.color : undefined,
                        }}
                        className={cn(
                          'rounded-lg border py-1.5 text-[11px] font-bold transition',
                          !active && 'border-white/10 bg-black/35 text-white/55'
                        )}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className="space-y-1">
                <span className="text-white/60">레벨 (1~20)</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={emLevelRating}
                  onChange={(e) => setEmLevelRating(Number(e.target.value) || 5)}
                  className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 font-display text-xs text-white"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <span className="text-white/60">공개 범위</span>
              <div className="grid grid-cols-3 gap-2">
                {(['public', 'unlisted', 'private'] as Visibility[]).map((v) => {
                  const meta = VISIBILITY_META[v];
                  const Icon = meta.icon;
                  const active = emVisibility === v;
                  return (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setEmVisibility(v)}
                      className={cn(
                        'flex items-center justify-center gap-1.5 rounded-xl border py-2 font-semibold transition',
                        active
                          ? 'border-white/30 bg-white/14 text-white'
                          : 'border-white/10 bg-black/35 text-white/55 hover:text-white'
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {meta.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-white/60">태그 (쉼표 구분)</span>
              <input
                value={emTags}
                onChange={(e) => setEmTags(e.target.value)}
                className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-xs text-white"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-white/60">썸네일 URL</span>
              <input
                value={emThumb}
                onChange={(e) => setEmThumb(e.target.value)}
                className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-xs text-white"
              />
              {resolveThumbnailUrl(emThumb, editingMetaChart.youtubeId) && (
                <img
                  src={resolveThumbnailUrl(emThumb, editingMetaChart.youtubeId)!}
                  alt="썸네일"
                  className="mt-2 h-24 w-full rounded-xl border border-white/10 object-cover"
                />
              )}
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setEditingMetaChart(null)}>
                취소
              </Button>
              <Button
                variant="primary"
                loading={emSaving}
                onClick={() => void handleSaveQuickEdit()}
              >
                저장
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* =================================================================== */}
      {/* MODAL 4: VERSION HISTORY & ROLLBACK (Rhythm Plus V2 style)          */}
      {/* =================================================================== */}
      <Modal
        open={Boolean(versionChart)}
        onClose={() => setVersionChart(null)}
        title="버전 히스토리"
        subtitle={
          versionChart
            ? `${versionChart.title} · 현재 v${versionChart.version}`
            : undefined
        }
        maxWidth="max-w-lg"
      >
        {versionChart && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-between rounded-xl border border-white/10 bg-black/35 p-3">
              <div>
                <div className="font-semibold text-white">새 버전 만들기</div>
                <div className="text-[11px] text-white/50">
                  최신 채보(v{versionChart.version})를 에디터로 열어 v{versionChart.version + 1}로
                  업데이트합니다.
                </div>
              </div>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  const target = versionChart;
                  setVersionChart(null);
                  void handleOpenPublishedInEditor(target);
                }}
              >
                v{versionChart.version + 1} 편집
              </Button>
            </div>

            {versionsLoading ? (
              <div className="flex items-center justify-center py-8 text-white/50">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 버전 기록 불러오는 중...
              </div>
            ) : versions.length === 0 ? (
              <div className="rounded-xl border border-white/[0.08] bg-black/25 p-6 text-center text-white/50">
                저장된 버전 스냅샷이 없습니다.
              </div>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {versions.map((ver) => (
                  <div
                    key={ver.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-black/30 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-display font-bold text-white bv-tabular">
                          v{ver.version}
                        </span>
                        {ver.version === versionChart.version && (
                          <span className="rounded bg-[#34D399]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#34D399]">
                            현재
                          </span>
                        )}
                        <span className="text-[11px] text-white/45 bv-tabular">
                          노트 {ver.noteCount}개 ·{' '}
                          {new Date(ver.createdAt).toLocaleString('ko-KR')}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-white/75">{ver.summary}</div>
                    </div>

                    {ver.notesSnapshot && ver.notesSnapshot.length > 0 && (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<RotateCcw className="h-3 w-3" />}
                        onClick={() => void handleRestoreVersionToEditor(ver)}
                      >
                        불러오기
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* =================================================================== */}
      {/* MODAL 5: DELETE CONFIRMATION                                        */}
      {/* =================================================================== */}
      <Modal
        open={Boolean(deletingChart)}
        onClose={() => setDeletingChart(null)}
        title="게시물 삭제"
        subtitle="삭제된 게시물과 노트 기록은 복구할 수 없습니다."
        maxWidth="max-w-md"
      >
        {deletingChart && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#F43F5E]/30 bg-[#F43F5E]/10 p-3.5">
              <div className="flex items-center gap-2">
                <DifficultyBadge
                  difficulty={deletingChart.difficulty}
                  rating={deletingChart.levelRating}
                />
                <span className="font-display font-bold text-white">
                  {deletingChart.keyCount}K · v{deletingChart.version}
                </span>
              </div>
              <div className="mt-1.5 text-sm font-bold text-white">{deletingChart.title}</div>
              <div className="mt-0.5 text-white/65 bv-tabular">
                노트 {deletingChart.noteCount}개 · 플레이 {deletingChart.playCount} · 좋아요{' '}
                {deletingChart.likeCount}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDeletingChart(null)}>
                취소
              </Button>
              <Button
                variant="danger"
                loading={deleteBusy}
                icon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => void handleConfirmDelete()}
              >
                영구 삭제
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
