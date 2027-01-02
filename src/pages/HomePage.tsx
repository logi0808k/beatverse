import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Headphones,
  History,
  Pause,
  Play,
  RefreshCw,
  Search,
  Swords,
  Target,
  Volume2,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { usePreviewPlayer } from '../contexts/PreviewPlayerContext';
import { useSettings } from '../contexts/SettingsContext';
import { sharedAudioEngine } from '../lib/audioSynth';
import {
  clearRecentSearchQueries,
  loadFollowedCreators,
  loadRecentSearchQueries,
  pushRecentSearchQuery,
} from '../lib/localStore';
import { SPRING_CHEWY, SPRING_FLUID, SPRING_SNAPPY } from '../lib/motion';
import { DJ_TITLES, getPlateById, getTierByLp } from '../lib/pvpLadder';
import { DIFFICULTY_META } from '../data/keyLayouts';
import {
  buildPersonalizedRecommendations,
  groupChartsIntoSongSets,
  matchesSourceScope,
  scoreSearchRelevance,
  type PlaySearchIntent,
  type SongGroupItem,
  type SourceScope,
} from '../lib/recommendations';
import { resolveSongMainTitle } from '../lib/songTitle';
import { cn, formatNumber, formatRelativeDate, formatTime } from '../lib/utils';
import {
  isOfficialChart,
  type AppRoute,
  type Chart,
  type DifficultyKey,
  type PlayResult,
} from '../types/game';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ChartArtwork } from '../components/ui/ChartArtwork';
import { DifficultyBadge } from '../components/ui/Badge';
import {
  ScrollReveal,
  StaggerRevealGrid,
  StaggerRevealItem,
} from '../components/ui/MotionPrimitives';
import { ProgressBar } from '../components/ui/ProgressBar';
import { SlidingHighlight } from '../components/ui/SlidingHighlight';

function seededShuffle<T>(items: T[], seed: number): T[] {
  if (seed === 0 || items.length <= 1) return items;
  const arr = [...items];
  let s = (seed * 9301 + 49297) % 233280;
  for (let i = arr.length - 1; i > 0; i -= 1) {
    s = (s * 9301 + 49297) % 233280;
    const j = Math.floor((s / 233280) * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Clean 16:7 Song Banner Card (Rhythm Plus V2 style — 1 unified card per song with
 * main song title and bundled difficulty badges)
 */
function WideSongBannerCard({
  group,
  isPreviewing,
  onHoverChart,
  onTogglePreview,
  onSelect,
  onQuickPlay,
}: {
  group: SongGroupItem;
  isPreviewing: boolean;
  onHoverChart?: (c: Chart) => void;
  onTogglePreview: (c: Chart) => void;
  onSelect: (c: Chart) => void;
  onQuickPlay: (c: Chart) => void;
}) {
  const chart = group.representative;
  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--spot-x', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--spot-y', `${e.clientY - rect.top}px`);
  };

  const isVerifiedOrOfficial = group.isOfficial || isOfficialChart(chart);
  const uniqueDifficulties: DifficultyKey[] = Array.from(
    new Set(group.charts.map((c) => c.difficulty))
  );

  return (
    <motion.div
      layout="position"
      whileHover={{ y: -3 }}
      whileTap={{ scale: 0.988 }}
      transition={SPRING_CHEWY}
      onMouseEnter={() => onHoverChart?.(chart)}
      onPointerMove={handlePointerMove}
      onClick={() => {
        sharedAudioEngine.playClickSfx(false);
        onSelect(chart);
      }}
      className={cn(
        'bv-spotlight group relative aspect-[16/7] min-h-[158px] w-full cursor-pointer overflow-hidden rounded-xl border transition-colors',
        isPreviewing
          ? 'border-white/35 shadow-[0_14px_34px_rgba(0,0,0,0.6)]'
          : 'border-white/[0.08] bg-[#0D111A] shadow-[0_10px_28px_rgba(0,0,0,0.45)] hover:border-white/20'
      )}
    >
      <ChartArtwork
        chart={chart}
        fallbackCharts={group.charts}
        alt={group.title}
        className="absolute inset-0 h-full w-full"
        imgClassName="transition-transform duration-500 ease-out group-hover:scale-[1.03]"
      />

      {/* Quiet Bottom Frosted Band */}
      <div className="absolute inset-0 bg-gradient-to-t from-[#090C13]/92 via-[#090C13]/35 to-black/15" />
      <div className="absolute inset-x-0 bottom-0 h-[46%] bg-gradient-to-t from-[#090C13]/95 via-[#0B0F18]/65 to-transparent backdrop-blur-[2px]" />

      {/* Top Left: Unified Difficulty Pills for this Song */}
      <div className="pointer-events-none absolute left-3 top-2.5 flex flex-wrap items-center gap-1">
        {uniqueDifficulties.map((d) => {
          const meta = DIFFICULTY_META[d];
          return (
            <span
              key={d}
              style={{
                borderColor: `${meta.color}55`,
                backgroundColor: 'rgba(8, 11, 18, 0.72)',
                color: meta.color,
              }}
              className="rounded-md border px-1.5 py-0.5 text-[10px] font-bold backdrop-blur-md"
            >
              {meta.label}
            </span>
          );
        })}
        {group.charts.length > uniqueDifficulties.length && (
          <span className="rounded-md border border-white/15 bg-black/65 px-1.5 py-0.5 font-display text-[10px] font-semibold text-white/75 backdrop-blur-md bv-tabular">
            {group.charts.length} 채보
          </span>
        )}
      </div>

      {/* Bottom Song Main Title + Artist + Subtle Controls */}
      <div className="absolute inset-x-4 bottom-3.5 flex items-end justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {isVerifiedOrOfficial && (
              <CheckCircle2
                aria-label="인증된 공식 오리지널"
                className="h-3.5 w-3.5 shrink-0 fill-[#34D399] text-[#081018]"
              />
            )}
            <h3 className="truncate text-[15px] font-bold tracking-tight text-white">
              {group.title}
            </h3>
            <span className="hidden shrink-0 text-xs text-white/50 sm:inline">
              ({group.creatorName})
            </span>
          </div>
          <p className="mt-0.5 truncate text-xs text-white/65">
            {group.artist}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              sharedAudioEngine.playClickSfx(false);
              onTogglePreview(chart);
            }}
            title={isPreviewing ? '미리듣기 정지' : '미리듣기'}
            aria-label={`${group.title} 미리듣기`}
            className={cn(
              'flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition',
              isPreviewing
                ? 'border-white bg-white text-[#090B10]'
                : 'border-white/20 bg-black/55 text-white/85 hover:bg-black/80 hover:text-white'
            )}
          >
            {isPreviewing ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              sharedAudioEngine.playClickSfx(true);
              onQuickPlay(chart);
            }}
            aria-label={`${group.title} 바로 플레이`}
            className="flex h-8 items-center gap-1 rounded-full bg-white px-3 font-display text-[11px] font-extrabold text-[#090B10] shadow transition hover:bg-white/90"
          >
            <Play className="h-3 w-3 fill-current" />
            <span>PLAY</span>
          </button>
        </div>
      </div>
    </motion.div>
  );
}

function SectionHeader({
  title,
  onShuffle,
  onViewAll,
  viewAllLabel = '전체 보기',
}: {
  title: string;
  onShuffle?: () => void;
  onViewAll?: () => void;
  viewAllLabel?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-lg font-extrabold tracking-tight text-white sm:text-xl">{title}</h2>
      <div className="flex items-center gap-2">
        {onShuffle && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            transition={SPRING_SNAPPY}
            onClick={() => {
              sharedAudioEngine.playClickSfx(false);
              onShuffle();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-white/80 transition hover:border-white/20 hover:bg-white/[0.1] hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5 text-white/65" />
            <span>셔플</span>
          </motion.button>
        )}
        {onViewAll && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            transition={SPRING_SNAPPY}
            onClick={() => {
              sharedAudioEngine.playUiNavSfx();
              onViewAll();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-white/80 transition hover:border-white/20 hover:bg-white/[0.1] hover:text-white"
          >
            <ArrowRight className="h-3.5 w-3.5 text-white/65" />
            <span>{viewAllLabel}</span>
          </motion.button>
        )}
      </div>
    </div>
  );
}

const SOURCE_SCOPES: { id: SourceScope; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'official', label: '공식' },
  { id: 'community', label: '유저' },
];

export function HomePage({
  charts,
  recentRecords,
  likedIds = [],
  favoriteIds = [],
  ladderLp = 1050,
  onActiveChartChange,
  onSelectChart,
  onQuickPlay,
  onNavigate,
  onSearchNavigate,
}: {
  charts: Chart[];
  recentRecords: PlayResult[];
  likedIds?: string[];
  favoriteIds?: string[];
  ladderLp?: number;
  onActiveChartChange?: (c: Chart) => void;
  onSelectChart: (c: Chart) => void;
  onQuickPlay: (c: Chart) => void;
  onNavigate: (r: AppRoute) => void;
  onSearchNavigate?: (intent: Omit<PlaySearchIntent, 'id'>) => void;
}) {
  const { profile, unlockedSkins } = useAuth();
  const { settings } = useSettings();
  const { currentChart: previewChart, isPlaying: isPreviewPlaying, togglePreviewChart } =
    usePreviewPlayer();

  const [featuredIndex, setFeaturedIndex] = useState(0);
  const [featuredSheetByGroup, setFeaturedSheetByGroup] = useState<Record<string, string>>({});
  const [trendingShuffleSeed, setTrendingShuffleSeed] = useState(0);
  const [recommendShuffleSeed, setRecommendShuffleSeed] = useState(0);

  const [homeQuery, setHomeQuery] = useState('');
  const [homeScope, setHomeScope] = useState<SourceScope>('all');
  const [recentQueries, setRecentQueries] = useState<string[]>(() => loadRecentSearchQueries());
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const homeScopeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/') return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const myPlate = getPlateById(settings.djPlateId);
  const myTitle =
    DJ_TITLES.find((t) => t.id === settings.djTitleId)?.label ?? '신입 비트러너';
  const myTier = getTierByLp(ladderLp);

  const recBundle = useMemo(
    () =>
      buildPersonalizedRecommendations({
        charts,
        recentRecords,
        likedIds,
        favoriteIds,
        followedCreatorIds: loadFollowedCreators(),
        preferredKeyCount: settings.keyCount,
        playerLevel: profile.level,
      }),
    [charts, favoriteIds, likedIds, profile.level, recentRecords, settings.keyCount]
  );

  // Unified Song Sets (1 card per song — identical grouping to PlayPage)
  const allSongGroups = useMemo(
    () =>
      groupChartsIntoSongSets({
        charts,
        recommendationMap: recBundle.byChartId,
      }),
    [charts, recBundle.byChartId]
  );

  const featuredSlides = useMemo(() => {
    return [...allSongGroups]
      .sort((a, b) => {
        const aFeat = a.charts.some((c) => c.featured) ? 1 : 0;
        const bFeat = b.charts.some((c) => c.featured) ? 1 : 0;
        if (bFeat !== aFeat) return bFeat - aFeat;
        return b.totalPlays + b.totalLikes * 2 - (a.totalPlays + a.totalLikes * 2);
      })
      .slice(0, 5);
  }, [allSongGroups]);

  const featuredGroup =
    featuredSlides[featuredIndex % Math.max(1, featuredSlides.length)] ?? allSongGroups[0] ?? null;

  const featured = useMemo(() => {
    if (!featuredGroup) return null;
    const pickedId = featuredSheetByGroup[featuredGroup.groupId];
    return (
      featuredGroup.charts.find((c) => c.id === pickedId) ?? featuredGroup.representative
    );
  }, [featuredGroup, featuredSheetByGroup]);

  useEffect(() => {
    if (featured) {
      onActiveChartChange?.(featured);
    }
  }, [featured, onActiveChartChange]);

  const instantMatches = useMemo(() => {
    const q = homeQuery.trim();
    if (!q) return [];
    const relevanceMap = new Map<string, number>();
    const matching: Chart[] = [];
    for (const c of charts) {
      if (!matchesSourceScope(c, homeScope)) continue;
      const rel = scoreSearchRelevance(c, q);
      if (rel > 0) {
        relevanceMap.set(c.id, rel);
        matching.push(c);
      }
    }
    return groupChartsIntoSongSets({
      charts: matching,
      recommendationMap: recBundle.byChartId,
      relevanceMap,
    })
      .sort((a, b) => b.relevanceScore - a.relevanceScore || b.totalPlays - a.totalPlays)
      .slice(0, 4);
  }, [charts, homeQuery, homeScope, recBundle.byChartId]);

  const jumpToSearchTab = (intent: Omit<PlaySearchIntent, 'id'>) => {
    sharedAudioEngine.playUiNavSfx();
    if (intent.query && intent.query.trim()) {
      setRecentQueries(pushRecentSearchQuery(intent.query.trim()));
    }
    if (onSearchNavigate) {
      onSearchNavigate(intent);
    } else {
      onNavigate('play');
    }
  };

  const handleHomeSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = homeQuery.trim();
    if (trimmed) {
      jumpToSearchTab({
        tab: 'all',
        query: trimmed,
        sourceScope: homeScope,
      });
    } else {
      jumpToSearchTab({
        tab: 'recommend',
        sourceScope: homeScope,
      });
    }
  };

  const trendingGroups = useMemo(() => {
    const sorted = [...allSongGroups].sort(
      (a, b) => b.totalPlays + b.totalLikes * 3 - (a.totalPlays + a.totalLikes * 3)
    );
    const pool = sorted.slice(0, Math.max(6, Math.min(18, sorted.length)));
    return seededShuffle(pool, trendingShuffleSeed).slice(0, 6);
  }, [allSongGroups, trendingShuffleSeed]);

  const recommendedGroups = useMemo(() => {
    const sorted = [...allSongGroups].sort(
      (a, b) => (b.recommendation?.rawScore ?? -999) - (a.recommendation?.rawScore ?? -999)
    );
    const pool = sorted.slice(0, Math.max(6, Math.min(18, sorted.length)));
    return seededShuffle(pool, recommendShuffleSeed).slice(0, 6);
  }, [allSongGroups, recommendShuffleSeed]);

  const newestGroups = useMemo(() => {
    const sorted = [...allSongGroups].sort(
      (a, b) => new Date(b.latestCreatedAt).getTime() - new Date(a.latestCreatedAt).getTime()
    );
    return sorted.slice(0, 4);
  }, [allSongGroups]);

  const recentUnique = recentRecords.slice(0, 4);

  return (
    <div className="mx-auto max-w-[1180px] space-y-8">
      {/* Top Stage: Featured Banner + Player Summary */}
      <div className="grid gap-4 lg:grid-cols-12">
        {featured && featuredGroup ? (
          <section className="bv-glass relative flex min-h-[272px] flex-col justify-between overflow-hidden rounded-2xl p-6 sm:p-7 lg:col-span-8">
            <AnimatePresence mode="wait">
              <motion.div
                key={featuredGroup.groupId}
                initial={{ opacity: 0, scale: 1.03 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={SPRING_FLUID}
                className="absolute inset-0"
              >
                <ChartArtwork
                  chart={featured}
                  fallbackCharts={featuredGroup.charts}
                  alt={featuredGroup.title}
                  className="h-full w-full"
                  imgClassName="opacity-75"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#080B11] via-[#080B11]/60 to-black/20" />
                <div className="absolute inset-0 bg-gradient-to-r from-[#080B11]/90 via-[#080B11]/40 to-transparent" />
              </motion.div>
            </AnimatePresence>

            <div className="relative z-10 flex items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {featuredGroup.isOfficial && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#34D399]/40 bg-[#34D399]/16 px-2.5 py-0.5 text-[11px] font-bold text-[#6EE7B7] backdrop-blur-md">
                    <CheckCircle2 className="h-3 w-3 fill-[#34D399] text-[#081018]" />
                    공식 오리지널
                  </span>
                )}
                {featuredGroup.charts.length > 1 ? (
                  featuredGroup.charts.map((ch) => {
                    const meta = DIFFICULTY_META[ch.difficulty];
                    const active = ch.id === featured.id;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => {
                          sharedAudioEngine.playClickSfx(false);
                          setFeaturedSheetByGroup((prev) => ({
                            ...prev,
                            [featuredGroup.groupId]: ch.id,
                          }));
                        }}
                        style={{
                          borderColor: active ? meta.color : 'rgba(255,255,255,0.16)',
                          backgroundColor: active ? `${meta.color}2A` : 'rgba(0,0,0,0.52)',
                          color: active ? meta.color : 'rgba(255,255,255,0.75)',
                        }}
                        className="rounded-md border px-2 py-0.5 text-[11px] font-bold backdrop-blur-md transition hover:border-white/40"
                      >
                        {meta.label} Lv.{ch.levelRating}
                      </button>
                    );
                  })
                ) : (
                  <DifficultyBadge difficulty={featured.difficulty} rating={featured.levelRating} />
                )}
                <span className="rounded-md border border-white/15 bg-black/55 px-2.5 py-0.5 font-display text-[11px] font-semibold text-white/85 backdrop-blur-md">
                  {featured.keyCount}K · {featured.bpm} BPM
                </span>
              </div>

              {featuredSlides.length > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      sharedAudioEngine.playClickSfx(false);
                      setFeaturedIndex(
                        (i) => (i - 1 + featuredSlides.length) % featuredSlides.length
                      );
                    }}
                    aria-label="이전 곡"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/80 backdrop-blur-md transition hover:border-white/30 hover:text-white"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      sharedAudioEngine.playClickSfx(false);
                      setFeaturedIndex((i) => (i + 1) % featuredSlides.length);
                    }}
                    aria-label="다음 곡"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/80 backdrop-blur-md transition hover:border-white/30 hover:text-white"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            <div className="relative z-10 mt-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div className="max-w-xl">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={featured.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={SPRING_CHEWY}
                  >
                    <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                      {featuredGroup.title}
                    </h1>
                    <p className="mt-1 text-xs text-white/70 sm:text-sm">
                      {featuredGroup.artist} · {featuredGroup.creatorName} ·{' '}
                      {formatTime(Math.max(1, featured.endTimeSec - featured.startTimeSec))}
                      {featured.title !== featuredGroup.title && (
                        <span className="ml-1.5 text-white/55">· {featured.title}</span>
                      )}
                    </p>
                  </motion.div>
                </AnimatePresence>

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <Button
                    size="lg"
                    variant="play"
                    icon={<Play className="h-4 w-4 fill-current" />}
                    onClick={() => onQuickPlay(featured)}
                    className="rounded-full px-6"
                  >
                    플레이
                  </Button>
                  <Button
                    size="lg"
                    variant="secondary"
                    icon={
                      previewChart?.id === featured.id && isPreviewPlaying ? (
                        <Pause className="h-4 w-4 fill-current" />
                      ) : (
                        <Volume2 className="h-4 w-4" />
                      )
                    }
                    onClick={() => togglePreviewChart(featured)}
                    className="rounded-full"
                  >
                    {previewChart?.id === featured.id && isPreviewPlaying
                      ? '미리듣기 중'
                      : '미리듣기'}
                  </Button>
                  <Button
                    size="lg"
                    variant="ghost"
                    onClick={() => onSelectChart(featured)}
                    className="rounded-full text-white/80"
                  >
                    곡 정보
                  </Button>
                </div>
              </div>

              {featuredSlides.length > 1 && (
                <div className="flex items-center gap-1.5 self-start sm:self-end">
                  {featuredSlides.map((slide, idx) => {
                    const active = idx === featuredIndex % featuredSlides.length;
                    return (
                      <button
                        key={slide.groupId}
                        type="button"
                        aria-label={`${slide.title} 보기`}
                        onClick={() => setFeaturedIndex(idx)}
                        className={cn(
                          'h-1.5 rounded-full transition-all duration-300',
                          active ? 'w-6 bg-white' : 'w-1.5 bg-white/30 hover:bg-white/60'
                        )}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        ) : (
          <section className="bv-panel flex min-h-[272px] flex-col justify-between rounded-2xl p-6 sm:p-7 lg:col-span-8">
            <div className="space-y-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[11px] font-semibold text-white/75">
                BEATVERSE STAGE
              </span>
              <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                아직 등록된 곡이 없습니다
              </h1>
              <p className="max-w-lg text-xs leading-relaxed text-white/60 sm:text-sm">
                스튜디오에서 첫 번째 채보를 제작해 게시해 보세요. 관리자 계정이 게시한 곡은
                자동으로 공식 오리지널 인증 곡으로 등록됩니다.
              </p>
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <Button
                size="lg"
                variant="play"
                icon={<Wrench className="h-4 w-4" />}
                onClick={() => onNavigate('studio')}
                className="rounded-full px-6"
              >
                스튜디오에서 곡 만들기
              </Button>
              <Button
                size="lg"
                variant="secondary"
                onClick={() => onNavigate('play')}
                className="rounded-full"
              >
                곡 선택 보기
              </Button>
            </div>
          </section>
        )}

        {/* Right: Clean Player Card + 2x2 Quick Shortcuts */}
        <div className="flex flex-col justify-between gap-3 lg:col-span-4">
          <motion.div
            whileHover={{ y: -2 }}
            transition={SPRING_CHEWY}
            onClick={() => {
              sharedAudioEngine.playUiNavSfx();
              onNavigate('profile');
            }}
            className="bv-panel cursor-pointer p-5"
          >
            <div className="flex items-center gap-3.5">
              {profile.avatarUrl ? (
                <img
                  src={profile.avatarUrl}
                  alt={profile.username}
                  className="h-12 w-12 shrink-0 rounded-full border border-white/20 object-cover"
                />
              ) : (
                <div
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-base font-extrabold text-white"
                  style={{ background: myPlate.gradient }}
                >
                  {profile.username.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-white/55">{myTitle}</div>
                <div className="truncate text-base font-extrabold text-white">
                  {profile.username}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs bv-tabular">
                  <span className="font-display font-bold text-[#EAB308]">
                    Lv.{profile.level}
                  </span>
                  <span className="text-white/55">
                    {myTier.divisionLabel} · {ladderLp} LP
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-3.5 space-y-1">
              <div className="flex justify-between text-[11px] text-white/55 bv-tabular">
                <span>EXP</span>
                <span className="font-display text-white/80">
                  {formatNumber(profile.currentXp)} / {formatNumber(profile.xpToNextLevel)}
                </span>
              </div>
              <ProgressBar
                value={profile.currentXp}
                max={profile.xpToNextLevel}
                heightClass="h-1.5"
              />
            </div>

            <div className="mt-3.5 grid grid-cols-3 gap-2 rounded-xl bg-black/30 px-3 py-2 text-center text-[11px] bv-tabular">
              <div>
                <div className="text-white/45">플레이</div>
                <div className="font-display text-sm font-bold text-white">
                  {profile.totalPlays}
                </div>
              </div>
              <div>
                <div className="text-white/45">스킨</div>
                <div className="font-display text-sm font-bold text-white">
                  {unlockedSkins.length}
                </div>
              </div>
              <div>
                <div className="text-white/45">정확도</div>
                <div className="font-display text-sm font-bold text-white">
                  {profile.averageAccuracy.toFixed(1)}%
                </div>
              </div>
            </div>
          </motion.div>

          {/* Uniform Slate 2x2 Launcher Tiles */}
          <div className="grid grid-cols-2 gap-2.5">
            {[
              { route: 'pvp' as AppRoute, title: '아레나', icon: Swords },
              { route: 'mission' as AppRoute, title: '미션', icon: Target },
              { route: 'studio' as AppRoute, title: '스튜디오', icon: Wrench },
              { route: 'collection' as AppRoute, title: '기록실', icon: Headphones },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <motion.button
                  key={item.route}
                  type="button"
                  whileHover={{ y: -2 }}
                  whileTap={{ scale: 0.97 }}
                  transition={SPRING_CHEWY}
                  onClick={() => {
                    sharedAudioEngine.playUiNavSfx();
                    onNavigate(item.route);
                  }}
                  className="bv-panel flex items-center gap-2.5 rounded-xl px-3.5 py-3 text-left transition hover:border-white/20 hover:bg-white/[0.06]"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-white/80">
                    <Icon className="h-4 w-4" />
                  </div>
                  <span className="truncate text-xs font-bold text-white">{item.title}</span>
                </motion.button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Recent Plays */}
      <ScrollReveal className="space-y-3" delay={0.03}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold tracking-tight text-white">최근 플레이</h2>
          <button
            type="button"
            onClick={() => jumpToSearchTab({ tab: 'all', sourceScope: 'all' })}
            className="inline-flex items-center gap-1 text-xs font-semibold text-white/55 transition hover:text-white"
          >
            <span>곡 목록</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {recentUnique.length === 0 ? (
          <Card className="flex items-center justify-between gap-4 px-5 py-4">
            <p className="text-xs text-white/60 sm:text-sm">최근 플레이한 곡이 없습니다.</p>
            {featured && (
              <Button
                size="sm"
                variant="secondary"
                icon={<Play className="h-3.5 w-3.5 fill-current" />}
                onClick={() => onQuickPlay(featured)}
              >
                플레이 시작
              </Button>
            )}
          </Card>
        ) : (
          <StaggerRevealGrid className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {recentUnique.map((rec) => {
              const matchedChart = charts.find((c) => c.id === rec.chartId);
              return (
                <StaggerRevealItem key={rec.id}>
                  <Card
                    hoverable={Boolean(matchedChart)}
                    onClick={() => matchedChart && onSelectChart(matchedChart)}
                    className="group flex items-center gap-3 p-3"
                  >
                    {matchedChart ? (
                      <div className="relative h-13 w-16 shrink-0 overflow-hidden rounded-lg">
                        <ChartArtwork chart={matchedChart} className="h-full w-full" />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onQuickPlay(matchedChart);
                          }}
                          aria-label={`${matchedChart.title} 다시 플레이`}
                          className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition group-hover:opacity-100"
                        >
                          <Play className="h-4 w-4 fill-white text-white" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex h-13 w-16 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] font-display text-base font-black text-white">
                        {rec.grade}
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <DifficultyBadge difficulty={rec.difficulty} />
                        <span className="font-display text-sm font-black text-[#EAB308]">
                          {rec.grade}
                        </span>
                      </div>
                      <div className="mt-1 truncate text-xs font-bold text-white">
                        {matchedChart ? resolveSongMainTitle(matchedChart) : rec.chartTitle}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between text-[11px] text-white/55 bv-tabular">
                        <span className="font-display font-semibold text-white/85">
                          {formatNumber(rec.score)}
                        </span>
                        <span>
                          {rec.accuracy.toFixed(1)}% · {formatRelativeDate(rec.playedAt)}
                        </span>
                      </div>
                    </div>
                  </Card>
                </StaggerRevealItem>
              );
            })}
          </StaggerRevealGrid>
        )}
      </ScrollReveal>

      {/* Clean Search Bar (Directly below Recent Plays — zero verbose copy) */}
      <section className="space-y-2.5">
        <form onSubmit={handleHomeSearchSubmit} className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-white/45" />
            <input
              ref={searchInputRef}
              type="text"
              value={homeQuery}
              onChange={(e) => setHomeQuery(e.target.value)}
              placeholder="곡, 아티스트, 제작자 검색"
              className="h-11 w-full rounded-xl border border-white/10 bg-[#121620]/90 pl-11 pr-16 text-sm text-white placeholder:text-white/40 outline-none transition focus:border-white/28 focus:bg-[#151A26]"
            />
            <div className="absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-1.5">
              {homeQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setHomeQuery('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label="검색어 지우기"
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10 text-white/75 hover:bg-white/20 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <span className="bv-keycap hidden sm:inline-flex">/</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div
              ref={homeScopeRef}
              className="relative inline-flex h-11 items-center rounded-xl border border-white/10 bg-[#121620]/90 p-1"
            >
              <SlidingHighlight
                containerRef={homeScopeRef}
                activeKey={homeScope}
                className="rounded-lg bg-white/14 shadow-sm"
              />
              {SOURCE_SCOPES.map((sc) => {
                const active = homeScope === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    data-slide-active={active ? 'true' : undefined}
                    onClick={() => {
                      sharedAudioEngine.playClickSfx(false);
                      setHomeScope(sc.id);
                    }}
                    className={cn(
                      'relative z-10 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors duration-200',
                      active ? 'text-white' : 'text-white/55 hover:text-white'
                    )}
                  >
                    {sc.label}
                  </button>
                );
              })}
            </div>

            <Button type="submit" size="lg" className="h-11 shrink-0 rounded-xl px-5">
              검색
            </Button>
          </div>
        </form>

        {/* Instant Preview Tray while typing */}
        <AnimatePresence>
          {homeQuery.trim().length > 0 && (
            <motion.div
              key="home-instant-results"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={SPRING_CHEWY}
              className="overflow-hidden"
            >
              <div className="space-y-2 rounded-xl border border-white/10 bg-[#10141E]/95 p-3">
                {instantMatches.length === 0 ? (
                  <div className="flex items-center justify-between gap-2 px-1 py-1.5 text-xs text-white/55">
                    <span>“{homeQuery.trim()}” 검색 결과가 없습니다.</span>
                    <button
                      type="button"
                      onClick={() =>
                        jumpToSearchTab({
                          tab: 'all',
                          query: homeQuery.trim(),
                          sourceScope: homeScope,
                        })
                      }
                      className="font-semibold text-white/85 hover:underline"
                    >
                      전체 곡에서 보기 →
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {instantMatches.map((group) => {
                        const rep = group.representative;
                        const diffs = Array.from(new Set(group.charts.map((c) => c.difficulty)));
                        return (
                          <div
                            key={group.groupId}
                            onClick={() => onSelectChart(rep)}
                            className="group flex cursor-pointer items-center gap-3 rounded-lg border border-white/[0.07] bg-white/[0.03] p-2 transition hover:border-white/20 hover:bg-white/[0.06]"
                          >
                            <ChartArtwork
                              chart={rep}
                              fallbackCharts={group.charts}
                              alt={group.title}
                              className="h-12 w-20 shrink-0 rounded-md"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-bold text-white">
                                {group.title}
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-white/55">
                                {group.artist} · {diffs.map((d) => DIFFICULTY_META[d].label).join(' · ')}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onQuickPlay(rep);
                              }}
                              title="바로 플레이"
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-[#090B10] transition hover:bg-white/90"
                            >
                              <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex justify-end px-1 pt-0.5">
                      <button
                        type="button"
                        onClick={() =>
                          jumpToSearchTab({
                            tab: 'all',
                            query: homeQuery.trim(),
                            sourceScope: homeScope,
                          })
                        }
                        className="text-xs font-semibold text-white/75 hover:text-white"
                      >
                        검색 결과 전체 보기 →
                      </button>
                    </div>
                  </>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {recentQueries.length > 0 && !homeQuery.trim() && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1 text-white/40">
              <History className="h-3 w-3" /> 최근 검색
            </span>
            {recentQueries.map((rq) => (
              <button
                key={rq}
                type="button"
                onClick={() => {
                  setHomeQuery(rq);
                  jumpToSearchTab({
                    tab: 'all',
                    query: rq,
                    sourceScope: homeScope,
                  });
                }}
                className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-white/70 transition hover:border-white/25 hover:text-white"
              >
                {rq}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setRecentQueries(clearRecentSearchQueries())}
              className="ml-1 text-[10px] text-white/35 hover:text-white/70"
            >
              지우기
            </button>
          </div>
        )}
      </section>

      {/* 인기 급상승 */}
      <ScrollReveal className="space-y-3.5">
        <SectionHeader
          title="인기 급상승"
          onShuffle={() => setTrendingShuffleSeed((s) => s + 1)}
          onViewAll={() => jumpToSearchTab({ tab: 'popular', sourceScope: 'all' })}
        />

        <StaggerRevealGrid className="grid gap-4 md:grid-cols-2">
          {trendingGroups.map((group) => (
            <StaggerRevealItem key={group.groupId}>
              <WideSongBannerCard
                group={group}
                isPreviewing={Boolean(
                  previewChart &&
                    isPreviewPlaying &&
                    group.charts.some((c) => c.id === previewChart.id)
                )}
                onHoverChart={onActiveChartChange}
                onTogglePreview={togglePreviewChart}
                onSelect={onSelectChart}
                onQuickPlay={onQuickPlay}
              />
            </StaggerRevealItem>
          ))}
        </StaggerRevealGrid>
      </ScrollReveal>

      {/* 추천 */}
      <ScrollReveal className="space-y-3.5">
        <SectionHeader
          title="추천"
          onShuffle={() => setRecommendShuffleSeed((s) => s + 1)}
          onViewAll={() => jumpToSearchTab({ tab: 'recommend', sourceScope: 'all' })}
        />

        <StaggerRevealGrid className="grid gap-4 md:grid-cols-2">
          {recommendedGroups.map((group) => (
            <StaggerRevealItem key={group.groupId}>
              <WideSongBannerCard
                group={group}
                isPreviewing={Boolean(
                  previewChart &&
                    isPreviewPlaying &&
                    group.charts.some((c) => c.id === previewChart.id)
                )}
                onHoverChart={onActiveChartChange}
                onTogglePreview={togglePreviewChart}
                onSelect={onSelectChart}
                onQuickPlay={onQuickPlay}
              />
            </StaggerRevealItem>
          ))}
        </StaggerRevealGrid>
      </ScrollReveal>

      {/* 신규 채보 */}
      <ScrollReveal className="space-y-3.5">
        <SectionHeader
          title="신규 채보"
          onViewAll={() => jumpToSearchTab({ tab: 'all', sourceScope: 'all' })}
        />

        <StaggerRevealGrid className="grid gap-4 md:grid-cols-2">
          {newestGroups.map((group) => (
            <StaggerRevealItem key={group.groupId}>
              <WideSongBannerCard
                group={group}
                isPreviewing={Boolean(
                  previewChart &&
                    isPreviewPlaying &&
                    group.charts.some((c) => c.id === previewChart.id)
                )}
                onHoverChart={onActiveChartChange}
                onTogglePreview={togglePreviewChart}
                onSelect={onSelectChart}
                onQuickPlay={onQuickPlay}
              />
            </StaggerRevealItem>
          ))}
        </StaggerRevealGrid>
      </ScrollReveal>
    </div>
  );
}
