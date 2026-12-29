import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  ArrowUp,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Dices,
  Download,
  Edit3,
  ExternalLink,
  EyeOff,
  Flame,
  FolderPlus,
  Gauge,
  Heart,
  History,
  ListMusic,
  Loader2,
  MessageSquare,
  MoreVertical,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Share2,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Volume2,
  Wand2,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { usePreviewPlayer } from '../contexts/PreviewPlayerContext';
import { useToast } from '../contexts/ToastContext';
import { useSettings } from '../contexts/SettingsContext';
import { DIFFICULTY_META, KEY_COUNT_OPTIONS } from '../data/keyLayouts';
import { sharedAudioEngine } from '../lib/audioSynth';
import {
  clearRecentSearchQueries,
  createPlaylist,
  deletePlaylist,
  dismissRecommendedChart,
  isPersonalizationEnabled,
  isSearchHistoryEnabled,
  loadDismissedChartIds,
  loadFollowedCreators,
  loadMutedCreatorIds,
  loadPlaylists,
  loadRecentSearchQueries,
  muteRecommendedCreator,
  pushRecentSearchQuery,
  removeRecentSearchQuery,
  resetDismissedRecommendations,
  setPersonalizationEnabled,
  setSearchHistoryEnabled,
  toggleChartInPlaylist,
  toggleFollowedCreator,
  type UserPlaylist,
} from '../lib/localStore';
import { SPRING_CHEWY, SPRING_FLUID, SPRING_SNAPPY } from '../lib/motion';
import {
  buildPersonalizedRecommendations,
  computeChartNps,
  groupChartsIntoSongSets,
  matchesSourceScope,
  scorePopularGroup,
  type PlayCatalogTab,
  type PlaySearchIntent,
  type PopularPeriod,
  type SongGroupItem,
  type SourceScope,
} from '../lib/recommendations';
import {
  buildCreatorSearchResults,
  buildSearchAutocomplete,
  parsePlayHashUrl,
  scoreChartSearchRelevance,
  serializePlayHashUrl,
  type SearchAutocompleteItem,
  type SearchResultCategory,
  type SearchSortMode,
  type SearchUiStatus,
} from '../lib/searchEngine';
import { SKINS } from '../lib/skins';
import { cn, formatNumber, formatRelativeDate, formatTime } from '../lib/utils';
import { addComment, deleteOwnComment, fetchComments } from '../services/repository';
import { adminDeleteCommentApi } from '../services/apiClient';
import type { CommentItem } from '../types/database';
import type {
  Chart,
  DifficultyKey,
  GaugeMode,
  KeyCount,
  LaneEffector,
  PlayResult,
} from '../types/game';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ChartArtwork } from '../components/ui/ChartArtwork';
import { DifficultyBadge, SourceBadge } from '../components/ui/Badge';

const PAGE_SIZE = 18;

const CATALOG_TABS: {
  id: PlayCatalogTab;
  label: string;
  icon: typeof Star;
  accent: string;
}[] = [
  { id: 'recommend', label: '추천', icon: Star, accent: '#FBBF24' },
  { id: 'favorites', label: '즐겨찾기', icon: Heart, accent: '#FB7185' },
  { id: 'following', label: '팔로잉', icon: Users, accent: '#C084FC' },
  { id: 'popular', label: '인기곡', icon: Flame, accent: '#F59E0B' },
  { id: 'all', label: '모든 곡', icon: Search, accent: '#38BDF8' },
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

const SORT_LABELS: Record<SearchSortMode, string> = {
  relevance: '관련도순',
  latest: '최근 추가순',
  updated: '최근 수정순',
  popular: '종합 인기순',
  plays: '플레이 횟수순',
  likes: '좋아요순',
  bpm: 'BPM순',
};

const EFFECTOR_CYCLE: { id: LaneEffector; label: string; short: string }[] = [
  { id: 'none', label: 'NORMAL', short: 'OFF' },
  { id: 'mirror', label: 'MIRROR', short: 'MIR' },
  { id: 'random', label: 'RANDOM', short: 'RND' },
  { id: 'half_random', label: 'HALF RND', short: 'H-R' },
];

const GAUGE_CYCLE: { id: GaugeMode; label: string; color: string }[] = [
  { id: 'standard', label: 'STANDARD', color: '#38BDF8' },
  { id: 'hard', label: 'HARD LIFE', color: '#FB7185' },
  { id: 'no_fail', label: 'NO FAIL', color: '#34D399' },
];

function DensityBars({ nps }: { nps: number }) {
  const filled = Math.max(1, Math.min(5, Math.round(nps / 1.15)));
  const colors = ['#34D399', '#38BDF8', '#FBBF24', '#C084FC', '#FB7185'];
  return (
    <span className="inline-flex items-end gap-[2px]" title={`초당 노트 밀도 ${nps.toFixed(1)} NPS`}>
      {[0, 1, 2, 3, 4].map((idx) => (
        <span
          key={idx}
          className="w-[2.5px] rounded-full"
          style={{
            height: `${7 + idx * 1.5}px`,
            backgroundColor: idx < filled ? colors[idx] : 'rgba(255,255,255,0.16)',
          }}
        />
      ))}
    </span>
  );
}

/**
 * DJMAX RESPECT V 15-Star Neon Level Meter
 */
function DjmaxStarMeter({ levelRating, color }: { levelRating: number; color: string }) {
  const filledStars = Math.max(1, Math.min(15, Math.round((levelRating / 20) * 15)));
  return (
    <div
      className="flex items-center gap-[3px]"
      aria-label={`난이도 레벨 ${levelRating}`}
      title={`난이도 레벨 Lv.${levelRating}`}
    >
      {Array.from({ length: 15 }).map((_, idx) => {
        const active = idx < filledStars;
        const starColor =
          idx >= 11 ? '#FB7185' : idx >= 7 ? '#C084FC' : color || '#FBBF24';
        return (
          <Star
            key={idx}
            className="h-3.5 w-3.5 transition-transform duration-200"
            style={{
              color: active ? starColor : 'rgba(255,255,255,0.13)',
              fill: active ? starColor : 'transparent',
              filter: active ? `drop-shadow(0 0 5px ${starColor}88)` : undefined,
            }}
          />
        );
      })}
    </div>
  );
}

export function PlayPage({
  charts,
  likedIds,
  favoriteIds = [],
  recentRecords = [],
  searchIntent = null,
  onActiveChartChange,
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
  onActiveChartChange?: (c: Chart) => void;
  onToggleLike?: (chartId: string) => void;
  onToggleFavorite?: (chartId: string) => void;
  onSelectChart: (c: Chart) => void;
  onQuickPlay: (c: Chart) => void;
  onEditInStudio?: (c: Chart) => void;
  onOpenCreator?: (creatorId: string) => void;
}) {
  const { user, session, profile, unlockedSkins, isConfigured, setAuthModalOpen } = useAuth();
  const {
    currentChart: previewingChart,
    isPlaying: previewPlaying,
    togglePreviewChart,
    stopPreview,
  } = usePreviewPlayer();
  const { settings, updateSettings } = useSettings();
  const { pushToast } = useToast();

  // Initialize from URL hash query parameters (#/play?q=...) or incoming searchIntent
  const initialUrlState = useMemo(
    () => (typeof window !== 'undefined' ? parsePlayHashUrl(window.location.hash) : {}),
    []
  );

  const [activeTab, setActiveTab] = useState<PlayCatalogTab>(
    () => searchIntent?.tab ?? initialUrlState.tab ?? 'all'
  );
  const [resultCategory, setResultCategory] = useState<SearchResultCategory>(
    () => searchIntent?.category ?? initialUrlState.category ?? 'all'
  );
  const [popularPeriod, setPopularPeriod] = useState<PopularPeriod>('today');
  const [query, setQuery] = useState(() => searchIntent?.query ?? initialUrlState.query ?? '');
  const [debouncedQuery, setDebouncedQuery] = useState(() =>
    (searchIntent?.query ?? initialUrlState.query ?? '').trim()
  );
  const [sourceScope, setSourceScope] = useState<SourceScope>(
    () => searchIntent?.sourceScope ?? initialUrlState.sourceScope ?? 'all'
  );
  const [difficulty, setDifficulty] = useState<DifficultyKey | 'all'>(
    () => initialUrlState.difficulty ?? 'all'
  );
  const [keyCount, setKeyCount] = useState<KeyCount | 'all'>(
    () => initialUrlState.keyCount ?? 'all'
  );
  const [sortBy, setSortBy] = useState<SearchSortMode>(() => {
    const q = (searchIntent?.query ?? initialUrlState.query ?? '').trim();
    return initialUrlState.sortBy ?? (q ? 'relevance' : 'latest');
  });
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  // Autocomplete & Search History & Server Search States
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [activeSuggestIdx, setActiveSuggestIdx] = useState(-1);
  const [recentQueries, setRecentQueries] = useState<string[]>(() => loadRecentSearchQueries());
  const [historyEnabled, setHistoryEnabled] = useState<boolean>(() => isSearchHistoryEnabled());
  const [searchStatus, setSearchStatus] = useState<SearchUiStatus>('initial');
  const [searchErrorMsg, setSearchErrorMsg] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  // Personalized Recommendation User Controls
  const [personalizationOn, setPersonalizationOn] = useState<boolean>(() =>
    isPersonalizationEnabled()
  );
  const [dismissedIds, setDismissedIds] = useState<string[]>(() => loadDismissedChartIds());
  const [mutedCreators, setMutedCreators] = useState<string[]>(() => loadMutedCreatorIds());
  const [focusSeedChartId, setFocusSeedChartId] = useState<string | null>(
    () => searchIntent?.seedChartId ?? null
  );
  const [recJitterSeed, setRecJitterSeed] = useState(0);

  // Custom Playlists & Followed Creators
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

  // Freestyle Deck / Inspector State
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [activeInspectorChartId, setActiveInspectorChartId] = useState<string | null>(null);
  const [inspectorOpenMobile, setInspectorOpenMobile] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [commentsExpanded, setCommentsExpanded] = useState(false);

  // Inline Comments inside Freestyle Deck
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);

  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Apply incoming searchIntent from HomePage
  useEffect(() => {
    if (!searchIntent) return;
    if (searchIntent.tab) setActiveTab(searchIntent.tab);
    if (searchIntent.category) setResultCategory(searchIntent.category);
    if (searchIntent.sourceScope) setSourceScope(searchIntent.sourceScope);
    if (typeof searchIntent.query === 'string') {
      setQuery(searchIntent.query);
      setDebouncedQuery(searchIntent.query.trim());
      setSortBy(searchIntent.query.trim() ? 'relevance' : 'latest');
    }
    if (searchIntent.tag) {
      const tagged = `#${searchIntent.tag.replace(/^#/, '')}`;
      setQuery(tagged);
      setDebouncedQuery(tagged);
      setSortBy('relevance');
    }
    setFocusSeedChartId(searchIntent.seedChartId ?? null);
    setVisibleCount(PAGE_SIZE);
  }, [searchIntent]);

  // Debounce search query (240ms) + reset pagination
  useEffect(() => {
    if (query.trim() !== debouncedQuery) {
      setSearchStatus('typing');
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setVisibleCount(PAGE_SIZE);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [debouncedQuery, query]);

  // Sync URL hash parameters cleanly (#/play?q=...&tab=...)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.location.hash.startsWith('#/play')) return;
    const nextHash = serializePlayHashUrl({
      query: debouncedQuery,
      tab: activeTab,
      category: resultCategory,
      sourceScope,
      difficulty,
      keyCount,
      sortBy,
    });
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash);
    }
  }, [activeTab, debouncedQuery, difficulty, keyCount, resultCategory, sortBy, sourceScope]);

  // Restore state on browser Back/Forward popstate
  useEffect(() => {
    const onPop = () => {
      if (!window.location.hash.startsWith('#/play')) return;
      const parsed = parsePlayHashUrl(window.location.hash);
      if (parsed.query !== undefined) {
        setQuery(parsed.query);
        setDebouncedQuery(parsed.query);
      }
      if (parsed.tab) setActiveTab(parsed.tab);
      if (parsed.category) setResultCategory(parsed.category);
      if (parsed.sourceScope) setSourceScope(parsed.sourceScope);
      if (parsed.difficulty) setDifficulty(parsed.difficulty);
      if (parsed.keyCount) setKeyCount(parsed.keyCount);
      if (parsed.sortBy) setSortBy(parsed.sortBy);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Cancellable Server Search Verification with AbortController
  useEffect(() => {
    const q = debouncedQuery;
    if (!q) {
      setSearchErrorMsg(null);
      setSearchStatus('initial');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSearchStatus('offline');
      setSearchErrorMsg('오프라인 상태입니다. 로컬에 캐시된 곡 목록에서 검색 결과를 표시합니다.');
      return;
    }

    const controller = new AbortController();
    setSearchStatus('loading');
    setSearchErrorMsg(null);

    const apiBase = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') || '';
    const params = new URLSearchParams({ q, limit: '25' });
    if (difficulty !== 'all') params.set('difficulty', difficulty);
    if (keyCount !== 'all') params.set('keyCount', String(keyCount));

    fetch(`${apiBase}/api/search?${params.toString()}`, { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        if (res.status === 429) {
          setSearchStatus('rate_limited');
          setSearchErrorMsg('검색 요청이 너무 빠릅니다. 잠시 후 다시 시도해 주세요.');
          return;
        }
        if (!res.ok && res.status >= 500) {
          setSearchStatus('error');
          setSearchErrorMsg('원격 검색 서버 응답에 일시적인 오류가 발생했습니다.');
          return;
        }
        setSearchStatus('success');
      })
      .catch((err) => {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return;
        }
        setSearchStatus('success');
      });

    return () => controller.abort();
  }, [debouncedQuery, difficulty, keyCount, retryTick]);

  // Close autocomplete & playlist popover on outside pointerdown WITHOUT blocking first-click actions
  const searchBoxWrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!suggestOpen && !playlistMenuChartId) return;
    const onOutside = (e: MouseEvent | PointerEvent) => {
      const target = e.target as Node | null;
      if (
        suggestOpen &&
        searchBoxWrapRef.current &&
        target &&
        !searchBoxWrapRef.current.contains(target)
      ) {
        setSuggestOpen(false);
      }
      if (playlistMenuChartId) {
        const el = target as HTMLElement | null;
        if (!el?.closest?.('[data-playlist-popover]')) {
          setPlaylistMenuChartId(null);
        }
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('pointerdown', onOutside);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('pointerdown', onOutside);
    };
  }, [playlistMenuChartId, suggestOpen]);

  useEffect(() => {
    const onScroll = () => setShowScrollTop(window.scrollY > 360);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const likedSet = useMemo(() => new Set(likedIds), [likedIds]);
  const favSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const followedSet = useMemo(() => new Set(followedCreatorIds), [followedCreatorIds]);

  const bestByChartId = useMemo(() => {
    const map = new Map<string, PlayResult>();
    for (const r of recentRecords) {
      const prev = map.get(r.chartId);
      if (!prev || r.score > prev.score) map.set(r.chartId, r);
    }
    return map;
  }, [recentRecords]);

  const recentSeedOptions = useMemo(() => {
    const seenSongs = new Set<string>();
    const out: { chartId: string; title: string }[] = [];
    for (const rec of recentRecords) {
      const c = charts.find((item) => item.id === rec.chartId);
      if (!c) continue;
      const dedupKey = `${c.songId}::${c.title.trim().toLowerCase()}`;
      if (seenSongs.has(dedupKey)) continue;
      seenSongs.add(dedupKey);
      out.push({ chartId: c.id, title: c.title });
      if (out.length >= 5) break;
    }
    return out;
  }, [charts, recentRecords]);

  const recBundle = useMemo(
    () =>
      buildPersonalizedRecommendations({
        charts,
        recentRecords,
        likedIds,
        favoriteIds,
        followedCreatorIds,
        dismissedChartIds: dismissedIds,
        mutedCreatorIds: mutedCreators,
        personalizationEnabled: personalizationOn,
        preferredKeyCount: settings.keyCount,
        playerLevel: profile.level,
        focusSeedChartId,
        jitterSeed: recJitterSeed,
      }),
    [
      charts,
      dismissedIds,
      favoriteIds,
      focusSeedChartId,
      followedCreatorIds,
      likedIds,
      mutedCreators,
      personalizationOn,
      profile.level,
      recJitterSeed,
      recentRecords,
      settings.keyCount,
    ]
  );

  const autocompleteItems = useMemo(
    () =>
      buildSearchAutocomplete({
        query,
        charts,
        recentQueries: historyEnabled ? recentQueries : [],
        limit: 7,
      }),
    [charts, historyEnabled, query, recentQueries]
  );

  const selectedPlaylist = useMemo(
    () => playlists.find((p) => p.id === selectedPlaylistId) ?? playlists[0] ?? null,
    [playlists, selectedPlaylistId]
  );

  const { songGroups, matchingChartsList, matchingCreators, activeFilterCount } = useMemo(() => {
    const q = debouncedQuery;
    const relevanceMap = new Map<string, number>();

    let filterCount = 0;
    if (sourceScope !== 'all') filterCount += 1;
    if (difficulty !== 'all') filterCount += 1;
    if (keyCount !== 'all') filterCount += 1;

    const playlistChartSet = new Set(selectedPlaylist?.chartIds ?? []);
    const dismissedSet = new Set(dismissedIds);
    const mutedSet = new Set(mutedCreators);

    const matchingCharts = charts.filter((c) => {
      if (!matchesSourceScope(c, sourceScope)) return false;
      if (difficulty !== 'all' && c.difficulty !== difficulty) return false;
      if (keyCount !== 'all' && c.keyCount !== keyCount) return false;

      if (activeTab === 'recommend' && !q) {
        if (dismissedSet.has(c.id) || mutedSet.has(c.creatorId)) return false;
      } else if (activeTab === 'favorites') {
        if (!favSet.has(c.id) && !likedSet.has(c.id)) return false;
      } else if (activeTab === 'following') {
        if (!followedSet.has(c.creatorId)) return false;
      } else if (activeTab === 'playlists') {
        if (!playlistChartSet.has(c.id)) return false;
      }

      if (q) {
        const rel = scoreChartSearchRelevance(c, q);
        if (rel <= 0) return false;
        relevanceMap.set(c.id, rel);
      }
      return true;
    });

    const sortedIndividualCharts = [...matchingCharts].sort((a, b) => {
      if (q && sortBy === 'relevance') {
        return (relevanceMap.get(b.id) ?? 0) - (relevanceMap.get(a.id) ?? 0);
      }
      if (sortBy === 'plays') return b.playCount - a.playCount;
      if (sortBy === 'likes') return b.likeCount - a.likeCount;
      if (sortBy === 'updated') {
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      }
      if (sortBy === 'bpm') return b.bpm - a.bpm;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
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
        return (b.recommendation?.rawScore ?? -999) - (a.recommendation?.rawScore ?? -999);
      }
      if (q && sortBy === 'relevance') {
        return b.relevanceScore - a.relevanceScore || b.totalLikes - a.totalLikes;
      }
      if (sortBy === 'plays') return b.totalPlays - a.totalPlays;
      if (sortBy === 'likes') return b.totalLikes - a.totalLikes;
      if (sortBy === 'updated') {
        return (
          new Date(b.representative.updatedAt).getTime() -
          new Date(a.representative.updatedAt).getTime()
        );
      }
      if (sortBy === 'bpm') return b.representative.bpm - a.representative.bpm;
      if (sortBy === 'popular') {
        return b.totalPlays + b.totalLikes * 3 - (a.totalPlays + a.totalLikes * 3);
      }
      return new Date(b.latestCreatedAt).getTime() - new Date(a.latestCreatedAt).getTime();
    });

    const creators = buildCreatorSearchResults(
      charts.filter((c) => matchesSourceScope(c, sourceScope)),
      q
    );

    return {
      songGroups: groups,
      matchingChartsList: sortedIndividualCharts,
      matchingCreators: creators,
      activeFilterCount: filterCount,
    };
  }, [
    activeTab,
    charts,
    debouncedQuery,
    difficulty,
    dismissedIds,
    favSet,
    followedSet,
    keyCount,
    likedSet,
    mutedCreators,
    popularPeriod,
    recBundle.byChartId,
    selectedPlaylist?.chartIds,
    sortBy,
    sourceScope,
  ]);

  const companionSimilarItems = useMemo(() => {
    if (activeTab !== 'all' || !debouncedQuery) return [];
    const shownIds = new Set(songGroups.slice(0, 4).map((g) => g.representative.id));
    return recBundle.items.filter((item) => !shownIds.has(item.chart.id)).slice(0, 4);
  }, [activeTab, debouncedQuery, recBundle.items, songGroups]);

  const suggestedCreators = useMemo(() => {
    const map = new Map<
      string,
      {
        creatorId: string;
        creatorName: string;
        chartCount: number;
        totalLikes: number;
        isBuiltin: boolean;
      }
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

  const allGroupSiblingCharts = useMemo(() => {
    if (!selectedGroup) return [];
    const siblings = charts
      .filter((c) =>
        selectedGroup.isBuiltin
          ? (c.isBuiltin || c.source === 'builtin') &&
            c.songId === selectedGroup.representative.songId
          : c.creatorId === selectedGroup.creatorId &&
            (c.youtubeId || c.songId || c.title.trim().toLowerCase()) ===
              (selectedGroup.representative.youtubeId ||
                selectedGroup.representative.songId ||
                selectedGroup.representative.title.trim().toLowerCase())
      )
      .filter((c) => (keyCount === 'all' ? true : c.keyCount === keyCount))
      .sort((a, b) => a.keyCount - b.keyCount || a.levelRating - b.levelRating);
    return siblings.length > 0 ? siblings : selectedGroup.charts;
  }, [charts, keyCount, selectedGroup]);

  const activeInspectorChart: Chart | null = useMemo(() => {
    if (!selectedGroup) return null;
    return (
      allGroupSiblingCharts.find((c) => c.id === activeInspectorChartId) ??
      selectedGroup.charts.find((c) => c.id === activeInspectorChartId) ??
      allGroupSiblingCharts[0] ??
      selectedGroup.representative
    );
  }, [activeInspectorChartId, allGroupSiblingCharts, selectedGroup]);

  // Update global AmbientBackdrop whenever selected chart changes
  useEffect(() => {
    if (activeInspectorChart) {
      onActiveChartChange?.(activeInspectorChart);
    }
  }, [activeInspectorChart, onActiveChartChange]);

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

  const handleLaunchPlay = useCallback(
    (chart: Chart) => {
      stopPreview();
      sharedAudioEngine.playClickSfx(true);
      onQuickPlay(chart);
    },
    [onQuickPlay, stopPreview]
  );

  // Quick Effector, Speed, Gauge & Skin Cyclers right on Freestyle Deck
  const adjustNoteSpeed = useCallback(
    (delta: number) => {
      const next = Math.max(1.0, Math.min(5.0, Math.round((settings.noteSpeed + delta) * 10) / 10));
      if (next !== settings.noteSpeed) {
        sharedAudioEngine.playClickSfx(false);
        updateSettings({ noteSpeed: next });
      }
    },
    [settings.noteSpeed, updateSettings]
  );

  const cycleLaneEffector = useCallback(() => {
    sharedAudioEngine.playClickSfx(false);
    const cur = settings.laneEffector ?? 'none';
    const idx = EFFECTOR_CYCLE.findIndex((e) => e.id === cur);
    const next = EFFECTOR_CYCLE[(idx + 1) % EFFECTOR_CYCLE.length];
    updateSettings({ laneEffector: next.id });
  }, [settings.laneEffector, updateSettings]);

  const cycleGaugeMode = useCallback(() => {
    sharedAudioEngine.playClickSfx(false);
    const cur = settings.gaugeMode ?? 'standard';
    const idx = GAUGE_CYCLE.findIndex((g) => g.id === cur);
    const next = GAUGE_CYCLE[(idx + 1) % GAUGE_CYCLE.length];
    updateSettings({ gaugeMode: next.id });
  }, [settings.gaugeMode, updateSettings]);

  const cycleNoteSkin = useCallback(() => {
    sharedAudioEngine.playClickSfx(false);
    const pool = SKINS.filter((s) => unlockedSkins.includes(s.id));
    if (pool.length <= 1) return;
    const curIdx = pool.findIndex((s) => s.id === settings.equippedSkins.note);
    const nextSkin = pool[(curIdx + 1) % pool.length];
    updateSettings({
      equippedSkins: {
        ...settings.equippedSkins,
        note: nextSkin.id,
        judgeLine: nextSkin.id,
      },
    });
  }, [settings.equippedSkins, unlockedSkins, updateSettings]);

  const spinRandomSong = useCallback(() => {
    if (songGroups.length === 0) return;
    sharedAudioEngine.playUiNavSfx();
    const pickIdx = Math.floor(Math.random() * songGroups.length);
    if (pickIdx >= visibleCount) {
      setVisibleCount(pickIdx + 6);
    }
    const pick = songGroups[pickIdx];
    setSelectedGroupId(pick.groupId);
    setActiveInspectorChartId(pick.representative.id);
    window.setTimeout(() => {
      rowRefs.current.get(pick.groupId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
    pushToast('info', `🎲 랜덤 선곡: ${pick.title}`, `${pick.artist} · Enter로 바로 시작`);
  }, [pushToast, songGroups, visibleCount]);

  // ===========================================================================
  // DJMAX RESPECT V ARCADE KEYBOARD NAVIGATION
  // ===========================================================================
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable ||
        suggestOpen
      ) {
        return;
      }

      if (resultCategory === 'creators' || songGroups.length === 0) return;

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const curIdx = Math.max(
          0,
          songGroups.findIndex((g) => g.groupId === selectedGroup?.groupId)
        );
        const nextIdx =
          e.key === 'ArrowDown'
            ? (curIdx + 1) % songGroups.length
            : (curIdx - 1 + songGroups.length) % songGroups.length;
        if (nextIdx >= visibleCount) {
          setVisibleCount(nextIdx + PAGE_SIZE);
        }
        const nextGroup = songGroups[nextIdx];
        if (nextGroup) {
          sharedAudioEngine.playUiNavSfx();
          setSelectedGroupId(nextGroup.groupId);
          setActiveInspectorChartId(nextGroup.representative.id);
          window.requestAnimationFrame(() => {
            rowRefs.current
              .get(nextGroup.groupId)
              ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          });
        }
        return;
      }

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (allGroupSiblingCharts.length <= 1 || !activeInspectorChart) return;
        e.preventDefault();
        const curIdx = Math.max(
          0,
          allGroupSiblingCharts.findIndex((c) => c.id === activeInspectorChart.id)
        );
        const nextIdx =
          e.key === 'ArrowRight'
            ? (curIdx + 1) % allGroupSiblingCharts.length
            : (curIdx - 1 + allGroupSiblingCharts.length) % allGroupSiblingCharts.length;
        sharedAudioEngine.playClickSfx(false);
        setActiveInspectorChartId(allGroupSiblingCharts[nextIdx].id);
        return;
      }

      if (e.key === '1') {
        adjustNoteSpeed(-0.1);
      } else if (e.key === '2') {
        adjustNoteSpeed(0.1);
      } else if (e.key.toLowerCase() === 'm') {
        cycleLaneEffector();
      } else if (e.key.toLowerCase() === 'r') {
        spinRandomSong();
      } else if (e.key.toLowerCase() === 'p' && activeInspectorChart) {
        togglePreviewChart(activeInspectorChart);
      } else if (
        e.key === 'Enter' &&
        activeInspectorChart &&
        (document.activeElement === document.body || tag === 'DIV')
      ) {
        e.preventDefault();
        handleLaunchPlay(activeInspectorChart);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeInspectorChart,
    adjustNoteSpeed,
    allGroupSiblingCharts,
    cycleLaneEffector,
    handleLaunchPlay,
    resultCategory,
    selectedGroup?.groupId,
    songGroups,
    spinRandomSong,
    suggestOpen,
    togglePreviewChart,
    visibleCount,
  ]);

  const commitQuery = useCallback(
    (nextVal: string) => {
      setQuery(nextVal);
      setDebouncedQuery(nextVal.trim());
      if (nextVal.trim()) {
        setSortBy('relevance');
        if (historyEnabled) {
          setRecentQueries(pushRecentSearchQuery(nextVal.trim()));
        }
      } else if (sortBy === 'relevance') {
        setSortBy('latest');
      }
      setSuggestOpen(false);
      setActiveSuggestIdx(-1);
    },
    [historyEnabled, sortBy]
  );

  const handleSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setSuggestOpen(false);
      setActiveSuggestIdx(-1);
      searchInputRef.current?.blur();
      return;
    }
    if (e.key === 'ArrowDown') {
      if (!suggestOpen) setSuggestOpen(true);
      if (autocompleteItems.length > 0) {
        e.preventDefault();
        setActiveSuggestIdx((prev) => (prev + 1) % autocompleteItems.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      if (suggestOpen && autocompleteItems.length > 0) {
        e.preventDefault();
        setActiveSuggestIdx((prev) => (prev <= 0 ? autocompleteItems.length - 1 : prev - 1));
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (suggestOpen && activeSuggestIdx >= 0 && autocompleteItems[activeSuggestIdx]) {
        handleSelectSuggestion(autocompleteItems[activeSuggestIdx]);
      } else {
        commitQuery(query);
      }
    }
  };

  const handleSelectSuggestion = (item: SearchAutocompleteItem) => {
    sharedAudioEngine.playClickSfx(false);
    if (item.kind === 'creator' && item.creatorId) {
      setResultCategory('creators');
    }
    commitQuery(item.queryValue);
  };

  const handleSelectSongGroup = (group: SongGroupItem, openMobile = true) => {
    sharedAudioEngine.playUiNavSfx();
    setSelectedGroupId(group.groupId);
    setActiveInspectorChartId(group.representative.id);
    if (openMobile) setInspectorOpenMobile(true);
  };

  const handleDismissRecommendation = (chart: Chart) => {
    sharedAudioEngine.playClickSfx(false);
    setDismissedIds(dismissRecommendedChart(chart.id));
    pushToast('info', `「${chart.title}」을(를) 추천 목록에서 숨겼습니다`);
  };

  const handleMuteCreatorInRecs = (creatorId: string, creatorName: string) => {
    sharedAudioEngine.playClickSfx(false);
    setMutedCreators(muteRecommendedCreator(creatorId));
    pushToast('info', `${creatorName} 제작자의 곡을 추천에서 숨겼습니다`);
  };

  const handleTogglePersonalization = () => {
    const next = !personalizationOn;
    setPersonalizationEnabled(next);
    setPersonalizationOn(next);
    pushToast(
      'info',
      next ? '개인화 추천이 활성화되었습니다' : '개인화 추천을 껐습니다 (품질·다양성 기준 추천)'
    );
  };

  const handleToggleSearchHistorySetting = () => {
    const next = !historyEnabled;
    setSearchHistoryEnabled(next);
    setHistoryEnabled(next);
    if (!next) {
      setRecentQueries(clearRecentSearchQueries());
    }
    pushToast('info', next ? '검색 기록 저장을 켰습니다' : '검색 기록 저장을 끄고 기록을 비웠습니다');
  };

  const handleToggleFollow = (creatorId: string, creatorName: string) => {
    sharedAudioEngine.playClickSfx(false);
    const res = toggleFollowedCreator(creatorId);
    setFollowedCreatorIds(res.followedIds);
    pushToast(
      'info',
      res.following
        ? `${creatorName} 제작자를 팔로우했습니다`
        : `${creatorName} 팔로우를 해제했습니다`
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
      pushToast(
        'error',
        '계정 정지 중에는 댓글을 작성할 수 없습니다',
        profile.banReason || undefined
      );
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
    if (
      !window.confirm(
        isAdminForce
          ? '관리자 권한으로 이 댓글을 삭제하시겠습니까?'
          : '댓글을 삭제하시겠습니까?'
      )
    ) {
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
      data-playlist-popover="true"
      initial={{ opacity: 0, y: 6, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.96 }}
      transition={SPRING_CHEWY}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'absolute top-11 z-40 w-60 space-y-2 rounded-2xl border border-white/15 bg-[#121827] p-3 text-xs shadow-2xl',
        align === 'right' ? 'right-0' : 'left-0'
      )}
    >
      <div className="flex items-center justify-between border-b border-white/10 pb-2">
        <span className="font-bold text-white">플레이리스트에 담기</span>
        <button
          type="button"
          onClick={() => setPlaylistMenuChartId(null)}
          className="text-white/50 hover:text-white"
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
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.08]"
            >
              <span className="truncate font-medium text-white">{pl.name}</span>
              <span
                className={cn(
                  'flex h-5 w-5 shrink-0 items-center justify-center rounded-md',
                  included
                    ? 'bg-[var(--bv-primary)] text-[#050912]'
                    : 'bg-white/10 text-white/55'
                )}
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
        className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--bv-primary)]/40 bg-[var(--bv-primary)]/14 py-1.5 text-[11px] font-bold text-[var(--bv-primary)] transition hover:brightness-110"
      >
        <FolderPlus className="h-3.5 w-3.5" /> 새 플레이리스트 만들기
      </button>
    </motion.div>
  );

  // ===========================================================================
  // DJMAX RESPECT V x RHYTHM PLUS V2 FREESTYLE DECK (LEFT STICKY DECK)
  // ===========================================================================
  const renderFreestyleDeck = (isMobileSheet = false) => {
    if (!selectedGroup || !activeInspectorChart) return null;
    const isLiked = likedSet.has(activeInspectorChart.id);
    const isFav = favSet.has(activeInspectorChart.id);
    const isFollowing = followedSet.has(selectedGroup.creatorId);
    const isPreviewingThisGroup = Boolean(
      previewingChart &&
        previewPlaying &&
        selectedGroup.charts.some((c) => c.id === previewingChart.id)
    );
    const recInfo = recBundle.byChartId.get(activeInspectorChart.id);
    const diffMeta = DIFFICULTY_META[activeInspectorChart.difficulty];
    const personalBest = bestByChartId.get(activeInspectorChart.id);
    const nps = computeChartNps(activeInspectorChart);
    const durSec = Math.max(1, activeInspectorChart.endTimeSec - activeInspectorChart.startTimeSec);
    const activeEffector =
      EFFECTOR_CYCLE.find((e) => e.id === (settings.laneEffector ?? 'none')) ?? EFFECTOR_CYCLE[0];
    const activeGauge =
      GAUGE_CYCLE.find((g) => g.id === (settings.gaugeMode ?? 'standard')) ?? GAUGE_CYCLE[0];
    const activeSkin =
      SKINS.find((s) => s.id === settings.equippedSkins.note) ?? SKINS[0];
    const allTags = Array.from(
      new Set([...(activeInspectorChart.tags ?? []), ...(activeInspectorChart.song?.tags ?? [])])
    ).slice(0, 6);

    return (
      <div className="bv-glass overflow-hidden rounded-3xl border border-white/14 shadow-[0_24px_64px_rgba(2,5,14,0.72)]">
        {/* Top DJMAX Button Mode Strip: ALL / 4B / 6B / 7B / 8B TUNES */}
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-black/35 px-4 py-2.5">
          <div className="flex items-baseline gap-1.5">
            <span className="font-display text-xl font-black tracking-tight text-white">
              {keyCount === 'all' ? `${activeInspectorChart.keyCount}B` : `${keyCount}B`}
            </span>
            <span className="font-display text-[10px] font-bold tracking-widest text-[var(--bv-primary)]">
              FREESTYLE TUNES
            </span>
          </div>

          <div className="flex items-center gap-1 rounded-full border border-white/10 bg-black/45 p-0.5">
            {(['all', ...KEY_COUNT_OPTIONS] as const).map((k) => {
              const active = keyCount === k;
              return (
                <button
                  key={String(k)}
                  type="button"
                  onClick={() => {
                    sharedAudioEngine.playClickSfx(false);
                    setKeyCount(k);
                  }}
                  className={cn(
                    'relative rounded-full px-2 py-0.5 font-display text-[10px] font-black transition',
                    active ? 'text-[#050912]' : 'text-white/55 hover:text-white'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId={isMobileSheet ? 'deck-key-pill-mob' : 'deck-key-pill'}
                      transition={SPRING_CHEWY}
                      className="bv-gradient-bg absolute inset-0 rounded-full"
                    />
                  )}
                  <span className="relative z-10">{k === 'all' ? 'ALL' : `${k}B`}</span>
                </button>
              );
            })}
          </div>

          {isMobileSheet && (
            <button
              type="button"
              onClick={() => setInspectorOpenMobile(false)}
              aria-label="패널 닫기"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white/80"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Full-Bleed Jacket Stage with Spring Cross-Fade */}
        <div className="relative h-52 w-full overflow-hidden bg-[#060912]">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeInspectorChart.id}
              initial={{ opacity: 0, scale: 1.05 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={SPRING_FLUID}
              className="absolute inset-0"
            >
              <ChartArtwork chart={activeInspectorChart} className="h-full w-full" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#090E1B] via-[#090E1B]/45 to-black/20" />
            </motion.div>
          </AnimatePresence>

          {/* Top Left Badges */}
          <div className="absolute left-3.5 top-3 z-10 flex flex-wrap items-center gap-1.5">
            <SourceBadge source={activeInspectorChart.source} />
            <span className="rounded-full border border-white/15 bg-black/60 px-2.5 py-0.5 font-display text-[10px] font-bold text-white/90 backdrop-blur-md bv-tabular">
              BPM {activeInspectorChart.bpm} · {formatTime(durSec)}
            </span>
            {recInfo && activeTab === 'recommend' && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#34D399]/50 bg-black/70 px-2.5 py-0.5 font-display text-[10px] font-black text-[#34D399] backdrop-blur-md">
                <Wand2 className="h-2.5 w-2.5" />
                {recInfo.matchPercent}% 일치
              </span>
            )}
          </div>

          {/* Bottom Overlay: Song Title + Action Buttons + Creator */}
          <div className="absolute inset-x-4 bottom-3.5 z-10 flex items-end justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <div>
                <div className="flex items-center gap-1.5">
                  <CheckCircle2
                    className={cn(
                      'h-4 w-4 shrink-0',
                      selectedGroup.isBuiltin
                        ? 'fill-[#34D399] text-[#08101D]'
                        : 'fill-[#38BDF8] text-[#08101D]'
                    )}
                  />
                  <h2 className="truncate text-xl font-black tracking-tight text-white drop-shadow">
                    {selectedGroup.title}
                  </h2>
                </div>
                <p className="truncate text-xs font-semibold text-white/75">
                  {selectedGroup.artist}
                </p>
              </div>

              {/* Circular Quick-Action Pills */}
              <div className="relative flex items-center gap-1.5">
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.08 }}
                  whileTap={{ scale: 0.92 }}
                  transition={SPRING_SNAPPY}
                  onClick={() => togglePreviewChart(activeInspectorChart)}
                  title={isPreviewingThisGroup ? '미리듣기 정지 (P)' : '미리듣기 (P)'}
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition',
                    isPreviewingThisGroup
                      ? 'border-[var(--bv-primary)] bg-[var(--bv-primary)] text-[#050912] shadow-[var(--bv-glow-primary)]'
                      : 'border-white/20 bg-black/55 text-white hover:bg-white/20'
                  )}
                >
                  {isPreviewingThisGroup ? (
                    <Pause className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                </motion.button>

                <div className="relative">
                  <motion.button
                    type="button"
                    whileHover={{ scale: 1.08 }}
                    whileTap={{ scale: 0.92 }}
                    onClick={() =>
                      setPlaylistMenuChartId((prev) =>
                        prev === `insp:${activeInspectorChart.id}`
                          ? null
                          : `insp:${activeInspectorChart.id}`
                      )
                    }
                    title="플레이리스트에 담기"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white backdrop-blur-md transition hover:bg-white/20"
                  >
                    <Plus className="h-4 w-4" />
                  </motion.button>
                  <AnimatePresence>
                    {playlistMenuChartId === `insp:${activeInspectorChart.id}` &&
                      renderPlaylistAddPopover(activeInspectorChart, 'left')}
                  </AnimatePresence>
                </div>

                <motion.button
                  type="button"
                  whileHover={{ scale: 1.08 }}
                  whileTap={{ scale: 0.92 }}
                  onClick={() => onToggleLike?.(activeInspectorChart.id)}
                  title="좋아요"
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition',
                    isLiked
                      ? 'border-[#FB7185]/75 bg-[#FB7185]/25 text-[#FB7185]'
                      : 'border-white/20 bg-black/55 text-white hover:bg-white/20'
                  )}
                >
                  <Heart className={cn('h-3.5 w-3.5', isLiked && 'fill-current')} />
                </motion.button>

                <motion.button
                  type="button"
                  whileHover={{ scale: 1.08 }}
                  whileTap={{ scale: 0.92 }}
                  onClick={() => onToggleFavorite?.(activeInspectorChart.id)}
                  title="즐겨찾기"
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition',
                    isFav
                      ? 'border-[#FBBF24]/75 bg-[#FBBF24]/25 text-[#FBBF24]'
                      : 'border-white/20 bg-black/55 text-white hover:bg-white/20'
                  )}
                >
                  <Bookmark className={cn('h-3.5 w-3.5', isFav && 'fill-current')} />
                </motion.button>

                <div className="relative">
                  <motion.button
                    type="button"
                    whileHover={{ scale: 1.08 }}
                    whileTap={{ scale: 0.92 }}
                    onClick={() => setMoreMenuOpen((v) => !v)}
                    title="추가 기능"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white/85 backdrop-blur-md transition hover:bg-white/20"
                  >
                    <MoreVertical className="h-3.5 w-3.5" />
                  </motion.button>
                  <AnimatePresence>
                    {moreMenuOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: 6, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 4, scale: 0.96 }}
                        transition={SPRING_CHEWY}
                        className="absolute left-0 top-10 z-40 w-56 space-y-1 rounded-2xl border border-white/18 bg-[#121827] p-2 text-xs shadow-2xl"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            onSelectChart(activeInspectorChart);
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-white hover:bg-white/10"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-[var(--bv-primary)]" />
                          곡 상세 · 버전 & 랭킹 보기
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            setFocusSeedChartId(activeInspectorChart.id);
                            setActiveTab('recommend');
                            commitQuery('');
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-white hover:bg-white/10"
                        >
                          <Wand2 className="h-3.5 w-3.5 text-[#34D399]" />
                          이 곡과 비슷한 곡 추천
                        </button>
                        {activeTab === 'recommend' && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setMoreMenuOpen(false);
                                handleDismissRecommendation(activeInspectorChart);
                              }}
                              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-white/75 hover:bg-white/10 hover:text-white"
                            >
                              <EyeOff className="h-3.5 w-3.5 text-[#FBBF24]" />
                              이 추천 곡 관심 없음
                            </button>
                            {!selectedGroup.isBuiltin && (
                              <button
                                type="button"
                                onClick={() => {
                                  setMoreMenuOpen(false);
                                  handleMuteCreatorInRecs(
                                    selectedGroup.creatorId,
                                    selectedGroup.creatorName
                                  );
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-white/75 hover:bg-white/10 hover:text-white"
                              >
                                <EyeOff className="h-3.5 w-3.5 text-[#FB7185]" />
                                이 제작자 추천 숨기기
                              </button>
                            )}
                          </>
                        )}
                        {onEditInStudio && (
                          <button
                            type="button"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              stopPreview();
                              onEditInStudio(activeInspectorChart);
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-white hover:bg-white/10"
                          >
                            <Edit3 className="h-3.5 w-3.5 text-[var(--bv-secondary)]" />
                            스튜디오에서 편집 / 리믹스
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
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-white hover:bg-white/10"
                        >
                          <Share2 className="h-3.5 w-3.5 text-[#34D399]" />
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
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-white hover:bg-white/10"
                        >
                          <Download className="h-3.5 w-3.5 text-[#FBBF24]" />
                          채보 JSON 다운로드
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </div>

            {/* Creator Capsule + Follow */}
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              <div className="flex items-center gap-2 rounded-2xl border border-white/14 bg-black/55 px-2.5 py-1.5 backdrop-blur-md">
                {activeInspectorChart.creatorAvatarUrl ? (
                  <img
                    src={activeInspectorChart.creatorAvatarUrl}
                    alt={selectedGroup.creatorName}
                    className="h-7 w-7 rounded-full object-cover"
                  />
                ) : (
                  <div className="bv-gradient-bg flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-black text-[#050912]">
                    {selectedGroup.creatorName.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="text-left leading-tight">
                  <div className="text-[9px] text-white/50">PATTERN BY</div>
                  {onOpenCreator && !selectedGroup.isBuiltin ? (
                    <button
                      type="button"
                      onClick={() => onOpenCreator(selectedGroup.creatorId)}
                      className="max-w-[90px] truncate text-xs font-bold text-white hover:text-[var(--bv-primary)] hover:underline"
                    >
                      {selectedGroup.creatorName}
                    </button>
                  ) : (
                    <div className="max-w-[90px] truncate text-xs font-bold text-white">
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
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold backdrop-blur-md transition',
                  isFollowing
                    ? 'border-[var(--bv-secondary)]/60 bg-[var(--bv-secondary)]/20 text-white'
                    : 'border-white/15 bg-black/50 text-white/75 hover:bg-white/15 hover:text-white'
                )}
              >
                {isFollowing ? (
                  <>
                    <UserCheck className="h-3 w-3 text-[#34D399]" /> 팔로잉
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

        {/* Deck Body: Difficulty Tabs + 15-Star Meter + Personal Record + Effector Dock + PLAY! */}
        <div className="space-y-4 p-4 sm:p-5">
          {/* Sibling Difficulty Selector Tabs (← / →) */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              {allGroupSiblingCharts.map((ch) => {
                const active = ch.id === activeInspectorChart.id;
                const meta = DIFFICULTY_META[ch.difficulty];
                return (
                  <motion.button
                    key={ch.id}
                    type="button"
                    whileTap={{ scale: 0.94 }}
                    transition={SPRING_SNAPPY}
                    onClick={() => {
                      sharedAudioEngine.playClickSfx(false);
                      setActiveInspectorChartId(ch.id);
                    }}
                    style={{
                      borderColor: active ? meta.color : 'rgba(255,255,255,0.1)',
                      backgroundColor: active ? `${meta.color}24` : 'rgba(255,255,255,0.04)',
                    }}
                    className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-extrabold transition"
                  >
                    <span style={{ color: meta.color }}>{meta.label.toUpperCase()}</span>
                    <span className="font-display text-[11px] text-white bv-tabular">
                      Lv.{ch.levelRating}
                    </span>
                    <span className="rounded bg-black/40 px-1 py-0.2 font-display text-[9px] text-white/70">
                      {ch.keyCount}B
                    </span>
                  </motion.button>
                );
              })}
            </div>

            {/* DJMAX 15-Star Level Meter + Density Readout */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-black/35 px-3.5 py-2.5">
              <DjmaxStarMeter
                levelRating={activeInspectorChart.levelRating}
                color={diffMeta.color}
              />
              <span className="font-display text-[11px] font-bold text-white/75 bv-tabular">
                {activeInspectorChart.noteCount} NOTES · {nps.toFixed(1)} NPS
              </span>
            </div>
          </div>

          {/* DJMAX Personal Record Scoreboard */}
          <div className="grid grid-cols-12 items-center gap-3 rounded-2xl border border-white/[0.09] bg-gradient-to-r from-[#0B1120]/90 via-[#11192E]/85 to-[#151229]/90 p-3.5">
            <div className="col-span-8 space-y-1 bv-tabular">
              <div className="flex items-baseline justify-between text-xs">
                <span className="font-display text-[10px] font-bold tracking-wider text-white/50">
                  BEST SCORE
                </span>
                <span className="font-display text-lg font-black text-[#FDE68A]">
                  {personalBest ? formatNumber(personalBest.score) : '000,000'}
                </span>
              </div>
              <div className="flex items-baseline justify-between text-xs">
                <span className="font-display text-[10px] font-bold tracking-wider text-white/50">
                  MAX RATE
                </span>
                <span className="font-display text-sm font-bold text-[var(--bv-primary)]">
                  {personalBest ? `${personalBest.accuracy.toFixed(2)}%` : '—'}
                </span>
              </div>
              <div className="flex items-baseline justify-between text-xs">
                <span className="font-display text-[10px] font-bold tracking-wider text-white/50">
                  MAX COMBO
                </span>
                <span className="font-display text-sm font-bold text-white/90">
                  {personalBest ? formatNumber(personalBest.maxCombo) : '—'}
                  {personalBest?.fullCombo && (
                    <span className="ml-1.5 rounded bg-[#34D399]/20 px-1.5 py-0.5 text-[9px] font-black text-[#34D399]">
                      MAX COMBO
                    </span>
                  )}
                </span>
              </div>
            </div>

            <div className="col-span-4 flex flex-col items-center justify-center border-l border-white/10 pl-2">
              <div className="font-display text-[9px] font-bold tracking-widest text-white/45">
                RANK
              </div>
              <div
                className={cn(
                  'font-display text-3xl font-black tracking-tight',
                  personalBest
                    ? 'bg-gradient-to-b from-[#FDE68A] via-[#F59E0B] to-[#FB7185] bg-clip-text text-transparent drop-shadow'
                    : 'text-white/20'
                )}
              >
                {personalBest ? personalBest.grade : '—'}
              </div>
            </div>
          </div>

          {/* DJMAX Quick Effector / Gear / Note Skin 4-Tile Strip */}
          <div className="grid grid-cols-4 gap-2">
            {/* Tile 1: SPEED */}
            <div className="flex flex-col items-center justify-between rounded-2xl border border-[#FB7185]/35 bg-[#FB7185]/10 p-2 text-center">
              <span className="font-display text-[9px] font-black tracking-wider text-[#FDA4AF]">
                SPEED
              </span>
              <div className="my-0.5 flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => adjustNoteSpeed(-0.1)}
                  aria-label="배속 감소"
                  className="flex h-5 w-5 items-center justify-center rounded-md bg-black/40 text-xs font-bold text-white/80 hover:bg-black/70 hover:text-white"
                >
                  -
                </button>
                <span className="font-display text-sm font-black text-white bv-tabular">
                  {settings.noteSpeed.toFixed(1)}
                </span>
                <button
                  type="button"
                  onClick={() => adjustNoteSpeed(0.1)}
                  aria-label="배속 증가"
                  className="flex h-5 w-5 items-center justify-center rounded-md bg-black/40 text-xs font-bold text-white/80 hover:bg-black/70 hover:text-white"
                >
                  +
                </button>
              </div>
              <span className="text-[9px] text-white/50">[1 / 2]</span>
            </div>

            {/* Tile 2: EFFECTOR */}
            <motion.button
              type="button"
              whileTap={{ scale: 0.93 }}
              onClick={cycleLaneEffector}
              className="flex flex-col items-center justify-between rounded-2xl border border-[#FBBF24]/35 bg-[#FBBF24]/10 p-2 text-center transition hover:bg-[#FBBF24]/18"
            >
              <span className="font-display text-[9px] font-black tracking-wider text-[#FDE68A]">
                EFFECTOR
              </span>
              <Shuffle className="my-0.5 h-3.5 w-3.5 text-[#FBBF24]" />
              <span className="truncate font-display text-[10px] font-black text-white">
                {activeEffector.label}
              </span>
            </motion.button>

            {/* Tile 3: GAUGE */}
            <motion.button
              type="button"
              whileTap={{ scale: 0.93 }}
              onClick={cycleGaugeMode}
              className="flex flex-col items-center justify-between rounded-2xl border border-white/12 bg-white/[0.05] p-2 text-center transition hover:bg-white/[0.1]"
            >
              <span className="font-display text-[9px] font-black tracking-wider text-white/60">
                GAUGE
              </span>
              <Gauge className="my-0.5 h-3.5 w-3.5" style={{ color: activeGauge.color }} />
              <span
                className="truncate font-display text-[10px] font-black"
                style={{ color: activeGauge.color }}
              >
                {activeGauge.label}
              </span>
            </motion.button>

            {/* Tile 4: NOTE SKIN */}
            <motion.button
              type="button"
              whileTap={{ scale: 0.93 }}
              onClick={cycleNoteSkin}
              title="해금된 노트 스킨 빠른 변경"
              className="flex flex-col items-center justify-between rounded-2xl border border-white/12 bg-white/[0.05] p-2 text-center transition hover:bg-white/[0.1]"
            >
              <span className="font-display text-[9px] font-black tracking-wider text-white/60">
                NOTE SKIN
              </span>
              <span
                className="my-0.5 flex h-3.5 w-7 rounded-full shadow"
                style={{
                  background: `linear-gradient(90deg, ${activeSkin.colors.notePrimary}, ${activeSkin.colors.noteSecondary})`,
                }}
              />
              <span className="w-full truncate text-[10px] font-bold text-white">
                {activeSkin.name.replace(' 스킨', '')}
              </span>
            </motion.button>
          </div>

          {/* Recommendation Reason / Tags */}
          {recInfo && activeTab === 'recommend' && (
            <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-[var(--bv-primary)]/25 bg-[var(--bv-primary)]/10 px-3 py-2 text-[11px]">
              <span className="flex items-center gap-1.5 font-semibold text-white">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--bv-primary)]" />
                {recInfo.primaryReason}
              </span>
              <button
                type="button"
                onClick={() => handleDismissRecommendation(activeInspectorChart)}
                className="inline-flex items-center gap-1 text-[10px] text-white/60 hover:text-white"
              >
                <EyeOff className="h-3 w-3" /> 숨기기
              </button>
            </div>
          )}

          {allTags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => {
                    commitQuery(`#${tag}`);
                    if (activeTab !== 'all') setActiveTab('all');
                  }}
                  className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-medium text-white/65 transition hover:border-white/25 hover:text-white"
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}

          {/* Primary PLAY! Trigger + Detail Button */}
          <div className="flex items-center gap-2.5 pt-1">
            <motion.button
              type="button"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.965 }}
              transition={SPRING_SNAPPY}
              onClick={() => handleLaunchPlay(activeInspectorChart)}
              className="bv-play-trigger flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl font-display text-sm font-black tracking-widest text-white"
            >
              <Play className="h-4 w-4 fill-current" />
              <span>PLAY START</span>
              <span className="hidden rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white/90 sm:inline">
                Enter
              </span>
            </motion.button>

            <Button
              variant="secondary"
              size="lg"
              onClick={() => onSelectChart(activeInspectorChart)}
              className="h-12 shrink-0 rounded-2xl px-4 text-xs"
            >
              상세 · 랭킹
            </Button>
          </div>

          {/* Collapsible Inline Comments Drawer */}
          <div className="border-t border-white/[0.08] pt-3">
            <button
              type="button"
              onClick={() => setCommentsExpanded((v) => !v)}
              className="flex w-full items-center justify-between text-xs font-bold text-white/80 transition hover:text-white"
            >
              <span className="inline-flex items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5 text-[var(--bv-secondary)]" />
                트랙 댓글 ({comments.length})
              </span>
              {commentsExpanded ? (
                <ChevronUp className="h-4 w-4 text-white/50" />
              ) : (
                <ChevronDown className="h-4 w-4 text-white/50" />
              )}
            </button>

            <AnimatePresence>
              {commentsExpanded && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={SPRING_CHEWY}
                  className="overflow-hidden"
                >
                  <div className="mt-3 space-y-2.5">
                    <form onSubmit={handleInspectorCommentSubmit} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={commentText}
                        disabled={Boolean(profile.isBanned)}
                        onChange={(e) => setCommentText(e.target.value)}
                        placeholder={
                          activeInspectorChart.isBuiltin
                            ? '플레이어 제작 커뮤니티 맵에서 댓글 작성 가능...'
                            : '댓글 남기기...'
                        }
                        className="flex-1 rounded-xl border border-white/12 bg-black/45 px-3 py-2 text-xs text-white placeholder:text-white/40 outline-none focus:border-[var(--bv-primary)]"
                      />
                      {commentText.trim() && (
                        <Button type="submit" size="sm" loading={submittingComment}>
                          <Send className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </form>

                    {comments.length === 0 ? (
                      <p className="py-1.5 text-center text-[11px] text-white/45">
                        {activeInspectorChart.isBuiltin
                          ? '공식 오리지널 트랙입니다.'
                          : '아직 등록된 댓글이 없습니다.'}
                      </p>
                    ) : (
                      <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                        {comments.map((cm) => {
                          const canDel = Boolean(
                            user && (cm.userId === user.id || profile.isAdmin)
                          );
                          return (
                            <div
                              key={cm.id}
                              className="rounded-xl bg-black/35 px-3 py-2 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-white">{cm.username}</span>
                                <div className="flex items-center gap-1.5 text-[10px] text-white/45">
                                  <span>{formatRelativeDate(cm.createdAt)}</span>
                                  {canDel && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteInspectorComment(cm)}
                                      className="text-[#FB7185] hover:underline"
                                    >
                                      삭제
                                    </button>
                                  )}
                                </div>
                              </div>
                              <p className="mt-0.5 break-words text-white/75">{cm.content}</p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    );
  };

  const visibleSongGroups = songGroups.slice(0, visibleCount);
  const visibleCharts = matchingChartsList.slice(0, visibleCount);
  const visibleCreators = matchingCreators.slice(0, visibleCount);

  const hasMoreItems =
    resultCategory === 'charts'
      ? visibleCharts.length < matchingChartsList.length
      : resultCategory === 'creators'
        ? visibleCreators.length < matchingCreators.length
        : visibleSongGroups.length < songGroups.length;

  return (
    <div className="min-w-0 space-y-5 pb-12">
      {/* Top Bar: FREESTYLE Header + Category Folder Capsule Strip + Random Select */}
      <div className="flex flex-col gap-3.5 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="rounded-lg border border-[var(--bv-primary)]/40 bg-[var(--bv-primary)]/14 px-2 py-1 font-display text-[10px] font-black tracking-widest text-[var(--bv-primary)]">
              FREESTYLE
            </span>
            <h1 className="text-2xl font-black tracking-tight text-white sm:text-3xl">곡 선택</h1>
          </div>
          <span className="rounded-full border border-white/10 bg-white/[0.05] px-3 py-1 text-xs font-semibold text-white/65 bv-tabular">
            {songGroups.length}곡 · {matchingChartsList.length}채보
          </span>
        </div>

        {/* Category Capsule Bar (플레이리스트 | 추천 · 즐겨찾기 · 팔로잉 · 인기곡 · 모든 곡) + Random */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-full border border-white/12 bg-[#0B101D]/80 p-1 backdrop-blur-xl">
            <button
              type="button"
              onClick={() => {
                sharedAudioEngine.playClickSfx(false);
                setActiveTab('playlists');
                setResultCategory('all');
              }}
              className={cn(
                'relative inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition',
                activeTab === 'playlists' ? 'text-white' : 'text-white/60 hover:text-white'
              )}
            >
              {activeTab === 'playlists' && (
                <motion.span
                  layoutId="play-catalog-tab-pill"
                  transition={SPRING_CHEWY}
                  className="absolute inset-0 rounded-full border border-white/22 bg-white/12 shadow"
                />
              )}
              <ListMusic className="relative z-10 h-3.5 w-3.5 text-[#34D399]" />
              <span className="relative z-10">플레이리스트</span>
            </button>

            <span className="mx-0.5 hidden h-4 w-px bg-white/10 sm:inline-block" />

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
                  className={cn(
                    'relative inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition',
                    active ? 'text-white' : 'text-white/60 hover:text-white'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="play-catalog-tab-pill"
                      transition={SPRING_CHEWY}
                      className="absolute inset-0 rounded-full border border-white/22 bg-white/12 shadow"
                    />
                  )}
                  <Icon className="relative z-10 h-3.5 w-3.5" style={{ color: tab.accent }} />
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {songGroups.length > 0 && (
            <Button
              size="sm"
              variant="secondary"
              icon={<Dices className="h-3.5 w-3.5 text-[var(--bv-gold)]" />}
              onClick={spinRandomSong}
              className="rounded-full"
            >
              <span>랜덤</span>
            </Button>
          )}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* MAIN SPLIT: Left Sticky DJMAX Freestyle Deck + Right Gliding Tracklist */}
      {/* ===================================================================== */}
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-12">
        {/* LEFT COLUMN (Desktop): DJMAX Freestyle Deck */}
        {selectedGroup && resultCategory !== 'creators' && (
          <aside className="hidden lg:sticky lg:top-20 lg:col-span-5 lg:block">
            {renderFreestyleDeck(false)}
          </aside>
        )}

        {/* RIGHT COLUMN: Search, Filters & Gliding Tracklist */}
        <div
          className={cn(
            'min-w-0 space-y-3.5',
            selectedGroup && resultCategory !== 'creators' ? 'lg:col-span-7' : 'lg:col-span-12'
          )}
        >
          {/* Contextual Header A: ★ 추천 */}
          {activeTab === 'recommend' && (
            <div className="bv-panel space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--bv-primary)]/16 text-[var(--bv-primary)]">
                    <Wand2 className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-xs font-bold text-white sm:text-sm">
                      {!personalizationOn
                        ? '기본 추천 모드 (개인화 꺼짐)'
                        : recBundle.profile.focusedSeedTitle
                          ? `「${recBundle.profile.focusedSeedTitle}」 집중 유사곡 추천`
                          : recBundle.profile.hasRecentHistory
                            ? '최근 플레이 취향 & 실력 알고리즘 추천'
                            : '신규 플레이어 맞춤 입문 & 다양성 추천'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-white/60">
                      {!personalizationOn
                        ? '개인 활동 기록을 사용하지 않고 품질·신규 다양성 기준으로 추천합니다.'
                        : recBundle.profile.hasRecentHistory
                          ? `최근 ${recBundle.profile.analyzedPlayCount}회 기록 · 선호 ${recBundle.profile.targetBpm} BPM · 권장 Lv.${recBundle.profile.targetLevelMin}~${recBundle.profile.targetLevelMax} (${recBundle.profile.preferredKeyCount}K) · ${recBundle.profile.skillDirectiveLabel}`
                          : '곡을 플레이하면 BPM·장르·정확도를 분석해 비슷한 곡을 정밀하게 추천합니다.'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={handleTogglePersonalization}
                    className={cn(
                      'rounded-full border px-3 py-1 font-bold transition',
                      personalizationOn
                        ? 'border-[var(--bv-primary)]/45 bg-[var(--bv-primary)]/15 text-[var(--bv-primary)]'
                        : 'border-white/10 bg-white/[0.05] text-white/60'
                    )}
                  >
                    개인화 {personalizationOn ? 'ON' : 'OFF'}
                  </button>
                  {recBundle.profile.dismissedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        resetDismissedRecommendations();
                        setDismissedIds([]);
                        setMutedCreators([]);
                        pushToast('info', '숨긴 추천 항목을 모두 복원했습니다');
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-white/70 hover:text-white"
                    >
                      <RotateCcw className="h-3 w-3" />
                      숨김 해제 ({recBundle.profile.dismissedCount})
                    </button>
                  )}
                </div>
              </div>

              {personalizationOn && recentSeedOptions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.07] pt-2.5 text-[11px]">
                  <span className="text-white/45">기준 곡:</span>
                  <button
                    type="button"
                    onClick={() => setFocusSeedChartId(null)}
                    className={cn(
                      'rounded-full px-2.5 py-1 font-semibold transition',
                      focusSeedChartId === null
                        ? 'bg-[var(--bv-primary)] text-[#050912]'
                        : 'bg-white/[0.06] text-white/65 hover:text-white'
                    )}
                  >
                    전체 최근 플레이 종합
                  </button>
                  {recentSeedOptions.map((seed) => (
                    <button
                      key={seed.chartId}
                      type="button"
                      onClick={() => setFocusSeedChartId(seed.chartId)}
                      className={cn(
                        'max-w-[170px] truncate rounded-full px-2.5 py-1 font-semibold transition',
                        focusSeedChartId === seed.chartId
                          ? 'bg-[var(--bv-secondary)] text-[#050912]'
                          : 'bg-white/[0.06] text-white/65 hover:text-white'
                      )}
                    >
                      「{seed.title}」
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Contextual Header B: 🔥 인기곡 */}
          {activeTab === 'popular' && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-white/12 bg-black/35 p-1">
                {POPULAR_PERIODS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPopularPeriod(p.id)}
                    className={cn(
                      'rounded-full px-3 py-1 text-xs font-bold transition',
                      popularPeriod === p.id
                        ? 'bg-white/15 text-white'
                        : 'text-white/55 hover:text-white'
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-white/50">최근 활동 속도 · 신뢰도 보정 반영</span>
            </div>
          )}

          {/* Contextual Header C: 📁 플레이리스트 */}
          {activeTab === 'playlists' && (
            <div className="bv-panel space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {playlists.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => setSelectedPlaylistId(pl.id)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition',
                        selectedPlaylist?.id === pl.id
                          ? 'border-[#34D399]/50 bg-[#34D399]/16 text-[#34D399]'
                          : 'border-transparent bg-white/[0.06] text-white/65 hover:text-white'
                      )}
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
                    className="inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--bv-primary)]/45 px-2.5 py-1.5 text-xs font-semibold text-[var(--bv-primary)]"
                  >
                    <Plus className="h-3.5 w-3.5" /> 새 목록
                  </button>
                </div>

                {selectedPlaylist && playlists.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        !window.confirm(
                          `「${selectedPlaylist.name}」 플레이리스트를 삭제하시겠습니까?`
                        )
                      )
                        return;
                      const next = deletePlaylist(selectedPlaylist.id);
                      setPlaylists(next);
                      setSelectedPlaylistId(next[0].id);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-white/50 hover:text-[#FB7185]"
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
                    className="flex-1 rounded-xl border border-white/12 bg-black/45 px-3 py-1.5 text-xs text-white outline-none focus:border-[var(--bv-primary)]"
                  />
                  <Button type="submit" size="sm">
                    생성
                  </Button>
                </form>
              )}
            </div>
          )}

          {/* Contextual Header D: 👥 팔로잉 */}
          {activeTab === 'following' && (
            <div className="bv-panel space-y-2.5 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-white">
                  팔로우 중인 제작자 ({followedCreatorIds.length}명)
                </span>
                <span className="text-[11px] text-white/50">
                  제작자를 팔로우해 신규 채보를 모아보세요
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
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition',
                        following
                          ? 'border-[var(--bv-secondary)]/55 bg-[var(--bv-secondary)]/18 text-white'
                          : 'border-white/10 bg-white/[0.05] text-white/65 hover:text-white'
                      )}
                    >
                      {following ? (
                        <UserCheck className="h-3 w-3 text-[#34D399]" />
                      ) : (
                        <UserPlus className="h-3 w-3 text-white/45" />
                      )}
                      <span>{cr.creatorName}</span>
                      <span className="text-[10px] text-white/45">({cr.chartCount})</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* SEARCH INPUT + AUTOCOMPLETE + REFRESH + SORT + FILTER             */}
          {/* ================================================================= */}
          <div className="flex min-w-0 flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div ref={searchBoxWrapRef} className="relative z-40 min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/45" />
              <input
                ref={searchInputRef}
                type="text"
                role="combobox"
                aria-expanded={suggestOpen}
                aria-autocomplete="list"
                value={query}
                onFocus={() => setSuggestOpen(true)}
                onChange={(e) => {
                  const val = e.target.value;
                  setQuery(val);
                  setSuggestOpen(true);
                  setActiveSuggestIdx(-1);
                  if (val.trim()) setSortBy('relevance');
                  else if (sortBy === 'relevance') setSortBy('latest');
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="곡 또는 아티스트, 제작자, 태그, BPM, 초성·오타 검색..."
                className="h-10 w-full rounded-2xl border border-white/12 bg-[#0C1220]/85 pl-10 pr-16 text-xs text-white placeholder:text-white/40 outline-none backdrop-blur-xl transition focus:border-[var(--bv-primary)] focus:bg-[#0D1526] sm:text-sm"
              />
              <div className="absolute right-2.5 top-1/2 flex -translate-y-1/2 items-center gap-1.5">
                {searchStatus === 'loading' && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--bv-primary)]" />
                )}
                {query ? (
                  <button
                    type="button"
                    onClick={() => {
                      commitQuery('');
                      searchInputRef.current?.focus();
                    }}
                    aria-label="검색어 지우기"
                    className="flex h-5 w-5 items-center justify-center rounded-full bg-white/12 text-white/75 hover:bg-white/25 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                ) : (
                  <span className="bv-keycap hidden sm:inline-flex">Ctrl K</span>
                )}
              </div>

              {/* Solid Opaque Autocomplete Dropdown */}
              <AnimatePresence>
                {suggestOpen && autocompleteItems.length > 0 && (
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={SPRING_SNAPPY}
                    className="absolute inset-x-0 top-11 z-50 overflow-hidden rounded-2xl border border-white/18 bg-[#121826] p-2 shadow-[0_22px_55px_rgba(0,0,0,0.88)]"
                  >
                    <div className="flex items-center justify-between px-2.5 py-1 text-[10px] text-white/45">
                      <span>
                        {query.trim()
                          ? '자동완성 제안 (↑↓ 이동 · Enter 선택)'
                          : '최근 검색 및 인기 키워드'}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleToggleSearchHistorySetting}
                          className="hover:text-white"
                        >
                          기록 저장 {historyEnabled ? 'ON' : 'OFF'}
                        </button>
                        {historyEnabled && recentQueries.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setRecentQueries(clearRecentSearchQueries())}
                            className="text-[#FB7185] hover:underline"
                          >
                            전체 삭제
                          </button>
                        )}
                      </div>
                    </div>

                    <div role="listbox" className="mt-1 space-y-0.5">
                      {autocompleteItems.map((item, idx) => {
                        const highlighted = idx === activeSuggestIdx;
                        return (
                          <div
                            key={item.id}
                            role="option"
                            aria-selected={highlighted}
                            onMouseEnter={() => setActiveSuggestIdx(idx)}
                            onClick={() => handleSelectSuggestion(item)}
                            className={cn(
                              'flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition',
                              highlighted
                                ? 'bg-[var(--bv-primary)]/18 text-white'
                                : 'text-white/75 hover:bg-white/[0.06]'
                            )}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              {item.kind === 'recent' ? (
                                <History className="h-3.5 w-3.5 shrink-0 text-white/45" />
                              ) : item.kind === 'creator' ? (
                                <Users className="h-3.5 w-3.5 shrink-0 text-[var(--bv-secondary)]" />
                              ) : (
                                <Search className="h-3.5 w-3.5 shrink-0 text-[var(--bv-primary)]" />
                              )}
                              <span className="truncate font-semibold text-white">
                                {item.label}
                              </span>
                              {item.sublabel && (
                                <span className="hidden truncate text-[11px] text-white/45 sm:inline">
                                  · {item.sublabel}
                                </span>
                              )}
                            </div>

                            {item.kind === 'recent' && (
                              <button
                                type="button"
                                aria-label={`${item.label} 기록 삭제`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRecentQueries(removeRecentSearchQuery(item.queryValue));
                                }}
                                className="rounded p-1 text-white/45 hover:bg-white/10 hover:text-[#FB7185]"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <motion.button
                type="button"
                whileTap={{ scale: 0.9, rotate: 90 }}
                transition={SPRING_SNAPPY}
                onClick={() => {
                  sharedAudioEngine.playClickSfx(false);
                  setRecJitterSeed((s) => s + 1);
                  setRetryTick((t) => t + 1);
                  pushToast(
                    'info',
                    activeTab === 'recommend'
                      ? '맞춤 추천 목록을 새로 고쳤습니다'
                      : '곡 목록을 새로 고쳤습니다'
                  );
                }}
                title="새로고침"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/12 bg-[#0C1220]/85 text-white/70 transition hover:border-white/25 hover:text-white"
              >
                <RefreshCw className="h-4 w-4" />
              </motion.button>

              <select
                aria-label="정렬 기준"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SearchSortMode)}
                className="h-10 min-w-0 flex-1 rounded-2xl border border-white/12 bg-[#0C1220]/90 pl-3 pr-7 text-xs font-bold text-white outline-none transition focus:border-[var(--bv-primary)] sm:flex-none"
              >
                {debouncedQuery && <option value="relevance">⇅ {SORT_LABELS.relevance}</option>}
                <option value="latest">⇅ {SORT_LABELS.latest}</option>
                <option value="updated">⇅ {SORT_LABELS.updated}</option>
                <option value="popular">⇅ {SORT_LABELS.popular}</option>
                <option value="plays">⇅ {SORT_LABELS.plays}</option>
                <option value="likes">⇅ {SORT_LABELS.likes}</option>
                <option value="bpm">⇅ {SORT_LABELS.bpm}</option>
              </select>

              <motion.button
                type="button"
                whileTap={{ scale: 0.95 }}
                onClick={() => setFilterDrawerOpen((v) => !v)}
                className={cn(
                  'inline-flex h-10 items-center gap-1.5 rounded-2xl border px-3.5 text-xs font-bold transition',
                  filterDrawerOpen || activeFilterCount > 0
                    ? 'border-[var(--bv-primary)]/55 bg-[var(--bv-primary)]/16 text-[var(--bv-primary)]'
                    : 'border-white/12 bg-[#0C1220]/85 text-white/75 hover:text-white'
                )}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>필터</span>
                {activeFilterCount > 0 && (
                  <span className="rounded-full bg-[var(--bv-primary)] px-1.5 py-0.2 font-display text-[10px] font-black text-[#050912]">
                    {activeFilterCount}
                  </span>
                )}
              </motion.button>
            </div>
          </div>

          {/* Search Category Tabs (All · Songs · Charts · Creators) + Source Scope Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-[#0B101D]/80 p-1">
              {(
                [
                  { id: 'all', label: '전체', count: songGroups.length },
                  { id: 'songs', label: '곡 세트', count: songGroups.length },
                  { id: 'charts', label: '개별 채보', count: matchingChartsList.length },
                  { id: 'creators', label: '제작자', count: matchingCreators.length },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setResultCategory(cat.id);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-[11px] font-bold transition',
                    resultCategory === cat.id
                      ? 'bg-white/14 text-white'
                      : 'text-white/55 hover:text-white'
                  )}
                >
                  {cat.label}{' '}
                  <span className="text-[10px] text-white/45 bv-tabular">{cat.count}</span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {SOURCE_SCOPE_LABELS.map((sc) => {
                const active = sourceScope === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => setSourceScope(sc.id)}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-[11px] font-semibold transition',
                      active
                        ? 'border-[var(--bv-primary)]/45 bg-[var(--bv-primary)]/14 text-[var(--bv-primary)]'
                        : 'border-transparent bg-white/[0.04] text-white/60 hover:text-white'
                    )}
                  >
                    {sc.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Explicit Error / Rate-Limit / Offline Banner */}
          {(searchStatus === 'error' ||
            searchStatus === 'offline' ||
            searchStatus === 'rate_limited') &&
            searchErrorMsg && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#FBBF24]/40 bg-[#FBBF24]/10 px-4 py-2.5 text-xs text-[#FDE68A]">
                <div className="flex items-center gap-2">
                  {searchStatus === 'offline' ? (
                    <WifiOff className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{searchErrorMsg}</span>
                </div>
                <Button size="sm" variant="secondary" onClick={() => setRetryTick((t) => t + 1)}>
                  다시 시도
                </Button>
              </div>
            )}

          {/* Expandable Filter Drawer */}
          <AnimatePresence>
            {filterDrawerOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={SPRING_CHEWY}
                className="overflow-hidden"
              >
                <div className="bv-panel space-y-3 p-4 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 font-semibold text-white/60">난이도:</span>
                    <button
                      type="button"
                      onClick={() => setDifficulty('all')}
                      className={cn(
                        'rounded-lg px-2.5 py-1 font-bold',
                        difficulty === 'all'
                          ? 'bg-[var(--bv-primary)] text-[#050912]'
                          : 'bg-white/[0.06] text-white/65'
                      )}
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
                          className={cn(
                            'rounded-lg px-2.5 py-1 font-bold',
                            !active && 'bg-white/[0.06] text-white/65'
                          )}
                        >
                          {meta.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 font-semibold text-white/60">키 모드:</span>
                      <button
                        type="button"
                        onClick={() => setKeyCount('all')}
                        className={cn(
                          'rounded-lg px-2.5 py-1 font-display font-bold',
                          keyCount === 'all'
                            ? 'bg-[var(--bv-primary)]/20 text-[var(--bv-primary)]'
                            : 'bg-white/[0.06] text-white/65'
                        )}
                      >
                        ALL
                      </button>
                      {KEY_COUNT_OPTIONS.map((k) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setKeyCount(k)}
                          className={cn(
                            'rounded-lg px-2.5 py-1 font-display font-bold',
                            keyCount === k
                              ? 'bg-[var(--bv-primary)]/20 text-[var(--bv-primary)]'
                              : 'bg-white/[0.06] text-white/65'
                          )}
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
                        className="text-[11px] font-bold text-[#FB7185] hover:underline"
                      >
                        필터 초기화
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ================================================================= */}
          {/* RESULT VIEW A: CREATORS CATEGORY                                  */}
          {/* ================================================================= */}
          {resultCategory === 'creators' ? (
            visibleCreators.length === 0 ? (
              <Card variant="subtle" className="p-10 text-center text-xs text-white/60">
                검색 조건과 일치하는 제작자를 찾지 못했습니다.
              </Card>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {visibleCreators.map((cr) => {
                  const following = followedSet.has(cr.creatorId);
                  return (
                    <Card
                      key={`${cr.creatorId}::${cr.creatorName}`}
                      variant="subtle"
                      hoverable
                      className="flex items-center justify-between gap-3 p-4"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        {cr.avatarUrl ? (
                          <img
                            src={cr.avatarUrl}
                            alt={cr.creatorName}
                            className="h-11 w-11 shrink-0 rounded-full object-cover"
                          />
                        ) : (
                          <div className="bv-gradient-bg flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-black text-[#050912]">
                            {cr.creatorName.slice(0, 1).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => {
                              if (onOpenCreator && !cr.isOfficial) onOpenCreator(cr.creatorId);
                              else {
                                commitQuery(cr.creatorName);
                                setResultCategory('all');
                              }
                            }}
                            className="truncate text-sm font-bold text-white hover:text-[var(--bv-primary)] hover:underline"
                          >
                            {cr.creatorName}
                          </button>
                          <div className="mt-0.5 text-[11px] text-white/60 bv-tabular">
                            제작 채보 {cr.chartCount}개 · ♥ {formatNumber(cr.totalLikes)} · 플레이{' '}
                            {formatNumber(cr.totalPlays)}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleToggleFollow(cr.creatorId, cr.creatorName)}
                        className={cn(
                          'shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition',
                          following
                            ? 'border-[var(--bv-secondary)]/55 bg-[var(--bv-secondary)]/18 text-white'
                            : 'border-white/12 bg-white/[0.06] text-white/75 hover:text-white'
                        )}
                      >
                        {following ? '팔로잉' : '+ 팔로우'}
                      </button>
                    </Card>
                  );
                })}
              </div>
            )
          ) : resultCategory === 'charts' ? (
            /* ================================================================= */
            /* RESULT VIEW B: INDIVIDUAL CHARTS CATEGORY                         */
            /* ================================================================= */
            visibleCharts.length === 0 ? (
              <Card variant="subtle" className="p-10 text-center text-xs text-white/60">
                일치하는 개별 채보가 없습니다.
              </Card>
            ) : (
              <div className="space-y-2">
                {visibleCharts.map((ch) => {
                  const active = activeInspectorChart?.id === ch.id;
                  return (
                    <motion.div
                      key={ch.id}
                      whileHover={{ x: 3 }}
                      transition={SPRING_SNAPPY}
                      onClick={() => {
                        const foundGroup = songGroups.find((g) =>
                          g.charts.some((item) => item.id === ch.id)
                        );
                        if (foundGroup) {
                          setSelectedGroupId(foundGroup.groupId);
                          setActiveInspectorChartId(ch.id);
                          setInspectorOpenMobile(true);
                        }
                      }}
                      className={cn(
                        'flex cursor-pointer items-center justify-between gap-3 rounded-2xl border p-3 transition',
                        active
                          ? 'bv-djmax-bar border-[#F59E0B]/65 shadow-lg'
                          : 'border-white/10 bg-[#0D1322]/75 hover:border-white/25 hover:bg-[#121A2D]/85'
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <ChartArtwork chart={ch} className="h-12 w-20 shrink-0 rounded-xl" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-bold text-white">
                              {ch.title}
                            </span>
                            <DifficultyBadge difficulty={ch.difficulty} rating={ch.levelRating} />
                            <span className="font-display text-xs font-bold text-[var(--bv-primary)]">
                              {ch.keyCount}B
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-xs text-white/65">
                            {ch.song?.artist || 'Unknown'} · {ch.creatorName} · {ch.noteCount} 노트 ·{' '}
                            {ch.bpm} BPM
                          </div>
                        </div>
                      </div>

                      <Button
                        size="sm"
                        variant="play"
                        icon={<Play className="h-3.5 w-3.5 fill-current" />}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleLaunchPlay(ch);
                        }}
                      >
                        PLAY
                      </Button>
                    </motion.div>
                  );
                })}
              </div>
            )
          ) : songGroups.length === 0 ? (
            /* ================================================================= */
            /* EMPTY STATE                                                       */
            /* ================================================================= */
            <Card variant="subtle" className="space-y-3 p-10 text-center">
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
                {(debouncedQuery || activeFilterCount > 0) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      commitQuery('');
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
                      commitQuery('');
                      setActiveTab('recommend');
                    }}
                  >
                    맞춤 추천 곡 보기
                  </Button>
                )}
              </div>
            </Card>
          ) : (
            /* ================================================================= */
            /* RESULT VIEW C: DJMAX x RHYTHM PLUS V2 GLIDING SONG ROWS           */
            /* ================================================================= */
            <div className="space-y-2">
              {visibleSongGroups.map((group, idx) => {
                const rep = group.representative;
                const isSelected = selectedGroup?.groupId === group.groupId;
                const anyLiked = group.charts.some((c) => likedSet.has(c.id));
                const groupBest = group.charts
                  .map((c) => bestByChartId.get(c.id))
                  .filter((r): r is PlayResult => Boolean(r))
                  .sort((a, b) => b.score - a.score)[0];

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
                    ref={(el) => {
                      if (el) rowRefs.current.set(group.groupId, el);
                      else rowRefs.current.delete(group.groupId);
                    }}
                    whileHover={{ x: isSelected ? 0 : 4 }}
                    whileTap={{ scale: 0.992 }}
                    transition={SPRING_SNAPPY}
                    onClick={() => handleSelectSongGroup(group, true)}
                    onDoubleClick={() => handleLaunchPlay(rep)}
                    className={cn(
                      'group relative flex cursor-pointer items-center gap-3.5 overflow-visible rounded-2xl border p-2.5 transition-colors sm:gap-4 sm:p-3',
                      isSelected
                        ? 'border-[#F59E0B]/65 text-white'
                        : 'border-white/[0.08] bg-[#0C1220]/72 hover:border-white/22 hover:bg-[#111A2E]/82'
                    )}
                  >
                    {/* Gliding Chewy DJMAX Amber -> Coral -> Violet Highlight Layer */}
                    {isSelected && (
                      <motion.div
                        layoutId="djmax-selected-track-bar"
                        transition={SPRING_CHEWY}
                        className="bv-djmax-bar pointer-events-none absolute inset-0 rounded-2xl"
                      />
                    )}

                    {/* Left 16:9 Jacket Thumbnail */}
                    <div className="relative z-10 aspect-video w-24 shrink-0 overflow-hidden rounded-xl shadow-md sm:w-32">
                      <ChartArtwork
                        chart={rep}
                        className="h-full w-full"
                        imgClassName="transition duration-300 group-hover:scale-105"
                      />

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleLaunchPlay(rep);
                        }}
                        aria-label={`${group.title} 바로 플레이`}
                        title="바로 플레이"
                        className={cn(
                          'bv-play-trigger absolute bottom-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full text-white transition',
                          isSelected
                            ? 'opacity-100'
                            : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                        )}
                      >
                        <Play className="ml-0.5 h-3 w-3 fill-current" />
                      </button>

                      {activeTab === 'popular' && (
                        <div className="pointer-events-none absolute left-1.5 top-1.5 rounded-md bg-black/80 px-1.5 py-0.5 font-display text-[10px] font-black text-[#FDE68A] backdrop-blur-md">
                          #{idx + 1}
                        </div>
                      )}

                      {activeTab === 'recommend' && group.recommendation && (
                        <div className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-md border border-[#34D399]/45 bg-black/80 px-1.5 py-0.5 font-display text-[9px] font-black text-[#34D399] backdrop-blur-md">
                          {group.recommendation.matchPercent}%
                        </div>
                      )}
                    </div>

                    {/* Center Metadata */}
                    <div className="relative z-10 min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <CheckCircle2
                          className={cn(
                            'h-4 w-4 shrink-0',
                            group.isBuiltin
                              ? 'fill-[#34D399] text-[#08101D]'
                              : rep.source === 'ai'
                                ? 'fill-[#38BDF8] text-[#08101D]'
                                : 'fill-[#C084FC] text-[#08101D]'
                          )}
                        />
                        <h3 className="truncate text-sm font-extrabold text-white sm:text-[15px]">
                          {group.title}
                        </h3>
                      </div>

                      <p className="truncate text-xs text-white/70">
                        {group.artist} ·{' '}
                        <span className="text-white/55">채보 {group.creatorName}</span>
                      </p>

                      {activeTab === 'recommend' && group.recommendation && (
                        <p className="truncate text-[11px] font-semibold text-[var(--bv-primary)]">
                          ✦ {group.recommendation.primaryReason}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5 text-[11px] text-white/55 bv-tabular">
                        <span className="inline-flex items-center gap-0.5" title="인기도">
                          {Array.from({ length: flameTier }).map((_, fIdx) => (
                            <Flame
                              key={fIdx}
                              className="h-3 w-3 fill-amber-300/55 text-amber-300/55"
                            />
                          ))}
                        </span>
                        <span className="inline-flex items-center gap-1 font-display">
                          <Clock className="h-3 w-3" />
                          {formatTime(group.durationSec)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Music2 className="h-3 w-3" />
                          채보 {group.charts.length}개
                        </span>
                        <span className="font-display font-bold text-white/80">
                          #{group.keyCounts.map((k) => `${k}B`).join('·')}
                        </span>
                        <span className="inline-flex items-center gap-1 font-display text-white/80">
                          <Activity className="h-3 w-3 text-[var(--bv-primary)]" />
                          {levelText}
                        </span>
                        <span className="inline-flex items-center gap-1 font-display text-white/75">
                          <DensityBars nps={group.maxNps} />
                          {npsText}
                        </span>
                      </div>
                    </div>

                    {/* Right Clear Grade Medal + Playlist + Like */}
                    <div className="relative z-10 flex shrink-0 items-center gap-1.5 pr-0.5">
                      {groupBest && (
                        <div
                          title={`최고 기록 ${formatNumber(groupBest.score)} (${groupBest.accuracy.toFixed(1)}%)`}
                          className="hidden flex-col items-end pr-1 text-right sm:flex bv-tabular"
                        >
                          <span className="font-display text-sm font-black text-[#FDE68A]">
                            {groupBest.grade}
                          </span>
                          {groupBest.fullCombo && (
                            <span className="font-display text-[8px] font-black text-[#34D399]">
                              FC
                            </span>
                          )}
                        </div>
                      )}

                      {activeTab === 'recommend' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDismissRecommendation(rep);
                          }}
                          title="이 추천 관심 없음"
                          className="hidden h-8 w-8 items-center justify-center rounded-full text-white/45 opacity-0 transition group-hover:opacity-100 hover:bg-white/10 hover:text-white sm:flex"
                        >
                          <EyeOff className="h-3.5 w-3.5" />
                        </button>
                      )}

                      <div className="relative">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPlaylistMenuChartId((prev) => (prev === rep.id ? null : rep.id));
                          }}
                          title="플레이리스트에 담기"
                          className="flex h-8 w-8 items-center justify-center rounded-full border border-white/14 bg-black/35 text-white/75 transition hover:border-white/35 hover:text-white"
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
                        className={cn(
                          'flex h-8 w-8 items-center justify-center rounded-full border transition',
                          anyLiked
                            ? 'border-[#FB7185]/70 bg-[#FB7185]/22 text-[#FB7185]'
                            : 'border-white/14 bg-black/35 text-white/75 hover:border-white/35 hover:text-white'
                        )}
                      >
                        <Heart className={cn('h-3.5 w-3.5', anyLiked && 'fill-current')} />
                      </button>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}

          {/* Pagination: Load More */}
          {hasMoreItems && (
            <div className="flex justify-center pt-2">
              <Button
                variant="secondary"
                size="sm"
                icon={<ChevronDown className="h-4 w-4" />}
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
              >
                결과 더 보기
              </Button>
            </div>
          )}

          {/* Companion Recent-Play Similarity Strip when searching with a keyword */}
          {companionSimilarItems.length > 0 && resultCategory !== 'creators' && (
            <div className="bv-panel mt-6 min-w-0 space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-white sm:text-sm">
                  <Wand2 className="h-4 w-4 text-[var(--bv-primary)]" />
                  <span>최근 플레이한 곡과 비슷한 알고리즘 추천</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    commitQuery('');
                    setActiveTab('recommend');
                  }}
                  className="text-xs font-bold text-[var(--bv-primary)] hover:underline"
                >
                  추천 탭 전체 보기 →
                </button>
              </div>
              <div className="grid min-w-0 gap-2.5 sm:grid-cols-2">
                {companionSimilarItems.map((item) => (
                  <div
                    key={item.chart.id}
                    onClick={() => {
                      const targetGroup = groupChartsIntoSongSets({
                        charts: [item.chart],
                        recommendationMap: recBundle.byChartId,
                      })[0];
                      if (targetGroup) {
                        commitQuery('');
                        setActiveTab('recommend');
                        handleSelectSongGroup(targetGroup, true);
                      }
                    }}
                    className="flex min-w-0 cursor-pointer items-center gap-3 overflow-hidden rounded-xl border border-white/10 bg-black/35 p-2.5 transition hover:border-white/25"
                  >
                    <ChartArtwork chart={item.chart} className="h-12 w-20 shrink-0 rounded-lg" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-xs font-bold text-white">
                          {item.chart.title}
                        </span>
                        <span className="shrink-0 font-display text-[10px] font-bold text-[#34D399]">
                          {item.matchPercent}%
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[10px] text-white/60">
                        ✦ {item.primaryReason}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleLaunchPlay(item.chart);
                      }}
                      className="bv-play-trigger flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white"
                    >
                      <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* DJMAX Arcade Keyboard Legend Bar (Desktop Bottom Floating Dock) */}
      <div className="bv-glass pointer-events-none fixed bottom-4 left-1/2 z-30 hidden -translate-x-1/2 items-center gap-4 rounded-full border border-white/14 px-5 py-2 text-[11px] text-white/75 lg:flex">
        <span className="inline-flex items-center gap-1.5">
          <span className="bv-keycap">↑</span>
          <span className="bv-keycap">↓</span>
          <span>곡 이동</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="bv-keycap">←</span>
          <span className="bv-keycap">→</span>
          <span>난이도</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="bv-keycap">1</span>
          <span className="bv-keycap">2</span>
          <span>배속</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="bv-keycap">M</span>
          <span>이펙터</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="bv-keycap">P</span>
          <span>미리듣기</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="bv-keycap">R</span>
          <span>랜덤</span>
        </span>
        <span className="inline-flex items-center gap-1.5 font-bold text-white">
          <span className="bv-keycap border-[var(--bv-primary)]/50 text-[var(--bv-primary)]">
            Enter
          </span>
          <span>PLAY!</span>
        </span>
      </div>

      {/* Mobile / Tablet Slide-Up Freestyle Deck Drawer */}
      <AnimatePresence>
        {inspectorOpenMobile && selectedGroup && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setInspectorOpenMobile(false)}
            className="fixed inset-0 z-[60] flex items-end justify-center bg-black/80 p-3 pb-5 backdrop-blur-md lg:hidden"
          >
            <motion.div
              initial={{ y: 56, opacity: 0, scale: 0.98 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: 48, opacity: 0, scale: 0.98 }}
              transition={SPRING_CHEWY}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[84vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-[#0B101D]"
            >
              {renderFreestyleDeck(true)}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Scroll-to-Top Button */}
      <AnimatePresence>
        {showScrollTop && (
          <motion.button
            type="button"
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.85 }}
            transition={SPRING_SNAPPY}
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-label="맨 위로 이동"
            className="bv-glass fixed bottom-32 right-5 z-30 flex h-10 w-10 items-center justify-center rounded-full text-white md:bottom-20"
          >
            <ArrowUp className="h-4 w-4" />
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
