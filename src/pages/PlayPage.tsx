import { useEffect, useMemo, useRef, useState } from 'react';
import { Dices, Heart, Pause, Play, Search, SlidersHorizontal, Volume2 } from 'lucide-react';
import { DIFFICULTY_META, KEY_COUNT_OPTIONS } from '../data/keyLayouts';
import { BeatverseAudioEngine, sharedAudioEngine } from '../lib/audioSynth';
import { useSettings } from '../contexts/SettingsContext';
import { formatTime } from '../lib/utils';
import type { Chart, ChartSource, DifficultyKey, KeyCount } from '../types/game';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DifficultyBadge, SourceBadge } from '../components/ui/Badge';

type SortKey = 'latest' | 'popular' | 'plays' | 'likes';

export function PlayPage({
  charts,
  likedIds,
  onSelectChart,
  onQuickPlay,
}: {
  charts: Chart[];
  likedIds: string[];
  onSelectChart: (c: Chart) => void;
  onQuickPlay: (c: Chart) => void;
}) {
  const { settings } = useSettings();
  const [query, setQuery] = useState('');
  const [difficulty, setDifficulty] = useState<DifficultyKey | 'all'>('all');
  const [keyCount, setKeyCount] = useState<KeyCount | 'all'>('all');
  const [source, setSource] = useState<ChartSource | 'all'>('all');
  const [sortBy, setSortBy] = useState<SortKey>('latest');
  const [previewChartId, setPreviewChartId] = useState<string | null>(null);
  const previewEngineRef = useRef<BeatverseAudioEngine | null>(null);

  useEffect(() => {
    return () => {
      previewEngineRef.current?.dispose();
      previewEngineRef.current = null;
    };
  }, []);

  const stopPreview = () => {
    previewEngineRef.current?.stop();
    setPreviewChartId(null);
  };

  const togglePreview = (chart: Chart) => {
    if (!chart.song?.synthSpec) return;
    if (previewChartId === chart.id) {
      stopPreview();
      return;
    }
    if (!previewEngineRef.current) {
      previewEngineRef.current = new BeatverseAudioEngine();
    }
    previewEngineRef.current.setVolumes(settings.musicVolume, settings.sfxVolume);
    previewEngineRef.current.startSynth(chart.song.synthSpec, 0);
    setPreviewChartId(chart.id);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = charts.filter((c) => {
      if (difficulty !== 'all' && c.difficulty !== difficulty) return false;
      if (keyCount !== 'all' && c.keyCount !== keyCount) return false;
      if (source !== 'all' && c.source !== source) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        (c.song?.artist || '').toLowerCase().includes(q) ||
        c.creatorName.toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
      );
    });

    return list.sort((a, b) => {
      if (sortBy === 'plays') return b.playCount - a.playCount;
      if (sortBy === 'likes') return b.likeCount - a.likeCount;
      if (sortBy === 'popular') {
        return b.playCount + b.likeCount * 3 - (a.playCount + a.likeCount * 3);
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [charts, difficulty, keyCount, query, sortBy, source]);

  const likedSet = useMemo(() => new Set(likedIds), [likedIds]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold text-[var(--bv-text)]">곡 검색 및 플레이</h1>
          <p className="mt-1 text-sm text-[var(--bv-text-muted)]">
            제목 · 아티스트 · 제작자 · 태그로 실시간 검색하고 난이도와 키 모드를 선택하세요.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-xs font-semibold text-[var(--bv-secondary)]">
            검색 결과 {filtered.length}개
          </div>
          {filtered.length > 0 && (
            <Button
              size="sm"
              variant="secondary"
              icon={<Dices className="h-3.5 w-3.5 text-[#00D9FF]" />}
              onClick={() => {
                stopPreview();
                sharedAudioEngine.playClickSfx(true);
                const pick = filtered[Math.floor(Math.random() * filtered.length)];
                if (pick) onQuickPlay(pick);
              }}
            >
              랜덤 선곡 (RANDOM)
            </Button>
          )}
        </div>
      </div>

      {/* Search & Filters */}
      <Card className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-3 md:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--bv-text-subtle)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="곡 제목, 아티스트, 제작자, 태그 검색..."
              className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] py-2.5 pl-10 pr-4 text-sm text-[var(--bv-text)] outline-none transition focus:border-[var(--bv-primary)]"
            />
          </div>

          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 shrink-0 text-[var(--bv-text-subtle)]" />
            <select
              aria-label="정렬 기준"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2.5 text-xs font-semibold text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
            >
              <option value="latest">최신순</option>
              <option value="popular">인기순</option>
              <option value="plays">플레이 횟수순</option>
              <option value="likes">좋아요순</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Difficulty chips */}
          <button
            type="button"
            onClick={() => setDifficulty('all')}
            className={`rounded-lg px-2.5 py-1.5 font-semibold transition ${
              difficulty === 'all'
                ? 'bg-[var(--bv-primary)] text-white'
                : 'bg-white/6 text-[var(--bv-text-muted)] hover:bg-white/12'
            }`}
          >
            전체 난이도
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
                  borderColor: active ? `${meta.color}66` : undefined,
                }}
                className={`rounded-lg border px-2.5 py-1.5 font-semibold transition ${
                  active ? '' : 'border-transparent bg-white/6 text-[var(--bv-text-muted)]'
                }`}
              >
                {meta.label}
              </button>
            );
          })}

          <span className="mx-1 h-4 w-px bg-[var(--bv-border)]" />

          {/* Keys */}
          <button
            type="button"
            onClick={() => setKeyCount('all')}
            className={`rounded-lg px-2.5 py-1.5 font-display font-bold transition ${
              keyCount === 'all'
                ? 'bg-[var(--bv-secondary-soft)] text-[var(--bv-secondary)]'
                : 'bg-white/6 text-[var(--bv-text-muted)]'
            }`}
          >
            ALL KEY
          </button>
          {KEY_COUNT_OPTIONS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKeyCount(k)}
              className={`rounded-lg px-2.5 py-1.5 font-display font-bold transition ${
                keyCount === k
                  ? 'bg-[var(--bv-secondary-soft)] text-[var(--bv-secondary)]'
                  : 'bg-white/6 text-[var(--bv-text-muted)]'
              }`}
            >
              {k}K
            </button>
          ))}

          <span className="mx-1 h-4 w-px bg-[var(--bv-border)]" />

          <select
            aria-label="제작 방식 필터"
            value={source}
            onChange={(e) => setSource(e.target.value as ChartSource | 'all')}
            className="rounded-lg border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-2.5 py-1.5 font-semibold text-[var(--bv-text-muted)] outline-none"
          >
            <option value="all">모든 제작 방식</option>
            <option value="builtin">공식 오리지널</option>
            <option value="ai">Gemini AI</option>
            <option value="dsp">DSP 베타</option>
            <option value="manual">수동 제작</option>
          </select>
        </div>
      </Card>

      {/* Results Grid */}
      {filtered.length === 0 ? (
        <Card className="p-12 text-center">
          <p className="text-sm font-semibold text-[var(--bv-text)]">
            조건에 일치하는 맵을 찾지 못했습니다.
          </p>
          <p className="mt-1 text-xs text-[var(--bv-text-muted)]">
            검색어나 필터를 초기화해 다시 확인해 보세요.
          </p>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((chart) => (
            <Card
              key={chart.id}
              hoverable
              onClick={() => onSelectChart(chart)}
              className="group flex flex-col overflow-hidden p-0"
            >
              <div className="relative aspect-[16/9] w-full overflow-hidden bg-black/40">
                {chart.thumbnailUrl && (
                  <img
                    src={chart.thumbnailUrl}
                    alt={chart.title}
                    loading="lazy"
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B12] via-[#0B0B12]/20 to-transparent" />
                <div className="absolute left-2.5 top-2.5 flex gap-1.5">
                  <DifficultyBadge difficulty={chart.difficulty} rating={chart.levelRating} />
                  <span className="rounded-lg bg-black/70 px-2 py-0.5 font-display text-[10px] font-bold text-[#00D9FF]">
                    {chart.keyCount}K
                  </span>
                </div>
                <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
                  {chart.song?.synthSpec && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePreview(chart);
                      }}
                      title="오디오 미리듣기"
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-black/70 text-[#00D9FF] backdrop-blur-md transition hover:scale-105 hover:bg-black"
                    >
                      {previewChartId === chart.id ? (
                        <Pause className="h-3.5 w-3.5" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      stopPreview();
                      onQuickPlay(chart);
                    }}
                    aria-label={`${chart.title} 바로 플레이`}
                    className="flex h-10 w-10 items-center justify-center rounded-full bv-gradient-bg text-white shadow-lg transition group-hover:scale-110"
                  >
                    <Play className="ml-0.5 h-4 w-4 fill-current" />
                  </button>
                </div>
              </div>
              <div className="flex flex-1 flex-col p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="line-clamp-1 text-sm font-bold text-[var(--bv-text)]">
                    {chart.title}
                  </h3>
                  <SourceBadge source={chart.source} />
                </div>
                <p className="mt-0.5 line-clamp-1 text-xs text-[var(--bv-text-muted)]">
                  {chart.song?.artist || 'Unknown'} · by {chart.creatorName}
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {chart.tags.slice(0, 3).map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md bg-white/5 px-1.5 py-0.5 text-[10px] text-[var(--bv-text-subtle)]"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
                <div className="mt-auto flex items-center justify-between pt-3 text-[11px] text-[var(--bv-text-subtle)]">
                  <span>
                    {formatTime(chart.endTimeSec - chart.startTimeSec)} · {chart.bpm} BPM ·{' '}
                    {chart.noteCount} 노트
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 ${
                      likedSet.has(chart.id) ? 'text-[#FF4F7D]' : ''
                    }`}
                  >
                    <Heart className={`h-3 w-3 ${likedSet.has(chart.id) ? 'fill-current' : ''}`} />
                    {chart.likeCount + (likedSet.has(chart.id) && chart.isBuiltin ? 1 : 0)}
                  </span>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
