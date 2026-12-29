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
  Clock,
  Headphones,
  Heart,
  History,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Swords,
  Target,
  Users,
  Volume2,
  Wand2,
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
import {
  buildPersonalizedRecommendations,
  matchesSourceScope,
  scoreSearchRelevance,
  type PlaySearchIntent,
  type SourceScope,
} from '../lib/recommendations';
import { cn, formatNumber, formatRelativeDate, formatTime } from '../lib/utils';
import type { AppRoute, Chart, PlayResult } from '../types/game';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ChartArtwork } from '../components/ui/ChartArtwork';
import { DifficultyBadge, SourceBadge } from '../components/ui/Badge';
import { ProgressBar } from '../components/ui/ProgressBar';

/**
 * Deterministic seeded shuffle so `[↻ 셔플]` produces fresh, stable slices
 * without mutating the source catalog.
 */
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
 * Rhythm Plus V2 x DJMAX Wide 16:7 Cinematic Frosted-Glass Song Banner Card
 */
function WideSongBannerCard({
  chart,
  matchBadge,
  reasonText,
  isPreviewing,
  onHoverChart,
  onTogglePreview,
  onSelect,
  onQuickPlay,
}: {
  chart: Chart;
  matchBadge?: string;
  reasonText?: string;
  isPreviewing: boolean;
  onHoverChart?: (c: Chart) => void;
  onTogglePreview: (c: Chart) => void;
  onSelect: (c: Chart) => void;
  onQuickPlay: (c: Chart) => void;
}) {
  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--spot-x', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--spot-y', `${e.clientY - rect.top}px`);
  };

  const isVerifiedOrOfficial = Boolean(chart.isBuiltin || chart.source === 'builtin' || chart.featured);

  return (
    <motion.div
      layout="position"
      whileHover={{ y: -4, scale: 1.01 }}
      whileTap={{ scale: 0.985 }}
      transition={SPRING_CHEWY}
      onMouseEnter={() => onHoverChart?.(chart)}
      onPointerMove={handlePointerMove}
      onClick={() => {
        sharedAudioEngine.playClickSfx(false);
        onSelect(chart);
      }}
      className={cn(
        'bv-spotlight group relative aspect-[16/7] min-h-[164px] w-full cursor-pointer overflow-hidden rounded-2xl border transition-colors',
        isPreviewing
          ? 'border-[var(--bv-primary)]/70 shadow-[0_14px_38px_rgba(56,189,248,0.24)]'
          : 'border-white/[0.11] bg-[#0D1322]/75 shadow-[0_14px_36px_rgba(2,5,14,0.52)] hover:border-white/25'
      )}
    >
      {/* Full-bleed Album / Video Jacket */}
      <ChartArtwork
        chart={chart}
        className="absolute inset-0 h-full w-full"
        imgClassName="transition-transform duration-500 ease-out group-hover:scale-[1.05]"
      />

      {/* Smooth Cinematic Vignette & Frosted Bottom Band */}
      <div className="absolute inset-0 bg-gradient-to-t from-[#070B14]/95 via-[#09101F]/48 to-black/15" />
      <div className="absolute inset-x-0 bottom-0 h-[56%] bg-gradient-to-t from-[#070B14]/95 via-[#0A1120]/70 to-transparent backdrop-blur-[1.5px]" />

      {/* Top Row: Difficulty + KeyCount + BPM + Match Badge */}
      <div className="absolute inset-x-3.5 top-3 flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <DifficultyBadge difficulty={chart.difficulty} rating={chart.levelRating} />
          <span className="rounded-full border border-white/15 bg-black/55 px-2.5 py-0.5 font-display text-[10px] font-bold text-[var(--bv-primary)] backdrop-blur-md">
            {chart.keyCount}K · {chart.bpm} BPM
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {matchBadge ? (
            <span className="rounded-full border border-[#34D399]/45 bg-[#061814]/80 px-2.5 py-0.5 font-display text-[10px] font-black text-[#34D399] backdrop-blur-md">
              {matchBadge}
            </span>
          ) : (
            <span className="hidden items-center gap-1 rounded-full border border-white/10 bg-black/50 px-2 py-0.5 text-[10px] text-white/75 backdrop-blur-md sm:inline-flex">
              <Heart className="h-2.5 w-2.5 text-[#FB7185]" />
              {chart.likeCount}
            </span>
          )}
        </div>
      </div>

      {/* Bottom Frosted Info & Quick Triggers */}
      <div className="absolute inset-x-4 bottom-3.5 flex items-end justify-between gap-3">
        <div className="min-w-0 flex-1">
          {reasonText && (
            <div className="mb-1 inline-flex max-w-full items-center gap-1 truncate rounded-full border border-white/12 bg-white/[0.09] px-2.5 py-0.5 text-[10px] font-semibold text-[#E2E8F0] backdrop-blur-md">
              <Sparkles className="h-2.5 w-2.5 shrink-0 text-[var(--bv-primary)]" />
              <span className="truncate">{reasonText}</span>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            {isVerifiedOrOfficial && (
              <CheckCircle2
                aria-label="공식 또는 추천 채보"
                className="h-3.5 w-3.5 shrink-0 fill-[#34D399] text-[#06131A]"
              />
            )}
            <h3 className="truncate text-[15px] font-extrabold tracking-tight text-white drop-shadow-sm sm:text-base">
              {chart.title}
            </h3>
            <span className=" hidden shrink-0 text-xs font-medium text-white/55 sm:inline">
              ({chart.creatorName})
            </span>
          </div>
          <p className="mt-0.5 truncate text-xs font-medium text-white/70">
            {chart.song?.artist || 'BEATVERSE'} · {chart.noteCount} 노트 ·{' '}
            {formatTime(Math.max(1, chart.endTimeSec - chart.startTimeSec))}
          </p>
        </div>

        {/* Tactile Preview & PLAY! Capsules */}
        <div className="flex shrink-0 items-center gap-1.5">
          <motion.button
            type="button"
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            transition={SPRING_SNAPPY}
            onClick={(e) => {
              e.stopPropagation();
              sharedAudioEngine.playClickSfx(false);
              onTogglePreview(chart);
            }}
            title={isPreviewing ? '미리듣기 일시정지' : '미리듣기'}
            aria-label={`${chart.title} 미리듣기`}
            className={cn(
              'flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-md transition',
              isPreviewing
                ? 'border-[var(--bv-primary)] bg-[var(--bv-primary)] text-[#050912] shadow-[var(--bv-glow-primary)]'
                : 'border-white/20 bg-black/50 text-white/85 hover:border-white/40 hover:bg-white/15 hover:text-white'
            )}
          >
            {isPreviewing ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
          </motion.button>

          <motion.button
            type="button"
            whileHover={{ scale: 1.06 }}
            whileTap={{ scale: 0.93 }}
            transition={SPRING_SNAPPY}
            onClick={(e) => {
              e.stopPropagation();
              sharedAudioEngine.playClickSfx(true);
              onQuickPlay(chart);
            }}
            aria-label={`${chart.title} 바로 플레이`}
            className="bv-play-trigger flex h-9 items-center gap-1 rounded-full px-3.5 font-display text-[11px] font-black tracking-wider text-white"
          >
            <Play className="h-3 w-3 fill-current" />
            <span>PLAY</span>
          </motion.button>
        </div>
      </div>
    </motion.div>
  );
}

function SectionHeader({
  title,
  subtitle,
  onShuffle,
  onViewAll,
  viewAllLabel = '전체 보기',
}: {
  title: string;
  subtitle?: string;
  onShuffle?: () => void;
  onViewAll?: () => void;
  viewAllLabel?: string;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-xl font-black tracking-tight text-white sm:text-2xl">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-white/60">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-2">
        {onShuffle && (
          <motion.button
            type="button"
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.94 }}
            transition={SPRING_SNAPPY}
            onClick={() => {
              sharedAudioEngine.playClickSfx(false);
              onShuffle();
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/14 bg-white/[0.07] px-3.5 py-1.5 text-xs font-bold text-white/85 backdrop-blur-md transition hover:border-white/28 hover:bg-white/[0.13] hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[var(--bv-primary)]" />
            <span>셔플</span>
          </motion.button>
        )}
        {onViewAll && (
          <motion.button
            type="button"
            whileHover={{ scale: 1.04, x: 1 }}
            whileTap={{ scale: 0.95 }}
            transition={SPRING_SNAPPY}
            onClick={() => {
              sharedAudioEngine.playUiNavSfx();
              onViewAll();
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/14 bg-white/[0.07] px-3.5 py-1.5 text-xs font-bold text-white/85 backdrop-blur-md transition hover:border-white/28 hover:bg-white/[0.13] hover:text-white"
          >
            <ArrowRight className="h-3.5 w-3.5 text-[var(--bv-secondary)]" />
            <span>{viewAllLabel}</span>
          </motion.button>
        )}
      </div>
    </div>
  );
}

const SOURCE_SCOPES: { id: SourceScope; label: string }[] = [
  { id: 'all', label: '전체 곡' },
  { id: 'official', label: '공식 오리지널' },
  { id: 'community', label: '플레이어 제작' },
  { id: 'ai', label: 'AI 채보' },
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
  const [trendingShuffleSeed, setTrendingShuffleSeed] = useState(0);
  const [recommendShuffleSeed, setRecommendShuffleSeed] = useState(0);

  const [homeQuery, setHomeQuery] = useState('');
  const [homeScope, setHomeScope] = useState<SourceScope>('all');
  const [recentQueries, setRecentQueries] = useState<string[]>(() => loadRecentSearchQueries());
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Press '/' anywhere on Home (outside inputs) to focus the Discovery Search Dock
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/') return;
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

  const featuredSlides = useMemo(() => {
    const candidates = [
      ...charts.filter((c) => c.featured),
      ...[...charts].sort(
        (a, b) => b.playCount + b.likeCount * 2 - (a.playCount + a.likeCount * 2)
      ),
    ];
    const seenSongs = new Set<string>();
    const uniqueBySong: Chart[] = [];
    for (const c of candidates) {
      const songKey =
        c.songId || c.title.replace(/\s*\(\d+[kKbB]\)\s*$/i, '').trim().toLowerCase();
      if (seenSongs.has(songKey)) continue;
      seenSongs.add(songKey);
      uniqueBySong.push(c);
      if (uniqueBySong.length >= 5) break;
    }
    return uniqueBySong;
  }, [charts]);

  const featured = featuredSlides[featuredIndex % Math.max(1, featuredSlides.length)] ?? charts[0];

  useEffect(() => {
    if (featured) {
      onActiveChartChange?.(featured);
    }
  }, [featured, onActiveChartChange]);

  const officialCount = useMemo(
    () => charts.filter((c) => c.isBuiltin || c.source === 'builtin').length,
    [charts]
  );
  const communityCount = Math.max(0, charts.length - officialCount);

  // Real 8-factor personalized recommendations from recent plays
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

  // Instant search preview while typing on Home
  const instantMatches = useMemo(() => {
    const q = homeQuery.trim();
    if (!q) return [];
    return charts
      .filter((c) => matchesSourceScope(c, homeScope))
      .map((c) => ({ chart: c, rel: scoreSearchRelevance(c, q) }))
      .filter((item) => item.rel > 0)
      .sort((a, b) => b.rel - a.rel || b.chart.playCount - a.chart.playCount)
      .slice(0, 4);
  }, [charts, homeQuery, homeScope]);

  const popularTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of charts) {
      for (const t of c.tags) {
        const clean = t.trim().toLowerCase();
        if (!clean) continue;
        counts.set(clean, (counts.get(clean) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([tag]) => tag);
  }, [charts]);

  const recentSeedChips = useMemo(() => {
    const seenSongs = new Set<string>();
    const list: { chartId: string; title: string }[] = [];
    for (const rec of recentRecords) {
      const matched = charts.find((c) => c.id === rec.chartId);
      if (!matched) continue;
      const dedupKey = `${matched.songId}::${matched.title.trim().toLowerCase()}`;
      if (seenSongs.has(dedupKey)) continue;
      seenSongs.add(dedupKey);
      list.push({ chartId: matched.id, title: matched.title });
      if (list.length >= 3) break;
    }
    return list;
  }, [charts, recentRecords]);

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

  const trendingCharts = useMemo(() => {
    const sorted = [...charts].sort(
      (a, b) => b.playCount + b.likeCount * 3 - (a.playCount + a.likeCount * 3)
    );
    const pool = sorted.slice(0, Math.max(6, Math.min(18, sorted.length)));
    return seededShuffle(pool, trendingShuffleSeed).slice(0, 6);
  }, [charts, trendingShuffleSeed]);

  const recommendedSlice = useMemo(() => {
    const pool = recBundle.items.slice(0, Math.max(6, Math.min(18, recBundle.items.length)));
    return seededShuffle(pool, recommendShuffleSeed).slice(0, 6);
  }, [recBundle.items, recommendShuffleSeed]);

  const newestAndAiCharts = useMemo(() => {
    const sorted = [...charts].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    return sorted.slice(0, 4);
  }, [charts]);

  const recentUnique = recentRecords.slice(0, 4);

  return (
    <div className="mx-auto max-w-[1260px] space-y-9">
      {/* ======================================================================== */}
      {/* TOP STAGE: Interactive Featured Showcase + DJMAX Player Plate & Modes    */}
      {/* ======================================================================== */}
      <div className="grid gap-5 lg:grid-cols-12">
        {featured && (
          <section className="bv-glass relative flex min-h-[296px] flex-col justify-between overflow-hidden rounded-3xl p-6 sm:p-8 lg:col-span-8">
            <AnimatePresence mode="wait">
              <motion.div
                key={featured.id}
                initial={{ opacity: 0, scale: 1.04 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={SPRING_FLUID}
                className="absolute inset-0"
              >
                <ChartArtwork
                  chart={featured}
                  className="h-full w-full"
                  imgClassName="opacity-80"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#060912] via-[#060912]/62 to-black/20" />
                <div className="absolute inset-0 bg-gradient-to-r from-[#060912]/92 via-[#060912]/40 to-transparent" />
              </motion.div>
            </AnimatePresence>

            {/* Top Carousel Controls */}
            <div className="relative z-10 flex items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--bv-primary)]/45 bg-[var(--bv-primary)]/18 px-3 py-1 font-display text-[10px] font-black tracking-widest text-[var(--bv-primary)] backdrop-blur-md">
                  <Sparkles className="h-3 w-3" /> FEATURED STAGE
                </span>
                <DifficultyBadge difficulty={featured.difficulty} rating={featured.levelRating} />
                <span className="rounded-full border border-white/15 bg-black/55 px-2.5 py-0.5 font-display text-[11px] font-bold text-white/90 backdrop-blur-md">
                  {featured.keyCount}K · {featured.bpm} BPM
                </span>
              </div>

              {featuredSlides.length > 1 && (
                <div className="flex items-center gap-1.5">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.88 }}
                    onClick={() => {
                      sharedAudioEngine.playClickSfx(false);
                      setFeaturedIndex(
                        (i) => (i - 1 + featuredSlides.length) % featuredSlides.length
                      );
                    }}
                    aria-label="이전 추천 트랙"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/80 backdrop-blur-md transition hover:border-white/35 hover:text-white"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.88 }}
                    onClick={() => {
                      sharedAudioEngine.playClickSfx(false);
                      setFeaturedIndex((i) => (i + 1) % featuredSlides.length);
                    }}
                    aria-label="다음 추천 트랙"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/80 backdrop-blur-md transition hover:border-white/35 hover:text-white"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </motion.button>
                </div>
              )}
            </div>

            {/* Bottom Song Title + Triggers */}
            <div className="relative z-10 mt-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div className="max-w-xl">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={featured.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={SPRING_CHEWY}
                  >
                    <h1 className="text-3xl font-black tracking-tight text-white drop-shadow sm:text-4xl">
                      {featured.title}
                    </h1>
                    <p className="mt-1.5 text-sm text-white/75">
                      {featured.song?.artist || 'BEATVERSE'} · 채보{' '}
                      <strong className="text-white">{featured.creatorName}</strong> ·{' '}
                      {featured.noteCount} 노트 ·{' '}
                      {formatTime(Math.max(1, featured.endTimeSec - featured.startTimeSec))}
                    </p>
                  </motion.div>
                </AnimatePresence>

                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <Button
                    size="lg"
                    variant="play"
                    icon={<Play className="h-4 w-4 fill-current" />}
                    onClick={() => onQuickPlay(featured)}
                    className="px-7"
                  >
                    PLAY NOW
                  </Button>
                  <Button
                    size="lg"
                    variant="secondary"
                    icon={
                      previewChart?.id === featured.id && isPreviewPlaying ? (
                        <Pause className="h-4 w-4 fill-current text-[var(--bv-primary)]" />
                      ) : (
                        <Volume2 className="h-4 w-4 text-[var(--bv-primary)]" />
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
                    className="rounded-full border border-white/10 text-white/85"
                  >
                    상세 · 랭킹
                  </Button>
                </div>
              </div>

              {/* Slide Indicator Pills */}
              {featuredSlides.length > 1 && (
                <div className="flex items-center gap-1.5 self-start sm:self-end">
                  {featuredSlides.map((slide, idx) => {
                    const active = idx === featuredIndex % featuredSlides.length;
                    return (
                      <button
                        key={slide.id}
                        type="button"
                        aria-label={`${slide.title} 슬라이드 보기`}
                        onClick={() => setFeaturedIndex(idx)}
                        className={cn(
                          'h-1.5 rounded-full transition-all duration-300',
                          active ? 'w-7 bg-[var(--bv-primary)]' : 'w-2 bg-white/30 hover:bg-white/60'
                        )}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {/* Right: DJMAX Battle Plate + 2x2 Quick Mode Dock */}
        <div className="flex flex-col justify-between gap-3.5 lg:col-span-4">
          <motion.div
            whileHover={{ y: -2 }}
            transition={SPRING_CHEWY}
            onClick={() => {
              sharedAudioEngine.playUiNavSfx();
              onNavigate('profile');
            }}
            className="relative cursor-pointer overflow-hidden rounded-3xl border p-5"
            style={{
              background: myPlate.gradient,
              borderColor: myPlate.borderColor,
              boxShadow: `0 16px 40px rgba(3, 6, 15, 0.55), 0 0 24px ${myTier.tier.glow}`,
            }}
          >
            <div className="flex items-center gap-3.5">
              {profile.avatarUrl ? (
                <img
                  src={profile.avatarUrl}
                  alt={profile.username}
                  className="h-13 w-13 shrink-0 rounded-2xl border border-white/25 object-cover shadow-lg"
                />
              ) : (
                <div
                  className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl text-lg font-black text-white shadow-lg"
                  style={{ background: myTier.tier.bgGradient }}
                >
                  {profile.username.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold" style={{ color: myPlate.accentColor }}>
                  {myTitle}
                </div>
                <div className="truncate text-lg font-extrabold text-white">{profile.username}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs bv-tabular">
                  <span className="font-display font-bold text-[var(--bv-primary)]">
                    Lv.{profile.level}
                  </span>
                  <span
                    className="rounded-md px-1.5 py-0.5 font-display text-[10px] font-black"
                    style={{
                      backgroundColor: `${myTier.tier.color}24`,
                      color: myTier.tier.color,
                    }}
                  >
                    {myTier.divisionLabel} · {ladderLp} LP
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-1.5">
              <div className="flex justify-between text-[11px] bv-tabular">
                <span className="text-white/65">NEXT LEVEL</span>
                <span className="font-display font-semibold text-white">
                  {formatNumber(profile.currentXp)} / {formatNumber(profile.xpToNextLevel)} XP
                </span>
              </div>
              <ProgressBar
                value={profile.currentXp}
                max={profile.xpToNextLevel}
                heightClass="h-2"
              />
            </div>

            <div className="mt-3.5 grid grid-cols-3 gap-2 rounded-2xl bg-black/35 px-3 py-2 text-center text-[11px] bv-tabular">
              <div>
                <div className="text-white/50">플레이</div>
                <div className="font-display text-sm font-bold text-white">{profile.totalPlays}</div>
              </div>
              <div>
                <div className="text-white/50">보유 스킨</div>
                <div className="font-display text-sm font-bold text-[var(--bv-secondary)]">
                  {unlockedSkins.length}
                </div>
              </div>
              <div>
                <div className="text-white/50">정확도</div>
                <div className="font-display text-sm font-bold text-[var(--bv-primary)]">
                  {profile.averageAccuracy.toFixed(1)}%
                </div>
              </div>
            </div>
          </motion.div>

          {/* Compact 2x2 Tactile Launcher Tiles */}
          <div className="grid grid-cols-2 gap-2.5">
            {[
              {
                route: 'pvp' as AppRoute,
                title: '1:1 실시간 아레나',
                sub: '래더 · 대기실 · AI 대전',
                icon: Swords,
                color: '#38BDF8',
              },
              {
                route: 'mission' as AppRoute,
                title: '라이선스 & 미션',
                sub: '일일 퀘스트 · 승급전',
                icon: Target,
                color: '#FBBF24',
              },
              {
                route: 'studio' as AppRoute,
                title: 'AI 채보 스튜디오',
                sub: 'YouTube · JSON 에디터',
                icon: Sparkles,
                color: '#34D399',
              },
              {
                route: 'collection' as AppRoute,
                title: '실력 레이더 & OST',
                sub: '5축 분석 · 주크박스',
                icon: Headphones,
                color: '#C084FC',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <motion.button
                  key={item.route}
                  type="button"
                  whileHover={{ y: -3, scale: 1.02 }}
                  whileTap={{ scale: 0.96 }}
                  transition={SPRING_CHEWY}
                  onClick={() => {
                    sharedAudioEngine.playUiNavSfx();
                    onNavigate(item.route);
                  }}
                  className="bv-panel bv-spotlight group flex items-center gap-2.5 rounded-2xl p-3 text-left"
                >
                  <div
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-transform group-hover:scale-110"
                    style={{ backgroundColor: `${item.color}1F`, color: item.color }}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-extrabold text-white">{item.title}</div>
                    <div className="truncate text-[10px] text-white/55">{item.sub}</div>
                  </div>
                </motion.button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ======================================================================== */}
      {/* RECENT PLAYS (이어서 플레이)                                             */}
      {/* ======================================================================== */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-white">
            <Clock className="h-4 w-4 text-[var(--bv-primary)]" />
            최근 플레이
          </h2>
          <button
            type="button"
            onClick={() => jumpToSearchTab({ tab: 'all', sourceScope: 'all' })}
            className="inline-flex items-center gap-1 text-xs font-bold text-white/65 transition hover:text-white"
          >
            <span>전체 곡 선택</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {recentUnique.length === 0 ? (
          <Card className="flex flex-col items-center justify-between gap-4 p-5 sm:flex-row">
            <div>
              <p className="text-sm font-bold text-white">아직 최근 플레이 기록이 없습니다.</p>
              <p className="mt-0.5 text-xs text-white/60">
                첫 트랙을 완주하면 이곳에 랭크와 정확도가 기록되고 취향 기반 유사곡 추천이 활성화됩니다.
              </p>
            </div>
            {featured && (
              <Button
                variant="play"
                icon={<Play className="h-4 w-4 fill-current" />}
                onClick={() => onQuickPlay(featured)}
              >
                첫 트랙 시작
              </Button>
            )}
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {recentUnique.map((rec) => {
              const matchedChart = charts.find((c) => c.id === rec.chartId);
              return (
                <Card
                  key={rec.id}
                  hoverable={Boolean(matchedChart)}
                  onClick={() => matchedChart && onSelectChart(matchedChart)}
                  className="group flex items-center gap-3 p-3"
                >
                  {matchedChart ? (
                    <div className="relative h-14 w-16 shrink-0 overflow-hidden rounded-xl">
                      <ChartArtwork chart={matchedChart} className="h-full w-full" />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onQuickPlay(matchedChart);
                        }}
                        aria-label={`${matchedChart.title} 다시 플레이`}
                        className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition group-hover:opacity-100"
                      >
                        <Play className="h-4 w-4 fill-white text-white" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex h-14 w-16 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] font-display text-base font-black text-[var(--bv-primary)]">
                      {rec.grade}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <DifficultyBadge difficulty={rec.difficulty} />
                      <span className="font-display text-sm font-black text-[var(--bv-gold)]">
                        {rec.grade}
                      </span>
                    </div>
                    <div className="mt-1 truncate text-xs font-extrabold text-white">
                      {matchedChart?.title ?? rec.chartTitle}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[11px] text-white/60 bv-tabular">
                      <span className="font-display font-semibold text-white/90">
                        {formatNumber(rec.score)}
                      </span>
                      <span>
                        {rec.accuracy.toFixed(1)}% · {formatRelativeDate(rec.playedAt)}
                      </span>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* ======================================================================== */}
      {/* DISCOVERY SEARCH & TASTE RECOMMENDATION DOCK (Directly below Recent)     */}
      {/* ======================================================================== */}
      <section className="bv-glass relative overflow-hidden rounded-3xl p-5 sm:p-6">
        <div className="pointer-events-none absolute -right-24 -top-24 h-56 w-56 rounded-full bg-[var(--bv-primary)]/12 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-24 h-56 w-56 rounded-full bg-[var(--bv-secondary)]/12 blur-3xl" />

        <div className="relative z-10 space-y-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="flex items-center gap-2 text-base font-extrabold text-white sm:text-lg">
                  <Search className="h-4 w-4 text-[var(--bv-primary)]" />
                  곡 검색 & 취향 알고리즘 탐색
                </h2>
                <span className="rounded-full border border-[var(--bv-primary)]/35 bg-[var(--bv-primary)]/12 px-2.5 py-0.5 text-[11px] font-bold text-[var(--bv-primary)] bv-tabular">
                  오리지널 {officialCount} · 플레이어 제작 {communityCount}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-white/60">
                초성·오타 허용 실시간 검색을 지원하며, <strong className="text-white/90">검색</strong> 버튼을 누르면 최근 플레이한 곡과 유사한 추천 목록으로 이동합니다.
              </p>
            </div>

            {/* Chewy Spring Scope Capsule */}
            <div className="inline-flex flex-wrap items-center gap-1 self-start rounded-full border border-white/12 bg-black/35 p-1 backdrop-blur-md">
              {SOURCE_SCOPES.map((sc) => {
                const active = homeScope === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => {
                      sharedAudioEngine.playClickSfx(false);
                      setHomeScope(sc.id);
                    }}
                    className={cn(
                      'relative rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors',
                      active ? 'text-[#050912]' : 'text-white/65 hover:text-white'
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="home-search-scope-pill"
                        transition={SPRING_CHEWY}
                        className="bv-gradient-bg absolute inset-0 rounded-full shadow"
                      />
                    )}
                    <span className="relative z-10">{sc.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <form onSubmit={handleHomeSearchSubmit} className="flex flex-col gap-2.5 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--bv-primary)]" />
              <input
                ref={searchInputRef}
                type="text"
                value={homeQuery}
                onChange={(e) => setHomeQuery(e.target.value)}
                placeholder="곡 제목, 아티스트, 플레이어 제작자, 태그, BPM, 한글 초성(예: ㅂㅂㅂ) 검색..."
                className="h-12 w-full rounded-2xl border border-white/15 bg-black/45 pl-11 pr-20 text-sm text-white placeholder:text-white/40 outline-none transition focus:border-[var(--bv-primary)] focus:bg-black/65 focus:shadow-[0_0_0_3px_rgba(56,189,248,0.16)]"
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
                    className="flex h-6 w-6 items-center justify-center rounded-full bg-white/12 text-white/75 transition hover:bg-white/25 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <span className="bv-keycap hidden sm:inline-flex">/</span>
                )}
              </div>
            </div>

            <div className="flex gap-2">
              <Button
                type="submit"
                size="lg"
                icon={<Search className="h-4 w-4" />}
                className="h-12 flex-1 shrink-0 rounded-2xl px-6 sm:flex-none"
              >
                {homeQuery.trim() ? '검색' : '검색 · 맞춤 추천'}
              </Button>
              {homeQuery.trim() && (
                <Button
                  type="button"
                  size="lg"
                  variant="secondary"
                  icon={<Wand2 className="h-4 w-4 text-[var(--bv-primary)]" />}
                  onClick={() =>
                    jumpToSearchTab({
                      tab: 'recommend',
                      sourceScope: homeScope,
                    })
                  }
                  className="h-12 shrink-0 rounded-2xl"
                >
                  <span className="hidden md:inline">유사곡 추천</span>
                </Button>
              )}
            </div>
          </form>

          {/* Instant Spring Preview Tray */}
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
                <div className="space-y-2.5 rounded-2xl border border-white/12 bg-[#0B111E]/90 p-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-white/85">
                      실시간 검색 미리보기 ({instantMatches.length}개 표시)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        jumpToSearchTab({
                          tab: 'all',
                          query: homeQuery.trim(),
                          sourceScope: homeScope,
                        })
                      }
                      className="inline-flex items-center gap-1 font-bold text-[var(--bv-primary)] hover:underline"
                    >
                      곡 선택 탭에서 전체 결과 보기
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {instantMatches.length === 0 ? (
                    <div className="flex flex-col items-center justify-between gap-2 py-2.5 text-xs text-white/60 sm:flex-row">
                      <span>
                        “{homeQuery.trim()}”에 바로 일치하는 트랙이 없습니다. 곡 선택 탭에서 오타 보정 검색 또는 맞춤 추천곡을 확인해 보세요.
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          jumpToSearchTab({
                            tab: 'recommend',
                            query: '',
                            sourceScope: 'all',
                          })
                        }
                      >
                        맞춤 추천곡 보기
                      </Button>
                    </div>
                  ) : (
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {instantMatches.map(({ chart }) => (
                        <motion.div
                          key={chart.id}
                          whileHover={{ scale: 1.01 }}
                          whileTap={{ scale: 0.985 }}
                          transition={SPRING_SNAPPY}
                          onClick={() =>
                            jumpToSearchTab({
                              tab: 'all',
                              query: homeQuery.trim(),
                              sourceScope: homeScope,
                              seedChartId: chart.id,
                            })
                          }
                          className="group flex cursor-pointer items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-2.5 transition hover:border-[var(--bv-primary)]/45 hover:bg-white/[0.08]"
                        >
                          <ChartArtwork
                            chart={chart}
                            className="h-14 w-24 shrink-0 rounded-lg"
                            imgClassName="transition group-hover:scale-105"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-bold text-white">
                                {chart.title}
                              </span>
                              <SourceBadge source={chart.source} />
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-white/65">
                              {chart.song?.artist || 'Unknown'} · by {chart.creatorName}
                            </div>
                            <div className="mt-1 flex items-center gap-1.5 text-[10px] text-white/55">
                              <DifficultyBadge
                                difficulty={chart.difficulty}
                                rating={chart.levelRating}
                              />
                              <span className="font-display font-bold text-[var(--bv-primary)]">
                                {chart.keyCount}K
                              </span>
                              <span>{chart.bpm} BPM</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onQuickPlay(chart);
                            }}
                            title="바로 플레이"
                            className="bv-play-trigger flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white"
                          >
                            <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                          </button>
                        </motion.div>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Similarity Seed Pills & Tags */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
            {recentSeedChips.length > 0 ? (
              <>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#E2E8F0]">
                  <Wand2 className="h-3.5 w-3.5 text-[var(--bv-secondary)]" />
                  최근 플레이 유사 추천:
                </span>
                {recentSeedChips.map((seed) => (
                  <motion.button
                    key={seed.chartId}
                    type="button"
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.95 }}
                    transition={SPRING_SNAPPY}
                    onClick={() =>
                      jumpToSearchTab({
                        tab: 'recommend',
                        seedChartId: seed.chartId,
                        sourceScope: homeScope,
                      })
                    }
                    className="inline-flex max-w-[230px] items-center gap-1 truncate rounded-full border border-[var(--bv-secondary)]/35 bg-[var(--bv-secondary)]/14 px-3 py-1 text-[11px] font-semibold text-white transition hover:border-[var(--bv-primary)]/55 hover:bg-[var(--bv-secondary)]/24"
                  >
                    <span className="truncate">「{seed.title}」 비슷한 곡</span>
                    <ArrowRight className="h-3 w-3 shrink-0 text-[var(--bv-primary)]" />
                  </motion.button>
                ))}
              </>
            ) : (
              <motion.button
                type="button"
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.95 }}
                onClick={() =>
                  jumpToSearchTab({
                    tab: 'recommend',
                    sourceScope: homeScope,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--bv-primary)]/40 bg-[var(--bv-primary)]/14 px-3 py-1 text-[11px] font-bold text-[var(--bv-primary)] transition hover:bg-[var(--bv-primary)]/24"
              >
                <Wand2 className="h-3.5 w-3.5" />
                Lv.{profile.level} 맞춤 추천 곡 탐색하기
                <ArrowRight className="h-3 w-3" />
              </motion.button>
            )}

            <button
              type="button"
              onClick={() =>
                jumpToSearchTab({
                  tab: 'all',
                  sourceScope: 'community',
                })
              }
              className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[11px] font-semibold text-white/80 transition hover:bg-white/[0.13] hover:text-white"
            >
              <Users className="h-3 w-3 text-[#34D399]" />
              플레이어 제작 맵
            </button>

            {popularTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() =>
                  jumpToSearchTab({
                    tab: 'all',
                    query: `#${tag}`,
                    sourceScope: homeScope,
                  })
                }
                className="rounded-full bg-white/[0.05] px-2.5 py-1 text-[11px] text-white/65 transition hover:bg-white/[0.12] hover:text-white"
              >
                #{tag}
              </button>
            ))}
          </div>

          {recentQueries.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.07] pt-2.5 text-[11px]">
              <span className="inline-flex items-center gap-1 text-white/45">
                <History className="h-3 w-3" /> 최근 검색:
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
                  className="rounded-lg border border-white/10 bg-black/35 px-2 py-0.5 text-white/75 transition hover:border-white/30 hover:text-white"
                >
                  {rq}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setRecentQueries(clearRecentSearchQueries())}
                className="ml-1 text-[10px] text-white/40 hover:text-white/75"
              >
                전체 삭제
              </button>
            </div>
          )}
        </div>
      </section>

      {/* ======================================================================== */}
      {/* 인기 급상승 — Rhythm Plus V2 Wide 16:7 Frosted Glass Grid + [↻ 셔플]      */}
      {/* ======================================================================== */}
      <section className="space-y-4">
        <SectionHeader
          title="인기 급상승"
          subtitle="플레이어들의 반응이 가장 뜨거운 트랙과 채보"
          onShuffle={() => setTrendingShuffleSeed((s) => s + 1)}
          onViewAll={() => jumpToSearchTab({ tab: 'popular', sourceScope: 'all' })}
        />

        <div className="grid gap-4 md:grid-cols-2">
          {trendingCharts.map((c) => (
            <WideSongBannerCard
              key={c.id}
              chart={c}
              isPreviewing={previewChart?.id === c.id && isPreviewPlaying}
              onHoverChart={onActiveChartChange}
              onTogglePreview={togglePreviewChart}
              onSelect={onSelectChart}
              onQuickPlay={onQuickPlay}
            />
          ))}
        </div>
      </section>

      {/* ======================================================================== */}
      {/* 추천 (FOR YOU) — Wide 16:7 Frosted Glass Grid + [↻ 셔플]                 */}
      {/* ======================================================================== */}
      <section className="space-y-4">
        <SectionHeader
          title="추천"
          subtitle={
            recBundle.profile.hasRecentHistory
              ? `최근 플레이 ${recBundle.profile.analyzedPlayCount}회 분석 · 선호 ${recBundle.profile.targetBpm} BPM · ${recBundle.profile.skillDirectiveLabel}`
              : '입문부터 숙련자까지 지금 바로 몰입하기 좋은 맞춤 채보'
          }
          onShuffle={() => setRecommendShuffleSeed((s) => s + 1)}
          onViewAll={() => jumpToSearchTab({ tab: 'recommend', sourceScope: 'all' })}
        />

        <div className="grid gap-4 md:grid-cols-2">
          {recommendedSlice.map((item) => (
            <WideSongBannerCard
              key={item.chart.id}
              chart={item.chart}
              matchBadge={`${item.matchPercent}% 일치`}
              reasonText={item.primaryReason}
              isPreviewing={previewChart?.id === item.chart.id && isPreviewPlaying}
              onHoverChart={onActiveChartChange}
              onTogglePreview={togglePreviewChart}
              onSelect={onSelectChart}
              onQuickPlay={onQuickPlay}
            />
          ))}
        </div>
      </section>

      {/* ======================================================================== */}
      {/* 신규 & AI 크리에이터 쇼케이스                                             */}
      {/* ======================================================================== */}
      <section className="space-y-4">
        <SectionHeader
          title="신규 & AI 쇼케이스"
          subtitle="새롭게 등록된 커뮤니티 채보 및 Gemini AI 자동 생성 트랙"
          onViewAll={() => onNavigate('studio')}
          viewAllLabel="스튜디오 열기"
        />

        <div className="grid gap-4 md:grid-cols-2">
          {newestAndAiCharts.map((c) => (
            <WideSongBannerCard
              key={c.id}
              chart={c}
              reasonText={
                c.source === 'ai' || c.source === 'dsp' ? 'AI 자동 생성 채보' : '최신 등록 채보'
              }
              isPreviewing={previewChart?.id === c.id && isPreviewPlaying}
              onHoverChart={onActiveChartChange}
              onTogglePreview={togglePreviewChart}
              onSelect={onSelectChart}
              onQuickPlay={onQuickPlay}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
