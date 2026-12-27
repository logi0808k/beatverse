import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowUpRight,
  Bot,
  Crown,
  Flame,
  LogOut,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Swords,
  Trophy,
} from 'lucide-react';
import { sharedAudioEngine } from '../../lib/audioSynth';
import { PVP_EMOTES, getPlateById, getTierByLp } from '../../lib/pvpLadder';
import { formatNumber } from '../../lib/utils';
import type { PvpMatchResult } from '../../types/pvp';
import { Button } from '../ui/Button';
import { DifficultyBadge } from '../ui/Badge';

export function PvpResultModal({
  result,
  myClientId,
  lpSummary,
  onSendEmote,
  onRematch,
  onLeaveRoom,
}: {
  result: PvpMatchResult;
  myClientId: string;
  lpSummary?: {
    beforeLp: number;
    afterLp: number;
    delta: number;
    promoted: boolean;
  } | null;
  onSendEmote?: (emoteId: string) => void;
  onRematch: () => void;
  onLeaveRoom: () => void;
}) {
  const isWin = !result.isDraw && result.winnerId === myClientId;
  const outcomeTitle = result.isDraw ? 'DRAW MATCH' : isWin ? 'VICTORY' : 'DEFEAT';
  const outcomeColor = result.isDraw ? '#FFBE3B' : isWin ? '#2DE0A0' : '#FF4F7D';

  const me = result.players.find((p) => p.clientId === myClientId) ?? result.players[0];
  const opp = result.players.find((p) => p.clientId !== myClientId) ?? result.players[1];

  const [animRatio, setAnimRatio] = useState(0);

  useEffect(() => {
    sharedAudioEngine.playVictorySfx(isWin || result.isDraw);
    const start = performance.now();
    const dur = 850;
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / dur);
      setAnimRatio(1 - Math.pow(1 - p, 3));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [isWin, result.isDraw]);

  const myWins = me ? Number(result.seriesWins?.[me.clientId] || 0) : 0;
  const oppWins = opp ? Number(result.seriesWins?.[opp.clientId] || 0) : 0;
  const afterTier = lpSummary ? getTierByLp(lpSummary.afterLp) : null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#07070D]/95 px-4 py-7 backdrop-blur-2xl">
      <div className="mx-auto max-w-4xl space-y-5">
        {/* Tier Promotion Banner */}
        {lpSummary?.promoted && afterTier && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: -16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="relative overflow-hidden rounded-3xl border-2 p-5 text-center shadow-2xl"
            style={{
              background: afterTier.tier.bgGradient,
              borderColor: afterTier.tier.color,
              boxShadow: `0 0 48px ${afterTier.tier.glow}`,
            }}
          >
            <div className="inline-flex items-center gap-2 font-display text-xs font-black tracking-widest text-white/90">
              <Sparkles className="h-4 w-4 text-[#FFE066]" />
              LADDER TIER PROMOTION!
              <Sparkles className="h-4 w-4 text-[#FFE066]" />
            </div>
            <div
              className="mt-1 font-display text-3xl font-black tracking-wider"
              style={{ color: afterTier.tier.color }}
            >
              {afterTier.divisionLabel} 승급 달성!
            </div>
          </motion.div>
        )}

        <motion.div
          initial={{ opacity: 0, scale: 0.94, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          className="bv-panel overflow-hidden border-2 p-6 sm:p-8"
          style={{
            borderColor: `${outcomeColor}66`,
            boxShadow: `0 0 54px ${outcomeColor}26`,
          }}
        >
          {/* Outcome Hero Header */}
          <div className="flex flex-col items-center text-center">
            <div className="flex flex-wrap items-center justify-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/8 px-3 py-1 font-display text-[11px] font-bold tracking-wider text-[var(--bv-text-muted)]">
                <Swords className="h-3.5 w-3.5 text-[#00D9FF]" />
                {result.mode === 'ladder' ? 'LADDER RANKED RESULT' : 'OPEN VERSUS RESULT'}
              </span>
              {result.judgeMode === 'hard' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#FF1E56]/20 px-2.5 py-1 font-display text-[10px] font-extrabold text-[#FF8CA8]">
                  <ShieldAlert className="h-3 w-3" /> HARD JUDGE
                </span>
              )}
              {(myWins > 0 || oppWins > 0) && (
                <span className="rounded-full border border-[#FFE066]/35 bg-[#FFE066]/12 px-3 py-1 font-display text-[11px] font-black text-[#FFE066]">
                  SET SCORE {myWins} : {oppWins}
                </span>
              )}
            </div>

            <h1
              className="mt-3 font-display text-5xl font-black tracking-widest sm:text-6xl"
              style={{
                color: outcomeColor,
                textShadow: `0 0 32px ${outcomeColor}66`,
              }}
            >
              {outcomeTitle}
            </h1>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-sm text-[var(--bv-text-muted)]">
              <span className="font-extrabold text-[var(--bv-text)]">{result.chart.title}</span>
              <DifficultyBadge difficulty={result.chart.difficulty} />
              <span className="font-display text-xs font-bold text-[#00D9FF]">
                {result.chart.keyCount}K · {result.chart.bpm} BPM
              </span>
            </div>
          </div>

          {/* Ladder LP Delta Strip */}
          {lpSummary && afterTier && (
            <div className="mt-6 rounded-2xl border border-white/10 bg-black/35 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2.5">
                  <span
                    className="rounded-lg px-2.5 py-1 font-display text-xs font-black"
                    style={{
                      backgroundColor: `${afterTier.tier.color}22`,
                      color: afterTier.tier.color,
                    }}
                  >
                    {afterTier.divisionLabel}
                  </span>
                  <span className="font-display text-sm font-bold text-white">
                    {formatNumber(lpSummary.afterLp)} LP
                  </span>
                  <span
                    className={`inline-flex items-center gap-0.5 font-display text-xs font-black ${
                      lpSummary.delta >= 0 ? 'text-[#2DE0A0]' : 'text-[#FF7A9C]'
                    }`}
                  >
                    <ArrowUpRight
                      className={`h-3.5 w-3.5 ${lpSummary.delta < 0 ? 'rotate-90' : ''}`}
                    />
                    {lpSummary.delta >= 0 ? `+${lpSummary.delta}` : lpSummary.delta} LP
                  </span>
                </div>
                <span className="text-[11px] text-[var(--bv-text-muted)]">
                  {afterTier.lpToNext > 0
                    ? `다음 티어까지 ${afterTier.lpToNext} LP`
                    : '최상위 GRANDMASTER 티어'}
                </span>
              </div>
              <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{
                    width: `${afterTier.progressPct}%`,
                    backgroundColor: afterTier.tier.color,
                  }}
                />
              </div>
            </div>
          )}

          {/* Side-by-side DJMAX Player Cards */}
          <div className="mt-6 grid gap-4 md:grid-cols-2">
            {[
              { label: 'YOU (내 기록)', data: me, accent: '#9B6CFF' },
              { label: 'RIVAL (상대 기록)', data: opp, accent: '#00D9FF' },
            ].map(({ label, data, accent }) => {
              if (!data) return null;
              const isWinner = !result.isDraw && result.winnerId === data.clientId;
              const plate = getPlateById(data.plateId);
              const pTier = getTierByLp(data.lp || 1050);
              const totalNotes = Math.max(
                1,
                data.counts.PERFECT + data.counts.GOOD + data.counts.OFFBEAT + data.counts.MISS
              );
              const isFc =
                !data.forfeited &&
                data.counts.MISS === 0 &&
                data.counts.OFFBEAT === 0 &&
                data.counts.PERFECT + data.counts.GOOD > 0;

              return (
                <div
                  key={data.clientId}
                  className="relative rounded-3xl border-2 p-5"
                  style={{
                    background: plate.gradient,
                    borderColor: isWinner ? '#FFE066' : plate.borderColor,
                  }}
                >
                  {isWinner && (
                    <span className="absolute -top-3 right-4 inline-flex items-center gap-1 rounded-full bg-[#FFE066] px-3 py-0.5 font-display text-[10px] font-black text-[#0B0B12] shadow-lg">
                      <Crown className="h-3 w-3" /> WINNER
                    </span>
                  )}

                  <div className="flex items-center justify-between text-xs">
                    <span className="font-display text-[10px] font-black tracking-wider" style={{ color: accent }}>
                      {label}
                    </span>
                    <span
                      className="rounded px-2 py-0.5 font-display text-[10px] font-black"
                      style={{
                        backgroundColor: `${pTier.tier.color}24`,
                        color: pTier.tier.color,
                      }}
                    >
                      {pTier.divisionLabel} · {data.lp || 1050} LP
                    </span>
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold" style={{ color: plate.accentColor }}>
                        {data.title || '신입 비트러너'}
                      </div>
                      <div className="flex items-center gap-2">
                        {data.isBot && <Bot className="h-4 w-4 shrink-0 text-[#00D9FF]" />}
                        <h2 className="truncate text-xl font-black text-white">{data.username}</h2>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {isFc && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#00D9FF]/20 px-2.5 py-0.5 font-display text-[10px] font-black text-[#00D9FF]">
                          <Flame className="h-3 w-3" /> FULL COMBO
                        </span>
                      )}
                      {data.forfeited && (
                        <span className="rounded bg-[#FF4F7D]/25 px-2 py-0.5 text-[10px] font-bold text-[#FF8CA8]">
                          기권/이탈
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 space-y-2 rounded-2xl bg-black/40 p-4 text-xs">
                    <div className="flex items-baseline justify-between">
                      <span className="text-white/65">SCORE</span>
                      <span className="font-display text-3xl font-black text-white">
                        {formatNumber(Math.round(data.score * animRatio))}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-white/65">RATE (정확도)</span>
                      <span className="font-display text-sm font-extrabold text-[#00D9FF]">
                        {(data.accuracy * animRatio).toFixed(2)}%
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-white/65">MAX COMBO</span>
                      <span className="font-display text-sm font-extrabold text-[#C1A3FF]">
                        {Math.round(data.maxCombo * animRatio)}
                      </span>
                    </div>
                  </div>

                  {/* Judgement Ratio Bar + Counts */}
                  <div className="mt-3 space-y-2">
                    <div className="flex h-2 w-full overflow-hidden rounded-full bg-black/40">
                      <div
                        style={{
                          width: `${(data.counts.PERFECT / totalNotes) * 100}%`,
                          backgroundColor: '#00D9FF',
                        }}
                      />
                      <div
                        style={{
                          width: `${(data.counts.GOOD / totalNotes) * 100}%`,
                          backgroundColor: '#2DE0A0',
                        }}
                      />
                      <div
                        style={{
                          width: `${(data.counts.OFFBEAT / totalNotes) * 100}%`,
                          backgroundColor: '#FFBE3B',
                        }}
                      />
                      <div
                        style={{
                          width: `${(data.counts.MISS / totalNotes) * 100}%`,
                          backgroundColor: '#FF4F7D',
                        }}
                      />
                    </div>

                    <div className="grid grid-cols-4 gap-1.5 text-center text-[10px]">
                      <div className="rounded-xl bg-black/35 p-1.5">
                        <div className="font-bold text-[#00D9FF]">PERFECT</div>
                        <div className="font-display text-xs font-black text-white">
                          {data.counts.PERFECT}
                        </div>
                      </div>
                      <div className="rounded-xl bg-black/35 p-1.5">
                        <div className="font-bold text-[#2DE0A0]">GOOD</div>
                        <div className="font-display text-xs font-black text-white">
                          {data.counts.GOOD}
                        </div>
                      </div>
                      <div className="rounded-xl bg-black/35 p-1.5">
                        <div className="font-bold text-[#FFBE3B]">OFFBEAT</div>
                        <div className="font-display text-xs font-black text-white">
                          {data.counts.OFFBEAT}
                        </div>
                      </div>
                      <div className="rounded-xl bg-black/35 p-1.5">
                        <div className="font-bold text-[#FF4F7D]">MISS</div>
                        <div className="font-display text-xs font-black text-white">
                          {data.counts.MISS}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Score Margin & Post-Match DJ Stamp Bar */}
          <div className="mt-5 flex flex-col items-center justify-between gap-3 rounded-2xl bg-white/[0.04] px-4 py-3 sm:flex-row">
            {me && opp ? (
              <div className="flex items-center gap-2 text-xs text-[var(--bv-text-muted)]">
                <Trophy className="h-4 w-4 text-[#FFE066]" />
                <span>
                  점수 격차:{' '}
                  <strong className="font-display text-white">
                    {formatNumber(Math.abs(me.score - opp.score))}점
                  </strong>{' '}
                  ({Math.abs(me.accuracy - opp.accuracy).toFixed(2)}%p 차이)
                </span>
              </div>
            ) : (
              <div />
            )}

            {onSendEmote && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px] text-[var(--bv-text-subtle)]">인사 스탬프:</span>
                {PVP_EMOTES.slice(0, 4).map((em) => (
                  <button
                    key={em.id}
                    type="button"
                    onClick={() => {
                      sharedAudioEngine.playClickSfx(false);
                      onSendEmote(em.id);
                    }}
                    className="rounded-xl border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-bold text-white transition hover:scale-105 hover:border-white/30 hover:bg-white/15"
                  >
                    {em.emoji} {em.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <Button
              size="lg"
              className="flex-1"
              icon={<RotateCcw className="h-4 w-4" />}
              onClick={onRematch}
            >
              대기실로 돌아가 재대결 (REMATCH)
            </Button>
            <Button
              size="lg"
              variant="secondary"
              className="flex-1"
              icon={<LogOut className="h-4 w-4" />}
              onClick={onLeaveRoom}
            >
              아레나 로비로 나가기
            </Button>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
