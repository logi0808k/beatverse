import { useMemo, useRef, useState } from 'react';
import { Bookmark, CheckCircle2, Cpu, Database, Heart, Play, TrendingUp, Users, Wrench } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { formatTime } from '../lib/utils';
import { isOfficialChart, type Chart } from '../types/game';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ChartArtwork } from '../components/ui/ChartArtwork';
import { DifficultyBadge, SourceBadge } from '../components/ui/Badge';
import {
  ScrollReveal,
  StaggerRevealGrid,
  StaggerRevealItem,
} from '../components/ui/MotionPrimitives';
import { SlidingHighlight } from '../components/ui/SlidingHighlight';

export function CommunityPage({
  charts,
  favoriteIds,
  fromSupabase,
  onSelectChart,
  onQuickPlay,
  onOpenStudio,
}: {
  charts: Chart[];
  favoriteIds: string[];
  fromSupabase: boolean;
  onSelectChart: (c: Chart) => void;
  onQuickPlay: (c: Chart) => void;
  onOpenStudio: () => void;
}) {
  const { setAuthModalOpen, isConfigured } = useAuth();
  const [tab, setTab] = useState<'popular' | 'latest' | 'ai' | 'favorites'>('popular');
  const communityTabRef = useRef<HTMLDivElement | null>(null);

  const favSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const communityCharts = useMemo(() => {
    const publicList = charts.filter((c) => !c.isBuiltin && c.visibility === 'public');
    const sourcePool = publicList.length > 0 ? publicList : charts;
    if (tab === 'favorites') return charts.filter((c) => favSet.has(c.id));
    if (tab === 'ai') return sourcePool.filter((c) => c.source === 'ai' || c.source === 'dsp');
    if (tab === 'latest') {
      return [...sourcePool].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    }
    return [...sourcePool].sort(
      (a, b) => b.likeCount * 3 + b.playCount - (a.likeCount * 3 + a.playCount)
    );
  }, [charts, favSet, tab]);

  const creators = useMemo(() => {
    const map = new Map<string, { name: string; count: number; likes: number }>();
    for (const c of charts.filter((x) => !x.isBuiltin)) {
      const prev = map.get(c.creatorId) ?? { name: c.creatorName, count: 0, likes: 0 };
      prev.count += 1;
      prev.likes += c.likeCount;
      map.set(c.creatorId, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.likes - a.likes || b.count - a.count);
  }, [charts]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-extrabold text-white">커뮤니티</h1>
        <Button icon={<Wrench className="h-4 w-4" />} onClick={onOpenStudio}>
          채보 만들기
        </Button>
      </div>

      {!fromSupabase && !isConfigured && (
        <Card className="flex flex-col items-start justify-between gap-4 border-white/10 p-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3 text-xs text-white/65">
            <Database className="h-4 w-4 shrink-0 text-white/50" />
            <span>오프라인 로컬 모드로 실행 중입니다.</span>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setAuthModalOpen(true)}>
            계정 연결
          </Button>
        </Card>
      )}

      {/* Tabs */}
      <div
        ref={communityTabRef}
        className="relative inline-flex flex-wrap gap-1 rounded-2xl border border-white/10 bg-[var(--bv-panel)] p-1"
      >
        <SlidingHighlight
          containerRef={communityTabRef}
          activeKey={tab}
          className="rounded-xl border border-[var(--bv-primary)]/60 bg-[var(--bv-primary-soft)] shadow-sm"
        />
        {[
          { id: 'popular', label: '인기', icon: TrendingUp },
          { id: 'latest', label: '최신', icon: Users },
          { id: 'ai', label: 'AI 채보', icon: Cpu },
          { id: 'favorites', label: `즐겨찾기 (${favoriteIds.length})`, icon: Bookmark },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              data-slide-active={active ? 'true' : undefined}
              onClick={() => setTab(t.id as typeof tab)}
              className={`relative z-10 inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors duration-200 ${
                active
                  ? 'text-[var(--bv-text)]'
                  : 'text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Charts Grid */}
      {communityCharts.length === 0 ? (
        <Card className="p-12 text-center text-sm text-[var(--bv-text-muted)]">
          {tab === 'favorites'
            ? '아직 즐겨찾기한 맵이 없습니다.'
            : tab === 'ai'
              ? '아직 등록된 AI 제작 맵이 없습니다. 스튜디오에서 첫 AI 맵을 만들어 보세요!'
              : '표시할 커뮤니티 맵이 없습니다.'}
        </Card>
      ) : (
        <StaggerRevealGrid key={tab} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {communityCharts.map((c) => (
            <StaggerRevealItem key={c.id}>
              <Card
                hoverable
                onClick={() => onSelectChart(c)}
                className="group flex h-full flex-col overflow-hidden p-0"
              >
                <div className="relative aspect-[16/9] overflow-hidden bg-black/40">
                  <ChartArtwork
                    chart={c}
                    className="h-full w-full"
                    imgClassName="transition duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B12] via-transparent to-transparent" />
                  <div className="absolute left-2.5 top-2.5 flex gap-1.5">
                    <DifficultyBadge difficulty={c.difficulty} rating={c.levelRating} />
                    <span className="rounded-lg bg-black/65 px-2 py-0.5 font-display text-[10px] font-bold text-[#00D9FF]">
                      {c.keyCount}K
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onQuickPlay(c);
                    }}
                    aria-label="플레이"
                    className="absolute bottom-2.5 right-2.5 flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#090B10] shadow-lg transition hover:scale-105 hover:bg-white/90"
                  >
                    <Play className="ml-0.5 h-4 w-4 fill-current" />
                  </button>
                </div>
                <div className="flex flex-1 flex-col p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {isOfficialChart(c) && (
                        <CheckCircle2
                          aria-label="인증된 공식 오리지널"
                          className="h-3.5 w-3.5 shrink-0 fill-[#34D399] text-[#081018]"
                        />
                      )}
                      <h3 className="line-clamp-1 text-sm font-bold text-[var(--bv-text)]">{c.title}</h3>
                    </div>
                    <SourceBadge source={c.source} isOfficial={isOfficialChart(c)} />
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--bv-text-muted)]">by {c.creatorName}</p>
                  <div className="mt-auto flex items-center justify-between pt-3 text-[11px] text-[var(--bv-text-subtle)]">
                    <span>{formatTime(c.endTimeSec - c.startTimeSec)} · {c.bpm} BPM</span>
                    <span className="inline-flex items-center gap-1">
                      <Heart className="h-3 w-3" /> {c.likeCount}
                    </span>
                  </div>
                </div>
              </Card>
            </StaggerRevealItem>
          ))}
        </StaggerRevealGrid>
      )}

      {/* Community creators summary when live maps exist */}
      {creators.length > 0 && (
        <ScrollReveal>
          <Card className="space-y-3 p-5">
            <h2 className="text-base font-bold text-[var(--bv-text)]">활발한 제작자</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {creators.slice(0, 8).map((cr) => (
                <div
                  key={cr.name}
                  className="flex items-center justify-between rounded-xl bg-[var(--bv-bg-elevated)] p-3 text-xs transition hover:bg-white/[0.06]"
                >
                  <span className="font-bold text-[var(--bv-text)]">{cr.name}</span>
                  <span className="text-[var(--bv-text-muted)]">
                    맵 {cr.count} · ♥ {cr.likes}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </ScrollReveal>
      )}
    </div>
  );
}
