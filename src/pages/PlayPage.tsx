import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  ArrowUp,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Dices,
  Download,
  Edit3,
  ExternalLink,
  EyeOff,
  Flame,
  FolderPlus,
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
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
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
import { formatNumber, formatRelativeDate, formatTime } from '../lib/utils';
import { addComment, deleteOwnComment, fetchComments } from '../services/repository';
import { adminDeleteCommentApi } from '../services/apiClient';
import type { CommentItem } from '../types/database';
import type { Chart, DifficultyKey, KeyCount, PlayResult } from '../types/game';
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
  { id: 'recommend', label: '추천', icon: Star, accent: '#F2BC68' },
  { id: 'favorites', label: '즐겨찾기', icon: Heart, accent: '#F07878' },
  { id: 'following', label: '팔로잉', icon: Users, accent: '#A78BFA' },
  { id: 'popular', label: '인기곡', icon: Flame, accent: '#F2BC68' },
  { id: 'all', label: '모든 곡', icon: Search, accent: '#8B9BFF' },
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

function DensityBars({ nps }: { nps: number }) {
  const filled = Math.max(1, Math.min(5, Math.round(nps / 1.15)));
  const colors = ['#56D6A0', '#58D5F7', '#F2BC68', '#A78BFA', '#F07878'];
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
  const { currentChart: previewingChart, isPlaying: previewPlaying, togglePreviewChart, stopPreview } =
    usePreviewPlayer();
  const { settings } = useSettings();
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

  // Right Inspector State
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [activeInspectorChartId, setActiveInspectorChartId] = useState<string | null>(null);
  const [inspectorOpenMobile, setInspectorOpenMobile] = useState(false);
  const [inspectorCollapsedDesktop, setInspectorCollapsedDesktop] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  // Inline Comments inside Right Inspector
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);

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
    setInspectorCollapsedDesktop(false);
  }, [searchIntent]);

  // Debounce search query (250ms) + reset pagination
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

  // Sync URL hash parameters cleanly (#/play?q=...&tab=...) so refresh & back/forward preserve state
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

  // Cancellable Server Search Verification with AbortController (detects Offline / 429 Rate Limit / 5xx Error)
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
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        // In static-only local preview where /api/search isn't running, keep client catalog working gracefully
        setSearchStatus('success');
      });

    return () => controller.abort();
  }, [debouncedQuery, difficulty, keyCount, retryTick]);

  // Close autocomplete & playlist popover on outside pointerdown WITHOUT blocking first-click actions
  const searchBoxWrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!suggestOpen && !playlistMenuChartId) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (suggestOpen && searchBoxWrapRef.current && target && !searchBoxWrapRef.current.contains(target)) {
        setSuggestOpen(false);
      }
      if (playlistMenuChartId) {
        const el = target as HTMLElement | null;
        if (!el?.closest?.('[data-playlist-popover]')) {
          setPlaylistMenuChartId(null);
        }
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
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

  // Separated Recommendation Engine with Diversity & User Controls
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

  // Autocomplete Suggestions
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

  // Separated Search & Filtering Pipeline
  const {
    songGroups,
    matchingChartsList,
    matchingCreators,
    activeFilterCount,
  } = useMemo(() => {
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
        setActiveSuggestIdx((prev) =>
          prev <= 0 ? autocompleteItems.length - 1 : prev - 1
        );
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

  const handleSelectSongGroup = (group: SongGroupItem) => {
    sharedAudioEngine.playClickSfx(false);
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
      data-playlist-popover="true"
      initial={{ opacity: 0, y: 6, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.96 }}
      onClick={(e) => e.stopPropagation()}
      className={`absolute top-11 z-40 w-60 space-y-2 rounded-2xl border border-[var(--bv-border-strong)] bg-[#171A23] p-3 text-xs shadow-2xl ${
        align === 'right' ? 'right-0' : 'left-0'
      }`}
    >
      <div className="flex items-center justify-between border-b border-[var(--bv-border)] pb-2">
        <span className="font-bold text-[var(--bv-text)]">플레이리스트에 담기</span>
        <button
          type="button"
          onClick={() => setPlaylistMenuChartId(null)}
          className="text-[var(--bv-text-subtle)] hover:text-[var(--bv-text)]"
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
              <span className="truncate font-medium text-[var(--bv-text)]">{pl.name}</span>
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
                  included
                    ? 'bg-[var(--bv-primary)] text-[#090A0D]'
                    : 'bg-white/10 text-[var(--bv-text-subtle)]'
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
        className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--bv-border-strong)] bg-[var(--bv-primary-soft)] py-1.5 text-[11px] font-bold text-[var(--bv-primary)] transition hover:brightness-110"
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
    const isPreviewingThisGroup = Boolean(
      previewingChart &&
        previewPlaying &&
        selectedGroup.charts.some((c) => c.id === previewingChart.id)
    );
    const recInfo = recBundle.byChartId.get(activeInspectorChart.id);
    const allTags = Array.from(
      new Set([...(activeInspectorChart.tags ?? []), ...(activeInspectorChart.song?.tags ?? [])])
    );

    return (
      <div className="overflow-hidden rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] shadow-2xl">
        {/* Top Banner Cover */}
        <div className="relative h-52 w-full overflow-hidden bg-[#090A0D]">
          <ChartArtwork
            chart={activeInspectorChart}
            className="h-full w-full"
            imgClassName="scale-[1.02] transition duration-500"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[var(--bv-bg-secondary)] via-[#111318]/45 to-black/25" />

          {/* Top-Right Close Button */}
          <button
            type="button"
            onClick={() => {
              if (isMobileSheet) setInspectorOpenMobile(false);
              else setInspectorCollapsedDesktop(true);
            }}
            aria-label="상세 패널 닫기"
            className="absolute right-3.5 top-3.5 z-10 flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white/80 backdrop-blur-md transition hover:bg-black/75 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>

          {recInfo && activeTab === 'recommend' && (
            <div className="absolute left-3.5 top-3.5 z-10 inline-flex items-center gap-1 rounded-full border border-[var(--bv-success)]/45 bg-black/65 px-2.5 py-1 font-display text-[10px] font-bold text-[var(--bv-success)] backdrop-blur-md">
              <Wand2 className="h-3 w-3" />
              {recInfo.matchPercent}% 일치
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
                        ? 'fill-[#56D6A0] text-[#111318]'
                        : activeInspectorChart.source === 'ai'
                          ? 'fill-[#58D5F7] text-[#111318]'
                          : 'fill-[#A78BFA] text-[#111318]'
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

              {/* Action Bar: Preview · Add to Playlist · Like · Favorite · More */}
              <div className="relative flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => togglePreviewChart(activeInspectorChart)}
                  title={isPreviewingThisGroup ? '미리듣기 일시정지' : '전역 플레이어로 미리듣기'}
                  className={`flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition ${
                    isPreviewingThisGroup
                      ? 'border-[var(--bv-primary)] bg-[var(--bv-primary)] text-[#090A0D]'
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
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-black/50 text-white backdrop-blur-md transition hover:bg-white/20"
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
                  className={`flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition ${
                    isLiked
                      ? 'border-[var(--bv-danger)]/70 bg-[var(--bv-danger)]/25 text-[var(--bv-danger)]'
                      : 'border-white/20 bg-black/50 text-white hover:bg-white/20'
                  }`}
                >
                  <Heart className={`h-3.5 w-3.5 ${isLiked ? 'fill-current' : ''}`} />
                </button>

                <button
                  type="button"
                  onClick={() => onToggleFavorite?.(activeInspectorChart.id)}
                  title="즐겨찾기 저장"
                  className={`flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition ${
                    isFav
                      ? 'border-[var(--bv-warning)]/70 bg-[var(--bv-warning)]/25 text-[var(--bv-warning)]'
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
                        className="bv-glass absolute left-0 top-10 z-40 w-56 space-y-1 rounded-2xl border border-[var(--bv-border-strong)] p-2 text-xs shadow-2xl"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            onSelectChart(activeInspectorChart);
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[var(--bv-text)] hover:bg-white/10"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-[var(--bv-primary)]" />
                          전체 상세 · 버전 기록 보기
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            setFocusSeedChartId(activeInspectorChart.id);
                            setActiveTab('recommend');
                            commitQuery('');
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[var(--bv-text)] hover:bg-white/10"
                        >
                          <Wand2 className="h-3.5 w-3.5 text-[var(--bv-success)]" />
                          이 곡과 비슷한 곡 더 보기
                        </button>
                        {activeTab === 'recommend' && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setMoreMenuOpen(false);
                                handleDismissRecommendation(activeInspectorChart);
                              }}
                              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[var(--bv-text-muted)] hover:bg-white/10 hover:text-[var(--bv-text)]"
                            >
                              <EyeOff className="h-3.5 w-3.5 text-[var(--bv-warning)]" />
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
                                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[var(--bv-text-muted)] hover:bg-white/10 hover:text-[var(--bv-text)]"
                              >
                                <EyeOff className="h-3.5 w-3.5 text-[var(--bv-danger)]" />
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
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[var(--bv-text)] hover:bg-white/10"
                          >
                            <Edit3 className="h-3.5 w-3.5 text-[var(--bv-secondary)]" />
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
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[var(--bv-text)] hover:bg-white/10"
                        >
                          <Share2 className="h-3.5 w-3.5 text-[var(--bv-success)]" />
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
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[var(--bv-text)] hover:bg-white/10"
                        >
                          <Download className="h-3.5 w-3.5 text-[var(--bv-warning)]" />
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
                      onClick={() => onOpenCreator(selectedGroup.creatorId)}
                      className="max-w-[96px] truncate text-xs font-bold text-white hover:text-[var(--bv-primary)] hover:underline"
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
                    ? 'border-[var(--bv-secondary)]/60 bg-[var(--bv-secondary-soft)] text-[var(--bv-text)]'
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
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <SourceBadge source={activeInspectorChart.source} />
              <span className="inline-flex items-center gap-1 text-[var(--bv-text-muted)]">
                <Clock className="h-3.5 w-3.5" />
                {formatRelativeDate(activeInspectorChart.createdAt)}
              </span>
              <span className="font-display font-bold text-[var(--bv-primary)]">
                {activeInspectorChart.bpm} BPM
              </span>
              <span className="text-[var(--bv-text-subtle)] bv-tabular">
                플레이 {formatNumber(selectedGroup.totalPlays)} · 좋아요{' '}
                {formatNumber(selectedGroup.totalLikes)}
              </span>
            </div>

            {recInfo && activeTab === 'recommend' && (
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap gap-1.5">
                  {recInfo.reasons.map((rsn) => (
                    <span
                      key={rsn}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--bv-border-strong)] bg-[var(--bv-primary-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--bv-text)]"
                    >
                      <Sparkles className="h-3 w-3 text-[var(--bv-primary)]" />
                      {rsn}
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => handleDismissRecommendation(activeInspectorChart)}
                  className="inline-flex items-center gap-1 text-[11px] text-[var(--bv-text-subtle)] hover:text-[var(--bv-text)]"
                >
                  <EyeOff className="h-3 w-3" /> 관심 없음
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
                    className="rounded-full border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--bv-text-muted)] transition hover:border-[var(--bv-border-strong)] hover:text-[var(--bv-text)]"
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 🎵 채보 (Difficulty & Key Mode List with PLAY! Pill) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-[var(--bv-text)]">
                <Music2 className="h-4 w-4 text-[var(--bv-primary)]" />
                채보 ({allGroupSiblingCharts.length})
              </h3>
              <button
                type="button"
                onClick={() => onSelectChart(activeInspectorChart)}
                className="text-[11px] font-semibold text-[var(--bv-primary)] hover:underline"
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
                    className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3.5 transition ${
                      isSelectedDiff
                        ? 'border-[var(--bv-border-strong)] bg-[var(--bv-surface)]'
                        : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] hover:bg-[var(--bv-surface)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--bv-success)]" />
                        <span className="truncate font-semibold text-[var(--bv-text)]">
                          {ch.description || `${ch.levelRating} · ${diffMeta.label} ${ch.keyCount}K`}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--bv-text-muted)] bv-tabular">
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
                          <span className="h-2.5 w-[2.5px] rounded-full bg-[var(--bv-success)]" />
                          {nps.toFixed(1)}
                        </span>
                        <span className="font-display">#{ch.keyCount}K</span>
                        <span className="inline-flex items-center gap-1 font-display">
                          <Music2 className="h-3 w-3 text-[var(--bv-text-subtle)]" />
                          {ch.noteCount}
                        </span>
                        <span className="inline-flex items-center gap-1 font-display">
                          <Clock className="h-3 w-3 text-[var(--bv-text-subtle)]" />
                          {formatTime(durSec)}
                        </span>
                        {personalBest && (
                          <span className="rounded bg-[var(--bv-primary-soft)] px-1.5 py-0.5 font-display text-[10px] font-bold text-[var(--bv-primary)]">
                            {personalBest.grade} · {formatNumber(personalBest.score)}
                          </span>
                        )}
                      </div>
                    </div>

                    <motion.button
                      type="button"
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.96 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleLaunchPlay(ch);
                      }}
                      className="shrink-0 rounded-full bg-gradient-to-r from-[#F07898] via-[#8B9BFF] to-[#56D6A0] px-5 py-2 font-display text-xs font-black tracking-wider text-[#090A0D] shadow-md transition hover:brightness-105"
                    >
                      PLAY!
                    </motion.button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 💬 댓글 (Inline Comments right inside Inspector) */}
          <div className="space-y-3 border-t border-[var(--bv-border)] pt-4">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-[var(--bv-text)]">
                <MessageSquare className="h-4 w-4 text-[var(--bv-secondary)]" />
                댓글 ({comments.length})
              </h3>
              {!activeInspectorChart.isBuiltin && (
                <button
                  type="button"
                  onClick={() => onSelectChart(activeInspectorChart)}
                  className="text-[11px] text-[var(--bv-text-subtle)] hover:text-[var(--bv-text)]"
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
                  className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] py-2 pl-3.5 pr-9 text-xs text-[var(--bv-text)] placeholder:text-[var(--bv-text-subtle)] outline-none transition focus:border-[var(--bv-primary)]"
                />
                {commentText.trim() && (
                  <button
                    type="submit"
                    disabled={submittingComment}
                    aria-label="댓글 등록"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[var(--bv-primary)] hover:bg-white/10"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </form>

            {comments.length === 0 ? (
              <p className="py-2 text-center text-[11px] text-[var(--bv-text-subtle)]">
                {activeInspectorChart.isBuiltin
                  ? '공식 오리지널 트랙입니다. 커뮤니티 업로드 맵에서 자유롭게 피드백을 나눠 보세요!'
                  : '아직 댓글이 없습니다. 첫 감상을 남겨 보세요!'}
              </p>
            ) : (
              <div className="max-h-52 space-y-2 overflow-y-auto pr-1">
                {comments.map((cm) => {
                  const canDel = Boolean(
                    user && (cm.userId === user.id || profile.isAdmin)
                  );
                  return (
                    <div
                      key={cm.id}
                      className="flex items-start gap-2.5 rounded-xl bg-[var(--bv-bg-elevated)] p-2.5 text-xs"
                    >
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--bv-primary-soft)] text-[11px] font-bold text-[var(--bv-primary)]">
                        {cm.username.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[var(--bv-text)]">{cm.username}</span>
                          <div className="flex items-center gap-1.5 text-[10px] text-[var(--bv-text-subtle)]">
                            <span>{formatRelativeDate(cm.createdAt)}</span>
                            {canDel && (
                              <button
                                type="button"
                                onClick={() => handleDeleteInspectorComment(cm)}
                                className="text-[var(--bv-danger)] hover:underline"
                              >
                                삭제
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="mt-0.5 break-words text-[var(--bv-text-muted)]">
                          {cm.content}
                        </p>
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
    <div className="min-w-0 space-y-5">
      {/* Top Header + Random Select */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-[var(--bv-text)]">
            곡 선택 및 검색
          </h1>
          <p className="mt-1 text-xs text-[var(--bv-text-muted)] sm:text-sm">
            오리지널 곡과 플레이어 제작 채보를 정확하게 검색하고, 개인화 추천과 인기 트렌드를 탐색하세요.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="rounded-full border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] px-3 py-1 text-xs font-semibold text-[var(--bv-text-muted)] bv-tabular">
            {songGroups.length}개 곡 · {matchingChartsList.length}개 채보
          </span>
          {songGroups.length > 0 && (
            <Button
              size="sm"
              variant="secondary"
              icon={<Dices className="h-3.5 w-3.5 text-[var(--bv-primary)]" />}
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

      {/* Category Capsule Bar (플레이리스트 | 추천 · 즐겨찾기 · 팔로잉 · 인기곡 · 모든 곡) */}
      <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-full border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] p-1.5">
        <button
          type="button"
          onClick={() => {
            sharedAudioEngine.playClickSfx(false);
            setActiveTab('playlists');
            setResultCategory('all');
          }}
          className={`relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
            activeTab === 'playlists'
              ? 'text-[var(--bv-text)]'
              : 'text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
          }`}
        >
          {activeTab === 'playlists' && (
            <motion.span
              layoutId="play-catalog-tab-pill"
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-0 rounded-full border border-[var(--bv-border-strong)] bg-[var(--bv-surface)]"
            />
          )}
          <ListMusic className="relative z-10 h-3.5 w-3.5 text-[var(--bv-success)]" />
          <span className="relative z-10">플레이리스트</span>
        </button>

        <span className="mx-1 hidden h-4 w-px bg-[var(--bv-border)] sm:inline-block" />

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
                active
                  ? 'text-[var(--bv-text)]'
                  : 'text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="play-catalog-tab-pill"
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute inset-0 rounded-full border border-[var(--bv-border-strong)] bg-[var(--bv-surface)]"
                />
              )}
              <Icon className="relative z-10 h-3.5 w-3.5" style={{ color: tab.accent }} />
              <span className="relative z-10">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Main Split Grid: Left Song/Search List + Right Sticky Song Inspector */}
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-12">
        <div
          className={`min-w-0 space-y-3.5 ${
            selectedGroup && !inspectorCollapsedDesktop && resultCategory !== 'creators'
              ? 'lg:col-span-7'
              : 'lg:col-span-12'
          }`}
        >
          {/* Contextual Header A: ★ 추천 (Recent-Play Taste DNA + User Personalization Controls) */}
          {activeTab === 'recommend' && (
            <div className="space-y-3 rounded-2xl border border-[var(--bv-border-strong)] bg-[var(--bv-bg-secondary)] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--bv-primary-soft)] text-[var(--bv-primary)]">
                    <Wand2 className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-xs font-bold text-[var(--bv-text)] sm:text-sm">
                      {!personalizationOn
                        ? '기본 추천 모드 (개인화 꺼짐)'
                        : recBundle.profile.focusedSeedTitle
                          ? `「${recBundle.profile.focusedSeedTitle}」 집중 유사곡 추천`
                          : recBundle.profile.hasRecentHistory
                            ? '최근 플레이 취향 & 실력 알고리즘 추천'
                            : '신규 플레이어 맞춤 입문 & 다양성 추천'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--bv-text-muted)]">
                      {!personalizationOn
                        ? '개인 활동 기록을 사용하지 않고 품질·신규 다양성 기준으로 추천합니다.'
                        : recBundle.profile.hasRecentHistory
                          ? `최근 ${recBundle.profile.analyzedPlayCount}회 기록 · 선호 ${recBundle.profile.targetBpm} BPM · 권장 Lv.${recBundle.profile.targetLevelMin}~${recBundle.profile.targetLevelMax} (${recBundle.profile.preferredKeyCount}K) · ${recBundle.profile.skillDirectiveLabel}`
                          : '곡을 플레이하면 BPM·장르·정확도를 분석해 비슷한 곡을 정밀하게 추천합니다.'}
                    </div>
                  </div>
                </div>

                {/* Personalization Toggle & Reset Hidden Controls */}
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={handleTogglePersonalization}
                    className={`rounded-lg border px-2.5 py-1 font-semibold transition ${
                      personalizationOn
                        ? 'border-[var(--bv-primary)]/45 bg-[var(--bv-primary-soft)] text-[var(--bv-primary)]'
                        : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)]'
                    }`}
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
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-2.5 py-1 text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]"
                    >
                      <RotateCcw className="h-3 w-3" />
                      숨김 해제 ({recBundle.profile.dismissedCount})
                    </button>
                  )}
                </div>
              </div>

              {personalizationOn && recentSeedOptions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--bv-border)] pt-2.5 text-[11px]">
                  <span className="text-[var(--bv-text-subtle)]">기준 곡:</span>
                  <button
                    type="button"
                    onClick={() => setFocusSeedChartId(null)}
                    className={`rounded-full px-2.5 py-1 font-semibold transition ${
                      focusSeedChartId === null
                        ? 'bg-[var(--bv-primary)] text-[#090A0D]'
                        : 'bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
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
                          ? 'bg-[var(--bv-secondary)] text-[#090A0D]'
                          : 'bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
                      }`}
                    >
                      「{seed.title}」
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Contextual Header B: 🔥 인기곡 Period Strip */}
          {activeTab === 'popular' && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] p-1">
                {POPULAR_PERIODS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPopularPeriod(p.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                      popularPeriod === p.id
                        ? 'bg-[var(--bv-surface)] text-[var(--bv-text)]'
                        : 'text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-[var(--bv-text-subtle)]">
                최근 활동 속도 · 신뢰도 보정 Trending 반영
              </span>
            </div>
          )}

          {/* Contextual Header C: 📁 플레이리스트 Manager */}
          {activeTab === 'playlists' && (
            <div className="space-y-3 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {playlists.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => setSelectedPlaylistId(pl.id)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                        selectedPlaylist?.id === pl.id
                          ? 'border-[var(--bv-success)]/45 bg-[var(--bv-success)]/16 text-[var(--bv-success)]'
                          : 'border-transparent bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
                      }`}
                    >
                      <span>{pl.name}</span>
                      <span className="rounded-full bg-black/30 px-1.5 py-0.2 text-[10px]">
                        {pl.chartIds.length}
                      </span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setCreatingPlaylist((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-xl border border-dashed border-[var(--bv-border-strong)] px-2.5 py-1.5 text-xs font-semibold text-[var(--bv-primary)]"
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
                    className="inline-flex items-center gap-1 text-[11px] text-[var(--bv-text-subtle)] hover:text-[var(--bv-danger)]"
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
                    className="flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-1.5 text-xs text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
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
            <div className="space-y-2.5 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-[var(--bv-text)]">
                  팔로우 중인 제작자 ({followedCreatorIds.length}명)
                </span>
                <span className="text-[11px] text-[var(--bv-text-subtle)]">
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
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                        following
                          ? 'border-[var(--bv-secondary)]/55 bg-[var(--bv-secondary-soft)] text-[var(--bv-text)]'
                          : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
                      }`}
                    >
                      {following ? (
                        <UserCheck className="h-3 w-3 text-[var(--bv-success)]" />
                      ) : (
                        <UserPlus className="h-3 w-3 text-[var(--bv-text-subtle)]" />
                      )}
                      <span>{cr.creatorName}</span>
                      <span className="text-[10px] text-[var(--bv-text-subtle)]">
                        ({cr.chartCount})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* SEARCH INPUT + KEYBOARD AUTOCOMPLETE + REFRESH + SORT + FILTER    */}
          {/* ================================================================= */}
          <div className="flex min-w-0 flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div ref={searchBoxWrapRef} className="relative z-40 min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--bv-text-subtle)]" />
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
                placeholder="곡 제목, 아티스트, 제작자, 태그, BPM, 초성·오타 허용 검색..."
                className="h-10 w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] pl-10 pr-14 text-xs text-[var(--bv-text)] placeholder:text-[var(--bv-text-subtle)] outline-none transition focus:border-[var(--bv-primary)] sm:text-sm"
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
                    className="flex h-5 w-5 items-center justify-center rounded-full bg-white/10 text-[var(--bv-text-muted)] hover:bg-white/20 hover:text-[var(--bv-text)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                ) : (
                  <kbd className="hidden rounded border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--bv-text-subtle)] sm:inline-block">
                    Ctrl K
                  </kbd>
                )}
              </div>

              {/* Autocomplete & Recent Search Control Dropdown (solid opaque elevated surface) */}
              <AnimatePresence>
                {suggestOpen && autocompleteItems.length > 0 && (
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: 0.14 }}
                    className="absolute inset-x-0 top-11 z-50 overflow-hidden rounded-2xl border border-[var(--bv-border-strong)] bg-[#161922] p-2 shadow-[0_20px_50px_rgba(0,0,0,0.82)]"
                  >
                    <div className="flex items-center justify-between px-2.5 py-1 text-[10px] text-[var(--bv-text-subtle)]">
                      <span>
                        {query.trim() ? '자동완성 제안 (↑↓ 이동 · Enter 선택)' : '최근 검색 및 인기 키워드'}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleToggleSearchHistorySetting}
                          className="hover:text-[var(--bv-text)]"
                        >
                          기록 저장 {historyEnabled ? 'ON' : 'OFF'}
                        </button>
                        {historyEnabled && recentQueries.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setRecentQueries(clearRecentSearchQueries())}
                            className="text-[var(--bv-danger)] hover:underline"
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
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition ${
                              highlighted
                                ? 'bg-[var(--bv-primary-soft)] text-[var(--bv-text)]'
                                : 'text-[var(--bv-text-muted)] hover:bg-white/[0.05]'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              {item.kind === 'recent' ? (
                                <History className="h-3.5 w-3.5 shrink-0 text-[var(--bv-text-subtle)]" />
                              ) : item.kind === 'creator' ? (
                                <Users className="h-3.5 w-3.5 shrink-0 text-[var(--bv-secondary)]" />
                              ) : (
                                <Search className="h-3.5 w-3.5 shrink-0 text-[var(--bv-primary)]" />
                              )}
                              <span className="truncate font-semibold text-[var(--bv-text)]">
                                {item.label}
                              </span>
                              {item.sublabel && (
                                <span className="hidden truncate text-[11px] text-[var(--bv-text-subtle)] sm:inline">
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
                                className="rounded p-1 text-[var(--bv-text-subtle)] hover:bg-white/10 hover:text-[var(--bv-danger)]"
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

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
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
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] text-[var(--bv-text-muted)] transition hover:border-[var(--bv-border-strong)] hover:text-[var(--bv-text)]"
              >
                <RefreshCw className="h-4 w-4" />
              </button>

              <select
                aria-label="정렬 기준"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SearchSortMode)}
                className="h-10 min-w-0 flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] pl-3 pr-7 text-xs font-semibold text-[var(--bv-text)] outline-none transition focus:border-[var(--bv-primary)] sm:flex-none"
              >
                {debouncedQuery && <option value="relevance">⇅ {SORT_LABELS.relevance}</option>}
                <option value="latest">⇅ {SORT_LABELS.latest}</option>
                <option value="updated">⇅ {SORT_LABELS.updated}</option>
                <option value="popular">⇅ {SORT_LABELS.popular}</option>
                <option value="plays">⇅ {SORT_LABELS.plays}</option>
                <option value="likes">⇅ {SORT_LABELS.likes}</option>
                <option value="bpm">⇅ {SORT_LABELS.bpm}</option>
              </select>

              <button
                type="button"
                onClick={() => setFilterDrawerOpen((v) => !v)}
                className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition ${
                  filterDrawerOpen || activeFilterCount > 0
                    ? 'border-[var(--bv-primary)]/55 bg-[var(--bv-primary-soft)] text-[var(--bv-primary)]'
                    : 'border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>필터</span>
                {activeFilterCount > 0 && (
                  <span className="rounded-full bg-[var(--bv-primary)] px-1.5 py-0.2 font-display text-[10px] font-black text-[#090A0D]">
                    {activeFilterCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Search Category Tabs (All · Songs · Charts · Creators) + Source Scope Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="inline-flex items-center gap-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] p-1">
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
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    resultCategory === cat.id
                      ? 'bg-[var(--bv-surface)] text-[var(--bv-text)]'
                      : 'text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
                  }`}
                >
                  {cat.label}{' '}
                  <span className="text-[10px] text-[var(--bv-text-subtle)] bv-tabular">
                    {cat.count}
                  </span>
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
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                      active
                        ? 'bg-[var(--bv-primary-soft)] text-[var(--bv-primary)] border border-[var(--bv-border-strong)]'
                        : 'border border-transparent bg-[var(--bv-bg-secondary)] text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
                    }`}
                  >
                    {sc.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Explicit Error / Rate-Limit / Offline Banner (separate from Empty State!) */}
          {(searchStatus === 'error' ||
            searchStatus === 'offline' ||
            searchStatus === 'rate_limited') &&
            searchErrorMsg && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--bv-warning)]/40 bg-[var(--bv-warning)]/10 px-4 py-2.5 text-xs text-[var(--bv-warning)]">
                <div className="flex items-center gap-2">
                  {searchStatus === 'offline' ? (
                    <WifiOff className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{searchErrorMsg}</span>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setRetryTick((t) => t + 1)}
                >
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
                className="overflow-hidden"
              >
                <div className="space-y-3 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] p-4 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 font-semibold text-[var(--bv-text-muted)]">난이도:</span>
                    <button
                      type="button"
                      onClick={() => setDifficulty('all')}
                      className={`rounded-lg px-2.5 py-1 font-semibold ${
                        difficulty === 'all'
                          ? 'bg-[var(--bv-primary)] text-[#090A0D]'
                          : 'bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)]'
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
                          className={`rounded-lg px-2.5 py-1 font-semibold ${
                            active ? '' : 'bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)]'
                          }`}
                        >
                          {meta.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--bv-border)] pt-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 font-semibold text-[var(--bv-text-muted)]">키 모드:</span>
                      <button
                        type="button"
                        onClick={() => setKeyCount('all')}
                        className={`rounded-lg px-2.5 py-1 font-display font-bold ${
                          keyCount === 'all'
                            ? 'bg-[var(--bv-primary-soft)] text-[var(--bv-primary)]'
                            : 'bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)]'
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
                              ? 'bg-[var(--bv-primary-soft)] text-[var(--bv-primary)]'
                              : 'bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)]'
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
                        className="text-[11px] font-semibold text-[var(--bv-danger)] hover:underline"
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
              <Card variant="subtle" className="p-10 text-center text-xs text-[var(--bv-text-muted)]">
                검색 조건과 일치하는 제작자를 찾지 못했습니다.
              </Card>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {visibleCreators.map((cr) => {
                  const following = followedSet.has(cr.creatorId);
                  return (
                    <Card
                      key={cr.creatorId}
                      variant="subtle"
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
                          <div className="bv-gradient-bg flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-black text-white">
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
                            className="truncate text-sm font-bold text-[var(--bv-text)] hover:text-[var(--bv-primary)] hover:underline"
                          >
                            {cr.creatorName}
                          </button>
                          <div className="mt-0.5 text-[11px] text-[var(--bv-text-muted)] bv-tabular">
                            제작 채보 {cr.chartCount}개 · ♥ {formatNumber(cr.totalLikes)} · 플레이{' '}
                            {formatNumber(cr.totalPlays)}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleToggleFollow(cr.creatorId, cr.creatorName)}
                        className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                          following
                            ? 'border-[var(--bv-secondary)]/55 bg-[var(--bv-secondary-soft)] text-[var(--bv-text)]'
                            : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
                        }`}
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
              <Card variant="subtle" className="p-10 text-center text-xs text-[var(--bv-text-muted)]">
                일치하는 개별 채보가 없습니다.
              </Card>
            ) : (
              <div className="space-y-2">
                {visibleCharts.map((ch) => (
                  <div
                    key={ch.id}
                    onClick={() => {
                      const foundGroup = songGroups.find((g) =>
                        g.charts.some((item) => item.id === ch.id)
                      );
                      if (foundGroup) {
                        setSelectedGroupId(foundGroup.groupId);
                        setActiveInspectorChartId(ch.id);
                        setInspectorCollapsedDesktop(false);
                        setInspectorOpenMobile(true);
                      }
                    }}
                    className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] p-3 transition hover:border-[var(--bv-border-strong)] hover:bg-[var(--bv-surface)]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <ChartArtwork chart={ch} className="h-12 w-20 shrink-0 rounded-lg" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-bold text-[var(--bv-text)]">
                            {ch.title}
                          </span>
                          <DifficultyBadge difficulty={ch.difficulty} rating={ch.levelRating} />
                          <span className="font-display text-xs font-bold text-[var(--bv-primary)]">
                            {ch.keyCount}K
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-xs text-[var(--bv-text-muted)]">
                          {ch.song?.artist || 'Unknown'} · 제작자 {ch.creatorName} · {ch.noteCount} 노트 ·{' '}
                          {ch.bpm} BPM
                        </div>
                      </div>
                    </div>

                    <Button
                      size="sm"
                      icon={<Play className="h-3.5 w-3.5 fill-current" />}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleLaunchPlay(ch);
                      }}
                    >
                      플레이
                    </Button>
                  </div>
                ))}
              </div>
            )
          ) : songGroups.length === 0 ? (
            /* ================================================================= */
            /* EMPTY STATE                                                       */
            /* ================================================================= */
            <Card variant="subtle" className="space-y-3 p-10 text-center">
              <p className="text-sm font-bold text-[var(--bv-text)]">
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
            /* RESULT VIEW C: RHYTHM PLUS V2 HORIZONTAL SONG ROWS                */
            /* ================================================================= */
            <div className="space-y-2.5">
              {visibleSongGroups.map((group, idx) => {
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
                  <div
                    key={group.groupId}
                    onClick={() => handleSelectSongGroup(group)}
                    onDoubleClick={() => handleLaunchPlay(rep)}
                    className={`group relative flex cursor-pointer items-center gap-3.5 rounded-2xl border p-2.5 transition duration-150 sm:gap-4 sm:p-3 ${
                      isSelected
                        ? 'border-[var(--bv-primary)]/65 bg-[var(--bv-surface)] shadow-md'
                        : 'border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] hover:border-[var(--bv-border-strong)] hover:bg-[var(--bv-bg-elevated)]'
                    }`}
                  >
                    {/* Left 16:9 Thumbnail (clicking selects in Right Inspector; compact corner button quick-plays) */}
                    <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded-xl sm:w-36">
                      <ChartArtwork
                        chart={rep}
                        className="h-full w-full"
                        imgClassName="transition duration-300 group-hover:scale-105"
                      />

                      {activeTab !== 'popular' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleLaunchPlay(rep);
                          }}
                          aria-label={`${group.title} 바로 플레이`}
                          title="바로 플레이"
                          className="absolute bottom-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-[var(--bv-primary)] text-[#090A0D] opacity-0 shadow-md transition group-hover:opacity-100 focus-visible:opacity-100"
                        >
                          <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                        </button>
                      )}

                      {activeTab === 'popular' && (
                        <div className="pointer-events-none absolute bottom-1.5 right-1.5 rounded-lg bg-black/80 px-2 py-0.5 font-display text-xs font-black text-white backdrop-blur-md">
                          #{idx + 1}
                        </div>
                      )}

                      {activeTab === 'recommend' && group.recommendation && (
                        <div className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-md border border-[var(--bv-success)]/45 bg-black/80 px-1.5 py-0.5 font-display text-[10px] font-bold text-[var(--bv-success)] backdrop-blur-md">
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
                              ? 'fill-[#56D6A0] text-[#111318]'
                              : rep.source === 'ai'
                                ? 'fill-[#58D5F7] text-[#111318]'
                                : 'fill-[#A78BFA] text-[#111318]'
                          }`}
                        />
                        <h3 className="truncate text-sm font-bold text-[var(--bv-text)] sm:text-base">
                          {group.title}
                        </h3>
                      </div>

                      <p className="truncate text-xs text-[var(--bv-text-muted)]">{group.artist}</p>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--bv-text-subtle)]">
                        <span>
                          채보 제작{' '}
                          <button
                            type="button"
                            onClick={(e) => {
                              if (onOpenCreator && !group.isBuiltin) {
                                e.stopPropagation();
                                onOpenCreator(group.creatorId);
                              }
                            }}
                            className="font-semibold text-[var(--bv-text-muted)] underline decoration-white/25 underline-offset-2 hover:text-[var(--bv-primary)]"
                          >
                            {group.creatorName}
                          </button>
                        </span>
                        {activeTab === 'recommend' && group.recommendation && (
                          <span className="truncate text-[var(--bv-primary)]">
                            · ✦ {group.recommendation.primaryReason}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5 text-[11px] text-[var(--bv-text-subtle)] bv-tabular">
                        <span className="inline-flex items-center gap-0.5" title="인기도">
                          {Array.from({ length: flameTier }).map((_, fIdx) => (
                            <Flame
                              key={fIdx}
                              className="h-3 w-3 fill-white/35 text-white/35"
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
                        <span className="font-display text-[var(--bv-text-muted)]">
                          #{group.keyCounts.map((k) => `${k}K`).join(', ')}
                        </span>
                        <span className="inline-flex items-center gap-1 font-display text-[var(--bv-text-muted)]">
                          <Activity className="h-3 w-3 text-[var(--bv-primary)]" />
                          {levelText}
                        </span>
                        <span className="inline-flex items-center gap-1 font-display text-[var(--bv-text-muted)]">
                          <DensityBars nps={group.maxNps} />
                          {npsText}
                        </span>
                      </div>
                    </div>

                    {/* Right Circular Action Buttons */}
                    <div className="relative flex shrink-0 items-center gap-1.5 pr-1">
                      {activeTab === 'recommend' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDismissRecommendation(rep);
                          }}
                          title="이 추천 관심 없음"
                          className="hidden h-8 w-8 items-center justify-center rounded-full border border-transparent text-[var(--bv-text-subtle)] opacity-0 transition group-hover:opacity-100 hover:bg-white/10 hover:text-[var(--bv-text)] sm:flex"
                        >
                          <EyeOff className="h-3.5 w-3.5" />
                        </button>
                      )}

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
                          className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)] transition hover:text-[var(--bv-text)]"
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
                            ? 'border-[var(--bv-danger)]/60 bg-[var(--bv-danger)]/20 text-[var(--bv-danger)]'
                            : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
                        }`}
                      >
                        <Heart className={`h-3.5 w-3.5 ${anyLiked ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  </div>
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
            <div className="mt-6 min-w-0 space-y-3 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[var(--bv-text)] sm:text-sm">
                  <Wand2 className="h-4 w-4 text-[var(--bv-primary)]" />
                  <span>최근 플레이한 곡과 비슷한 알고리즘 추천</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    commitQuery('');
                    setActiveTab('recommend');
                  }}
                  className="text-xs font-semibold text-[var(--bv-primary)] hover:underline"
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
                        handleSelectSongGroup(targetGroup);
                      }
                    }}
                    className="flex min-w-0 cursor-pointer items-center gap-3 overflow-hidden rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-2.5 transition hover:border-[var(--bv-border-strong)]"
                  >
                    <ChartArtwork chart={item.chart} className="h-12 w-20 shrink-0 rounded-lg" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-xs font-bold text-[var(--bv-text)]">
                          {item.chart.title}
                        </span>
                        <span className="shrink-0 font-display text-[10px] font-bold text-[var(--bv-success)]">
                          {item.matchPercent}%
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[10px] text-[var(--bv-text-muted)]">
                        ✦ {item.primaryReason}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleLaunchPlay(item.chart);
                      }}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bv-primary)] text-[#090A0D]"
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
        {selectedGroup && !inspectorCollapsedDesktop && resultCategory !== 'creators' && (
          <aside className="hidden lg:sticky lg:top-20 lg:col-span-5 lg:block">
            {renderInspectorContent(false)}
          </aside>
        )}
      </div>

      {/* Mobile / Tablet Slide-Up Song Inspector Drawer */}
      <AnimatePresence>
        {inspectorOpenMobile && selectedGroup && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setInspectorOpenMobile(false)}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm lg:hidden"
          >
            <motion.div
              initial={{ y: 48, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 48, opacity: 0 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-2xl"
            >
              {renderInspectorContent(true)}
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
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-label="맨 위로 이동"
            className="fixed bottom-32 right-5 z-30 flex h-10 w-10 items-center justify-center rounded-full border border-[var(--bv-border-strong)] bg-[var(--bv-surface)] text-[var(--bv-text)] shadow-xl transition hover:bg-[var(--bv-panel-hover)] md:bottom-20"
          >
            <ArrowUp className="h-4 w-4" />
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
