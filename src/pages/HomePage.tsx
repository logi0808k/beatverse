import { motion } from 'framer-motion';
import {
  ArrowRight,
  Clock,
  Disc3,
  Headphones,
  Heart,
  Layers,
  Play,
  Sparkles,
  Swords,
  Target,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { sharedAudioEngine } from '../lib/audioSynth';
import { DJ_TITLES, getPlateById, getTierByLp } from '../lib/pvpLadder';
import { formatNumber, formatRelativeDate, formatTime } from '../lib/utils';
import type { AppRoute, Chart, PlayResult } from '../types/game';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DifficultyBadge, SourceBadge } from '../components/ui/Badge';
import { ProgressBar } from '../components/ui/ProgressBar';

function ChartCard({
  chart,
  onSelect,
  onQuickPlay,
}: {
  chart: Chart;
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
        {chart.thumbnailUrl ? (
          <img
            src={chart.thumbnailUrl}
            alt={chart.title}
            loading="lazy"
            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="bv-gradient-bg h-full w-full opacity-40" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B12] via-[#0B0B12]/25 to-transparent" />
        <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5">
          <DifficultyBadge difficulty={chart.difficulty} rating={chart.levelRating} />
          <span className="rounded-lg bg-black/65 px-2 py-0.5 font-display text-[10px] font-bold text-[#00D9FF] backdrop-blur-sm">
            {chart.keyCount}K
          </span>
        </div>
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
          {chart.song?.artist || chart.creatorName}
        </p>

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

export function HomePage({
  charts,
  recentRecords,
  ladderLp = 1050,
  onSelectChart,
  onQuickPlay,
  onNavigate,
}: {
  charts: Chart[];
  recentRecords: PlayResult[];
  ladderLp?: number;
  onSelectChart: (c: Chart) => void;
  onQuickPlay: (c: Chart) => void;
  onNavigate: (r: AppRoute) => void;
}) {
  const { profile, unlockedSkins } = useAuth();
  const { settings } = useSettings();
  const myPlate = getPlateById(settings.djPlateId);
  const myTitle =
    DJ_TITLES.find((t) => t.id === settings.djTitleId)?.label ?? '신입 비트러너';
  const myTier = getTierByLp(ladderLp);

  const featured =
    charts.find((c) => c.featured) ??
    charts.find((c) => c.keyCount === 4 && c.difficulty === 'normal') ??
    charts[0];

  const popularCharts = [...charts]
    .sort((a, b) => b.playCount - a.playCount || b.likeCount - a.likeCount)
    .slice(0, 4);
  const newestCharts = [...charts]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 4);
  const likedCharts = [...charts].sort((a, b) => b.likeCount - a.likeCount).slice(0, 4);
  const aiCharts = charts.filter((c) => c.source === 'ai' || c.source === 'dsp').slice(0, 4);
  const recommendedCharts = charts
    .filter((c) => c.keyCount === 4 && (c.difficulty === 'normal' || c.difficulty === 'hard'))
    .slice(0, 4);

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
            {featured.thumbnailUrl && (
              <img
                src={featured.thumbnailUrl}
                alt={featured.title}
                className="absolute inset-0 h-full w-full object-cover opacity-75"
              />
            )}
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
          <Button variant="ghost" size="sm" onClick={() => onNavigate('play')}>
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

      {/* Recommended Charts */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--bv-text)]">
            <Disc3 className="h-5 w-5 text-[var(--bv-primary)]" />
            추천 맵
          </h2>
          <Button variant="ghost" size="sm" onClick={() => onNavigate('play')}>
            더 보기 <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {recommendedCharts.map((c) => (
            <ChartCard key={c.id} chart={c} onSelect={onSelectChart} onQuickPlay={onQuickPlay} />
          ))}
        </div>
      </section>

      {/* Popular & Newest */}
      <section className="space-y-3.5">
        <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--bv-text)]">
          <TrendingUp className="h-5 w-5 text-[#2DE0A0]" />
          최근 인기 맵
        </h2>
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
                Studio에서 오디오 파일을 업로드해 Gemini AI 또는 로컬 DSP 자동 채보를 생성해 보세요.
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
