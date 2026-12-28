import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  ArrowUp,
  Bookmark,
  Check,
  CheckCircle2,
  Clock,
  Dices,
  Download,
  Edit3,
  ExternalLink,
  Flame,
  FolderPlus,
  Heart,
  ListMusic,
  MessageSquare,
  MoreVertical,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { useToast } from '../contexts/ToastContext';
import { DIFFICULTY_META, KEY_COUNT_OPTIONS } from '../data/keyLayouts';
import { BeatverseAudioEngine, sharedAudioEngine } from '../lib/audioSynth';
import {
  createPlaylist,
  deletePlaylist,
  loadFollowedCreators,
  loadPlaylists,
  pushRecentSearchQuery,
  toggleChartInPlaylist,
  toggleFollowedCreator,
  type UserPlaylist,
} from '../lib/localStore';
import {
  buildPersonalizedRecommendations,
  computeChartNps,
  groupChartsIntoSongSets,
  matchesSourceScope,
  scorePopularGroup,
  scoreSearchRelevance,
  type PlayCatalogTab,
  type PlaySearchIntent,
  type PopularPeriod,
  type SongGroupItem,
  type SourceScope,
} from '../lib/recommendations';
import { formatNumber, formatRelativeDate, formatTime } from '../lib/utils';
import { extractYouTubeId } from '../lib/youtube';
import { addComment, deleteOwnComment, fetchComments } from '../services/repository';
import { adminDeleteCommentApi } from '../services/apiClient';
import type { CommentItem } from '../types/database';
import type { Chart, DifficultyKey, KeyCount, PlayResult } from '../types/game';
import { YouTubeBackground, type YouTubePlayerHandle } from '../components/game/YouTubeBackground';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ChartArtwork } from '../components/ui/ChartArtwork';
import { SourceBadge } from '../components/ui/Badge';

type SortKey = 'relevance' | 'latest' | 'popular' | 'plays' | 'likes' | 'bpm';

const CATALOG_TABS: {
  id: PlayCatalogTab;
  label: string;
  icon: typeof Star;
  accent: string;
}[] = [
  { id: 'recommend', label: '추천', icon: Star, accent: '#FFE066' },
  { id: 'favorites', label: '즐겨찾기', icon: Heart, accent: '#FF5E9C' },
  { id: 'following', label: '팔로잉', icon: Users, accent: '#C084FC' },
  { id: 'popular', label: '인기곡', icon: Flame, accent: '#FF8A3D' },
  { id: 'all', label: '모든 곡', icon: Search, accent: '#00D9FF' },
];

const POPULAR_PERIODS: { id: PopularPeriod; label: string }[] = [
  { id: 'realtime', label: '실시간' },
  { id: 'today', label: '오늘' },
  { id: 'week', label: '이번 주' },
  { id: 'month', label: '이번 달' },
  { id: 'rising', label: '급상승' },
];

const SOURCE_SCOPE_LABELS: { id: SourceScope; label: string }[] = [
  { id: 'all', label: '전체 곡' },
  { id: 'official', label: '공식 오리지널' },
  { id: 'community', label: '플레이어 제작' },
  { id: 'ai', label: 'Gemini AI' },
];

const SORT_LABELS: Record<SortKey, string> = {
  relevance: '관련도순',
  latest: '날짜',
  popular: '인기순',
  plays: '플레이순',
  likes: '좋아요순',
  bpm: 'BPM순',
};

function DensityBars({ nps }: { nps: number }) {
  const filled = Math.max(1, Math.min(5, Math.round(nps / 1.15)));
  const colors = ['#2DE0A0', '#00D9FF', '#FFE066', '#FF8A3D', '#FF4F7D'];
  return (
    <span className="inline-flex items-end gap-[2px]" title={`초당 노트 밀도 ${nps.toFixed(1)} NPS`}>
      {[0, 1, 2, 3, 4].map((idx) => (
        <span
          key={idx}
          className="w-[2.5px] rounded-full"
          style={{
            height: `${7 + idx * 1.5}px`,
            backgroundColor: idx < filled ? colors[idx] : 'rgba(255,255,255,0.14)',
          }}
        />
      ))}
    </span>
  );
}

export function PlayPage({
  charts,
  likedIds,
  favoriteIds = [],
  recentRecords = [],
  searchIntent = null,
  onToggleLike,
  onToggleFavorite,
  onSelectChart,
  onQuickPlay,
  onEditInStudio,
  onOpenCreator,
}: {
  charts: Chart[];
  likedIds: string[];
  favoriteIds?: string[];
  recentRecords?: PlayResult[];
  searchIntent?: PlaySearchIntent | null;
  onToggleLike?: (chartId: string) => void;
  onToggleFavorite?: (chartId: string) => void;
  onSelectChart: (c: Chart) => void;
  onQuickPlay: (c: Chart) => void;
  onEditInStudio?: (c: Chart) => void;
  onOpenCreator?: (creatorId: string) => void;
}) {
  const { user, session, profile, isConfigured, setAuthModalOpen } = useAuth();
  const { settings } = useSettings();
  const { pushToast } = useToast();

  const [activeTab, setActiveTab] = useState<PlayCatalogTab>(() => searchIntent?.tab ?? 'all');
  const [popularPeriod, setPopularPeriod] = useState<PopularPeriod>('today');
  const [query, setQuery] = useState(() => searchIntent?.query ?? '');
  const [sourceScope, setSourceScope] = useState<SourceScope>(
    () => searchIntent?.sourceScope ?? 'all'
  );
  const [difficulty, setDifficulty] = useState<DifficultyKey | 'all'>('all');
  const [keyCount, setKeyCount] = useState<KeyCount | 'all'>('all');
  const [sortBy, setSortBy] = useState<SortKey>(() =>
    searchIntent?.query?.trim() ? 'relevance' : 'latest'
  );
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);

  // Personalized recommendation focus & refresh seed
  const [focusSeedChartId, setFocusSeedChartId] = useState<string | null>(
    () => searchIntent?.seedChartId ?? null
  );
  const [recJitterSeed, setRecJitterSeed] = useState(0);

  // Custom Playlists & Followed Creators state
  const [playlists, setPlaylists] = useState<UserPlaylist[]>(() => loadPlaylists());
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>(
    () => loadPlaylists()[0]?.id ?? 'pl_warmup'
  );
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);
  const [playlistMenuChartId, setPlaylistMenuChartId] = useState<string | null>(null);
  const [followedCreatorIds, setFollowedCreatorIds] = useState<string[]>(() =>
    loadFollowedCreators()
  );

  // Selected Song Group & Active Chart inside Right Inspector
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [activeInspectorChartId, setActiveInspectorChartId] = useState<string | null>(null);
  const [inspectorOpenMobile, setInspectorOpenMobile] = useState(false);
  const [inspectorCollapsedDesktop, setInspectorCollapsedDesktop] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  // Audio / YouTube Preview state
  const [previewChartId, setPreviewChartId] = useState<string | null>(null);
  const [previewYtId, setPreviewYtId] = useState<string | null>(null);
  const previewEngineRef = useRef<BeatverseAudioEngine | null>(null);
  const previewYtRef = useRef<YouTubePlayerHandle | null>(null);

  // Inline Comments inside Right Inspector
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);

  // Apply incoming searchIntent from HomePage search bar / recommendation buttons
  useEffect(() => {
    if (!searchIntent) return;
    if (searchIntent.tab) setActiveTab(searchIntent.tab);
    if (searchIntent.sourceScope) setSourceScope(searchIntent.sourceScope);
    if (typeof searchIntent.query === 'string') {
      setQuery(searchIntent.query);
      setSortBy(searchIntent.query.trim() ? 'relevance' : 'latest');
    }
    if (searchIntent.tag) {
      setQuery(`#${searchIntent.tag.replace(/^#/, '')}`);
      setSortBy('relevance');
    }
    setFocusSeedChartId(searchIntent.seedChartId ?? null);
    setInspectorCollapsedDesktop(false);
  }, [searchIntent]);

  // Track scroll for floating scroll-to-top button
  useEffect(() => {
    const onScroll = () => setShowScrollTop(window.scrollY > 360);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const stopPreview = useCallback(() => {
    previewEngineRef.current?.stop();
    previewYtRef.current?.pause();
    setPreviewChartId(null);
    setPreviewYtId(null);
  }, []);

  useEffect(() => {
    return () => {
      previewEngineRef.current?.dispose();
      previewEngineRef.current = null;
      previewYtRef.current?.pause();
    };
  }, []);

  const togglePreview = useCallback(
    (chart: Chart) => {
      if (previewChartId === chart.id) {
        stopPreview();
        return;
      }
      stopPreview();

      if (chart.song?.synthSpec) {
        if (!previewEngineRef.current) {
          previewEngineRef.current = new BeatverseAudioEngine();
        }
        previewEngineRef.current.setVolumes(settings.musicVolume, settings.sfxVolume);
        previewEngineRef.current.startSynth(chart.song.synthSpec, chart.startTimeSec || 0);
        setPreviewChartId(chart.id);
        return;
      }

      const ytId =
        chart.youtubeId ||
        chart.song?.youtubeId ||
        (chart.youtubeUrl ? extractYouTubeId(chart.youtubeUrl) : null) ||
        (chart.song?.youtubeUrl ? extractYouTubeId(chart.song.youtubeUrl) : null);

      if (ytId) {
        setPreviewChartId(chart.id);
        setPreviewYtId(ytId);
      } else {
        pushToast('info', '미리듣기 소스가 없는 채보입니다', 'PLAY! 버튼으로 바로 게임을 시작해 보세요.');
      }
    },
    [previewChartId, pushToast, settings.musicVolume, settings.sfxVolume, stopPreview]
  );

  const likedSet = useMemo(() => new Set(likedIds), [likedIds]);
  const favSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const followedSet = useMemo(() => new Set(followedCreatorIds), [followedCreatorIds]);

  // Personal best map from recentRecords
  const bestByChartId = useMemo(() => {
    const map = new Map<string, PlayResult>();
    for (const r of recentRecords) {
      const prev = map.get(r.chartId);
      if (!prev || r.score > prev.score) {
        map.set(r.chartId, r);
      }
    }
    return map;
  }, [recentRecords]);

  // Recent unique seed options for "특정 최근 플레이 곡 기준 유사곡 추천"
  const recentSeedOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: { chartId: string; title: string }[] = [];
    for (const rec of recentRecords) {
      if (seen.has(rec.chartId)) continue;
      const c = charts.find((item) => item.id === rec.chartId);
      if (!c) continue;
      seen.add(rec.chartId);
      out.push({ chartId: c.id, title: c.title });
      if (out.length >= 5) break;
    }
    return out;
  }, [charts, recentRecords]);

  // 8-Factor Personalized Recommendation Engine
  const recBundle = useMemo(
    () =>
      buildPersonalizedRecommendations({
        charts,
        recentRecords,
        likedIds,
        favoriteIds,
        followedCreatorIds,
        preferredKeyCount: settings.keyCount,
        playerLevel: profile.level,
        focusSeedChartId,
        jitterSeed: recJitterSeed,
      }),
    [
      charts,
      favoriteIds,
      focusSeedChartId,
      followedCreatorIds,
      likedIds,
      profile.level,
      recJitterSeed,
      recentRecords,
      settings.keyCount,
    ]
  );

  const selectedPlaylist = useMemo(
    () => playlists.find((p) => p.id === selectedPlaylistId) ?? playlists[0] ?? null,
    [playlists, selectedPlaylistId]
  );

  // Filter charts according to active tab, query, and filter chips
  const { songGroups, activeFilterCount } = useMemo(() => {
    const q = query.trim();
    const relevanceMap = new Map<string, number>();

    let filterCount = 0;
    if (sourceScope !== 'all') filterCount += 1;
    if (difficulty !== 'all') filterCount += 1;
    if (keyCount !== 'all') filterCount += 1;

    const playlistChartSet = new Set(selectedPlaylist?.chartIds ?? []);

    const matchingCharts = charts.filter((c) => {
      if (!matchesSourceScope(c, sourceScope)) return false;
      if (difficulty !== 'all' && c.difficulty !== difficulty) return false;
      if (keyCount !== 'all' && c.keyCount !== keyCount) return false;

      if (activeTab === 'favorites') {
        if (!favSet.has(c.id) && !likedSet.has(c.id)) return false;
      } else if (activeTab === 'following') {
        if (!followedSet.has(c.creatorId)) return false;
      } else if (activeTab === 'playlists') {
        if (!playlistChartSet.has(c.id)) return false;
      }

      if (q) {
        const rel = scoreSearchRelevance(c, q);
        if (rel <= 0) return false;
        relevanceMap.set(c.id, rel);
      } else {
        relevanceMap.set(c.id, 1);
      }
      return true;
    });

    const groups = groupChartsIntoSongSets({
      charts: matchingCharts,
      recommendationMap: recBundle.byChartId,
      relevanceMap,
    });

    groups.sort((a, b) => {
      if (activeTab === 'popular' && !q) {
        return scorePopularGroup(b, popularPeriod) - scorePopularGroup(a, popularPeriod);
      }
      if (activeTab === 'recommend' && !q) {
        return (b.recommendation?.rawScore ?? 0) - (a.recommendation?.rawScore ?? 0);
      }
      if (q && sortBy === 'relevance') {
        return (
          b.relevanceScore - a.relevanceScore ||
          (b.recommendation?.rawScore ?? 0) - (a.recommendation?.rawScore ?? 0)
        );
      }
      if (sortBy === 'plays') return b.totalPlays - a.totalPlays;
      if (sortBy === 'likes') return b.totalLikes - a.totalLikes;
      if (sortBy === 'bpm') return b.representative.bpm - a.representative.bpm;
      if (sortBy === 'popular') {
        return b.totalPlays + b.totalLikes * 3 - (a.totalPlays + a.totalLikes * 3);
      }
      return new Date(b.latestCreatedAt).getTime() - new Date(a.latestCreatedAt).getTime();
    });

    return { songGroups: groups, activeFilterCount: filterCount };
  }, [
    activeTab,
    charts,
    difficulty,
    favSet,
    followedSet,
    keyCount,
    likedSet,
    popularPeriod,
    query,
    recBundle.byChartId,
    selectedPlaylist?.chartIds,
    sortBy,
    sourceScope,
  ]);

  // Companion similar-song strip when user searched a keyword on 'all' tab
  const companionSimilarItems = useMemo(() => {
    if (activeTab !== 'all' || !query.trim()) return [];
    const shownGroupIds = new Set(songGroups.slice(0, 3).map((g) => g.representative.id));
    return recBundle.items
      .filter((item) => !shownGroupIds.has(item.chart.id))
      .slice(0, 4);
  }, [activeTab, query, recBundle.items, songGroups]);

  // Suggested creators for Following tab discovery
  const suggestedCreators = useMemo(() => {
    const map = new Map<
      string,
      { creatorId: string; creatorName: string; chartCount: number; totalLikes: number; isBuiltin: boolean }
    >();
    for (const c of charts) {
      const prev = map.get(c.creatorId);
      map.set(c.creatorId, {
        creatorId: c.creatorId,
        creatorName: c.creatorName,
        chartCount: (prev?.chartCount ?? 0) + 1,
        totalLikes: (prev?.totalLikes ?? 0) + c.likeCount + c.playCount,
        isBuiltin: Boolean(c.isBuiltin),
      });
    }
    return Array.from(map.values())
      .sort((a, b) => Number(a.isBuiltin) - Number(b.isBuiltin) || b.totalLikes - a.totalLikes)
      .slice(0, 8);
  }, [charts]);

  // Keep selected song group synced cleanly with visible list
  const selectedGroup: SongGroupItem | null = useMemo(() => {
    if (songGroups.length === 0) return null;
    if (selectedGroupId) {
      const found = songGroups.find((g) => g.groupId === selectedGroupId);
      if (found) return found;
    }
    return songGroups[0];
  }, [selectedGroupId, songGroups]);

  useEffect(() => {
    if (selectedGroup && selectedGroup.groupId !== selectedGroupId) {
      setSelectedGroupId(selectedGroup.groupId);
      setActiveInspectorChartId(selectedGroup.representative.id);
    }
  }, [selectedGroup, selectedGroupId]);

  const activeInspectorChart: Chart | null = useMemo(() => {
    if (!selectedGroup) return null;
    return (
      selectedGroup.charts.find((c) => c.id === activeInspectorChartId) ??
      selectedGroup.representative
    );
  }, [activeInspectorChartId, selectedGroup]);

  // Full sibling difficulty list for the selected song (even across filtered difficulties!)
  const allGroupSiblingCharts = useMemo(() => {
    if (!selectedGroup) return [];
    return charts
      .filter((c) =>
        selectedGroup.isBuiltin
          ? (c.isBuiltin || c.source === 'builtin') && c.songId === selectedGroup.representative.songId
          : c.creatorId === selectedGroup.creatorId &&
            (c.youtubeId || c.songId || c.title.trim().toLowerCase()) ===
              (selectedGroup.representative.youtubeId ||
                selectedGroup.representative.songId ||
                selectedGroup.representative.title.trim().toLowerCase())
      )
      .sort((a, b) => a.keyCount - b.keyCount || a.levelRating - b.levelRating);
  }, [charts, selectedGroup]);

  // Fetch live comments whenever the active inspector chart changes
  useEffect(() => {
    setMoreMenuOpen(false);
    if (!activeInspectorChart) {
      setComments([]);
      return;
    }
    let alive = true;
    fetchComments(activeInspectorChart.id)
      .then((list) => {
        if (alive) setComments(list);
      })
      .catch(() => {
        if (alive) setComments([]);
      });
    return () => {
      alive = false;
    };
  }, [activeInspectorChart]);

  const handleSelectSongGroup = (group: SongGroupItem) => {
    sharedAudioEngine.playClickSfx(false);
    if (previewChartId && !group.charts.some((c) => c.id === previewChartId)) {
      stopPreview();
    }
    setSelectedGroupId(group.groupId);
    setActiveInspectorChartId(group.representative.id);
    setInspectorCollapsedDesktop(false);
    setInspectorOpenMobile(true);
  };

  const handleLaunchPlay = (chart: Chart) => {
    stopPreview();
    sharedAudioEngine.playClickSfx(true);
    onQuickPlay(chart);
  };

  const handleQueryChange = (val: string) => {
    setQuery(val);
    if (val.trim()) {
      setSortBy('relevance');
    } else if (sortBy === 'relevance') {
      setSortBy('latest');
    }
  };

  const handleToggleFollow = (creatorId: string, creatorName: string) => {
    sharedAudioEngine.playClickSfx(false);
    const res = toggleFollowedCreator(creatorId);
    setFollowedCreatorIds(res.followedIds);
    pushToast(
      'info',
      res.following ? `${creatorName} 제작자를 팔로우했습니다` : `${creatorName} 팔로우를 해제했습니다`
    );
  };

  const handleCreatePlaylist = (e: FormEvent) => {
    e.preventDefault();
    if (!newPlaylistName.trim()) return;
    const next = createPlaylist(newPlaylistName.trim());
    setPlaylists(next);
    setSelectedPlaylistId(next[0].id);
    setNewPlaylistName('');
    setCreatingPlaylist(false);
    pushToast('success', '새 플레이리스트가 생성되었습니다');
  };

  const handleTogglePlaylistChart = (playlistId: string, chart: Chart) => {
    const res = toggleChartInPlaylist(playlistId, chart.id);
    setPlaylists(res.playlists);
    const targetPl = res.playlists.find((p) => p.id === playlistId);
    pushToast(
      'info',
      res.added
        ? `「${targetPl?.name ?? '플레이리스트'}」에 곡을 추가했습니다`
        : `「${targetPl?.name ?? '플레이리스트'}」에서 곡을 제거했습니다`
    );
  };

  const handleInspectorCommentSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeInspectorChart || !commentText.trim()) return;
    if (!user || !isConfigured) {
      setAuthModalOpen(true);
      return;
    }
    if (activeInspectorChart.isBuiltin) {
      pushToast(
        'info',
        '공식 오리지널 곡 안내',
        '실시간 댓글은 커뮤니티에 게시된 플레이어 제작 맵에서 작성할 수 있습니다.'
      );
      return;
    }
    if (profile.isBanned) {
      pushToast('error', '계정 정지 중에는 댓글을 작성할 수 없습니다', profile.banReason || undefined);
      return;
    }
    setSubmittingComment(true);
    try {
      await addComment(activeInspectorChart.id, user.id, commentText.trim());
      setCommentText('');
      const updated = await fetchComments(activeInspectorChart.id);
      setComments(updated);
      pushToast('success', '댓글이 등록되었습니다');
    } catch (err) {
      pushToast('error', '댓글 등록 실패', err instanceof Error ? err.message : undefined);
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleDeleteInspectorComment = async (cm: CommentItem) => {
    const isAdmin = Boolean(user && profile.isAdmin);
    const isAdminForce = isAdmin && cm.userId !== user?.id;
    if (!window.confirm(isAdminForce ? '관리자 권한으로 이 댓글을 삭제하시겠습니까?' : '댓글을 삭제하시겠습니까?')) {
      return;
    }
    try {
      if (isAdminForce && session?.access_token) {
        await adminDeleteCommentApi(cm.id, { accessToken: session.access_token });
      } else {
        await deleteOwnComment(cm.id);
      }
      setComments((prev) => prev.filter((item) => item.id !== cm.id));
      pushToast('success', '댓글이 삭제되었습니다');
    } catch (err) {
      pushToast('error', '댓글 삭제 실패', err instanceof Error ? err.message : undefined);
    }
  };

  const renderPlaylistAddPopover = (chart: Chart, align: 'left' | 'right' = 'right') => (
    <motion.div
      initial={{ opacity: 0, y: 6, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.96 }}
      onClick={(e) => e.stopPropagation()}
      className={`bv-glass absolute top-11 z-40 w-60 space-y-2 rounded-2xl border border-white/15 p-3 text-xs shadow-2xl ${
        align === 'right' ? 'right-0' : 'left-0'
      }`}
    >
      <div className="flex items-center justify-between border-b border-white/10 pb-2">
        <span className="font-bold text-white">플레이리스트에 담기</span>
        <button
          type="button"
          onClick={() => setPlaylistMenuChartId(null)}
          className="text-white/55 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="max-h-44 space-y-1 overflow-y-auto pr-0.5">
        {playlists.map((pl) => {
          const included = pl.chartIds.includes(chart.id);
          return (
            <button
              key={pl.id}
              type="button"
              onClick={() => handleTogglePlaylistChart(pl.id, chart)}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left transition hover:bg-white/10"
            >
              <span className="truncate font-medium text-white/90">{pl.name}</span>
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
                  included ? 'bg-[#00D9FF] text-[#081018]' : 'bg-white/10 text-white/55'
                }`}
              >
                {included ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              </span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={() => {
          setPlaylistMenuChartId(null);
          setActiveTab('playlists');
          setCreatingPlaylist(true);
        }}
        className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#00D9FF]/35 bg-[#00D9FF]/12 py-1.5 text-[11px] font-bold text-[#00D9FF] transition hover:bg-[#00D9FF]/22"
      >
        <FolderPlus className="h-3.5 w-3.5" /> 새 플레이리스트 만들기
      </button>
    </motion.div>
  );

  const renderInspectorContent = (isMobileSheet = false) => {
    if (!selectedGroup || !activeInspectorChart) return null;
    const isLiked = likedSet.has(activeInspectorChart.id);
    const isFav = favSet.has(activeInspectorChart.id);
    const isFollowing = followedSet.has(selectedGroup.creatorId);
    const isPreviewingThisGroup = selectedGroup.charts.some((c) => c.id === previewChartId);
    const recInfo = recBundle.byChartId.get(activeInspectorChart.id);
    const allTags = Array.from(
      new Set([...(activeInspectorChart.tags ?? []), ...(activeInspectorChart.song?.tags ?? [])])
    );

    return (
      <div className="overflow-hidden rounded-3xl border border-white/12 bg-[#131522]/92 shadow-[0_18px_50px_rgba(0,0,0,0.5)] backdrop-blur-xl">
        {/* Top Banner Cover with Inline Audio / YouTube Preview */}
        <div className="relative h-52 w-full overflow-hidden bg-[#0B0B14]">
          <ChartArtwork
            chart={activeInspectorChart}
            className="h-full w-full"
            imgClassName="scale-[1.02] transition duration-500"
          />

          {/* Live YouTube Mini Video Preview inside Inspector Header */}
          {isPreviewingThisGroup && previewYtId && (
            <div className="absolute inset-0 z-[2]">
              <YouTubeBackground
                ref={previewYtRef}
                videoId={previewYtId}
                startSec={activeInspectorChart.startTimeSec}
                endSec={activeInspectorChart.endTimeSec}
                volume={settings.musicVolume * 100}
                muted={false}
                visible={true}
                dim={0.28}
                onReady={() => {
                  previewYtRef.current?.seekTo(activeInspectorChart.startTimeSec);
                  previewYtRef.current?.setVolume(settings.musicVolume * 100);
                  previewYtRef.current?.play();
                }}
              />
            </div>
          )}

          <div className="pointer-events-none absolute inset-0 z-[3] bg-gradient-to-t from-[#131522] via-[#131522]/45 to-black/25" />

          {/* Top-Right Close Button */}
          <button
            type="button"
            onClick={() => {
              stopPreview();
              if (isMobileSheet) setInspectorOpenMobile(false);
              else setInspectorCollapsedDesktop(true);
            }}
            aria-label="상세 패널 닫기"
            className="absolute right-3.5 top-3.5 z-10 flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white/80 backdrop-blur-md transition hover:bg-black/75 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>

          {/* Match Percentage Badge when recommended */}
          {recInfo && (activeTab === 'recommend' || recInfo.matchPercent >= 82) && (
            <div className="absolute left-3.5 top-3.5 z-10 inline-flex items-center gap-1 rounded-full border border-[#2DE0A0]/45 bg-black/65 px-2.5 py-1 font-display text-[10px] font-black text-[#2DE0A0] backdrop-blur-md">
              <Wand2 className="h-3 w-3" />
              {recInfo.matchPercent}% 취향 일치
            </div>
          )}

          {/* Bottom-Left Song Title, Artist & Circular Action Buttons */}
          <div className="absolute inset-x-4 bottom-3.5 z-10 flex items-end justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2.5">
              <div>
                <div className="flex items-center gap-1.5">
                  <CheckCircle2
                    className={`h-4 w-4 shrink-0 ${
                      selectedGroup.isBuiltin
                        ? 'fill-[#4ADE80] text-[#131522]'
                        : activeInspectorChart.source === 'ai'
                          ? 'fill-[#00D9FF] text-[#131522]'
                          : 'fill-[#C084FC] text-[#131522]'
                    }`}
                  />
                  <h2 className="truncate text-lg font-extrabold text-white drop-shadow sm:text-xl">
                    {selectedGroup.title}
                  </h2>
                </div>
                <p className="truncate text-xs font-medium text-white/75">
                  {selectedGroup.artist}
                </p>
              </div>

              {/* Circular Action Bar: Preview · Add to Playlist · Like · Favorite · More */}
              <div className="relative flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => togglePreview(activeInspectorChart)}
                  title={isPreviewingThisGroup ? '미리듣기 정지' : '곡 미리듣기'}
                  className={`flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition hover:scale-105 ${
                    isPreviewingThisGroup
                      ? 'border-[#00D9FF] bg-[#00D9FF] text-[#081018]'
                      : 'border-white/20 bg-black/50 text-white hover:bg-white/20'
                  }`}
                >
                  {isPreviewingThisGroup ? (
                    <Pause className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                  )}
                </button>

                <div className="relative">
                  <button
                    type="button"
                    onClick={() =>
                      setPlaylistMenuChartId((prev) =>
                        prev === `insp:${activeInspectorChart.id}`
                          ? null
                          : `insp:${activeInspectorChart.id}`
                      )
                    }
                    title="플레이리스트에 추가"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-black/50 text-white backdrop-blur-md transition hover:scale-105 hover:bg-white/20"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                  <AnimatePresence>
                    {playlistMenuChartId === `insp:${activeInspectorChart.id}` &&
                      renderPlaylistAddPopover(activeInspectorChart, 'left')}
                  </AnimatePresence>
                </div>

                <button
                  type="button"
                  onClick={() => onToggleLike?.(activeInspectorChart.id)}
                  title="좋아요"
                  className={`flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition hover:scale-105 ${
                    isLiked
                      ? 'border-[#FF4F7D]/70 bg-[#FF4F7D]/25 text-[#FF6B95]'
                      : 'border-white/20 bg-black/50 text-white hover:bg-white/20'
                  }`}
                >
                  <Heart className={`h-3.5 w-3.5 ${isLiked ? 'fill-current' : ''}`} />
                </button>

                <button
                  type="button"
                  onClick={() => onToggleFavorite?.(activeInspectorChart.id)}
                  title="즐겨찾기 저장"
                  className={`flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition hover:scale-105 ${
                    isFav
                      ? 'border-[#FFE066]/70 bg-[#FFE066]/25 text-[#FFE066]'
                      : 'border-white/20 bg-black/50 text-white hover:bg-white/20'
                  }`}
                >
                  <Bookmark className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />
                </button>

                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setMoreMenuOpen((v) => !v)}
                    title="추가 메뉴"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-black/50 text-white/85 backdrop-blur-md transition hover:bg-white/20"
                  >
                    <MoreVertical className="h-3.5 w-3.5" />
                  </button>
                  <AnimatePresence>
                    {moreMenuOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: 6, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 4, scale: 0.96 }}
                        className="bv-glass absolute left-0 top-10 z-40 w-52 space-y-1 rounded-2xl border border-white/15 p-2 text-xs shadow-2xl"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            stopPreview();
                            onSelectChart(activeInspectorChart);
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-white/90 hover:bg-white/10"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-[#00D9FF]" />
                          전체 상세 · 버전 기록 보기
                        </button>
                        {onEditInStudio && (
                          <button
                            type="button"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              stopPreview();
                              onEditInStudio(activeInspectorChart);
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-white/90 hover:bg-white/10"
                          >
                            <Edit3 className="h-3.5 w-3.5 text-[#C084FC]" />
                            스튜디오에서 편집/리믹스
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            const shareUrl = `${window.location.origin}/#/song/${encodeURIComponent(
                              activeInspectorChart.id
                            )}`;
                            navigator.clipboard
                              ?.writeText(shareUrl)
                              .then(() => pushToast('success', '공유 링크 복사 완료', shareUrl))
                              .catch(() => pushToast('info', '공유 링크', shareUrl));
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-white/90 hover:bg-white/10"
                        >
                          <Share2 className="h-3.5 w-3.5 text-[#2DE0A0]" />
                          공유 링크 복사
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            const blob = new Blob([JSON.stringify(activeInspectorChart, null, 2)], {
                              type: 'application/json',
                            });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = `${
                              activeInspectorChart.title.replace(/[^a-zA-Z0-9가-힣_-]/g, '_') ||
                              'beatverse_chart'
                            }.json`;
                            a.click();
                            URL.revokeObjectURL(url);
                            pushToast('success', '채보 JSON 다운로드 완료');
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-white/90 hover:bg-white/10"
                        >
                          <Download className="h-3.5 w-3.5 text-[#FFE066]" />
                          채보 JSON 다운로드
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </div>

            {/* Bottom-Right Creator Avatar + Name + Follow */}
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              <div className="flex items-center gap-2 rounded-2xl border border-white/12 bg-black/45 px-2.5 py-1.5 backdrop-blur-md">
                {activeInspectorChart.creatorAvatarUrl ? (
                  <img
                    src={activeInspectorChart.creatorAvatarUrl}
                    alt={selectedGroup.creatorName}
                    className="h-8 w-8 rounded-full object-cover"
                  />
                ) : (
                  <div className="bv-gradient-bg flex h-8 w-8 items-center justify-center rounded-full text-xs font-black text-white">
                    {selectedGroup.creatorName.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="text-left leading-tight">
                  <div className="text-[10px] text-white/55">채보 제작</div>
                  {onOpenCreator && !selectedGroup.isBuiltin ? (
                    <button
                      type="button"
                      onClick={() => {
                        stopPreview();
                        onOpenCreator(selectedGroup.creatorId);
                      }}
                      className="max-w-[96px] truncate text-xs font-bold text-white hover:text-[#00D9FF] hover:underline"
                    >
                      {selectedGroup.creatorName}
                    </button>
                  ) : (
                    <div className="max-w-[96px] truncate text-xs font-bold text-white">
                      {selectedGroup.creatorName}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  handleToggleFollow(selectedGroup.creatorId, selectedGroup.creatorName)
                }
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold backdrop-blur-md transition ${
                  isFollowing
                    ? 'border-[#C084FC]/60 bg-[#9B6CFF]/30 text-[#E5D4FF]'
                    : 'border-white/15 bg-black/45 text-white/75 hover:bg-white/15 hover:text-white'
                }`}
              >
                {isFollowing ? (
                  <>
                    <UserCheck className="h-3 w-3" /> 팔로잉
                  </>
                ) : (
                  <>
                    <UserPlus className="h-3 w-3" /> 팔로우
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Body of Right Inspector */}
        <div className="space-y-5 p-5">
          {/* Status Badges, Recommendation Explanation & Clickable Tags */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <SourceBadge source={activeInspectorChart.source} />
              <span className="inline-flex items-center gap-1 text-white/55">
                <Clock className="h-3.5 w-3.5" />
                {formatRelativeDate(activeInspectorChart.createdAt)}
              </span>
              <span className="font-display font-bold text-[#00D9FF]">
                {activeInspectorChart.bpm} BPM
              </span>
              <span className="text-white/55">
                플레이 {formatNumber(selectedGroup.totalPlays)} · 좋아요{' '}
                {formatNumber(selectedGroup.totalLikes)}
              </span>
            </div>

            {recInfo && activeTab === 'recommend' && (
              <div className="flex flex-wrap gap-1.5">
                {recInfo.reasons.map((rsn) => (
                  <span
                    key={rsn}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#9B6CFF]/35 bg-[#9B6CFF]/15 px-2.5 py-1 text-[11px] font-semibold text-[#E2D4FF]"
                  >
                    <Sparkles className="h-3 w-3 text-[#00D9FF]" />
                    {rsn}
                  </span>
                ))}
              </div>
            )}

            {allTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {allTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      handleQueryChange(`#${tag}`);
                      if (activeTab !== 'all') setActiveTab('all');
                    }}
                    className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-white/75 transition hover:border-[#00D9FF]/45 hover:bg-[#00D9FF]/12 hover:text-white"
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 🎵 채보 (Difficulty & Key Mode List with Neon PLAY! Pill) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-white">
                <Music2 className="h-4 w-4 text-[#00D9FF]" />
                채보 ({allGroupSiblingCharts.length})
              </h3>
              <button
                type="button"
                onClick={() => {
                  stopPreview();
                  onSelectChart(activeInspectorChart);
                }}
                className="text-[11px] font-semibold text-[#00D9FF] hover:underline"
              >
                상세 페이지 →
              </button>
            </div>

            <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
              {allGroupSiblingCharts.map((ch) => {
                const isSelectedDiff = ch.id === activeInspectorChart.id;
                const diffMeta = DIFFICULTY_META[ch.difficulty];
                const nps = computeChartNps(ch);
                const durSec = Math.max(1, ch.endTimeSec - ch.startTimeSec);
                const personalBest = bestByChartId.get(ch.id);

                return (
                  <div
                    key={ch.id}
                    onClick={() => setActiveInspectorChartId(ch.id)}
                    className={`flex cursor-pointer items-center justify-between gap-3 rounded-2xl border p-3.5 transition ${
                      isSelectedDiff
                        ? 'border-white/25 bg-white/[0.08] shadow-inner'
                        : 'border-white/10 bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#4ADE80]" />
                        <span className="truncate font-semibold text-white/90">
                          {ch.description || `${ch.levelRating} · ${diffMeta.label} ${ch.keyCount}K`}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/75">
                        <span
                          className="rounded-full px-2 py-0.5 font-bold"
                          style={{
                            backgroundColor: diffMeta.bg,
                            color: diffMeta.color,
                          }}
                        >
                          {ch.levelRating} · {diffMeta.label}
                        </span>
                        <span className="inline-flex items-center gap-1 font-display">
                          <span className="h-2.5 w-[2.5px] rounded-full bg-[#2DE0A0]" />
                          {nps.toFixed(1)}
                        </span>
                        <span className="font-display">#{ch.keyCount}K</span>
                        <span className="inline-flex items-center gap-1 font-display">
                          <Music2 className="h-3 w-3 text-white/50" />
                          {ch.noteCount}
                        </span>
                        <span className="inline-flex items-center gap-1 font-display">
                          <Clock className="h-3 w-3 text-white/50" />
                          {formatTime(durSec)}
                        </span>
                        {personalBest && (
                          <span className="rounded bg-[#00D9FF]/15 px-1.5 py-0.5 font-display text-[10px] font-black text-[#00D9FF]">
                            {personalBest.grade} · {formatNumber(personalBest.score)}
                          </span>
                        )}
                      </div>
                    </div>

                    <motion.button
                      type="button"
                      whileHover={{ scale: 1.05 }}
                      whileTap={{ scale: 0.95 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleLaunchPlay(ch);
                      }}
                      className="shrink-0 rounded-full bg-gradient-to-r from-[#FF6B9E] via-[#A86CFF] to-[#00E5B8] px-6 py-2.5 font-display text-xs font-black tracking-wider text-white shadow-[0_0_24px_rgba(0,229,184,0.38)] transition hover:shadow-[0_0_32px_rgba(255,107,158,0.55)]"
                    >
                      PLAY!
                    </motion.button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 💬 댓글 (Inline Comments right inside Inspector) */}
          <div className="space-y-3 border-t border-white/10 pt-4">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-white">
                <MessageSquare className="h-4 w-4 text-[#C084FC]" />
                댓글 ({comments.length})
              </h3>
              {!activeInspectorChart.isBuiltin && (
                <button
                  type="button"
                  onClick={() => {
                    stopPreview();
                    onSelectChart(activeInspectorChart);
                  }}
                  className="text-[11px] text-white/55 hover:text-white"
                >
                  신고 / 전체 댓글
                </button>
              )}
            </div>

            <form onSubmit={handleInspectorCommentSubmit} className="flex items-center gap-2.5">
              {profile.avatarUrl ? (
                <img
                  src={profile.avatarUrl}
                  alt={profile.username}
                  className="h-8 w-8 shrink-0 rounded-full object-cover"
                />
              ) : (
                <div className="bv-gradient-bg flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-black text-white">
                  {profile.username.slice(0, 2)}
                </div>
              )}
              <div className="relative flex-1">
                <input
                  type="text"
                  value={commentText}
                  disabled={Boolean(profile.isBanned)}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder={
                    activeInspectorChart.isBuiltin
                      ? '플레이어 제작 커뮤니티 맵에서 댓글을 남길 수 있습니다...'
                      : '댓글 남기기...'
                  }
                  className="w-full rounded-xl border border-white/10 bg-black/40 py-2 pl-3.5 pr-9 text-xs text-white placeholder:text-white/40 outline-none transition focus:border-[#9B6CFF]"
                />
                {commentText.trim() && (
                  <button
                    type="submit"
                    disabled={submittingComment}
                    aria-label="댓글 등록"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#00D9FF] hover:bg-white/10"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </form>

            {comments.length === 0 ? (
              <p className="py-2 text-center text-[11px] text-white/45">
                {activeInspectorChart.isBuiltin
                  ? '공식 오리지널 트랙입니다. 커뮤니티 업로드 맵에서 자유롭게 피드백을 나눠 보세요!'
                  : '아직 댓글이 없습니다. 첫 감상을 남겨 보세요!'}
              </p>
            ) : (
              <div className="max-h-52 space-y-2.5 overflow-y-auto pr-1">
                {comments.map((cm) => {
                  const canDel = Boolean(
                    user && (cm.userId === user.id || profile.isAdmin)
                  );
                  return (
                    <div
                      key={cm.id}
                      className="flex items-start gap-2.5 rounded-xl bg-white/[0.03] p-2.5 text-xs"
                    >
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#9B6CFF]/25 text-[11px] font-bold text-[#D9C4FF]">
                        {cm.username.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-white/90">{cm.username}</span>
                          <div className="flex items-center gap-1.5 text-[10px] text-white/45">
                            <span>{formatRelativeDate(cm.createdAt)}</span>
                            {canDel && (
                              <button
                                type="button"
                                onClick={() => handleDeleteInspectorComment(cm)}
                                className="text-[#FF7A9C] hover:underline"
                              >
                                삭제
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="mt-0.5 break-words text-white/75">{cm.content}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Click-outside catcher for floating playlist popovers */}
      {playlistMenuChartId && (
        <div
          className="fixed inset-0 z-30"
          onClick={() => setPlaylistMenuChartId(null)}
        />
      )}

      {/* Top Header + Random Select */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-black tracking-tight text-[var(--bv-text)] sm:text-4xl">
            곡 선택
          </h1>
          <p className="mt-1 text-xs text-[var(--bv-text-muted)] sm:text-sm">
            오리지널 트랙과 플레이어 제작 채보를 검색하고, 최근 플레이 취향과 비슷한 곡을 추천받으세요.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-semibold text-[var(--bv-secondary)]">
            {songGroups.length}개 곡 세트 · 총 {charts.length}개 채보
          </span>
          {songGroups.length > 0 && (
            <Button
              size="sm"
              variant="secondary"
              icon={<Dices className="h-3.5 w-3.5 text-[#00D9FF]" />}
              onClick={() => {
                const groupPick = songGroups[Math.floor(Math.random() * songGroups.length)];
                if (groupPick) handleLaunchPlay(groupPick.representative);
              }}
            >
              랜덤 선곡
            </Button>
          )}
        </div>
      </div>

      {/* Rhythm Plus V2-Inspired Category Capsule Bar */}
      <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-full border border-white/10 bg-[#141522]/90 p-1.5 shadow-lg backdrop-blur-md">
        <button
          type="button"
          onClick={() => {
            sharedAudioEngine.playClickSfx(false);
            setActiveTab('playlists');
          }}
          className={`relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
            activeTab === 'playlists' ? 'text-white' : 'text-white/65 hover:text-white'
          }`}
        >
          {activeTab === 'playlists' && (
            <motion.span
              layoutId="play-catalog-tab-pill"
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              className="absolute inset-0 rounded-full border border-white/15 bg-white/14"
            />
          )}
          <ListMusic className="relative z-10 h-3.5 w-3.5 text-[#2DE0A0]" />
          <span className="relative z-10">플레이리스트</span>
        </button>

        <span className="mx-1 hidden h-4 w-px bg-white/12 sm:inline-block" />

        {CATALOG_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                sharedAudioEngine.playClickSfx(false);
                setActiveTab(tab.id);
              }}
              className={`relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                active ? 'text-white' : 'text-white/65 hover:text-white'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="play-catalog-tab-pill"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-full border border-white/15 bg-white/14"
                />
              )}
              <Icon
                className="relative z-10 h-3.5 w-3.5"
                style={{ color: tab.accent }}
              />
              <span className="relative z-10">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Main Split Grid: Left Song List + Right Sticky Song Inspector */}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* ================================================================= */}
        {/* LEFT COLUMN: Search/Sort/Filter Controls + Song Row Cards         */}
        {/* ================================================================= */}
        <div
          className={`space-y-3.5 ${
            selectedGroup && !inspectorCollapsedDesktop ? 'lg:col-span-7' : 'lg:col-span-12'
          }`}
        >
          {/* Contextual Header A: ★ 추천 (Recent-Play Taste DNA Analyzer) */}
          {activeTab === 'recommend' && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-3 rounded-2xl border border-[#9B6CFF]/35 bg-gradient-to-r from-[#1A1630]/90 via-[#141625]/90 to-[#102130]/90 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#9B6CFF]/25 text-[#FFE066]">
                    <Wand2 className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-xs font-extrabold text-white sm:text-sm">
                      {recBundle.profile.focusedSeedTitle
                        ? `「${recBundle.profile.focusedSeedTitle}」 집중 유사곡 추천`
                        : recBundle.profile.hasRecentHistory
                          ? '최근 플레이 취향 & 실력 알고리즘 추천'
                          : '신규 플레이어 맞춤 추천 채보'}
                    </div>
                    <div className="text-[11px] text-white/65">
                      {recBundle.profile.hasRecentHistory
                        ? `최근 ${recBundle.profile.analyzedPlayCount}회 기록 · 선호 템포 ${recBundle.profile.targetBpm} BPM · 권장 Lv.${recBundle.profile.targetLevelMin}~${recBundle.profile.targetLevelMax} (${recBundle.profile.preferredKeyCount}K) · ${recBundle.profile.skillDirectiveLabel}`
                        : '곡을 1회 이상 플레이하면 BPM·태그·정확도를 분석해 비슷한 곡을 정밀 추천합니다.'}
                    </div>
                  </div>
                </div>

                {recBundle.profile.topTags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {recBundle.profile.topTags.map((t) => (
                      <span
                        key={t}
                        className="rounded-full bg-white/8 px-2 py-0.5 text-[10px] font-semibold text-[#00D9FF]"
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {recentSeedOptions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2.5 text-[11px]">
                  <span className="text-white/50">기준 곡 선택:</span>
                  <button
                    type="button"
                    onClick={() => setFocusSeedChartId(null)}
                    className={`rounded-full px-2.5 py-1 font-bold transition ${
                      focusSeedChartId === null
                        ? 'bg-[#00D9FF] text-[#081018]'
                        : 'bg-white/8 text-white/70 hover:text-white'
                    }`}
                  >
                    전체 최근 플레이 종합
                  </button>
                  {recentSeedOptions.map((seed) => (
                    <button
                      key={seed.chartId}
                      type="button"
                      onClick={() => setFocusSeedChartId(seed.chartId)}
                      className={`max-w-[170px] truncate rounded-full px-2.5 py-1 font-semibold transition ${
                        focusSeedChartId === seed.chartId
                          ? 'bg-[#9B6CFF] text-white'
                          : 'bg-white/8 text-white/70 hover:text-white'
                      }`}
                    >
                      「{seed.title}」
                    </button>
                  ))}
                </div>
              )}
            </motion.div>
          )}

          {/* Contextual Header B: 🔥 인기곡 Period Strip */}
          {activeTab === 'popular' && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-[#141522]/85 p-1">
                {POPULAR_PERIODS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPopularPeriod(p.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                      popularPeriod === p.id
                        ? 'bg-white/16 text-white shadow'
                        : 'text-white/55 hover:text-white'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-white/45">실시간 플레이 · 좋아요 집계 반영</span>
            </div>
          )}

          {/* Contextual Header C: 📁 플레이리스트 Manager */}
          {activeTab === 'playlists' && (
            <div className="space-y-3 rounded-2xl border border-white/10 bg-[#141522]/85 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {playlists.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => setSelectedPlaylistId(pl.id)}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                        selectedPlaylist?.id === pl.id
                          ? 'bg-[#2DE0A0]/25 text-[#2DE0A0] border border-[#2DE0A0]/45'
                          : 'bg-white/6 text-white/70 hover:text-white'
                      }`}
                    >
                      <span>{pl.name}</span>
                      <span className="rounded-full bg-black/35 px-1.5 py-0.2 text-[10px]">
                        {pl.chartIds.length}
                      </span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setCreatingPlaylist((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-xl border border-dashed border-white/20 px-2.5 py-1.5 text-xs font-semibold text-[#00D9FF] hover:border-[#00D9FF]/50"
                  >
                    <Plus className="h-3.5 w-3.5" /> 새 목록
                  </button>
                </div>

                {selectedPlaylist && playlists.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!window.confirm(`「${selectedPlaylist.name}」 플레이리스트를 삭제하시겠습니까?`))
                        return;
                      const next = deletePlaylist(selectedPlaylist.id);
                      setPlaylists(next);
                      setSelectedPlaylistId(next[0].id);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-white/45 hover:text-[#FF6B95]"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> 목록 삭제
                  </button>
                )}
              </div>

              {creatingPlaylist && (
                <form onSubmit={handleCreatePlaylist} className="flex gap-2">
                  <input
                    type="text"
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    placeholder="플레이리스트 이름 입력..."
                    className="flex-1 rounded-xl border border-white/15 bg-black/40 px-3 py-1.5 text-xs text-white outline-none focus:border-[#00D9FF]"
                  />
                  <Button type="submit" size="sm">
                    생성
                  </Button>
                </form>
              )}
            </div>
          )}

          {/* Contextual Header D: 👥 팔로잉 Creator Discovery */}
          {activeTab === 'following' && (
            <div className="space-y-2.5 rounded-2xl border border-white/10 bg-[#141522]/85 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-white">
                  팔로우 중인 제작자 ({followedCreatorIds.length}명)
                </span>
                <span className="text-[11px] text-white/50">
                  제작자를 팔로우하면 신규 채보를 이곳에서 바로 모아볼 수 있습니다
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {suggestedCreators.map((cr) => {
                  const following = followedSet.has(cr.creatorId);
                  return (
                    <button
                      key={cr.creatorId}
                      type="button"
                      onClick={() => handleToggleFollow(cr.creatorId, cr.creatorName)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                        following
                          ? 'border-[#C084FC]/60 bg-[#9B6CFF]/28 text-[#EADFFF]'
                          : 'border-white/12 bg-white/6 text-white/75 hover:bg-white/14'
                      }`}
                    >
                      {following ? (
                        <UserCheck className="h-3 w-3 text-[#2DE0A0]" />
                      ) : (
                        <UserPlus className="h-3 w-3 text-white/55" />
                      )}
                      <span>{cr.creatorName}</span>
                      <span className="text-[10px] text-white/45">({cr.chartCount})</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Search Input + Refresh (↻) + Sort (⇅) + Filter (▽ 필터) Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative min-w-[230px] flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/45" />
              <input
                type="text"
                value={query}
                onChange={(e) => handleQueryChange(e.target.value)}
                onBlur={() => {
                  if (query.trim().length >= 2) pushRecentSearchQuery(query.trim());
                }}
                placeholder="곡, 아티스트, 제작자, 태그, 초성 검색..."
                className="h-10 w-full rounded-xl border border-white/12 bg-[#171926]/90 pl-10 pr-9 text-xs text-white placeholder:text-white/40 outline-none transition focus:border-[#00D9FF]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => handleQueryChange('')}
                  aria-label="검색어 초기화"
                  className="absolute right-2.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-white/12 text-white/75 hover:bg-white/25 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  sharedAudioEngine.playClickSfx(false);
                  setRecJitterSeed((s) => s + 1);
                  pushToast(
                    'info',
                    activeTab === 'recommend'
                      ? '맞춤 추천 목록을 새로 고쳤습니다'
                      : '곡 목록을 새로 고쳤습니다'
                  );
                }}
                title="새로고침 / 추천 재분석"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/12 bg-[#171926]/90 text-white/80 transition hover:border-white/25 hover:bg-white/12 hover:text-white"
              >
                <RefreshCw className="h-4 w-4" />
              </button>

              <div className="relative">
                <select
                  aria-label="정렬 기준"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortKey)}
                  className="h-10 rounded-xl border border-white/12 bg-[#171926]/90 px-3 text-xs font-bold text-white outline-none transition hover:border-white/25 focus:border-[#00D9FF]"
                >
                  {query.trim() && <option value="relevance">⇅ {SORT_LABELS.relevance}</option>}
                  <option value="latest">⇅ {SORT_LABELS.latest}</option>
                  <option value="popular">⇅ {SORT_LABELS.popular}</option>
                  <option value="plays">⇅ {SORT_LABELS.plays}</option>
                  <option value="likes">⇅ {SORT_LABELS.likes}</option>
                  <option value="bpm">⇅ {SORT_LABELS.bpm}</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => setFilterDrawerOpen((v) => !v)}
                className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition ${
                  filterDrawerOpen || activeFilterCount > 0
                    ? 'border-[#00D9FF]/55 bg-[#00D9FF]/18 text-[#00D9FF]'
                    : 'border-white/12 bg-[#171926]/90 text-white/85 hover:border-white/25 hover:text-white'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>필터</span>
                {activeFilterCount > 0 && (
                  <span className="rounded-full bg-[#00D9FF] px-1.5 py-0.2 font-display text-[10px] font-black text-[#081018]">
                    {activeFilterCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Quick Source Scope Bar (전체 곡 · 공식 오리지널 · 플레이어 제작 · Gemini AI) */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {SOURCE_SCOPE_LABELS.map((sc) => {
              const active = sourceScope === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => setSourceScope(sc.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                    active
                      ? 'bg-[#9B6CFF] text-white shadow'
                      : 'bg-white/[0.05] text-white/60 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {sc.label}
                </button>
              );
            })}
          </div>

          {/* Expandable Filter Drawer (Difficulty + Key Modes) */}
          <AnimatePresence>
            {filterDrawerOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="space-y-3 rounded-2xl border border-white/12 bg-[#141624]/95 p-4 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 font-semibold text-white/55">난이도:</span>
                    <button
                      type="button"
                      onClick={() => setDifficulty('all')}
                      className={`rounded-lg px-2.5 py-1 font-bold ${
                        difficulty === 'all'
                          ? 'bg-[var(--bv-primary)] text-white'
                          : 'bg-white/6 text-white/65'
                      }`}
                    >
                      전체
                    </button>
                    {(['easy', 'normal', 'hard', 'expert'] as DifficultyKey[]).map((d) => {
                      const meta = DIFFICULTY_META[d];
                      const active = difficulty === d;
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setDifficulty(d)}
                          style={{
                            backgroundColor: active ? meta.bg : undefined,
                            color: active ? meta.color : undefined,
                          }}
                          className={`rounded-lg px-2.5 py-1 font-bold ${
                            active ? '' : 'bg-white/6 text-white/65'
                          }`}
                        >
                          {meta.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 font-semibold text-white/55">키 모드:</span>
                      <button
                        type="button"
                        onClick={() => setKeyCount('all')}
                        className={`rounded-lg px-2.5 py-1 font-display font-bold ${
                          keyCount === 'all'
                            ? 'bg-[#00D9FF]/25 text-[#00D9FF]'
                            : 'bg-white/6 text-white/65'
                        }`}
                      >
                        ALL
                      </button>
                      {KEY_COUNT_OPTIONS.map((k) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setKeyCount(k)}
                          className={`rounded-lg px-2.5 py-1 font-display font-bold ${
                            keyCount === k
                              ? 'bg-[#00D9FF]/25 text-[#00D9FF]'
                              : 'bg-white/6 text-white/65'
                          }`}
                        >
                          {k}K
                        </button>
                      ))}
                    </div>

                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSourceScope('all');
                          setDifficulty('all');
                          setKeyCount('all');
                        }}
                        className="text-[11px] font-semibold text-[#FF7A9C] hover:underline"
                      >
                        필터 초기화
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Song Row List */}
          {songGroups.length === 0 ? (
            <Card className="space-y-3 p-10 text-center">
              <p className="text-sm font-bold text-white">
                {activeTab === 'favorites'
                  ? '아직 좋아요 또는 즐겨찾기한 곡이 없습니다.'
                  : activeTab === 'following'
                    ? '팔로우한 제작자의 채보가 없습니다. 상단 제작자 목록에서 팔로우해 보세요!'
                    : activeTab === 'playlists'
                      ? '이 플레이리스트에 담긴 곡이 없습니다. 곡 우측의 [+] 버튼으로 추가해 보세요!'
                      : '검색 조건에 일치하는 곡을 찾지 못했습니다.'}
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                {(query || activeFilterCount > 0) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      handleQueryChange('');
                      setSourceScope('all');
                      setDifficulty('all');
                      setKeyCount('all');
                    }}
                  >
                    검색어 · 필터 초기화
                  </Button>
                )}
                {activeTab !== 'recommend' && (
                  <Button
                    size="sm"
                    icon={<Wand2 className="h-3.5 w-3.5" />}
                    onClick={() => {
                      handleQueryChange('');
                      setActiveTab('recommend');
                    }}
                  >
                    최근 플레이 유사곡 추천 보기
                  </Button>
                )}
              </div>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {songGroups.map((group, idx) => {
                const rep = group.representative;
                const isSelected = selectedGroup?.groupId === group.groupId;
                const anyLiked = group.charts.some((c) => likedSet.has(c.id));
                const flameTier = Math.max(
                  1,
                  Math.min(5, Math.ceil(Math.log2(group.totalPlays + group.totalLikes * 3 + 2)))
                );
                const levelText =
                  group.minLevel === group.maxLevel
                    ? `D${group.minLevel}`
                    : `D${group.minLevel}~D${group.maxLevel}`;
                const npsText =
                  Math.abs(group.maxNps - group.minNps) < 0.15
                    ? group.maxNps.toFixed(1)
                    : `${group.minNps.toFixed(1)}-${group.maxNps.toFixed(1)}`;

                return (
                  <motion.div
                    key={group.groupId}
                    layout="position"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18, delay: Math.min(idx * 0.018, 0.2) }}
                    onClick={() => handleSelectSongGroup(group)}
                    onDoubleClick={() => handleLaunchPlay(rep)}
                    className={`group relative flex cursor-pointer items-center gap-3.5 rounded-2xl border p-2.5 transition sm:gap-4 sm:p-3 ${
                      isSelected
                        ? 'border-white/55 bg-[#1B1E30]/95 shadow-[0_0_26px_rgba(155,108,255,0.2)]'
                        : 'border-white/8 bg-[#141624]/82 hover:border-white/22 hover:bg-[#191C2D]/90'
                    }`}
                  >
                    {/* Left 16:9 Thumbnail */}
                    <div className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-xl sm:w-36">
                      <ChartArtwork
                        chart={rep}
                        className="h-full w-full"
                        imgClassName="transition duration-300 group-hover:scale-105"
                      />

                      {/* Quick Play Hover Overlay on Thumbnail */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleLaunchPlay(rep);
                        }}
                        aria-label={`${group.title} 바로 플레이`}
                        className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition group-hover:opacity-100"
                      >
                        <span className="bv-gradient-bg flex h-9 w-9 items-center justify-center rounded-full text-white shadow-lg">
                          <Play className="ml-0.5 h-4 w-4 fill-current" />
                        </span>
                      </button>

                      {/* Popularity Rank Badge (#1, #2, #3...) */}
                      {activeTab === 'popular' && (
                        <div className="pointer-events-none absolute bottom-1.5 right-1.5 rounded-lg bg-black/75 px-2 py-0.5 font-display text-xs font-black text-white backdrop-blur-md">
                          #{idx + 1}
                        </div>
                      )}

                      {/* Recommendation Match % Badge */}
                      {activeTab === 'recommend' && group.recommendation && (
                        <div className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-md border border-[#2DE0A0]/45 bg-black/75 px-1.5 py-0.5 font-display text-[10px] font-black text-[#2DE0A0] backdrop-blur-md">
                          {group.recommendation.matchPercent}% 일치
                        </div>
                      )}
                    </div>

                    {/* Center Song & Chart Metadata */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <CheckCircle2
                          className={`h-4 w-4 shrink-0 ${
                            group.isBuiltin
                              ? 'fill-[#4ADE80] text-[#141624]'
                              : rep.source === 'ai'
                                ? 'fill-[#00D9FF] text-[#141624]'
                                : 'fill-[#C084FC] text-[#141624]'
                          }`}
                        />
                        <h3 className="truncate text-sm font-extrabold text-white sm:text-base">
                          {group.title}
                        </h3>
                      </div>

                      <p className="truncate text-xs text-white/70">{group.artist}</p>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-white/55">
                        <span>
                          채보 제작{' '}
                          <button
                            type="button"
                            onClick={(e) => {
                              if (onOpenCreator && !group.isBuiltin) {
                                e.stopPropagation();
                                stopPreview();
                                onOpenCreator(group.creatorId);
                              }
                            }}
                            className="font-semibold text-white/80 underline decoration-white/30 underline-offset-2 hover:text-[#00D9FF]"
                          >
                            {group.creatorName}
                          </button>
                        </span>
                        {activeTab === 'recommend' && group.recommendation && (
                          <span className="truncate text-[#D6C2FF]">
                            · ✦ {group.recommendation.primaryReason}
                          </span>
                        )}
                      </div>

                      {/* Rhythm Plus V2 Bottom Micro-Telemetry Row */}
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5 text-[11px] text-white/60">
                        <span className="inline-flex items-center gap-0.5" title="인기도">
                          {Array.from({ length: flameTier }).map((_, fIdx) => (
                            <Flame
                              key={fIdx}
                              className="h-3 w-3 fill-white/45 text-white/45"
                            />
                          ))}
                        </span>
                        <span className="inline-flex items-center gap-1 font-display">
                          <Clock className="h-3 w-3 text-white/45" />
                          {formatTime(group.durationSec)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Music2 className="h-3 w-3 text-white/45" />
                          채보 {group.charts.length}개
                        </span>
                        <span className="font-display text-white/75">
                          #{group.keyCounts.map((k) => `${k}K`).join(', ')}
                        </span>
                        <span className="inline-flex items-center gap-1 font-display text-white/75">
                          <Activity className="h-3 w-3 text-[#00D9FF]/75" />
                          {levelText}
                        </span>
                        <span className="inline-flex items-center gap-1 font-display text-white/75">
                          <DensityBars nps={group.maxNps} />
                          {npsText}
                        </span>
                      </div>
                    </div>

                    {/* Right Circular Action Buttons (+ Playlist · ♡ Like) */}
                    <div className="relative flex shrink-0 items-center gap-2 pr-1">
                      <div className="relative">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPlaylistMenuChartId((prev) =>
                              prev === rep.id ? null : rep.id
                            );
                          }}
                          title="플레이리스트에 담기"
                          className="flex h-8 w-8 items-center justify-center rounded-full border border-white/12 bg-white/[0.06] text-white/80 transition hover:bg-white/18 hover:text-white"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                        <AnimatePresence>
                          {playlistMenuChartId === rep.id && renderPlaylistAddPopover(rep, 'right')}
                        </AnimatePresence>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleLike?.(rep.id);
                        }}
                        title="좋아요"
                        className={`flex h-8 w-8 items-center justify-center rounded-full border transition ${
                          anyLiked
                            ? 'border-[#FF4F7D]/60 bg-[#FF4F7D]/22 text-[#FF6B95]'
                            : 'border-white/12 bg-white/[0.06] text-white/80 hover:bg-white/18 hover:text-white'
                        }`}
                      >
                        <Heart className={`h-3.5 w-3.5 ${anyLiked ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}

          {/* Companion Recent-Play Similarity Strip when searching with a keyword on 'all' */}
          {companionSimilarItems.length > 0 && (
            <div className="mt-6 space-y-3 rounded-2xl border border-[#9B6CFF]/30 bg-[#141525]/85 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-extrabold text-white sm:text-sm">
                  <Wand2 className="h-4 w-4 text-[#00D9FF]" />
                  <span>최근 플레이한 곡과 비슷한 알고리즘 추천</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    handleQueryChange('');
                    setActiveTab('recommend');
                  }}
                  className="text-xs font-bold text-[#00D9FF] hover:underline"
                >
                  추천 탭 전체 보기 →
                </button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {companionSimilarItems.map((item) => (
                  <div
                    key={item.chart.id}
                    onClick={() => {
                      const targetGroup = groupChartsIntoSongSets({
                        charts: [item.chart],
                        recommendationMap: recBundle.byChartId,
                      })[0];
                      if (targetGroup) {
                        handleQueryChange('');
                        setActiveTab('recommend');
                        handleSelectSongGroup(targetGroup);
                      }
                    }}
                    className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-2.5 transition hover:border-[#00D9FF]/45 hover:bg-white/[0.08]"
                  >
                    <ChartArtwork
                      chart={item.chart}
                      className="h-12 w-20 shrink-0 rounded-lg"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-xs font-bold text-white">
                          {item.chart.title}
                        </span>
                        <span className="shrink-0 font-display text-[10px] font-black text-[#2DE0A0]">
                          {item.matchPercent}%
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[10px] text-[#D8C6FF]">
                        ✦ {item.primaryReason}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleLaunchPlay(item.chart);
                      }}
                      className="bv-gradient-bg flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white"
                    >
                      <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* ================================================================= */}
        {/* RIGHT COLUMN: Sticky Desktop Live Song Inspector                  */}
        {/* ================================================================= */}
        {selectedGroup && !inspectorCollapsedDesktop && (
          <motion.aside
            key={selectedGroup.groupId}
            initial={{ opacity: 0, x: 14 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.2 }}
            className="hidden lg:sticky lg:top-20 lg:col-span-5 lg:block"
          >
            {renderInspectorContent(false)}
          </motion.aside>
        )}
      </div>

      {/* Mobile / Tablet Slide-Up Song Inspector Drawer */}
      <AnimatePresence>
        {inspectorOpenMobile && selectedGroup && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => {
              stopPreview();
              setInspectorOpenMobile(false);
            }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm lg:hidden"
          >
            <motion.div
              initial={{ y: 60, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 360, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-3xl"
            >
              {renderInspectorContent(true)}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Scroll-to-Top Button (matches bottom-right ^ circle in Screenshot 1) */}
      <AnimatePresence>
        {showScrollTop && (
          <motion.button
            type="button"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-label="맨 위로 이동"
            className="fixed bottom-20 right-5 z-30 flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-[#1B1E30]/90 text-white shadow-xl backdrop-blur-md transition hover:bg-[#272B42]"
          >
            <ArrowUp className="h-4 w-4" />
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
