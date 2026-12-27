import { useEffect, useState } from 'react';
import { Crown, Database, Loader2, Medal, Trophy } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { fetchRankings } from '../services/repository';
import { formatNumber } from '../lib/utils';
import type { RankingEntry } from '../types/database';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';

type RankCat = 'level' | 'xp' | 'score' | 'accuracy' | 'creator';

const TABS: { id: RankCat; label: string }[] = [
  { id: 'level', label: '전체 레벨' },
  { id: 'xp', label: '총 경험치' },
  { id: 'score', label: '최고 점수' },
  { id: 'accuracy', label: '정확도' },
  { id: 'creator', label: '인기 맵 제작자' },
];

export function RankingPage({ onOpenCreator }: { onOpenCreator?: (userId: string) => void } = {}) {
  const { setAuthModalOpen } = useAuth();
  const [category, setCategory] = useState<RankCat>('level');
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [entries, setEntries] = useState<RankingEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchRankings(category).then((res) => {
      if (!active) return;
      setConnected(res.connected);
      setEntries(res.entries);
      setError(res.error ?? null);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [category]);

  const formatMetric = (e: RankingEntry) => {
    if (category === 'level') return `Lv.${e.level}`;
    if (category === 'xp') return `${formatNumber(e.totalXp)} XP`;
    if (category === 'score') return formatNumber(e.bestScore);
    if (category === 'accuracy') return `${e.averageAccuracy.toFixed(2)}%`;
    return `♥ ${formatNumber(e.totalLikesReceived)} (맵 ${e.publishedCharts})`;
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-extrabold text-[var(--bv-text)]">
          <Trophy className="h-6 w-6 text-[#FFE066]" />
          글로벌 랭킹
        </h1>
        <p className="mt-1 text-sm text-[var(--bv-text-muted)]">
          Supabase PostgreSQL의 실제 서버 검증 기록을 기준으로 순위가 집계됩니다.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setCategory(t.id)}
            className={`rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
              category === t.id
                ? 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)] text-[var(--bv-text)]'
                : 'border-[var(--bv-border)] bg-[var(--bv-panel)] text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <Card className="flex items-center justify-center gap-2 p-16 text-sm text-[var(--bv-text-muted)]">
          <Loader2 className="h-5 w-5 animate-spin text-[var(--bv-primary)]" />
          랭킹 데이터를 불러오는 중...
        </Card>
      ) : !connected ? (
        <Card className="flex flex-col items-center justify-center gap-4 p-12 text-center">
          <Database className="h-10 w-10 text-[#FFBE3B]" />
          <div className="max-w-md space-y-1.5">
            <h2 className="text-base font-bold text-[var(--bv-text)]">
              Supabase 데이터베이스 연결이 필요합니다
            </h2>
            <p className="text-xs leading-relaxed text-[var(--bv-text-muted)]">
              BEATVERSE는 가짜 랭킹 데이터를 표시하지 않습니다. <code>.env</code>에 Supabase
              프로젝트 키를 연결하고 <code>supabase/migrations/001_initial_schema.sql</code>을
              실행하면 실제 플레이어 랭킹이 표시됩니다.
            </p>
          </div>
          <Button variant="secondary" onClick={() => setAuthModalOpen(true)}>
            Supabase 연결 안내 보기
          </Button>
        </Card>
      ) : error ? (
        <Card className="p-8 text-center text-sm text-[#FF7A9C]">랭킹 조회 오류: {error}</Card>
      ) : entries.length === 0 ? (
        <Card className="p-12 text-center text-sm text-[var(--bv-text-muted)]">
          아직 등록된 플레이어 기록이 없습니다. 첫 번째 랭커가 되어보세요!
        </Card>
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--bv-border)] bg-black/25 text-xs text-[var(--bv-text-subtle)]">
                <tr>
                  <th className="px-5 py-3.5">순위</th>
                  <th className="px-5 py-3.5">플레이어</th>
                  <th className="px-5 py-3.5">레벨</th>
                  <th className="px-5 py-3.5">최고 점수</th>
                  <th className="px-5 py-3.5 text-right">기준 기록</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--bv-border)]">
                {entries.map((entry) => (
                  <tr key={entry.userId} className="transition hover:bg-white/4">
                    <td className="px-5 py-3.5 font-display font-black">
                      {entry.rank === 1 ? (
                        <Crown className="h-5 w-5 text-[#FFE066]" />
                      ) : entry.rank <= 3 ? (
                        <Medal
                          className={`h-5 w-5 ${
                            entry.rank === 2 ? 'text-slate-300' : 'text-amber-600'
                          }`}
                        />
                      ) : (
                        <span className="text-[var(--bv-text-muted)]">#{entry.rank}</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 font-semibold text-[var(--bv-text)]">
                      {onOpenCreator ? (
                        <button
                          type="button"
                          onClick={() => onOpenCreator(entry.userId)}
                          className="hover:text-[var(--bv-secondary)] hover:underline"
                        >
                          {entry.username}
                        </button>
                      ) : (
                        entry.username
                      )}
                    </td>
                    <td className="px-5 py-3.5 font-display text-xs text-[var(--bv-primary)]">
                      Lv.{entry.level}
                    </td>
                    <td className="px-5 py-3.5 font-display text-xs text-[var(--bv-text-muted)]">
                      {formatNumber(entry.bestScore)}
                    </td>
                    <td className="px-5 py-3.5 text-right font-display font-bold text-[var(--bv-secondary)]">
                      {formatMetric(entry)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
