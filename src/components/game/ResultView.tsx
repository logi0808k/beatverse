import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  AlertOctagon,
  Award,
  CheckCircle2,
  HeartCrack,
  Home,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trophy,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useSettings } from '../../contexts/SettingsContext';
import { useToast } from '../../contexts/ToastContext';
import { ACHIEVEMENTS } from '../../lib/achievements';
import { sharedAudioEngine } from '../../lib/audioSynth';
import { computePostPlayOffsetSuggestion } from '../../lib/calibration';
import { useDeviceMode } from '../../lib/device';
import { loadDismissedChartIds } from '../../lib/localStore';
import { getLevelStateFromTotalXp } from '../../lib/progression';
import { getPostPlayRecommendations } from '../../lib/recommendations';
import { getSkinById } from '../../lib/skins';
import { formatNumber } from '../../lib/utils';
import type { Chart, PlayResult } from '../../types/game';
import { Button } from '../ui/Button';
import { ChartArtwork } from '../ui/ChartArtwork';
import { DifficultyBadge } from '../ui/Badge';
import { ProgressBar } from '../ui/ProgressBar';
import { PostPlayFeedbackCard } from '../beta/PostPlayFeedbackCard';
import { AutoCalibrationModal } from './AutoCalibrationModal';
import { HitTimingGraph } from './HitTimingGraph';

export function ResultView({
  result,
  chart = null,
  totalXpAfter,
  allCharts = [],
  onPlayRecommended,
  onRetry,
  onBackHome,
}: {
  result: PlayResult;
  chart?: Chart | null;
  totalXpAfter: number;
  allCharts?: Chart[];
  onPlayRecommended?: (chart: Chart) => void;
  onRetry: () => void;
  onBackHome: () => void;
}) {
  const { settings, updateSettings, persistToRemote } = useSettings();
  const { user } = useAuth();
  const { pushToast } = useToast();
  const { isMobileUi } = useDeviceMode();
  const [displayScore, setDisplayScore] = useState(0);
  const [displayAcc, setDisplayAcc] = useState(0);
  const [displayCombo, setDisplayCombo] = useState(0);
  const [offsetApplied, setOffsetApplied] = useState(false);
  const [calibModalOpen, setCalibModalOpen] = useState(false);

  const hitSamples =
    result.counts.PERFECT + result.counts.GOOD + result.counts.OFFBEAT;
  const offsetSuggestion = useMemo(
    () =>
      computePostPlayOffsetSuggestion({
        meanSignedErrorMs: result.meanSignedErrorMs,
        hitSamples,
        currentAudioOffsetMs: settings.audioOffsetMs,
        currentJudgeOffsetMs: settings.judgeOffsetMs,
      }),
    [
      hitSamples,
      result.meanSignedErrorMs,
      settings.audioOffsetMs,
      settings.judgeOffsetMs,
    ]
  );

  const handleApplyQuickOffset = async () => {
    const patch = {
      audioOffsetMs: offsetSuggestion.nextAudioOffsetMs,
      judgeOffsetMs: offsetSuggestion.nextJudgeOffsetMs,
    };
    updateSettings(patch);
    setOffsetApplied(true);
    if (user) {
      await persistToRemote(user.id, { ...settings, ...patch }).catch(() => {});
    }
    pushToast(
      'success',
      '플레이 기록 기반 자동 보정 완료',
      `오디오 ${patch.audioOffsetMs}ms · 키 입력 판정 ${patch.judgeOffsetMs}ms`
    );
  };

  // Smooth counting animation for final score, accuracy & max combo (+ crisp digital roll-up ticks)
  useEffect(() => {
    const start = performance.now();
    const duration = 920;
    let raf = 0;
    let lastTickAt = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const ease = 1 - Math.pow(1 - p, 3);
      setDisplayScore(Math.round(result.score * ease));
      setDisplayAcc(Math.round(result.accuracy * ease * 100) / 100);
      setDisplayCombo(Math.round(result.maxCombo * ease));
      if (p < 0.96 && result.score > 0 && now - lastTickAt >= 78) {
        lastTickAt = now;
        sharedAudioEngine.playResultTickSfx();
      }
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [result.score, result.accuracy, result.maxCombo]);

  // Desktop keyboard shortcuts on Result Screen: R = Retry, Esc = Back to Hub
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (calibModalOpen || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;

      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        sharedAudioEngine.playClickSfx(true);
        onRetry();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        sharedAudioEngine.playUiNavSfx();
        onBackHome();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [calibModalOpen, onBackHome, onRetry]);

  const lvlState = getLevelStateFromTotalXp(totalXpAfter);
  const isTestPlay = Boolean(result.isTestPlay);
  const leveledUp = !isTestPlay && result.levelAfter > result.levelBefore;
  const isStageOut = Boolean(result.failed);
  const reachedPct = Math.max(
    0,
    Math.min(100, Math.round((result.progressRatio ?? 0) * 100))
  );

  const gradeColor = isStageOut
    ? '#FF2A5F'
    : result.grade === 'S+'
      ? '#FFE066'
      : result.grade === 'S'
        ? '#00D9FF'
        : result.grade === 'A'
          ? '#9B6CFF'
          : result.grade === 'B'
            ? '#2DE0A0'
            : result.grade === 'C'
              ? '#FFBE3B'
              : '#FF4F7D';

  const diffFromBest =
    result.previousBestScore !== null ? result.score - result.previousBestScore : null;

  const nextRecommendations = useMemo(
    () =>
      getPostPlayRecommendations({
        result,
        allCharts,
        dismissedChartIds: loadDismissedChartIds(),
        limit: 3,
      }),
    [allCharts, result]
  );

  return (
    <div
      data-smooth-scroll-lock="true"
      className={
        isMobileUi
          ? 'fixed inset-0 z-50 h-[100dvh] overflow-y-auto px-3 py-5 pb-[max(2rem,env(safe-area-inset-bottom))] backdrop-blur-xl'
          : 'fixed inset-0 z-50 overflow-y-auto px-4 py-8 backdrop-blur-xl'
      }
      style={{
        background: isStageOut
          ? 'radial-gradient(ellipse at top, rgba(255, 24, 68, 0.24) 0%, rgba(9, 10, 16, 0.97) 58%)'
          : 'rgba(9, 11, 18, 0.94)',
      }}
    >
      {/* Atmospheric Blurred Song Jacket Backdrop */}
      {chart && (
        <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
          <ChartArtwork
            chart={chart}
            alt=""
            className="h-full w-full scale-110 opacity-30 blur-2xl"
          />
          <div
            className="absolute inset-0"
            style={{
              background: isStageOut
                ? 'radial-gradient(ellipse at top, rgba(255, 24, 68, 0.22) 0%, rgba(8, 10, 16, 0.92) 62%)'
                : 'linear-gradient(180deg, rgba(8, 10, 16, 0.72) 0%, rgba(8, 10, 16, 0.88) 55%, rgba(8, 10, 16, 0.96) 100%)',
            }}
          />
        </div>
      )}

      <div className="relative z-10 mx-auto max-w-3xl space-y-6">
        {/* Dedicated STAGE OUT / FAILED Hero Banner (Rhythm Plus V2 inspired) */}
        {isStageOut && (
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: -16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="relative overflow-hidden rounded-3xl border border-[#FF3B6B]/55 bg-gradient-to-r from-[#2A0B16] via-[#400E20] to-[#260A15] p-6 text-center shadow-[0_0_50px_rgba(255,30,86,0.32)]"
          >
            <div className="relative z-10 flex flex-col items-center gap-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#FF4F7D]/50 bg-[#FF1E56]/25 px-3.5 py-1 font-display text-xs font-extrabold tracking-widest text-[#FF8CA8]">
                <HeartCrack className="h-4 w-4 text-[#FF3B6B]" />
                HEALTH DEPLETED · GAME OVER
              </div>
              <div className="font-display text-4xl font-black tracking-wider text-white drop-shadow-[0_0_24px_rgba(255,42,95,0.8)] sm:text-5xl">
                STAGE OUT
              </div>
              <p className="text-xs text-white/80">
                연속 MISS로 체력이 모두 소진되어 곡의{' '}
                <strong className="font-display text-[#FF8CA8]">{reachedPct}%</strong> 지점에서 아웃되었습니다.
              </p>
              <div className="mt-2 w-full max-w-md space-y-1">
                <div className="flex justify-between text-[10px] font-semibold text-white/60">
                  <span>진행률</span>
                  <span className="font-display text-[#FF8CA8]">{reachedPct}% / 100%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-black/50">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#FF1E56] to-[#FF7A9C]"
                    style={{ width: `${reachedPct}%` }}
                  />
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {/* Level-Up Banner */}
        {leveledUp && (
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="relative overflow-hidden rounded-2xl border border-[#EAB308]/45 bg-[#15130C] p-5 text-center"
          >
            <div className="relative z-10 flex flex-col items-center gap-1">
              <div className="font-display text-xs font-bold tracking-widest text-[#EAB308]">
                LEVEL UP
              </div>
              <div className="font-display text-3xl font-black text-white">
                Lv.{result.levelBefore} → Lv.{result.levelAfter}
              </div>
              {result.unlockedSkins.length > 0 && (
                <p className="mt-1 text-xs font-medium text-white/80">
                  해금된 스킨: {result.unlockedSkins.map((id) => getSkinById(id).name).join(', ')}
                </p>
              )}
            </div>
          </motion.div>
        )}

        {/* Main Result Card */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className={`bv-panel overflow-hidden p-6 sm:p-8 ${
            isStageOut ? 'border-[#FF3B6B]/45' : ''
          }`}
        >
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--bv-border)] pb-5">
            <div className="flex min-w-0 flex-1 items-center gap-4">
              {chart && (
                <ChartArtwork
                  chart={chart}
                  alt={result.chartTitle}
                  className="hidden h-18 w-18 shrink-0 rounded-2xl border border-white/15 shadow-lg sm:block"
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {isTestPlay && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-white">
                      TEST PLAY · 점수 미반영
                    </span>
                  )}
                  {isStageOut ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#FF1E56]/20 px-3 py-1 text-xs font-extrabold text-[#FF6B8B]">
                      <AlertOctagon className="h-3.5 w-3.5" /> STAGE OUT (체력 소진)
                    </span>
                  ) : result.cleared ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#2DE0A0]/15 px-3 py-1 text-xs font-bold text-[#2DE0A0]">
                      <CheckCircle2 className="h-3.5 w-3.5" /> CLEAR
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#FF4F7D]/15 px-3 py-1 text-xs font-bold text-[#FF4F7D]">
                      <XCircle className="h-3.5 w-3.5" /> FAILED
                    </span>
                  )}
                  {result.allPerfect && (
                    <span className="rounded-full bg-[#FFE066]/20 px-3 py-1 font-display text-xs font-extrabold text-[#FFE066]">
                      ALL PERFECT
                    </span>
                  )}
                  {result.fullCombo && !result.allPerfect && (
                    <span className="rounded-full bg-[#00D9FF]/20 px-3 py-1 font-display text-xs font-extrabold text-[#00D9FF]">
                      FULL COMBO
                    </span>
                  )}
                  <DifficultyBadge difficulty={result.difficulty} />
                  <span className="font-display text-xs font-bold text-[var(--bv-text-muted)]">
                    {result.keyCount}K
                  </span>
                </div>
                <h1 className="mt-2 truncate text-2xl font-extrabold text-[var(--bv-text)]">
                  {result.chartTitle}
                </h1>
                <p className="truncate text-sm text-[var(--bv-text-muted)]">{result.artist}</p>
              </div>
            </div>

            <motion.div
              initial={{ scale: 0.45, rotate: -10, opacity: 0 }}
              animate={{ scale: 1, rotate: 0, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 360, damping: 18, delay: 0.14 }}
              className="relative flex h-20 w-20 items-center justify-center overflow-hidden rounded-2xl border-2 font-display text-4xl font-black"
              style={{
                borderColor: gradeColor,
                color: gradeColor,
                boxShadow: `0 0 28px ${gradeColor}44`,
                backgroundColor: `${gradeColor}14`,
              }}
            >
              {!isStageOut && (result.grade === 'S+' || result.grade === 'S' || result.fullCombo) && (
                <span className="bv-grade-sheen pointer-events-none absolute inset-0" />
              )}
              <span className="relative z-10">{isStageOut ? 'OUT' : result.grade}</span>
            </motion.div>
          </div>

          {/* Primary KPIs */}
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.08, duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
              className="rounded-2xl bg-black/30 p-4"
            >
              <div className="text-xs text-[var(--bv-text-muted)]">최종 점수</div>
              {isTestPlay ? (
                <>
                  <div className="mt-1 font-display text-2xl font-extrabold text-white/65">
                    미반영
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--bv-text-subtle)]">
                    테스트 플레이 — 점수 미지급
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-1 font-display text-3xl font-extrabold text-[var(--bv-text)] bv-tabular">
                    {formatNumber(displayScore)}
                  </div>
                  <div className="mt-1 text-[11px]">
                    {result.isNewBest ? (
                      <span className="font-bold text-[#FFE066]">NEW BEST RECORD!</span>
                    ) : diffFromBest !== null ? (
                      <span className="text-[var(--bv-text-subtle)]">
                        이전 최고 대비{' '}
                        {diffFromBest >= 0 ? `+${formatNumber(diffFromBest)}` : formatNumber(diffFromBest)}
                      </span>
                    ) : null}
                  </div>
                </>
              )}
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.14, duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
              className="rounded-2xl bg-black/30 p-4"
            >
              <div className="text-xs text-[var(--bv-text-muted)]">정확도</div>
              <div className="mt-1 font-display text-3xl font-extrabold text-[#00D9FF] bv-tabular">
                {displayAcc.toFixed(2)}%
              </div>
              <div className="mt-1 text-[11px] text-[var(--bv-text-subtle)]">
                판정 총 {result.totalJudgements}회
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2, duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
              className="rounded-2xl bg-black/30 p-4"
            >
              <div className="text-xs text-[var(--bv-text-muted)]">최고 콤보</div>
              <div className="mt-1 font-display text-3xl font-extrabold text-[#C1A3FF] bv-tabular">
                {displayCombo}
              </div>
              <div className="mt-1 text-[11px] text-[var(--bv-text-subtle)]">
                {result.fullCombo ? 'MISS 없이 완벽 완주!' : `MISS ${result.counts.MISS}회`}
                {typeof result.avgAbsErrorMs === 'number' && result.avgAbsErrorMs > 0 && (
                  <span> · 평균 오차 {result.avgAbsErrorMs.toFixed(1)}ms</span>
                )}
              </div>
            </motion.div>
          </div>

          {result.hitTimeline && result.hitTimeline.length > 0 ? (
            <HitTimingGraph
              points={result.hitTimeline}
              windows={settings.judgementWindows}
              unstableRate={result.unstableRate}
              avgAbsErrorMs={result.avgAbsErrorMs}
              meanSignedErrorMs={result.meanSignedErrorMs}
              fastCount={result.fastCount}
              lateCount={result.lateCount}
              totalHits={hitSamples}
            />
          ) : (
            (typeof result.fastCount === 'number' || typeof result.lateCount === 'number') && (() => {
              const fastC = result.fastCount ?? 0;
              const lateC = result.lateCount ?? 0;
              const onTimeC = Math.max(0, hitSamples - fastC - lateC);
              const totalTimed = Math.max(1, fastC + onTimeC + lateC);
              const fastPct = (fastC / totalTimed) * 100;
              const onTimePct = (onTimeC / totalTimed) * 100;
              const latePct = (lateC / totalTimed) * 100;
              const meanSigned = result.meanSignedErrorMs ?? 0;
              const markerPct = Math.max(6, Math.min(94, 50 + (meanSigned / 120) * 44));
              return (
                <div className="mt-4 space-y-2 rounded-2xl border border-white/[0.06] bg-black/25 px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--bv-text-muted)]">
                    <div className="flex items-center gap-3 bv-tabular">
                      <span>
                        FAST <strong className="font-display text-[#38BDF8]">{fastC}</strong>
                      </span>
                      <span className="h-3 w-px bg-white/15" />
                      <span>
                        ON-TIME <strong className="font-display text-[#34D399]">{onTimeC}</strong>
                      </span>
                      <span className="h-3 w-px bg-white/15" />
                      <span>
                        LATE <strong className="font-display text-[#FBBF24]">{lateC}</strong>
                      </span>
                    </div>
                    {typeof result.avgAbsErrorMs === 'number' && (
                      <span className="bv-tabular">
                        평균 타이밍 오차{' '}
                        <strong className="font-display text-[var(--bv-text)]">
                          {result.avgAbsErrorMs.toFixed(1)}ms
                        </strong>
                      </span>
                    )}
                  </div>
                  <div className="relative flex h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${fastPct}%` }}
                      transition={{ duration: 0.65, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
                      className="h-full bg-[#38BDF8]/80"
                    />
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${onTimePct}%` }}
                      transition={{ duration: 0.65, delay: 0.24, ease: [0.22, 1, 0.36, 1] }}
                      className="h-full bg-[#34D399]/80"
                    />
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${latePct}%` }}
                      transition={{ duration: 0.65, delay: 0.3, ease: [0.22, 1, 0.36, 1] }}
                      className="h-full bg-[#FBBF24]/80"
                    />
                    <span
                      className="pointer-events-none absolute top-0 bottom-0 w-[2px] -translate-x-1/2 bg-white shadow"
                      style={{ left: `${markerPct}%` }}
                    />
                  </div>
                </div>
              );
            })()
          )}

          {/* Post-Play Automatic Keyboard Offset Recommendation */}
          {offsetSuggestion.shouldSuggest && !offsetApplied && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#00D9FF]/35 bg-[#00D9FF]/10 px-4 py-3 text-xs">
              <div className="flex items-start gap-2.5">
                <Activity className="mt-0.5 h-4 w-4 shrink-0 text-[#00D9FF]" />
                <div>
                  <span className="font-bold text-white">
                    키보드 입력이 평균{' '}
                    {offsetSuggestion.direction === 'LATE'
                      ? `${offsetSuggestion.adjustMs}ms 늦게(LATE)`
                      : `${Math.abs(offsetSuggestion.adjustMs)}ms 빠르게(FAST)`}{' '}
                    감지되었습니다.
                  </span>
                  <p className="mt-0.5 text-[11px] text-white/75">
                    원클릭 자동 보정을 적용하면 다음 판부터 입력 딜레이 없이 정확한 PERFECT 타이밍으로 플레이할 수 있습니다.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={handleApplyQuickOffset}>
                  자동 보정 적용 ({offsetSuggestion.adjustMs > 0 ? `+${offsetSuggestion.adjustMs}` : offsetSuggestion.adjustMs}ms)
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setCalibModalOpen(true)}>
                  정밀 측정 마법사
                </Button>
              </div>
            </div>
          )}

          {/* Judgement Breakdown with animated ratio bars */}
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: 'PERFECT', val: result.counts.PERFECT, color: '#00D9FF', weight: '100%' },
              { label: 'GOOD', val: result.counts.GOOD, color: '#2DE0A0', weight: '70%' },
              { label: 'OFFBEAT', val: result.counts.OFFBEAT, color: '#FFBE3B', weight: '30%' },
              { label: 'MISS', val: result.counts.MISS, color: '#FF4F7D', weight: '0%' },
            ].map((row, idx) => {
              const totalJ = Math.max(1, result.totalJudgements);
              const sharePct = Math.round((row.val / totalJ) * 1000) / 10;
              return (
                <motion.div
                  key={row.label}
                  initial={{ opacity: 0, y: 12, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{
                    delay: 0.16 + idx * 0.055,
                    duration: 0.34,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className="rounded-2xl border border-white/6 bg-[var(--bv-bg-elevated)] p-3.5 text-center"
                >
                  <div className="font-display text-[11px] font-bold" style={{ color: row.color }}>
                    {row.label}
                  </div>
                  <div className="mt-1 font-display text-2xl font-extrabold text-[var(--bv-text)] bv-tabular">
                    {row.val}
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.min(100, sharePct)}%` }}
                      transition={{
                        delay: 0.28 + idx * 0.06,
                        duration: 0.65,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                      className="h-full rounded-full"
                      style={{ backgroundColor: row.color }}
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--bv-text-subtle)] bv-tabular">
                    <span>{sharePct.toFixed(1)}%</span>
                    <span>가중치 {row.weight}</span>
                  </div>
                </motion.div>
              );
            })}
          </div>

          {/* XP & Level Progression (suppressed on Studio test play) */}
          {isTestPlay ? (
            <div className="mt-6 flex items-center gap-2.5 rounded-2xl border border-white/10 bg-black/30 px-4 py-3.5 text-xs text-white/70">
              <ShieldAlert className="h-4 w-4 shrink-0 text-white/55" />
              <span>
                스튜디오 테스트 플레이 결과는 점수, 경험치, 최고 기록, 업적 및 랭킹에 반영되지
                않습니다.
              </span>
            </div>
          ) : (
            <div className="mt-6 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Trophy className="h-4 w-4 text-[#9B6CFF]" />
                  <span className="text-sm font-bold text-[var(--bv-text)]">
                    경험치 획득{' '}
                    <span className="font-display text-[#00D9FF]">+{result.xpEarned} XP</span>
                  </span>
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-semibold ${
                    result.verifiedByServer
                      ? 'border border-[var(--bv-success)]/35 bg-[var(--bv-success)]/12 text-[var(--bv-success)]'
                      : 'border border-[var(--bv-warning)]/35 bg-[var(--bv-warning)]/12 text-[var(--bv-warning)]'
                  }`}
                >
                  {result.verifiedByServer ? (
                    <>
                      <ShieldCheck className="h-3 w-3" /> 서버 검증 공식 기록 (랭킹 반영)
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-3 w-3" /> 로컬 잠정 기록 (로그인 시 공식 검증)
                    </>
                  )}
                </span>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {result.xpBreakdown.map((b, i) => (
                  <span
                    key={i}
                    className="rounded-lg bg-white/5 px-2.5 py-1 text-[11px] text-[var(--bv-text-muted)]"
                  >
                    {b.label}{' '}
                    <strong className={b.amount >= 0 ? 'text-[#2DE0A0]' : 'text-[#FF4F7D]'}>
                      {b.amount >= 0 ? `+${b.amount}` : b.amount}
                    </strong>
                  </span>
                ))}
              </div>

              <div className="mt-4 space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="font-display font-bold text-[var(--bv-text)]">
                    Lv.{lvlState.level}
                  </span>
                  <span className="text-[var(--bv-text-muted)]">
                    {formatNumber(lvlState.currentXp)} / {formatNumber(lvlState.xpToNextLevel)} XP
                  </span>
                </div>
                <ProgressBar value={lvlState.currentXp} max={lvlState.xpToNextLevel} heightClass="h-2.5" />
              </div>

              {result.unlockedAchievements.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--bv-border)] pt-3">
                  <Award className="h-4 w-4 text-[#FFE066]" />
                  <span className="text-xs font-semibold text-[#FFE066]">신규 업적 달성:</span>
                  {result.unlockedAchievements.map((id) => {
                    const def = ACHIEVEMENTS.find((a) => a.id === id);
                    return (
                      <span
                        key={id}
                        className="rounded-lg border border-[#FFE066]/35 bg-[#FFE066]/12 px-2 py-0.5 text-xs font-semibold text-[#FFE066]"
                      >
                        {def?.title || id}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Recovery tip when STAGE OUT */}
          {isStageOut && (
            <div className="mt-5 rounded-2xl border border-[#FF3B6B]/30 bg-[#FF1E56]/8 px-4 py-3 text-xs text-white/80">
              <strong className="text-[#FF8CA8]">TIP:</strong> 연속 MISS가 누적되면 체력이 빠르게 줄어듭니다.
              설정에서 <strong>노트 속도</strong>나 <strong>오디오 오프셋</strong>을 조정하거나, 한 단계 낮은 난이도로 연습해 보세요!
            </div>
          )}

          {/* Next Songs (hidden during Studio test play) */}
          {!isTestPlay && nextRecommendations.length > 0 && onPlayRecommended && (
            <div className="mt-5 space-y-2.5 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-4">
              <div className="text-xs font-bold text-white">다음 추천 곡</div>
              <div className="grid gap-2.5 sm:grid-cols-3">
                {nextRecommendations.map(({ chart: recChart }) => (
                  <div
                    key={recChart.id}
                    className="flex items-center gap-2.5 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-secondary)] p-2.5 transition hover:border-[var(--bv-border-strong)]"
                  >
                    <ChartArtwork
                      chart={recChart}
                      className="h-11 w-16 shrink-0 rounded-lg"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-bold text-[var(--bv-text)]">
                        {recChart.title}
                      </div>
                      <div className="truncate text-[10px] text-[var(--bv-text-muted)]">
                        {recChart.keyCount}K · Lv.{recChart.levelRating}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onPlayRecommended(recChart)}
                      title={`${recChart.title} 바로 플레이`}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-[#090B10] transition hover:bg-white/90"
                    >
                      <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Open Beta Post-Play Feedback (hidden during Studio test play) */}
          {!isTestPlay && <PostPlayFeedbackCard result={result} />}

          {/* Actions */}
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <Button
              size="lg"
              variant={isStageOut ? 'danger' : 'primary'}
              className="flex-1"
              icon={<RotateCcw className="h-4 w-4" />}
              onClick={onRetry}
            >
              <span>{isStageOut ? '다시 도전하기' : isTestPlay ? '다시 테스트' : '다시 플레이'}</span>
              {!isMobileUi && (
                <span className="ml-1 rounded bg-black/15 px-1.5 py-0.5 font-display text-[10px] font-bold opacity-75">
                  R
                </span>
              )}
            </Button>
            <Button
              size="lg"
              variant="secondary"
              className="flex-1"
              icon={<Home className="h-4 w-4" />}
              onClick={onBackHome}
            >
              <span>{isTestPlay ? '스튜디오로 돌아가기' : '허브로 돌아가기'}</span>
              {!isMobileUi && <span className="bv-keycap ml-1">Esc</span>}
            </Button>
          </div>
        </motion.div>
      </div>

      <AutoCalibrationModal open={calibModalOpen} onClose={() => setCalibModalOpen(false)} />
    </div>
  );
}
