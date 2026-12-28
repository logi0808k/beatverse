import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  Clock,
  Disc3,
  Headphones,
  Heart,
  History,
  Layers,
  Play,
  Search,
  Sparkles,
  Swords,
  Target,
  TrendingUp,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { sharedAudioEngine } from '../lib/audioSynth';
import {
  clearRecentSearchQueries,
  loadFollowedCreators,
  loadRecentSearchQueries,
  pushRecentSearchQuery,
} from '../lib/localStore';
import { DJ_TITLES, getPlateById, getTierByLp } from '../lib/pvpLadder';
import {
  buildPersonalizedRecommendations,
  matchesSourceScope,
  scoreSearchRelevance,
  type PlaySearchIntent,
  type SourceScope,
} from '../lib/recommendations';
import { formatNumber, formatRelativeDate, formatTime } from '../lib/utils';
import type { AppRoute, Chart, PlayResult } from '../types/game';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ChartArtwork } from '../components/ui/ChartArtwork';
import { DifficultyBadge, SourceBadge } from '../components/ui/Badge';
import { ProgressBar } from '../components/ui/ProgressBar';

function ChartCard({
  chart,
  matchBadge,
  reasonText,
  onSelect,
  onQuickPlay,
}: {
  chart: Chart;
  matchBadge?: string;
  reasonText?: string;
  onSelect: (c: Chart) => void;
  onQuickPlay: (c: Chart) => void;
}) {
  return (
    <Card
      hoverable
      onClick={() => onSelect(chart)}
      className="group flex flex-col overflow-hidden p-0"
    >
      <div className="relative aspect-[16/9] w-full overflow-hidden bg-black/40">
        <ChartArtwork
          chart={chart}
          className="h-full w-full"
          imgClassName="transition duration-300 group-hover:scale-105"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B12] via-[#0B0B12]/25 to-transparent" />
        <div className="absolute left-2.5 top-2.5 flex flex-wrap items-center gap-1.5">
          <DifficultyBadge difficulty={chart.difficulty} rating={chart.levelRating} />
          <span className="rounded-lg bg-black/65 px-2 py-0.5 font-display text-[10px] font-bold text-[#00D9FF] backdrop-blur-sm">
            {chart.keyCount}K
          </span>
        </div>
        {matchBadge && (
          <div className="absolute right-2.5 top-2.5 rounded-full border border-[#2DE0A0]/45 bg-black/70 px-2 py-0.5 font-display text-[10px] font-black text-[#2DE0A0] backdrop-blur-md">
            {matchBadge}
          </div>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onQuickPlay(chart);
          }}
          aria-label={`${chart.title} 바로 플레이`}
          className="absolute bottom-2.5 right-2.5 flex h-9 w-9 items-center justify-center rounded-full bv-gradient-bg text-white opacity-95 shadow-lg transition group-hover:scale-110"
        >
          <Play className="ml-0.5 h-4 w-4 fill-current" />
        </button>
      </div>

      <div className="flex flex-1 flex-col p-3.5">
        <div className="flex items-start justify-between gap-2">
          <h3 className="line-clamp-1 text-sm font-bold text-[var(--bv-text)]">{chart.title}</h3>
          <SourceBadge source={chart.source} />
        </div>
        <p className="mt-0.5 line-clamp-1 text-xs text-[var(--bv-text-muted)]">
          {chart.song?.artist || 'Unknown'} · by {chart.creatorName}
        </p>

        {reasonText && (
          <p className="mt-1.5 line-clamp-1 rounded-lg bg-[#9B6CFF]/12 px-2 py-1 text-[10px] font-medium text-[#D5BFFF]">
            ✦ {reasonText}
          </p>
        )}

        <div className="mt-auto flex items-center justify-between pt-3 text-[11px] text-[var(--bv-text-subtle)]">
          <span>
            {chart.bpm} BPM · {chart.noteCount} 노트
          </span>
          <span className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1">
              <Heart className="h-3 w-3" /> {chart.likeCount}
            </span>
            <span>{chart.playCount}회</span>
          </span>
        </div>
      </div>
    </Card>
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
  onSelectChart: (c: Chart) => void;
  onQuickPlay: (c: Chart) => void;
  onNavigate: (r: AppRoute) => void;
  onSearchNavigate?: (intent: Omit<PlaySearchIntent, 'id'>) => void;
}) {
  const { profile, unlockedSkins } = useAuth();
  const { settings } = useSettings();

  const [homeQuery, setHomeQuery] = useState('');
  const [homeScope, setHomeScope] = useState<SourceScope>('all');
  const [recentQueries, setRecentQueries] = useState<string[]>(() => loadRecentSearchQueries());
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Press '/' anywhere on Home (outside inputs) to quickly focus the Discovery Search Bar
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

  const featured =
    charts.find((c) => c.featured) ??
    charts.find((c) => c.keyCount === 4 && c.difficulty === 'normal') ??
    charts[0];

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
      .slice(0, 6)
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
      // Pressing Search with empty input takes the user straight to the Recent-Play Algorithmic Recommendation tab!
      jumpToSearchTab({
        tab: 'recommend',
        sourceScope: homeScope,
      });
    }
  };

  const popularCharts = [...charts]
    .sort((a, b) => b.playCount - a.playCount || b.likeCount - a.likeCount)
    .slice(0, 4);
  const newestCharts = [...charts]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 4);
  const likedCharts = [...charts].sort((a, b) => b.likeCount - a.likeCount).slice(0, 4);
  const aiCharts = charts.filter((c) => c.source === 'ai' || c.source === 'dsp').slice(0, 4);
  const recommendedTop = recBundle.items.slice(0, 4);

  const recentUnique = recentRecords.slice(0, 4);

  return (
    <div className="space-y-8">
      {/* Top Hero Grid: Featured Banner + My Info Panel */}
      <div className="grid gap-5 lg:grid-cols-3">
        {featured && (
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="bv-panel relative flex min-h-[270px] flex-col justify-end overflow-hidden p-6 sm:p-8 lg:col-span-2"
          >
            <ChartArtwork
              chart={featured}
              className="absolute inset-0 h-full w-full"
              imgClassName="opacity-75"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B12] via-[#0B0B12]/65 to-[#0B0B12]/15" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0B0B12]/90 via-transparent to-transparent" />

            <div className="relative z-10 max-w-xl space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-[#9B6CFF]/50 bg-[#9B6CFF]/20 px-3 py-1 text-[11px] font-bold text-[#D2BAFF] backdrop-blur-sm">
                  <Sparkles className="h-3 w-3" /> FEATURED TRACK
                </span>
                <DifficultyBadge difficulty={featured.difficulty} rating={featured.levelRating} />
                <span className="rounded-lg bg-black/55 px-2 py-0.5 font-display text-[11px] font-bold text-[#00D9FF]">
                  {featured.keyCount}K · {featured.bpm} BPM
                </span>
              </div>

              <div>
                <h1 className="text-3xl font-black tracking-tight text-white sm:text-4xl">
                  {featured.title}
                </h1>
                <p className="mt-1 text-sm text-white/75">
                  {featured.song?.artist || 'BEATVERSE'} · 제작자{' '}
                  <strong className="text-white">{featured.creatorName}</strong> ·{' '}
                  {formatTime(featured.endTimeSec - featured.startTimeSec)}
                </p>
              </div>

              <div className="flex flex-wrap gap-2.5 pt-2">
                <Button
                  size="lg"
                  icon={<Play className="h-5 w-5 fill-current" />}
                  onClick={() => onQuickPlay(featured)}
                >
                  바로 플레이
                </Button>
                <Button
                  size="lg"
                  variant="secondary"
                  icon={<Sparkles className="h-4 w-4" />}
                  onClick={() => onNavigate('studio')}
                >
                  AI 채보 만들기
                </Button>
              </div>
            </div>
          </motion.section>
        )}

        {/* My Info DJ Battle Plate Card */}
        <div
          className="relative flex flex-col justify-between overflow-hidden rounded-3xl border-2 p-6"
          style={{
            background: myPlate.gradient,
            borderColor: myPlate.borderColor,
            boxShadow: `0 0 28px ${myTier.tier.glow}`,
          }}
        >
          <div className="flex items-center gap-4">
            {profile.avatarUrl ? (
              <img
                src={profile.avatarUrl}
                alt={profile.username}
                className="h-14 w-14 shrink-0 rounded-2xl border border-white/25 object-cover shadow-lg"
              />
            ) : (
              <div
                className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-xl font-black text-white shadow-lg"
                style={{ background: myTier.tier.bgGradient }}
              >
                {profile.username.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-bold" style={{ color: myPlate.accentColor }}>
                {myTitle}
              </div>
              <div className="truncate text-lg font-extrabold text-white">
                {profile.username}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-display font-bold text-[#00D9FF]">Lv.{profile.level}</span>
                <span
                  className="rounded px-1.5 py-0.5 font-display text-[10px] font-black"
                  style={{
                    backgroundColor: `${myTier.tier.color}24`,
                    color: myTier.tier.color,
                  }}
                >
                  {myTier.divisionLabel}
                </span>
              </div>
            </div>
          </div>

          <div className="my-5 space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-white/70">경험치 진행도</span>
              <span className="font-display font-semibold text-white">
                {formatNumber(profile.currentXp)} / {formatNumber(profile.xpToNextLevel)} XP
              </span>
            </div>
            <ProgressBar
              value={profile.currentXp}
              max={profile.xpToNextLevel}
              heightClass="h-2.5"
            />
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-2xl bg-black/35 p-3 text-center text-xs">
            <div>
              <div className="text-white/55">플레이</div>
              <div className="mt-0.5 font-display text-base font-bold text-white">
                {profile.totalPlays}
              </div>
            </div>
            <div>
              <div className="text-white/55">보유 스킨</div>
              <div className="mt-0.5 font-display text-base font-bold text-[#C1A3FF]">
                {unlockedSkins.length}
              </div>
            </div>
            <div>
              <div className="text-white/55">평균 정확도</div>
              <div className="mt-0.5 font-display text-base font-bold text-[#00D9FF]">
                {profile.averageAccuracy.toFixed(1)}%
              </div>
            </div>
          </div>

          <Button
            variant="ghost"
            size="sm"
            className="mt-4 w-full justify-between text-white/85 hover:text-white"
            onClick={() => onNavigate('collection')}
          >
            <span>실력 레이더 · 플레이트 · 칭호 꾸미기</span>
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Arcade Mode Quick-Launch Deck */}
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            route: 'pvp' as AppRoute,
            badge: 'ONLINE VERSUS',
            title: 'DJ ARENA (1:1 PvP)',
            desc: '실시간 래더 매치 · 오픈 대기실 · AI 라이벌 대결',
            icon: Swords,
            color: '#00D9FF',
          },
          {
            route: 'mission' as AppRoute,
            badge: 'LICENSE & QUEST',
            title: '미션 & 라이선스',
            desc: '일일 리듬 퀘스트 보상 및 6단계 DJ 승급 시험',
            icon: Target,
            color: '#FFE066',
          },
          {
            route: 'collection' as AppRoute,
            badge: 'RADAR & JUKEBOX',
            title: '컬렉션 & 주크박스',
            desc: '5축 실력 분석 레이더 · DJ 칭호 · OST 감상',
            icon: Headphones,
            color: '#C1A3FF',
          },
          {
            route: 'studio' as AppRoute,
            badge: 'GEMINI AI STUDIO',
            title: 'AI 채보 스튜디오',
            desc: 'YouTube 링크 하나로 풀트랙 자동 채보 제작',
            icon: Sparkles,
            color: '#2DE0A0',
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <motion.button
              key={item.route}
              type="button"
              whileHover={{ y: -4, scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => {
                sharedAudioEngine.playUiNavSfx();
                onNavigate(item.route);
              }}
              className="bv-panel group relative overflow-hidden p-4 text-left hover:border-[var(--bv-border-strong)]"
            >
              <div className="flex items-center justify-between">
                <span
                  className="font-display text-[10px] font-black tracking-wider"
                  style={{ color: item.color }}
                >
                  {item.badge}
                </span>
                <div
                  className="flex h-8 w-8 items-center justify-center rounded-xl transition group-hover:scale-110"
                  style={{ backgroundColor: `${item.color}20`, color: item.color }}
                >
                  <Icon className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2 text-base font-black text-[var(--bv-text)]">{item.title}</div>
              <p className="mt-0.5 text-xs text-[var(--bv-text-muted)]">{item.desc}</p>
            </motion.button>
          );
        })}
      </div>

      {/* Recent Plays */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--bv-text)]">
            <Clock className="h-5 w-5 text-[var(--bv-secondary)]" />
            최근 플레이
          </h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => jumpToSearchTab({ tab: 'all', sourceScope: 'all' })}
          >
            전체 곡 보기 <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>

        {recentUnique.length === 0 ? (
          <Card className="flex flex-col items-center justify-between gap-4 p-6 sm:flex-row">
            <div>
              <p className="text-sm font-semibold text-[var(--bv-text)]">
                아직 플레이 기록이 없습니다.
              </p>
              <p className="mt-1 text-xs text-[var(--bv-text-muted)]">
                오리지널 신스 트랙으로 바로 시작하거나 YouTube 링크로 나만의 곡을 추가해 보세요.
              </p>
            </div>
            {featured && (
              <Button icon={<Play className="h-4 w-4" />} onClick={() => onQuickPlay(featured)}>
                첫 곡 플레이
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
                  className="space-y-2 p-4"
                >
                  <div className="flex items-center justify-between">
                    <DifficultyBadge difficulty={rec.difficulty} />
                    <span className="font-display text-sm font-black text-[var(--bv-secondary)]">
                      {rec.grade}
                    </span>
                  </div>
                  <div className="truncate text-sm font-bold text-[var(--bv-text)]">
                    {matchedChart?.title ?? rec.chartTitle}
                  </div>
                  <div className="flex justify-between text-xs text-[var(--bv-text-muted)]">
                    <span className="font-display text-[var(--bv-text)]">
                      {formatNumber(rec.score)}
                    </span>
                    <span>콤보 {rec.maxCombo}</span>
                  </div>
                  <div className="flex justify-between text-[10px] text-[var(--bv-text-subtle)]">
                    <span>정확도 {rec.accuracy.toFixed(1)}%</span>
                    <span>{formatRelativeDate(rec.playedAt)}</span>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* ======================================================================== */}
      {/* DISCOVERY SEARCH & RECENT-PLAY RECOMMENDATION HUB (Right below Recent)   */}
      {/* ======================================================================== */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.04 }}
        className="relative overflow-hidden rounded-3xl border border-[#9B6CFF]/35 bg-gradient-to-br from-[#161528] via-[#121320] to-[#0F1C2A] p-5 shadow-[0_14px_45px_rgba(0,0,0,0.42)] sm:p-6"
      >
        <div className="pointer-events-none absolute -right-24 -top-24 h-56 w-56 rounded-full bg-[#00D9FF]/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-24 h-56 w-56 rounded-full bg-[#9B6CFF]/12 blur-3xl" />

        <div className="relative z-10 space-y-4">
          {/* Top Title Row + Source Scope Pills */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="flex items-center gap-2 text-lg font-extrabold text-white">
                  <Search className="h-5 w-5 text-[#00D9FF]" />
                  곡 검색 & 취향 알고리즘 탐색
                </h2>
                <span className="rounded-full border border-[#00D9FF]/35 bg-[#00D9FF]/12 px-2.5 py-0.5 text-[11px] font-bold text-[#00D9FF]">
                  오리지널 {officialCount} · 플레이어 제작 {communityCount}
                </span>
              </div>
              <p className="mt-1 text-xs text-white/65">
                오리지널 트랙과 다른 플레이어가 만든 채보를 실시간으로 검색하거나, <strong className="text-white/90">검색</strong> 버튼을 눌러 최근 플레이한 곡과 비슷한 맞춤 추천 목록으로 이동하세요.
              </p>
            </div>

            {/* Scope Filter Capsule (전체 / 공식 오리지널 / 플레이어 제작 / AI 채보) */}
            <div className="inline-flex flex-wrap items-center gap-1 self-start rounded-2xl border border-white/10 bg-black/35 p-1 backdrop-blur-md">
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
                    className={`relative rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                      active ? 'text-white' : 'text-white/60 hover:text-white'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="home-search-scope-pill"
                        transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                        className="bv-gradient-bg absolute inset-0 rounded-xl shadow"
                      />
                    )}
                    <span className="relative z-10">{sc.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Search Input + Primary Search / Recommend Buttons */}
          <form onSubmit={handleHomeSearchSubmit} className="flex flex-col gap-2.5 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#00D9FF]" />
              <input
                ref={searchInputRef}
                type="text"
                value={homeQuery}
                onChange={(e) => setHomeQuery(e.target.value)}
                placeholder="오리지널 곡, 플레이어 제작 곡, 아티스트, 제작자, 태그, BPM, 초성(예: ㅂㅂㅂ) 검색..."
                className="h-12 w-full rounded-2xl border border-white/15 bg-black/45 pl-11 pr-20 text-sm text-white placeholder:text-white/40 outline-none transition focus:border-[#00D9FF] focus:bg-black/65 focus:shadow-[0_0_0_3px_rgba(0,217,255,0.16)]"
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
                  <kbd className="hidden rounded-md border border-white/15 bg-white/6 px-1.5 py-0.5 font-mono text-[10px] text-white/50 sm:inline-block">
                    /
                  </kbd>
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
                  icon={<Wand2 className="h-4 w-4 text-[#00D9FF]" />}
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

          {/* Instant Live Preview Tray when typing on Home */}
          <AnimatePresence>
            {homeQuery.trim().length > 0 && (
              <motion.div
                key="home-instant-results"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="space-y-2.5 rounded-2xl border border-white/12 bg-black/45 p-3.5 backdrop-blur-md">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-white/85">
                      실시간 미리보기 ({instantMatches.length}개 표시)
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
                      className="inline-flex items-center gap-1 font-bold text-[#00D9FF] hover:underline"
                    >
                      검색 탭에서 전체 결과 & 유사곡 추천 보기
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {instantMatches.length === 0 ? (
                    <div className="flex flex-col items-center justify-between gap-2 py-3 text-xs text-white/60 sm:flex-row">
                      <span>
                        “{homeQuery.trim()}”에 바로 일치하는 곡이 없습니다. 검색 탭에서 필터를 넓히거나 최근 플레이 유사 추천곡을 확인해 보세요.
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
                        <div
                          key={chart.id}
                          onClick={() =>
                            jumpToSearchTab({
                              tab: 'all',
                              query: homeQuery.trim(),
                              sourceScope: homeScope,
                              seedChartId: chart.id,
                            })
                          }
                          className="group flex cursor-pointer items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-2.5 transition hover:border-[#00D9FF]/45 hover:bg-white/[0.08]"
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
                              {chart.song?.artist || 'Unknown'} · 제작{' '}
                              <span className="text-white/85">{chart.creatorName}</span>
                            </div>
                            <div className="mt-1 flex items-center gap-1.5 text-[10px] text-white/55">
                              <DifficultyBadge
                                difficulty={chart.difficulty}
                                rating={chart.levelRating}
                              />
                              <span className="font-display font-bold text-[#00D9FF]">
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
                            className="bv-gradient-bg flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white shadow transition hover:scale-110"
                          >
                            <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Bottom Quick-Action Row: Recent-Play Similarity Seeds + Recent Searches + Popular Tags */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
            {recentSeedChips.length > 0 ? (
              <>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#D5BFFF]">
                  <Wand2 className="h-3.5 w-3.5 text-[#9B6CFF]" />
                  최근 플레이 유사 추천:
                </span>
                {recentSeedChips.map((seed) => (
                  <button
                    key={seed.chartId}
                    type="button"
                    onClick={() =>
                      jumpToSearchTab({
                        tab: 'recommend',
                        seedChartId: seed.chartId,
                        sourceScope: homeScope,
                      })
                    }
                    className="inline-flex max-w-[220px] items-center gap-1 truncate rounded-full border border-[#9B6CFF]/40 bg-[#9B6CFF]/16 px-3 py-1 text-[11px] font-semibold text-[#E8DCFF] transition hover:border-[#00D9FF]/55 hover:bg-[#9B6CFF]/28"
                  >
                    <span className="truncate">「{seed.title}」 비슷한 곡</span>
                    <ArrowRight className="h-3 w-3 shrink-0 text-[#00D9FF]" />
                  </button>
                ))}
              </>
            ) : (
              <button
                type="button"
                onClick={() =>
                  jumpToSearchTab({
                    tab: 'recommend',
                    sourceScope: homeScope,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-full border border-[#00D9FF]/40 bg-[#00D9FF]/14 px-3 py-1 text-[11px] font-bold text-[#00D9FF] transition hover:bg-[#00D9FF]/24"
              >
                <Wand2 className="h-3.5 w-3.5" />
                레벨 Lv.{profile.level} 맞춤 추천 곡 탐색하기
                <ArrowRight className="h-3 w-3" />
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                jumpToSearchTab({
                  tab: 'all',
                  sourceScope: 'community',
                })
              }
              className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/6 px-2.5 py-1 text-[11px] font-semibold text-white/80 transition hover:bg-white/14 hover:text-white"
            >
              <Users className="h-3 w-3 text-[#2DE0A0]" />
              플레이어 제작 맵 모아보기
            </button>

            {popularTags.slice(0, 4).map((tag) => (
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
                className="rounded-full bg-white/6 px-2.5 py-1 text-[11px] text-white/65 transition hover:bg-white/14 hover:text-white"
              >
                #{tag}
              </button>
            ))}
          </div>

          {recentQueries.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2.5 text-[11px]">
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
      </motion.section>

      {/* Personalized Recommended Charts */}
      <section className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--bv-text)]">
              <Disc3 className="h-5 w-5 text-[var(--bv-primary)]" />
              {recBundle.profile.hasRecentHistory ? '최근 플레이 기반 맞춤 추천 맵' : '추천 맵'}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--bv-text-muted)]">
              {recBundle.profile.hasRecentHistory
                ? `최근 플레이 ${recBundle.profile.analyzedPlayCount}회 분석 · 선호 템포 ${recBundle.profile.targetBpm} BPM · ${recBundle.profile.skillDirectiveLabel}`
                : '입문부터 고난이도까지 지금 바로 즐기기 좋은 추천 채보입니다.'}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => jumpToSearchTab({ tab: 'recommend', sourceScope: 'all' })}
          >
            추천 탭 더 보기 <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {recommendedTop.map((item) => (
            <ChartCard
              key={item.chart.id}
              chart={item.chart}
              matchBadge={`${item.matchPercent}% 일치`}
              reasonText={item.primaryReason}
              onSelect={onSelectChart}
              onQuickPlay={onQuickPlay}
            />
          ))}
        </div>
      </section>

      {/* Popular & Newest */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--bv-text)]">
            <TrendingUp className="h-5 w-5 text-[#2DE0A0]" />
            최근 인기 맵
          </h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => jumpToSearchTab({ tab: 'popular', sourceScope: 'all' })}
          >
            인기 순위 보기 <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {popularCharts.map((c) => (
            <ChartCard key={c.id} chart={c} onSelect={onSelectChart} onQuickPlay={onQuickPlay} />
          ))}
        </div>
      </section>

      <div className="grid gap-8 xl:grid-cols-2">
        <section className="space-y-3.5">
          <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--bv-text)]">
            <Layers className="h-5 w-5 text-[#00D9FF]" />
            신규 업로드 맵
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {newestCharts.slice(0, 2).map((c) => (
              <ChartCard key={c.id} chart={c} onSelect={onSelectChart} onQuickPlay={onQuickPlay} />
            ))}
          </div>
        </section>

        <section className="space-y-3.5">
          <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--bv-text)]">
            <Heart className="h-5 w-5 text-[#FF4F7D]" />
            좋아요가 많은 맵
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {likedCharts.slice(0, 2).map((c) => (
              <ChartCard key={c.id} chart={c} onSelect={onSelectChart} onQuickPlay={onQuickPlay} />
            ))}
          </div>
        </section>
      </div>

      {/* AI Generated Section */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--bv-text)]">
            <Sparkles className="h-5 w-5 text-[#00D9FF]" />
            AI로 제작된 맵
          </h2>
          <Button variant="secondary" size="sm" onClick={() => onNavigate('studio')}>
            스튜디오 열기
          </Button>
        </div>
        {aiCharts.length === 0 ? (
          <Card className="flex flex-col items-center justify-between gap-4 p-6 sm:flex-row">
            <div>
              <p className="text-sm font-semibold text-[var(--bv-text)]">
                아직 AI로 생성·저장된 맵이 없습니다.
              </p>
              <p className="mt-1 text-xs text-[var(--bv-text-muted)]">
                Studio에서 YouTube 링크 또는 오디오 파일로 Gemini AI / 로컬 DSP 자동 채보를 생성해 보세요.
              </p>
            </div>
            <Button icon={<Sparkles className="h-4 w-4" />} onClick={() => onNavigate('studio')}>
              AI 자동 채보 시작
            </Button>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {aiCharts.map((c) => (
              <ChartCard key={c.id} chart={c} onSelect={onSelectChart} onQuickPlay={onQuickPlay} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
