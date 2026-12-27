import { motion } from 'framer-motion';
import {
  ArrowRight,
  Clock,
  Disc3,
  Heart,
  Layers,
  Play,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { formatNumber, formatRelativeDate, formatTime } from '../lib/utils';
import type { Chart, PlayResult } from '../types/game';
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
  onSelectChart,
  onQuickPlay,
  onNavigate,
}: {
  charts: Chart[];
  recentRecords: PlayResult[];
  onSelectChart: (c: Chart) => void;
  onQuickPlay: (c: Chart) => void;
  onNavigate: (r: 'play' | 'studio' | 'community' | 'profile') => void;
}) {
  const { profile, unlockedSkins } = useAuth();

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

        {/* My Info Card */}
        <Card className="flex flex-col justify-between p-6">
          <div className="flex items-center gap-4">
            {profile.avatarUrl ? (
              <img
                src={profile.avatarUrl}
                alt={profile.username}
                className="h-14 w-14 shrink-0 rounded-2xl border border-[var(--bv-border-strong)] object-cover shadow-[var(--bv-glow-primary)]"
              />
            ) : (
              <div className="bv-gradient-bg flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-xl font-black text-white shadow-[var(--bv-glow-primary)]">
                {profile.username.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-lg font-extrabold text-[var(--bv-text)]">
                {profile.username}
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-xs">
                <span className="font-display font-bold text-[var(--bv-secondary)]">
                  Lv.{profile.level}
                </span>
                <span className="text-[var(--bv-text-subtle)]">
                  {profile.isLocalGuest ? '로컬 기록' : '클라우드 동기화'}
                </span>
              </div>
            </div>
          </div>

          <div className="my-5 space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-[var(--bv-text-muted)]">경험치 진행도</span>
              <span className="font-display font-semibold text-[var(--bv-text)]">
                {formatNumber(profile.currentXp)} / {formatNumber(profile.xpToNextLevel)} XP
              </span>
            </div>
            <ProgressBar
              value={profile.currentXp}
              max={profile.xpToNextLevel}
              heightClass="h-2.5"
            />
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-2xl bg-[var(--bv-bg-elevated)] p-3 text-center text-xs">
            <div>
              <div className="text-[var(--bv-text-subtle)]">플레이</div>
              <div className="mt-0.5 font-display text-base font-bold text-[var(--bv-text)]">
                {profile.totalPlays}
              </div>
            </div>
            <div>
              <div className="text-[var(--bv-text-subtle)]">보유 스킨</div>
              <div className="mt-0.5 font-display text-base font-bold text-[var(--bv-primary)]">
                {unlockedSkins.length}
              </div>
            </div>
            <div>
              <div className="text-[var(--bv-text-subtle)]">평균 정확도</div>
              <div className="mt-0.5 font-display text-base font-bold text-[var(--bv-secondary)]">
                {profile.averageAccuracy.toFixed(1)}%
              </div>
            </div>
          </div>

          <Button
            variant="ghost"
            size="sm"
            className="mt-4 w-full justify-between"
            onClick={() => onNavigate('profile')}
          >
            <span>프로필 · 스킨 · 업적 보기</span>
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Card>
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
