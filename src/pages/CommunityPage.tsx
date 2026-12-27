import { useMemo, useState } from 'react';
import { Bookmark, Database, Heart, Play, Sparkles, TrendingUp, Users } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { formatTime } from '../lib/utils';
import type { Chart } from '../types/game';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DifficultyBadge, SourceBadge } from '../components/ui/Badge';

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
        <div>
          <h1 className="text-2xl font-extrabold text-[var(--bv-text)]">커뮤니티</h1>
          <p className="mt-1 text-sm text-[var(--bv-text-muted)]">
            유저들이 제작·공유한 맵을 탐색하고 좋아요, 즐겨찾기, 댓글로 소통하세요.
          </p>
        </div>
        <Button icon={<Sparkles className="h-4 w-4" />} onClick={onOpenStudio}>
          맵 제작 · 게시하기
        </Button>
      </div>

      {!fromSupabase && (
        <Card className="flex flex-col items-start justify-between gap-4 border-[#FFBE3B]/35 bg-[#FFBE3B]/8 p-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3 text-xs">
            <Database className="mt-0.5 h-5 w-5 shrink-0 text-[#FFBE3B]" />
            <div>
              <p className="font-semibold text-[#FFBE3B]">
                {isConfigured
                  ? '커뮤니티 DB 응답 대기 중 또는 업로드된 공개 맵이 없습니다.'
                  : 'Supabase 미연결 상태 — 가짜 유저 게시물을 표시하지 않습니다.'}
              </p>
              <p className="mt-0.5 text-[var(--bv-text-muted)]">
                아래에는 현재 이용 가능한 공식 내장 곡과 로컬 임시 저장 맵이 표시됩니다.
              </p>
            </div>
          </div>
          {!isConfigured && (
            <Button size="sm" variant="secondary" onClick={() => setAuthModalOpen(true)}>
              연결 방법 보기
            </Button>
          )}
        </Card>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'popular', label: '인기 맵', icon: TrendingUp },
          { id: 'latest', label: '최신 맵', icon: Users },
          { id: 'ai', label: 'AI 제작 맵', icon: Sparkles },
          { id: 'favorites', label: `즐겨찾기 (${favoriteIds.length})`, icon: Bookmark },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                active
                  ? 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)] text-[var(--bv-text)]'
                  : 'border-[var(--bv-border)] bg-[var(--bv-panel)] text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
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
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {communityCharts.map((c) => (
            <Card
              key={c.id}
              hoverable
              onClick={() => onSelectChart(c)}
              className="group flex flex-col overflow-hidden p-0"
            >
              <div className="relative aspect-[16/9] overflow-hidden bg-black/40">
                {c.thumbnailUrl && (
                  <img
                    src={c.thumbnailUrl}
                    alt={c.title}
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                  />
                )}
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
                  className="absolute bottom-2.5 right-2.5 flex h-9 w-9 items-center justify-center rounded-full bv-gradient-bg text-white shadow-lg"
                >
                  <Play className="ml-0.5 h-4 w-4 fill-current" />
                </button>
              </div>
              <div className="flex flex-1 flex-col p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="line-clamp-1 text-sm font-bold text-[var(--bv-text)]">{c.title}</h3>
                  <SourceBadge source={c.source} />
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
          ))}
        </div>
      )}

      {/* Community creators summary when live maps exist */}
      {creators.length > 0 && (
        <Card className="space-y-3 p-5">
          <h2 className="text-base font-bold text-[var(--bv-text)]">활발한 제작자</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {creators.slice(0, 8).map((cr) => (
              <div
                key={cr.name}
                className="flex items-center justify-between rounded-xl bg-[var(--bv-bg-elevated)] p-3 text-xs"
              >
                <span className="font-bold text-[var(--bv-text)]">{cr.name}</span>
                <span className="text-[var(--bv-text-muted)]">
                  맵 {cr.count} · ♥ {cr.likes}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
