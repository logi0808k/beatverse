import { motion } from 'framer-motion';
import { Crown, LogOut, RotateCcw, Swords, Trophy } from 'lucide-react';
import { formatNumber } from '../../lib/utils';
import type { PvpMatchResult } from '../../types/pvp';
import { Button } from '../ui/Button';
import { DifficultyBadge } from '../ui/Badge';

export function PvpResultModal({
  result,
  myClientId,
  onRematch,
  onLeaveRoom,
}: {
  result: PvpMatchResult;
  myClientId: string;
  onRematch: () => void;
  onLeaveRoom: () => void;
}) {
  const isWin = !result.isDraw && result.winnerId === myClientId;
  const outcomeTitle = result.isDraw ? 'DRAW' : isWin ? 'VICTORY!' : 'DEFEAT';
  const outcomeColor = result.isDraw ? '#FFBE3B' : isWin ? '#2DE0A0' : '#FF4F7D';

  const me = result.players.find((p) => p.clientId === myClientId) ?? result.players[0];
  const opp = result.players.find((p) => p.clientId !== myClientId) ?? result.players[1];

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#0B0B12]/95 px-4 py-8 backdrop-blur-xl">
      <div className="mx-auto max-w-3xl space-y-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.92, y: -12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          className="bv-panel overflow-hidden border-2 p-6 sm:p-8"
          style={{
            borderColor: `${outcomeColor}66`,
            boxShadow: `0 0 42px ${outcomeColor}28`,
          }}
        >
          {/* Outcome Header */}
          <div className="text-center">
            <div className="inline-flex items-center gap-2 rounded-full bg-white/6 px-3 py-1 text-xs font-semibold text-[var(--bv-text-muted)]">
              <Swords className="h-3.5 w-3.5 text-[#00D9FF]" />
              1:1 REALTIME PvP RESULT
            </div>
            <h1
              className="mt-3 font-display text-5xl font-black tracking-wider sm:text-6xl"
              style={{ color: outcomeColor }}
            >
              {outcomeTitle}
            </h1>
            <div className="mt-2 flex items-center justify-center gap-2 text-sm text-[var(--bv-text-muted)]">
              <span className="font-bold text-[var(--bv-text)]">{result.chart.title}</span>
              <DifficultyBadge difficulty={result.chart.difficulty} />
              <span className="font-display text-xs text-[#00D9FF]">{result.chart.keyCount}K</span>
            </div>
          </div>

          {/* Side-by-side Player Comparison */}
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {[
              { label: '나 (YOU)', data: me, accent: '#9B6CFF' },
              { label: '상대방 (OPPONENT)', data: opp, accent: '#00D9FF' },
            ].map(({ label, data, accent }) => {
              if (!data) return null;
              const isWinner = !result.isDraw && result.winnerId === data.clientId;
              return (
                <div
                  key={data.clientId}
                  className="relative rounded-2xl border bg-[var(--bv-bg-elevated)] p-5"
                  style={{
                    borderColor: isWinner ? '#FFE066' : 'var(--bv-border)',
                  }}
                >
                  {isWinner && (
                    <span className="absolute -top-3 right-4 inline-flex items-center gap-1 rounded-full bg-[#FFE066] px-2.5 py-0.5 text-[10px] font-black text-[#0B0B12]">
                      <Crown className="h-3 w-3" /> WINNER
                    </span>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold tracking-wider" style={{ color: accent }}>
                      {label}
                    </span>
                    <span className="font-display text-xs text-[var(--bv-text-subtle)]">
                      Lv.{data.level}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <h2 className="truncate text-lg font-extrabold text-[var(--bv-text)]">
                      {data.username}
                    </h2>
                    {data.forfeited && (
                      <span className="rounded bg-[#FF4F7D]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#FF7A9C]">
                        기권/이탈
                      </span>
                    )}
                  </div>

                  <div className="mt-4 space-y-2 rounded-xl bg-black/30 p-3.5 text-xs">
                    <div className="flex items-baseline justify-between">
                      <span className="text-[var(--bv-text-muted)]">최종 점수</span>
                      <span className="font-display text-2xl font-black text-[var(--bv-text)]">
                        {formatNumber(data.score)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--bv-text-muted)]">정확도</span>
                      <span className="font-display font-bold text-[#00D9FF]">
                        {data.accuracy.toFixed(2)}%
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--bv-text-muted)]">최고 콤보</span>
                      <span className="font-display font-bold text-[#C1A3FF]">
                        {data.maxCombo}
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-4 gap-1.5 text-center text-[10px]">
                    <div className="rounded-lg bg-black/25 p-1.5">
                      <div className="text-[#00D9FF]">PERF</div>
                      <div className="font-display font-bold text-[var(--bv-text)]">
                        {data.counts.PERFECT}
                      </div>
                    </div>
                    <div className="rounded-lg bg-black/25 p-1.5">
                      <div className="text-[#2DE0A0]">GOOD</div>
                      <div className="font-display font-bold text-[var(--bv-text)]">
                        {data.counts.GOOD}
                      </div>
                    </div>
                    <div className="rounded-lg bg-black/25 p-1.5">
                      <div className="text-[#FFBE3B]">OFF</div>
                      <div className="font-display font-bold text-[var(--bv-text)]">
                        {data.counts.OFFBEAT}
                      </div>
                    </div>
                    <div className="rounded-lg bg-black/25 p-1.5">
                      <div className="text-[#FF4F7D]">MISS</div>
                      <div className="font-display font-bold text-[var(--bv-text)]">
                        {data.counts.MISS}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {me && opp && (
            <div className="mt-5 flex items-center justify-center gap-2 text-xs text-[var(--bv-text-muted)]">
              <Trophy className="h-4 w-4 text-[#FFE066]" />
              <span>
                점수 차이:{' '}
                <strong className="font-display text-[var(--bv-text)]">
                  {formatNumber(Math.abs(me.score - opp.score))}점
                </strong>
              </span>
            </div>
          )}

          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <Button
              size="lg"
              className="flex-1"
              icon={<RotateCcw className="h-4 w-4" />}
              onClick={onRematch}
            >
              대기실로 돌아가 재대결
            </Button>
            <Button
              size="lg"
              variant="secondary"
              className="flex-1"
              icon={<LogOut className="h-4 w-4" />}
              onClick={onLeaveRoom}
            >
              PvP 로비로 나가기
            </Button>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
