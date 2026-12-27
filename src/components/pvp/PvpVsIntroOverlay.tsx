import { motion } from 'framer-motion';
import { Bot, CheckCircle2, Dices, Flame, Loader2, ShieldAlert, Swords } from 'lucide-react';
import { getPlateById, getTierByLp } from '../../lib/pvpLadder';
import type { PvpChartSummary, PvpJudgeMode, PvpPlayerState, PvpRoomMode } from '../../types/pvp';
import { DifficultyBadge } from '../ui/Badge';

export function PvpVsIntroOverlay({
  chart,
  mode,
  judgeMode,
  rouletteWinner,
  me,
  opponent,
  myLoaded,
}: {
  chart: PvpChartSummary;
  mode: PvpRoomMode;
  judgeMode: PvpJudgeMode;
  rouletteWinner?: 'host' | 'guest' | null;
  me?: PvpPlayerState;
  opponent?: PvpPlayerState;
  myLoaded: boolean;
}) {
  const players: { data?: PvpPlayerState; side: 'left' | 'right'; loaded: boolean }[] = [
    { data: me, side: 'left', loaded: myLoaded || Boolean(me?.loaded) },
    {
      data: opponent,
      side: 'right',
      loaded: Boolean(opponent?.loaded || opponent?.isBot),
    },
  ];

  return (
    <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center overflow-hidden bg-[#07070D] px-4 select-none">
      {/* Ambient Cyber Backdrop + Blurred Jacket */}
      {chart.thumbnailUrl && (
        <img
          src={chart.thumbnailUrl}
          alt=""
          className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-2xl"
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(155,108,255,0.22)_0%,rgba(7,7,13,0.94)_70%)]" />

      {/* Diagonal Speed Lines */}
      <div
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            'repeating-linear-gradient(-32deg, transparent, transparent 24px, rgba(0,217,255,0.14) 24px, rgba(0,217,255,0.14) 25px)',
        }}
      />

      <div className="relative z-10 w-full max-w-5xl space-y-7">
        {/* Top Match Type Header */}
        <motion.div
          initial={{ opacity: 0, y: -18 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-wrap items-center justify-center gap-2.5 text-center"
        >
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00D9FF]/50 bg-[#00D9FF]/15 px-4 py-1 font-display text-xs font-black tracking-widest text-[#00D9FF] shadow-[0_0_24px_rgba(0,217,255,0.3)]">
            <Swords className="h-3.5 w-3.5" />
            {mode === 'ladder' ? 'DJ ARENA · LADDER MATCH' : 'DJ ARENA · OPEN VERSUS'}
          </span>
          {judgeMode === 'hard' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#FF3B6B]/55 bg-[#FF1E56]/20 px-3 py-1 font-display text-[11px] font-black tracking-wider text-[#FF8CA8]">
              <ShieldAlert className="h-3.5 w-3.5" /> HARD JUDGEMENT
            </span>
          )}
          {rouletteWinner && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#FFE066]/45 bg-[#FFE066]/15 px-3 py-1 text-[11px] font-bold text-[#FFE066]">
              <Dices className="h-3.5 w-3.5" />
              {rouletteWinner === 'guest' ? '챌린저 추천곡 당첨!' : '메인 스테이지 선곡'}
            </span>
          )}
        </motion.div>

        {/* Split-Screen VS Battle Plates */}
        <div className="grid items-center gap-5 md:grid-cols-[1fr_auto_1fr]">
          {players.map(({ data, side, loaded }, idx) => {
            const name = data?.username || (idx === 0 ? 'PLAYER 1' : 'CHALLENGER');
            const lp = data?.lp ?? 1050;
            const tierInfo = getTierByLp(lp);
            const plate = getPlateById(data?.plateId);

            return (
              <motion.div
                key={side}
                initial={{ opacity: 0, x: side === 'left' ? -70 : 70 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ type: 'spring', stiffness: 300, damping: 26 }}
                style={{
                  background: plate.gradient,
                  borderColor: plate.borderColor,
                  boxShadow: `0 0 36px ${tierInfo.tier.glow}`,
                }}
                className="relative overflow-hidden rounded-3xl border-2 p-6 backdrop-blur-xl"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3.5">
                    <div
                      className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl font-display text-xl font-black text-white shadow-lg"
                      style={{ background: tierInfo.tier.bgGradient }}
                    >
                      {data?.isBot ? <Bot className="h-7 w-7 text-[#00D9FF]" /> : name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold tracking-wider" style={{ color: plate.accentColor }}>
                        {data?.title || '신입 비트러너'}
                      </div>
                      <div className="truncate text-xl font-black text-white">{name}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className="rounded-md px-2 py-0.5 font-display text-[10px] font-black"
                          style={{
                            backgroundColor: `${tierInfo.tier.color}24`,
                            color: tierInfo.tier.color,
                          }}
                        >
                          {tierInfo.divisionLabel} · {lp} LP
                        </span>
                        <span className="font-display text-white/65">Lv.{data?.level ?? 1}</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-white/10 pt-3 text-xs">
                  <span className="font-display text-[11px] text-white/60">
                    {side === 'left' ? 'YOU · PLAYER SLOT' : 'RIVAL · OPPONENT SLOT'}
                  </span>
                  {loaded ? (
                    <span className="inline-flex items-center gap-1 font-display text-xs font-extrabold text-[#2DE0A0]">
                      <CheckCircle2 className="h-4 w-4" /> SYNC READY
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 font-display text-xs font-bold text-[#FFE066]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> LOADING...
                    </span>
                  )}
                </div>
              </motion.div>
            );
          })}
        </div>

        {/* Center VS Lightning Badge + Stage Track Card */}
        <motion.div
          initial={{ opacity: 0, scale: 0.85 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.08, type: 'spring', stiffness: 320, damping: 24 }}
          className="mx-auto flex max-w-xl flex-col items-center gap-4 rounded-3xl border border-white/15 bg-black/55 p-5 text-center shadow-2xl backdrop-blur-xl sm:flex-row sm:text-left"
        >
          <div className="relative h-20 w-32 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-[#151521]">
            {chart.thumbnailUrl ? (
              <img src={chart.thumbnailUrl} alt={chart.title} className="h-full w-full object-cover" />
            ) : (
              <div className="bv-gradient-bg flex h-full w-full items-center justify-center">
                <Flame className="h-7 w-7 text-white" />
              </div>
            )}
            <span className="absolute bottom-1.5 right-1.5 rounded bg-black/75 px-1.5 py-0.5 font-display text-[10px] font-black text-[#00D9FF]">
              {chart.keyCount}K
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
              <span className="font-display text-[10px] font-extrabold tracking-widest text-[#C1A3FF]">
                STAGE TRACK
              </span>
              <DifficultyBadge difficulty={chart.difficulty} />
              <span className="font-display text-xs font-bold text-[#00D9FF]">
                {chart.bpm} BPM · {chart.noteCount} NOTES
              </span>
            </div>
            <h2 className="mt-1 truncate text-2xl font-black text-white">{chart.title}</h2>
            <p className="truncate text-xs text-white/65">{chart.artist}</p>
          </div>
        </motion.div>

        <p className="text-center font-display text-xs tracking-widest text-white/55">
          SYNCHRONIZING AUDIO & NOTE TIMELINE FOR SIMULTANEOUS START...
        </p>
      </div>
    </div>
  );
}
