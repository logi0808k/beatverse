import { useEffect, useMemo, useRef } from 'react';
import { Bot, Crown, Flame, WifiOff } from 'lucide-react';
import { getTierByLp } from '../../lib/pvpLadder';
import { formatNumber } from '../../lib/utils';
import type { Chart, ChartNote, ScrollDirection } from '../../types/game';
import type { PvpPlayerProgress, PvpPlayerState } from '../../types/pvp';

interface OpponentFlare {
  lane: number;
  color: string;
  startedAt: number;
  isMiss?: boolean;
}

const JUDGE_COLORS: Record<string, string> = {
  PERFECT: '#38BDF8',
  GOOD: '#34D399',
  OFFBEAT: '#FBBF24',
  MISS: '#FB7185',
};

const FOUR_KEY_GLYPHS = ['◀', '▲', '▼', '▶'];

/**
 * DJMAX RESPECT V-style Live 60fps Opponent Note Highway Stage (Left Side during 1:1 PvP).
 * Renders the opponent's real-time falling tap & crystal hold notes synced to the active audio
 * timeline, lane laser beams, hit starbursts, vertical groove/HP bar, live COMBO, ±SCORE delta,
 * and judgement popups completely outside React's render loop for zero input latency.
 */
export function PvpOpponentStageCanvas({
  chart,
  noteSpeed,
  scrollDirection,
  judgeLinePos,
  opponentName,
  opponentState,
  opponentProgress,
  myScore,
  opponentConnected,
  opponentFinished,
  started,
  countdown,
  getExternalTimeMs,
}: {
  chart: Chart;
  noteSpeed: number;
  scrollDirection: ScrollDirection;
  judgeLinePos: number;
  opponentName: string;
  opponentState?: PvpPlayerState;
  opponentProgress: PvpPlayerProgress;
  myScore: number;
  opponentConnected: boolean;
  opponentFinished: boolean;
  started: boolean;
  countdown: number | null;
  getExternalTimeMs: () => number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Store fast-changing props in refs so the 60fps rAF loop never tears down or triggers re-renders
  const liveRef = useRef({
    progress: opponentProgress,
    myScore,
    connected: opponentConnected,
    finished: opponentFinished,
    forfeited: Boolean(opponentState?.forfeited),
    started,
    countdown,
    noteSpeed,
    scrollDirection,
    judgeLinePos,
    getExternalTimeMs,
  });
  liveRef.current = {
    progress: opponentProgress,
    myScore,
    connected: opponentConnected,
    finished: opponentFinished,
    forfeited: Boolean(opponentState?.forfeited),
    started,
    countdown,
    noteSpeed,
    scrollDirection,
    judgeLinePos,
    getExternalTimeMs,
  };

  const sortedNotes = useMemo<ChartNote[]>(
    () => [...chart.notes].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane),
    [chart.notes]
  );

  const oppTier = useMemo(() => getTierByLp(opponentState?.lp ?? 1150), [opponentState?.lp]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let width = 240;
    let height = 560;
    let dpr = 1;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(160, Math.floor(rect.width));
      height = Math.max(320, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    const keyCount = chart.keyCount;
    const laneGlow = new Array<number>(keyCount).fill(0);
    const flares: OpponentFlare[] = [];

    let firstNoteCursor = 0;
    let triggeredNoteCursor = 0;
    let lastSeenJudgeSeq = -1;
    let lastSeenCombo = 0;
    let floatingJudgeText: string | null = null;
    let floatingJudgeAt = -9999;
    let comboPopAt = -9999;
    let displayHealth = 100;
    let displayOppScore = 0;
    let lastFrameAt = performance.now();
    let rafId = 0;

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameAt) / 1000));
      lastFrameAt = now;

      const state = liveRef.current;
      const prog = state.progress;
      const timeMs =
        state.started && state.countdown === null ? Math.max(0, state.getExternalTimeMs()) : 0;

      // Smoothly interpolate score & health
      const targetHealth =
        state.forfeited || !state.connected
          ? 0
          : typeof prog.health === 'number'
            ? prog.health
            : prog.lastJudgement === 'MISS'
              ? 68
              : 96;
      displayHealth += (targetHealth - displayHealth) * Math.min(1, dt * 10);
      displayOppScore += (prog.score - displayOppScore) * Math.min(1, dt * 14);

      // React to incoming WebSocket judgement packets
      const incomingSeq = prog.judgementSeq ?? prog.combo;
      if (incomingSeq !== lastSeenJudgeSeq && prog.lastJudgement) {
        lastSeenJudgeSeq = incomingSeq;
        floatingJudgeText = prog.lastJudgement;
        floatingJudgeAt = now;
        if (prog.combo > lastSeenCombo) {
          comboPopAt = now;
        }
        lastSeenCombo = prog.combo;

        if (Array.isArray(prog.lastHitLanes) && prog.lastHitLanes.length > 0) {
          const color = JUDGE_COLORS[prog.lastJudgement] || '#38BDF8';
          for (const ln of prog.lastHitLanes) {
            if (ln >= 0 && ln < keyCount) {
              laneGlow[ln] = 1;
              if (prog.lastJudgement !== 'MISS') {
                flares.push({ lane: ln, color, startedAt: now });
              }
            }
          }
        }
      }

      // Trigger smooth 60fps note-crossing flares synced to actual chart notes
      const opponentActivelyPlaying =
        state.started && state.countdown === null && state.connected && !state.forfeited;

      if (timeMs < 50 && triggeredNoteCursor > 0) {
        firstNoteCursor = 0;
        triggeredNoteCursor = 0;
      }

      while (
        opponentActivelyPlaying &&
        triggeredNoteCursor < sortedNotes.length &&
        sortedNotes[triggeredNoteCursor].timeMs <= timeMs
      ) {
        const hitNote = sortedNotes[triggeredNoteCursor];
        triggeredNoteCursor += 1;
        const ln = Math.max(0, Math.min(keyCount - 1, hitNote.lane));
        const isCurrentlyMissing = prog.lastJudgement === 'MISS' && now - floatingJudgeAt < 340;
        if (!isCurrentlyMissing) {
          laneGlow[ln] = 1;
          const jLabel = prog.lastJudgement || 'PERFECT';
          flares.push({
            lane: ln,
            color: JUDGE_COLORS[jLabel] || '#38BDF8',
            startedAt: now,
          });
          if (now - floatingJudgeAt > 280) {
            floatingJudgeText = jLabel === 'MISS' ? 'PERFECT' : jLabel;
            floatingJudgeAt = now;
          }
        } else {
          flares.push({
            lane: ln,
            color: '#FB7185',
            startedAt: now,
            isMiss: true,
          });
        }
      }

      // Advance culling cursor past old notes
      while (
        firstNoteCursor < sortedNotes.length &&
        sortedNotes[firstNoteCursor].timeMs + sortedNotes[firstNoteCursor].durationMs <
          timeMs - 220
      ) {
        firstNoteCursor += 1;
      }

      // Determine active held lanes (from network packet + active hold notes on timeline)
      const activeSet = new Set<number>(prog.activeLanes ?? []);
      if (opponentActivelyPlaying && prog.lastJudgement !== 'MISS') {
        for (let i = firstNoteCursor; i < sortedNotes.length; i++) {
          const n = sortedNotes[i];
          if (n.timeMs > timeMs) break;
          if (n.type === 'hold' && n.durationMs > 0 && n.timeMs + n.durationMs >= timeMs) {
            activeSet.add(n.lane);
          }
        }
      }

      for (let l = 0; l < keyCount; l++) {
        if (activeSet.has(l)) {
          laneGlow[l] = Math.max(laneGlow[l], 0.88);
        } else {
          laneGlow[l] = Math.max(0, laneGlow[l] - dt * 5.2);
        }
      }

      // Prune expired flares
      while (flares.length > 0 && now - flares[0].startedAt > 340) {
        flares.shift();
      }

      // =======================================================================
      // RENDER DJMAX LEFT OPPONENT HIGHWAY
      // =======================================================================
      ctx.clearRect(0, 0, width, height);

      const gaugeW = 8;
      const gaugeGap = 6;
      const boardX = gaugeW + gaugeGap + 2;
      const boardW = Math.max(120, width - boardX - 4);
      const laneW = boardW / keyCount;
      const isDown = state.scrollDirection !== 'up';
      const judgeFrac = Math.max(0.72, Math.min(0.88, state.judgeLinePos));
      const judgeY = isDown ? height * judgeFrac : height * (1 - judgeFrac);

      // 1. Vertical DJMAX Left Groove / Health Gauge Bar
      const gaugeTop = isDown ? height * 0.24 : height * 0.12;
      const gaugeBottom = isDown ? judgeY + 18 : height * 0.76;
      const gaugeH = Math.max(80, gaugeBottom - gaugeTop);
      ctx.fillStyle = 'rgba(8, 12, 22, 0.85)';
      ctx.beginPath();
      ctx.roundRect(3, gaugeTop, gaugeW, gaugeH, 4);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.stroke();

      const fillRatio = Math.max(0, Math.min(1, displayHealth / 100));
      const fillH = gaugeH * fillRatio;
      if (fillH > 2) {
        const gGrad = ctx.createLinearGradient(0, gaugeBottom, 0, gaugeTop);
        gGrad.addColorStop(0, '#FB7185');
        gGrad.addColorStop(0.5, '#FBBF24');
        gGrad.addColorStop(1, '#38BDF8');
        ctx.save();
        ctx.shadowColor = displayHealth > 70 ? 'rgba(56, 189, 248, 0.6)' : 'rgba(251, 113, 133, 0.5)';
        ctx.shadowBlur = 8;
        ctx.fillStyle = gGrad;
        ctx.beginPath();
        ctx.roundRect(3, gaugeBottom - fillH, gaugeW, fillH, 4);
        ctx.fill();
        ctx.restore();
      }

      // 2. Dark Translucent Highway Backing
      const bgGrad = ctx.createLinearGradient(boardX, 0, boardX + boardW, 0);
      bgGrad.addColorStop(0, 'rgba(7, 11, 20, 0.9)');
      bgGrad.addColorStop(0.5, 'rgba(11, 16, 29, 0.86)');
      bgGrad.addColorStop(1, 'rgba(7, 11, 20, 0.9)');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(boardX, 0, boardW, height);

      // 3. Lane Columns, Dividers & Vertical Key-Press Laser Beams
      for (let l = 0; l < keyCount; l++) {
        const lx = boardX + l * laneW;
        if (l > 0) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
          ctx.fillRect(lx, 0, 1, height);
        }

        const glow = laneGlow[l];
        if (glow > 0.02) {
          const beamH = height * 0.42;
          const beamGrad = isDown
            ? ctx.createLinearGradient(0, judgeY, 0, judgeY - beamH)
            : ctx.createLinearGradient(0, judgeY, 0, judgeY + beamH);
          const beamColor =
            l === 0 || l === keyCount - 1 ? '192, 132, 252' : '56, 189, 248';
          beamGrad.addColorStop(0, `rgba(${beamColor}, ${(0.38 * glow).toFixed(3)})`);
          beamGrad.addColorStop(1, `rgba(${beamColor}, 0)`);
          ctx.fillStyle = beamGrad;
          ctx.fillRect(lx + 1, isDown ? judgeY - beamH : judgeY, laneW - 2, beamH);
        }
      }

      // 4. Outer Neon Highway Rails
      ctx.save();
      ctx.shadowColor = 'rgba(56, 189, 248, 0.55)';
      ctx.shadowBlur = 10;
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(boardX, 0);
      ctx.lineTo(boardX, height);
      ctx.moveTo(boardX + boardW, 0);
      ctx.lineTo(boardX + boardW, height);
      ctx.stroke();
      ctx.restore();

      // 5. Glowing Cyan Judgement Bar
      ctx.save();
      ctx.shadowColor = 'rgba(56, 189, 248, 0.9)';
      ctx.shadowBlur = 12;
      const jGrad = ctx.createLinearGradient(boardX, 0, boardX + boardW, 0);
      jGrad.addColorStop(0, '#38BDF8');
      jGrad.addColorStop(0.5, '#E0F2FE');
      jGrad.addColorStop(1, '#38BDF8');
      ctx.fillStyle = jGrad;
      ctx.fillRect(boardX, judgeY - 2.5, boardW, 5);
      ctx.restore();

      // 6. Falling Notes (Crystal Holds + Luminous Tap Bars)
      const pxPerMs = (height * (0.42 + Math.min(4.5, Math.max(1, state.noteSpeed)) * 0.17)) / 1000;
      const maxAheadMs = Math.ceil(height / Math.max(0.15, pxPerMs)) + 160;
      const noteH = Math.max(7, Math.min(12, Math.round(laneW * 0.22)));

      for (let i = firstNoteCursor; i < sortedNotes.length; i++) {
        const n = sortedNotes[i];
        const dtMs = n.timeMs - timeMs;
        if (dtMs > maxAheadMs) break;

        // Skip tap notes already struck when opponent is actively playing
        if (opponentActivelyPlaying && n.type === 'tap' && dtMs < -18) continue;
        if (
          opponentActivelyPlaying &&
          n.type === 'hold' &&
          n.timeMs + n.durationMs < timeMs - 18
        ) {
          continue;
        }

        const ln = Math.max(0, Math.min(keyCount - 1, n.lane));
        const lx = boardX + ln * laneW;
        const pad = Math.max(2, Math.round(laneW * 0.08));
        const nw = Math.max(8, laneW - pad * 2);
        const headMs =
          opponentActivelyPlaying && n.type === 'hold' ? Math.max(timeMs, n.timeMs) : n.timeMs;
        const headY = isDown
          ? judgeY - (headMs - timeMs) * pxPerMs
          : judgeY + (headMs - timeMs) * pxPerMs;

        const baseColor = n.accent
          ? '#FDE68A'
          : ln % 2 === 1
            ? '#38BDF8'
            : '#E2E8F0';

        if (n.type === 'hold' && n.durationMs > 0) {
          const tailMs = n.timeMs + n.durationMs;
          const tailY = isDown
            ? judgeY - (tailMs - timeMs) * pxPerMs
            : judgeY + (tailMs - timeMs) * pxPerMs;
          const topY = Math.min(headY, tailY);
          const holdLen = Math.max(4, Math.abs(headY - tailY));

          ctx.fillStyle = ln % 2 === 1 ? 'rgba(56, 189, 248, 0.34)' : 'rgba(192, 132, 252, 0.32)';
          ctx.beginPath();
          ctx.roundRect(lx + pad + 1, topY, nw - 2, holdLen, 3);
          ctx.fill();

          // Center glowing spine
          ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
          ctx.fillRect(lx + laneW / 2 - 1, topY + 2, 2, Math.max(2, holdLen - 4));
        }

        // Note Head Capsule
        ctx.fillStyle = baseColor;
        ctx.beginPath();
        ctx.roundRect(lx + pad, headY - noteH / 2, nw, noteH, 3);
        ctx.fill();

        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.fillRect(lx + pad + 2, headY - 1.3, Math.max(4, nw - 4), 2.6);
      }

      // 7. Hit Flare Starbursts at Judgement Line
      for (const fl of flares) {
        const age = (now - fl.startedAt) / 340;
        if (age < 0 || age > 1) continue;
        const cx = boardX + fl.lane * laneW + laneW / 2;
        const alpha = 1 - age;
        const radius = 8 + age * (laneW * 0.72);

        ctx.save();
        ctx.globalAlpha = alpha;
        if (!fl.isMiss) {
          const radGrad = ctx.createRadialGradient(cx, judgeY, 1, cx, judgeY, radius);
          radGrad.addColorStop(0, '#FFFFFF');
          radGrad.addColorStop(0.45, fl.color);
          radGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
          ctx.fillStyle = radGrad;
          ctx.beginPath();
          ctx.arc(cx, judgeY, radius, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.strokeStyle = fl.color;
        ctx.lineWidth = 2 * alpha;
        ctx.beginPath();
        ctx.arc(cx, judgeY, radius * 0.85, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 8. Receptor Key Deck Below Judgement Line (DJMAX Arcade Keycaps)
      const keyDeckY = isDown ? judgeY + (height - judgeY) * 0.46 : judgeY - judgeY * 0.46;
      for (let l = 0; l < keyCount; l++) {
        const cx = boardX + l * laneW + laneW / 2;
        const glow = laneGlow[l];
        const r = Math.max(7, Math.min(13, laneW * 0.28));

        ctx.fillStyle =
          glow > 0.25 ? 'rgba(56, 189, 248, 0.32)' : 'rgba(15, 23, 42, 0.85)';
        ctx.beginPath();
        ctx.arc(cx, keyDeckY, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle =
          glow > 0.25 ? '#38BDF8' : 'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth = 1.4;
        ctx.stroke();

        if (keyCount === 4) {
          ctx.fillStyle = glow > 0.25 ? '#FFFFFF' : 'rgba(255, 255, 255, 0.55)';
          ctx.font = '700 9px "Inter", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(FOUR_KEY_GLYPHS[l], cx, keyDeckY + 0.5);
        }
      }

      // 9. In-Highway DJMAX COMBO, ±DELTA, and Judgement Text
      const centerX = boardX + boardW / 2;
      if (prog.combo >= 2) {
        const popAge = Math.min(1, (now - comboPopAt) / 140);
        const scale = 1 + (1 - popAge) * 0.14;
        const comboY = isDown ? height * 0.23 : height * 0.72;

        ctx.save();
        ctx.translate(centerX, comboY);
        ctx.scale(scale, scale);
        ctx.fillStyle = 'rgba(226, 232, 240, 0.62)';
        ctx.font = '800 9px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('COMBO', 0, -18);

        ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
        ctx.font = '900 30px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(String(prog.combo), 0, 10);
        ctx.restore();
      }

      // Relative score delta on opponent lane (from opponent's perspective: + if opponent ahead, - if behind)
      const oppDelta = Math.round(displayOppScore - state.myScore);
      if (displayOppScore > 0 || state.myScore > 0) {
        const deltaY = isDown ? judgeY - 56 : judgeY + 56;
        ctx.fillStyle =
          oppDelta > 0 ? '#FDE68A' : oppDelta < 0 ? '#FB7185' : 'rgba(255,255,255,0.7)';
        ctx.font = '800 11px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          oppDelta > 0 ? `+${formatNumber(oppDelta)}` : oppDelta < 0 ? formatNumber(oppDelta) : '±0',
          centerX,
          deltaY
        );
      }

      // Floating Judgement Label (MAX 100% / PERFECT / GOOD / OFFBEAT / MISS)
      if (floatingJudgeText && now - floatingJudgeAt < 650) {
        const jAge = (now - floatingJudgeAt) / 650;
        const jScale = jAge < 0.16 ? 0.86 + (jAge / 0.16) * 0.22 : 1.0;
        const jAlpha = jAge > 0.7 ? Math.max(0, (1 - jAge) / 0.3) : 1;
        const jY = isDown ? judgeY - 32 : judgeY + 34;
        const jColor = JUDGE_COLORS[floatingJudgeText] || '#FDE68A';
        const displayLabel =
          floatingJudgeText === 'PERFECT' ? 'MAX 100%' : floatingJudgeText;

        ctx.save();
        ctx.globalAlpha = jAlpha;
        ctx.translate(centerX, jY);
        ctx.scale(jScale, jScale);
        ctx.shadowColor = jColor;
        ctx.shadowBlur = 10;
        ctx.fillStyle = floatingJudgeText === 'PERFECT' ? '#FDE68A' : jColor;
        ctx.font = '900 15px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(displayLabel, 0, 0);
        ctx.restore();
      }

      // Disconnected / Finished translucent status badge
      if (!state.connected || state.forfeited || state.finished) {
        ctx.fillStyle = 'rgba(5, 8, 17, 0.58)';
        ctx.fillRect(boardX, height * 0.42, boardW, 38);
        ctx.fillStyle = state.finished && !state.forfeited ? '#34D399' : '#FB7185';
        ctx.font = '800 11px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          state.forfeited
            ? 'FORFEITED'
            : !state.connected
              ? 'DISCONNECTED'
              : 'STAGE CLEAR',
          centerX,
          height * 0.42 + 19
        );
      }

      rafId = window.requestAnimationFrame(drawFrame);
    };

    rafId = window.requestAnimationFrame(drawFrame);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [chart.keyCount, sortedNotes]);

  const oppAhead = opponentProgress.score > myScore;
  const fcAlive = opponentProgress.fullComboAlive !== false && opponentProgress.combo >= 5;

  return (
    <aside
      aria-label="상대 플레이어 실시간 스테이지"
      className="pointer-events-none flex h-full w-full flex-col overflow-hidden rounded-2xl border border-white/16 bg-[#070B15]/88 shadow-[0_20px_50px_rgba(0,0,0,0.75)] backdrop-blur-md"
    >
      {/* Top Opponent DJ Plate Header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-black/45 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 font-display text-[9px] font-black ${
              oppAhead ? 'bg-[#FBBF24]/25 text-[#FDE68A]' : 'bg-white/10 text-white/60'
            }`}
          >
            {oppAhead && <Crown className="h-2.5 w-2.5" />}
            {oppAhead ? '1ST' : '2ND'}
          </span>

          {opponentState?.isBot && <Bot className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />}
          <span className="truncate text-xs font-extrabold text-white">{opponentName}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className="rounded px-1.5 py-0.5 font-display text-[9px] font-black"
            style={{
              backgroundColor: `${oppTier.tier.color}22`,
              color: oppTier.tier.color,
            }}
          >
            {oppTier.tier.shortLabel}
          </span>
          {opponentConnected ? (
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#34D399]" title="실시간 연결됨" />
          ) : (
            <WifiOff className="h-3 w-3 text-[#FB7185]" />
          )}
        </div>
      </div>

      {/* Live 60fps Opponent Note Highway Canvas */}
      <div className="relative min-h-0 flex-1">
        <canvas ref={canvasRef} className="block h-full w-full" />
      </div>

      {/* Bottom DJMAX Arcade Score & Rate Readout */}
      <div className="flex items-center justify-between border-t border-white/10 bg-black/55 px-3 py-2 text-[11px] bv-tabular">
        <div className="flex items-center gap-1.5">
          <span className="rounded bg-[#38BDF8]/15 px-1.5 py-0.5 font-display text-[9px] font-black text-[#38BDF8]">
            RIVAL
          </span>
          <span className="font-display font-bold text-white/75">
            {opponentProgress.accuracy.toFixed(1)}%
          </span>
          {fcAlive && <Flame className="h-3 w-3 text-[#FBBF24]" />}
        </div>
        <span className="font-display text-sm font-black text-[#38BDF8]">
          {formatNumber(opponentProgress.score)}
        </span>
      </div>
    </aside>
  );
}
