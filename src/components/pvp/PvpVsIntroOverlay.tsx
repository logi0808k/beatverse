import { motion } from 'framer-motion';
import {
  Bot,
  CheckCircle2,
  Dices,
  Flame,
  Loader2,
  ShieldAlert,
  Swords,
  Volume2,
} from 'lucide-react';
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
  audioPrimed = false,
  onUnlockAudio,
}: {
  chart: PvpChartSummary;
  mode: PvpRoomMode;
  judgeMode: PvpJudgeMode;
  rouletteWinner?: 'host' | 'guest' | null;
  me?: PvpPlayerState;
  opponent?: PvpPlayerState;
  myLoaded: boolean;
  audioPrimed?: boolean;
  onUnlockAudio?: () => void;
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
    <div
      onClick={() => onUnlockAudio?.()}
      className="fixed inset-0 z-[60] flex h-[100dvh] flex-col items-center justify-center overflow-y-auto bg-[#07070D] px-3 py-5 select-none sm:px-4 sm:py-6"
    >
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

      <div className="relative z-10 my-auto w-full max-w-5xl space-y-4 sm:space-y-6">
        {/* Top Match Type Header */}
        <motion.div
          initial={{ opacity: 0, y: -18 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-wrap items-center justify-center gap-2 text-center"
        >
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00D9FF]/50 bg-[#00D9FF]/15 px-3.5 py-1 font-display text-[11px] font-black tracking-widest text-[#00D9FF] shadow-[0_0_24px_rgba(0,217,255,0.3)] sm:px-4 sm:text-xs">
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
        <div className="grid items-center gap-3 sm:gap-5 md:grid-cols-[1fr_auto_1fr]">
          {players.map(({ data, side, loaded }, idx) => {
            const name = data?.username || (idx === 0 ? 'PLAYER 1' : 'CHALLENGER');
            const lp = data?.lp ?? 1050;
            const tierInfo = getTierByLp(lp);
            const plate = getPlateById(data?.plateId);

            return (
              <motion.div
                key={side}
                initial={{ opacity: 0, x: side === 'left' ? -50 : 50 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ type: 'spring', stiffness: 300, damping: 26 }}
                style={{
                  background: plate.gradient,
                  borderColor: plate.borderColor,
                  boxShadow: `0 0 32px ${tierInfo.tier.glow}`,
                }}
                className="relative overflow-hidden rounded-2xl border-2 p-3.5 backdrop-blur-xl sm:rounded-3xl sm:p-6"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-display text-lg font-black text-white shadow-lg sm:h-14 sm:w-14 sm:rounded-2xl sm:text-xl"
                      style={{ background: tierInfo.tier.bgGradient }}
                    >
                      {data?.isBot ? (
                        <Bot className="h-6 w-6 text-[#00D9FF] sm:h-7 sm:w-7" />
                      ) : (
                        name.slice(0, 1).toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0">
                      <div
                        className="truncate text-[10px] font-bold tracking-wider sm:text-[11px]"
                        style={{ color: plate.accentColor }}
                      >
                        {data?.title || '신입 비트러너'}
                      </div>
                      <div className="truncate text-base font-black text-white sm:text-xl">
                        {name}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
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

                <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-2.5 text-xs sm:mt-5 sm:pt-3">
                  <span className="font-display text-[10px] text-white/60 sm:text-[11px]">
                    {side === 'left' ? 'YOU · PLAYER SLOT' : 'RIVAL · OPPONENT SLOT'}
                  </span>
                  {loaded ? (
                    <span className="inline-flex items-center gap-1 font-display text-[11px] font-extrabold text-[#2DE0A0] sm:text-xs">
                      <CheckCircle2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> SYNC READY
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 font-display text-[11px] font-bold text-[#FFE066] sm:text-xs">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> LOADING...
                    </span>
                  )}
                </div>
              </motion.div>
            );
          })}
        </div>

        {/* Center VS Stage Track Card */}
        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.08, type: 'spring', stiffness: 320, damping: 24 }}
          className="mx-auto flex max-w-xl items-center gap-3.5 rounded-2xl border border-white/15 bg-black/55 p-3.5 text-left shadow-2xl backdrop-blur-xl sm:gap-4 sm:rounded-3xl sm:p-5"
        >
          <div className="relative h-16 w-24 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-[#151521] sm:h-20 sm:w-32 sm:rounded-2xl">
            {chart.thumbnailUrl ? (
              <img src={chart.thumbnailUrl} alt={chart.title} className="h-full w-full object-cover" />
            ) : (
              <div className="bv-gradient-bg flex h-full w-full items-center justify-center">
                <Flame className="h-6 w-6 text-white sm:h-7 sm:w-7" />
              </div>
            )}
            <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 font-display text-[10px] font-black text-[#00D9FF]">
              {chart.keyCount}K
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-display text-[10px] font-extrabold tracking-widest text-[#C1A3FF]">
                STAGE TRACK
              </span>
              <DifficultyBadge difficulty={chart.difficulty} />
              <span className="font-display text-[11px] font-bold text-[#00D9FF] sm:text-xs">
                {chart.bpm} BPM · {chart.noteCount} NOTES
              </span>
            </div>
            <h2 className="mt-0.5 truncate text-lg font-black text-white sm:mt-1 sm:text-2xl">
              {chart.title}
            </h2>
            <p className="truncate text-xs text-white/65">{chart.artist}</p>
          </div>
        </motion.div>

        {/* Mobile Audio Gesture Unlock Pill (ensures iOS Safari / Android Chrome plays PvP music!) */}
        {onUnlockAudio && (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onUnlockAudio();
              }}
              className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-bold transition active:scale-95 ${
                audioPrimed
                  ? 'border-[#2DE0A0]/45 bg-[#2DE0A0]/15 text-[#2DE0A0]'
                  : 'border-[#00D9FF]/55 bg-[#00D9FF]/18 text-[#00D9FF] shadow-[0_0_24px_rgba(0,217,255,0.28)]'
              }`}
            >
              {audioPrimed ? (
                <>
                  <CheckCircle2 className="h-4 w-4" /> 사운드 준비 완료
                </>
              ) : (
                <>
                  <Volume2 className="h-4 w-4 animate-pulse" /> 화면 터치로 대전 음악 활성화
                </>
              )}
            </button>
          </div>
        )}

        <p className="text-center font-display text-[11px] tracking-widest text-white/55 sm:text-xs">
          SYNCHRONIZING AUDIO & NOTE TIMELINE FOR SIMULTANEOUS START...
        </p>
      </div>
    </div>
  );
}
