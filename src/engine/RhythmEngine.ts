import { getSkinById } from '../lib/skins';
import type {
  ChartNote,
  HitSamplePoint,
  JudgementCounts,
  JudgementType,
  SkinPalette,
} from '../types/game';
import {
  computeEffectiveRailWidth,
  drawNoteShapePath,
  drawRoundRectPath,
  renderDynamicGearAccents,
  renderMechanicalKeyDeck,
  renderStaticGearChassis,
  resolveLaneNoteColor,
  type GearRenderGeometry,
} from './gearRenderer';
import {
  INITIAL_HEALTH,
  applyHealthDelta,
  calculateAccuracy,
  calculateScore,
  countTotalJudgements,
  getNextComboState,
  judgeTiming,
} from './scoring';
import type { EngineRunConfig, HudSnapshot } from './types';
import { VisualClockSmoother } from './visualClock';

interface RuntimeNote extends ChartNote {
  state: 'pending' | 'holding' | 'hit' | 'missed';
  wasPausedWhileHolding?: boolean;
  /** Precomputed simultaneous chord connector span (only set on the leader note of a 2+ note chord) */
  chordMinLane?: number;
  chordMaxLane?: number;
}

interface HitBurst {
  active: boolean;
  lane: number;
  color: string;
  startAt: number;
  judgement: JudgementType;
}

interface HitSpark {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  age: number;
  maxLife: number;
  color: string;
  kind: 'shard' | 'ember';
}

interface FloatingJudge {
  text: string;
  color: string;
  startAt: number;
  deltaLabel?: string;
}

interface ErrorTick {
  active: boolean;
  deltaMs: number;
  color: string;
  at: number;
}

const MAX_BURSTS = 24;
const MAX_SPARKS = 112;
const MAX_ERROR_TICKS = 32;

export interface LaneGeometry {
  boardX: number;
  boardWidth: number;
  laneWidth: number;
  keyCount: number;
  canvasWidth: number;
  canvasHeight: number;
}

export function computeHighwayGeometry(
  canvasWidth: number,
  canvasHeight: number,
  keyCount: number
): LaneGeometry {
  const safeKeys = Math.max(1, keyCount);
  const widthRatio = canvasWidth < 640 ? 0.98 : 0.94;
  const maxPerLane = safeKeys >= 7 ? 74 : 92;
  const boardWidth = Math.min(canvasWidth * widthRatio, safeKeys * maxPerLane);
  const laneWidth = boardWidth / safeKeys;
  const boardX = (canvasWidth - boardWidth) / 2;
  return {
    boardX,
    boardWidth,
    laneWidth,
    keyCount: safeKeys,
    canvasWidth,
    canvasHeight,
  };
}

export function resolveLaneIndexFromX(
  localX: number,
  geom: Pick<LaneGeometry, 'boardX' | 'boardWidth' | 'laneWidth' | 'keyCount'>
): number {
  const edgePad = Math.min(48, geom.laneWidth * 0.45);
  if (localX < geom.boardX - edgePad || localX > geom.boardX + geom.boardWidth + edgePad) {
    return -1;
  }
  const clamped = Math.max(geom.boardX, Math.min(geom.boardX + geom.boardWidth - 0.01, localX));
  return Math.max(
    0,
    Math.min(geom.keyCount - 1, Math.floor((clamped - geom.boardX) / geom.laneWidth))
  );
}

/**
 * Decoupled high-precision Canvas 2D rhythm engine.
 * Runs completely outside React's render cycle via requestAnimationFrame.
 * All note positions are computed purely from the external monotonic audio timeline!
 */
export class RhythmEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cfg: EngineRunConfig;

  private notes: RuntimeNote[] = [];
  private firstActiveIdx = 0; // O(visible) culling cursor for 1000+ note charts
  private totalJudgements = 0;
  private counts: JudgementCounts = { PERFECT: 0, GOOD: 0, OFFBEAT: 0, MISS: 0 };
  private combo = 0;
  private maxCombo = 0;
  private lastJudgement: JudgementType | null = null;
  private lastJudgementSeq = 0;
  private lastJudgementLane: number | null = null;
  private activeMilestone: number | null = null;
  private milestoneStartAt = -9999;

  // Timing telemetry & Welford online Unstable Rate (UR = 10 * stdDev(deltaMs))
  private lastDeltaMs: number | null = null;
  private errorSumAbs = 0;
  private errorSumSigned = 0;
  private errorSamples = 0;
  private welfordMean = 0;
  private welfordM2 = 0;
  private hitTimeline: HitSamplePoint[] = [];
  private fastCount = 0;
  private lateCount = 0;
  private errorTicks: ErrorTick[] = [];
  private errorTickCursor = 0;
  private smoothedErrorMs = 0;
  private fps = 60;
  private fpsFrames = 0;
  private fpsLastSample = 0;
  private visibleNoteCount = 0;

  // Sub-millisecond smooth visual playhead (eliminates discrete audio quantum judder on 60/120/144Hz)
  private visualClock = new VisualClockSmoother();

  private keyPressed: boolean[] = [];
  private laneGlow: number[] = [];
  private receptorImpact: number[] = [];
  private receptorImpactColor: string[] = [];
  private laneMissFlash: number[] = [];
  private judgeShake = 0;
  private holdEmberAcc = 0;

  // Fixed-capacity zero-GC VFX pools
  private bursts: HitBurst[] = [];
  private burstCursor = 0;
  private sparks: HitSpark[] = [];
  private sparkCursor = 0;
  private floatingJudge: FloatingJudge | null = null;

  // Cached Canvas gradients & offscreen static Gear Chassis (rebuilt only on resize/skin change)
  private cachedJudgeLineGrad: CanvasGradient | null = null;
  private cachedGradKey = '';
  private gearCacheCanvas: HTMLCanvasElement | null = null;
  private gearCacheKey = '';

  private rafId: number | null = null;
  private started = false;
  private paused = false;
  private ended = false;
  private failed = false;
  private health = INITIAL_HEALTH;
  private displayHealth = INITIAL_HEALTH;
  private damageSeq = 0;
  private disposed = false;
  private lastHudPushAt = 0;
  private lastFrameMs = 0;
  private width = 640;
  private height = 720;
  private dpr = 1;

  // Cached skin objects
  private noteSkin: SkinPalette;
  private lineSkin: SkinPalette;
  private laneSkin: SkinPalette;
  private judgeSkin: SkinPalette;
  private comboSkin: SkinPalette;
  private uiSkin: SkinPalette;

  private keyDownBound: (e: KeyboardEvent) => void;
  private keyUpBound: (e: KeyboardEvent) => void;
  private blurBound: () => void;
  private resizeObserver: ResizeObserver;

  constructor(canvas: HTMLCanvasElement, cfg: EngineRunConfig) {
    this.canvas = canvas;
    const context = canvas.getContext('2d', { alpha: true });
    if (!context) throw new Error('Canvas 2D 컨텍스트를 생성할 수 없습니다.');
    this.ctx = context;
    this.cfg = cfg;

    this.noteSkin = getSkinById(cfg.skins.note);
    this.lineSkin = getSkinById(cfg.skins.judgeLine);
    this.laneSkin = getSkinById(cfg.skins.laneBg);
    this.judgeSkin = getSkinById(cfg.skins.judgeEffect);
    this.comboSkin = getSkinById(cfg.skins.comboEffect);
    this.uiSkin = getSkinById(cfg.skins.uiTheme);

    this.notes = cfg.chart.notes
      .slice()
      .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane)
      .map((n) => ({ ...n, state: 'pending' }));

    // Precompute simultaneous multi-lane chord spans once (O(N), zero per-frame work!)
    for (let i = 0; i < this.notes.length; ) {
      let j = i + 1;
      let minLane = this.notes[i].lane;
      let maxLane = this.notes[i].lane;
      while (
        j < this.notes.length &&
        Math.abs(this.notes[j].timeMs - this.notes[i].timeMs) <= 5
      ) {
        if (this.notes[j].lane < minLane) minLane = this.notes[j].lane;
        if (this.notes[j].lane > maxLane) maxLane = this.notes[j].lane;
        j += 1;
      }
      if (j - i >= 2 && maxLane > minLane) {
        this.notes[i].chordMinLane = minLane;
        this.notes[i].chordMaxLane = maxLane;
      }
      i = j;
    }

    this.totalJudgements = Math.max(1, countTotalJudgements(cfg.chart.notes));
    this.keyPressed = new Array(cfg.chart.keyCount).fill(false);
    this.laneGlow = new Array(cfg.chart.keyCount).fill(0);
    this.receptorImpact = new Array(cfg.chart.keyCount).fill(0);
    this.receptorImpactColor = new Array(cfg.chart.keyCount).fill('#22D3EE');
    this.laneMissFlash = new Array(cfg.chart.keyCount).fill(0);

    // Pre-allocate zero-GC VFX pools once at construction
    this.bursts = Array.from({ length: MAX_BURSTS }, () => ({
      active: false,
      lane: 0,
      color: '#00D9FF',
      startAt: 0,
      judgement: 'PERFECT' as JudgementType,
    }));
    this.sparks = Array.from({ length: MAX_SPARKS }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 2,
      age: 0,
      maxLife: 0.35,
      color: '#00D9FF',
      kind: 'shard' as const,
    }));
    this.errorTicks = Array.from({ length: MAX_ERROR_TICKS }, () => ({
      active: false,
      deltaMs: 0,
      color: '#00D9FF',
      at: 0,
    }));

    this.keyDownBound = (e) => this.handleKeyDown(e);
    this.keyUpBound = (e) => this.handleKeyUp(e);
    this.blurBound = () => this.releaseAllHeldOnBlur();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();

    window.addEventListener('keydown', this.keyDownBound);
    window.addEventListener('keyup', this.keyUpBound);
    window.addEventListener('blur', this.blurBound);
  }

  start() {
    if (this.disposed) return;
    this.started = true;
    const now = performance.now();
    this.lastFrameMs = now;
    this.fpsLastSample = now;
    this.visualClock.reset(this.getChartTimeMs(), now);
    this.pushHud(true, 0);
    const loop = (ts: number) => {
      if (this.disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastFrameMs) / 1000));
      this.lastFrameMs = ts;

      // Rolling FPS meter updated every 500ms
      this.fpsFrames += 1;
      if (ts - this.fpsLastSample >= 500) {
        this.fps = Math.round((this.fpsFrames * 1000) / Math.max(1, ts - this.fpsLastSample));
        this.fpsFrames = 0;
        this.fpsLastSample = ts;
      }

      this.tick(ts, dt);
      this.render(ts);
      this.rafId = window.requestAnimationFrame(loop);
    };
    this.rafId = window.requestAnimationFrame(loop);
  }

  setPaused(p: boolean) {
    this.paused = p;
    this.visualClock.reset(this.getChartTimeMs(), performance.now());
    if (p) {
      this.keyPressed.fill(false);
      // Mark active holds so resuming checks cleanly instead of silently auto-PERFECTing forever
      for (let i = this.firstActiveIdx; i < this.notes.length; i++) {
        if (this.notes[i].state === 'holding') {
          this.notes[i].wasPausedWhileHolding = true;
        }
      }
    }
    this.pushHud(true, this.getChartTimeMs());
  }

  /**
   * Forces clean completion when external media (e.g. YouTube) reaches ENDED state.
   */
  finishNow() {
    if (this.ended || this.disposed) return;
    // Mark any remaining unplayed notes as MISS so final counts match totalJudgements
    for (let i = this.firstActiveIdx; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.state === 'pending') {
        note.state = 'missed';
        this.counts.MISS += note.type === 'hold' && note.durationMs > 0 ? 2 : 1;
      } else if (note.state === 'holding') {
        note.state = 'hit';
        this.counts.GOOD += 1;
      }
    }
    this.ended = true;
    const finalSnap = this.buildSnapshot(this.getChartTimeMs());
    this.cfg.onHudUpdate(finalSnap);
    this.cfg.onFinish(finalSnap, this.cfg.chart.notes);
  }

  updateVisualConfig(partial: Partial<EngineRunConfig>) {
    this.cfg = { ...this.cfg, ...partial };
    if (partial.skins) {
      this.noteSkin = getSkinById(this.cfg.skins.note);
      this.lineSkin = getSkinById(this.cfg.skins.judgeLine);
      this.laneSkin = getSkinById(this.cfg.skins.laneBg);
      this.judgeSkin = getSkinById(this.cfg.skins.judgeEffect);
      this.comboSkin = getSkinById(this.cfg.skins.comboEffect);
      this.uiSkin = getSkinById(this.cfg.skins.uiTheme);
      this.cachedGradKey = '';
      this.gearCacheKey = '';
    }
    if (partial.judgeLinePos !== undefined || partial.scrollDirection !== undefined) {
      this.gearCacheKey = '';
    }
    if (!this.started && !this.disposed) {
      this.renderPreviewFrame();
    }
  }

  /**
   * Renders the static translucent highway rails and gradient judgement line
   * during the Pre-Start Screen & 3-2-1 Countdown so there is zero visual flicker.
   */
  renderPreviewFrame() {
    if (this.disposed) return;
    this.resize();
    this.render(performance.now());
  }

  getLaneGeometry(): LaneGeometry {
    return computeHighwayGeometry(this.width, this.height, this.cfg.chart.keyCount);
  }

  getLaneFromClientX(clientX: number): number {
    const rect = this.canvas.getBoundingClientRect();
    const localX = clientX - rect.left;
    return resolveLaneIndexFromX(localX, this.getLaneGeometry());
  }

  triggerPointerLane(lane: number, down: boolean) {
    if (!this.started || this.paused || this.ended || this.cfg.autoPlay) return;
    if (lane < 0 || lane >= this.cfg.chart.keyCount) return;
    if (down) {
      if (!this.keyPressed[lane]) {
        this.keyPressed[lane] = true;
        this.processLanePress(lane, this.getChartTimeMs());
      }
    } else if (this.keyPressed[lane]) {
      this.keyPressed[lane] = false;
      this.processLaneRelease(lane, this.getChartTimeMs());
    }
  }

  getSnapshot(): HudSnapshot {
    return this.buildSnapshot(this.getChartTimeMs());
  }

  dispose() {
    this.disposed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.gearCacheCanvas = null;
    window.removeEventListener('keydown', this.keyDownBound);
    window.removeEventListener('keyup', this.keyUpBound);
    window.removeEventListener('blur', this.blurBound);
    this.resizeObserver.disconnect();
  }

  private releaseAllHeldOnBlur() {
    this.keyPressed.fill(false);
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(300, rect.width || window.innerWidth);
    this.height = Math.max(320, rect.height || window.innerHeight);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.cachedGradKey = '';
    this.gearCacheKey = '';
    if (!this.started && !this.disposed) {
      this.render(performance.now());
    }
  }

  private getChartTimeMs(): number {
    return this.cfg.getExternalTimeMs() - this.cfg.audioOffsetMs;
  }

  private getDurationMs(): number {
    const chartDur = (this.cfg.chart.endTimeSec - this.cfg.chart.startTimeSec) * 1000;
    const lastNoteEnd = this.notes.reduce((m, n) => Math.max(m, n.timeMs + n.durationMs), 0);
    return Math.max(chartDur, lastNoteEnd + 1600, 10000);
  }

  private handleKeyDown(e: KeyboardEvent) {
    if (e.repeat || !this.started || this.paused || this.ended || this.cfg.autoPlay) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }

    const lane = this.cfg.keyBindings.indexOf(e.code);
    if (lane === -1 || lane >= this.cfg.chart.keyCount) return;

    e.preventDefault();
    this.keyPressed[lane] = true;
    this.processLanePress(lane, this.getChartTimeMs());
  }

  private handleKeyUp(e: KeyboardEvent) {
    if (this.cfg.autoPlay) return;
    const lane = this.cfg.keyBindings.indexOf(e.code);
    if (lane === -1 || lane >= this.cfg.chart.keyCount) return;
    e.preventDefault();
    this.keyPressed[lane] = false;
    if (this.started && !this.paused && !this.ended) {
      this.processLaneRelease(lane, this.getChartTimeMs());
    }
  }

  private processLanePress(lane: number, timeMs: number) {
    const judgeTime = timeMs - this.cfg.judgeOffsetMs;
    const w = this.cfg.windows;

    // Allow re-grabbing a hold that was paused mid-hold (or ignore if already holding)
    for (let i = this.firstActiveIdx; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.timeMs > judgeTime + w.missMs) break;
      if (n.lane === lane && n.state === 'holding') {
        if (n.wasPausedWhileHolding) {
          n.wasPausedWhileHolding = false;
        }
        return;
      }
    }

    // Find closest pending note in this lane within miss window
    let best: RuntimeNote | null = null;
    let bestAbs = Infinity;

    for (let i = this.firstActiveIdx; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.lane !== lane || note.state !== 'pending') continue;
      const delta = judgeTime - note.timeMs;
      const abs = Math.abs(delta);
      if (note.timeMs - judgeTime > w.missMs) break;
      if (abs <= w.missMs && abs < bestAbs) {
        best = note;
        bestAbs = abs;
      }
    }

    // Pressing a lane with NO note present after the song has started counts as MISS (drains HP & breaks combo)
    if (!best) {
      if (timeMs >= 50) {
        this.recordJudgement(lane, 'MISS');
      }
      return;
    }

    const delta = judgeTime - best.timeMs;
    const judgement = judgeTiming(delta, w);
    if (!judgement) return;

    if (judgement === 'MISS') {
      best.state = 'missed';
      if (best.type === 'hold' && best.durationMs > 0) {
        this.recordJudgement(lane, 'MISS', delta);
        if (!this.ended) {
          this.recordJudgement(lane, 'MISS', undefined, true);
        }
      } else {
        this.recordJudgement(lane, 'MISS', delta);
      }
    } else if (best.type === 'hold' && best.durationMs > 0) {
      best.state = 'holding';
      best.wasPausedWhileHolding = false;
      this.recordJudgement(lane, judgement, delta);
    } else {
      best.state = 'hit';
      this.recordJudgement(lane, judgement, delta);
    }
  }

  private processLaneRelease(lane: number, timeMs: number) {
    const judgeTime = timeMs - this.cfg.judgeOffsetMs;
    const w = this.cfg.windows;

    for (let i = this.firstActiveIdx; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.lane !== lane || note.state !== 'holding') continue;
      if (note.timeMs > judgeTime + w.missMs) break;

      const endMs = note.timeMs + note.durationMs;
      const delta = judgeTime - endMs;
      const releaseJ = judgeTiming(delta, {
        perfectMs: w.perfectMs + 25,
        goodMs: w.goodMs + 35,
        offbeatMs: w.offbeatMs + 45,
        missMs: w.missMs + 60,
      });

      if (releaseJ && releaseJ !== 'MISS') {
        note.state = 'hit';
        this.recordJudgement(lane, releaseJ, delta);
      } else if (judgeTime >= endMs - 140) {
        note.state = 'hit';
        this.recordJudgement(lane, 'GOOD', delta);
      } else {
        note.state = 'missed';
        this.recordJudgement(lane, 'MISS', delta);
      }
    }
  }

  private recordJudgement(
    lane: number,
    j: JudgementType,
    deltaMs?: number,
    isHoldTailMiss = false
  ) {
    if (this.ended) return;
    this.counts[j] += 1;
    const next = getNextComboState(this.combo, this.maxCombo, j);
    this.combo = next.combo;
    this.maxCombo = next.maxCombo;
    this.lastJudgement = j;
    this.lastJudgementSeq += 1;

    const hpUpdate = applyHealthDelta(this.health, j, isHoldTailMiss);
    if (this.cfg.enableFail === false) {
      // In NO FAIL / Auto / Practice / PvP modes, keep HP full so no red danger state ever triggers
      this.health = INITIAL_HEALTH;
      this.displayHealth = INITIAL_HEALTH;
    } else if (hpUpdate.delta < 0 && this.cfg.hardGauge) {
      const amplifiedLoss = hpUpdate.delta * 1.65;
      this.health = Math.max(0, Math.min(INITIAL_HEALTH, this.health + amplifiedLoss));
      this.damageSeq += 1;
    } else {
      this.health = hpUpdate.health;
      if (hpUpdate.delta < 0) {
        this.damageSeq += 1;
      }
    }

    const now = performance.now();
    const chartTimeNow = Math.max(0, this.getChartTimeMs());
    const durNow = Math.max(1, this.getDurationMs());
    const ratioNow = Math.round(Math.max(0, Math.min(1, chartTimeNow / durNow)) * 1000) / 1000;

    if (typeof deltaMs === 'number' && Number.isFinite(deltaMs)) {
      this.lastDeltaMs = Math.round(deltaMs);
      const clampedDelta = Math.max(-180, Math.min(180, deltaMs));
      if (j !== 'MISS') {
        this.errorSumAbs += Math.abs(deltaMs);
        this.errorSumSigned += deltaMs;
        this.errorSamples += 1;
        // Welford's online algorithm for exact numerical stability of UR
        const wDelta = deltaMs - this.welfordMean;
        this.welfordMean += wDelta / this.errorSamples;
        const wDelta2 = deltaMs - this.welfordMean;
        this.welfordM2 += wDelta * wDelta2;

        this.smoothedErrorMs =
          this.errorSamples === 1
            ? clampedDelta
            : this.smoothedErrorMs * 0.8 + clampedDelta * 0.2;
        if (deltaMs < -8) this.fastCount += 1;
        else if (deltaMs > 8) this.lateCount += 1;
      }
      if (this.hitTimeline.length < 520) {
        this.hitTimeline.push({
          ratio: ratioNow,
          deltaMs: Math.round(clampedDelta * 10) / 10,
          judgement: j,
        });
      }
      const tickSlot = this.errorTicks[this.errorTickCursor];
      this.errorTickCursor = (this.errorTickCursor + 1) % MAX_ERROR_TICKS;
      tickSlot.active = true;
      tickSlot.deltaMs = clampedDelta;
      tickSlot.color = this.getJudgementColor(j);
      tickSlot.at = now;
    } else if (j === 'MISS' && !isHoldTailMiss && this.hitTimeline.length < 520) {
      this.hitTimeline.push({
        ratio: ratioNow,
        deltaMs: 180,
        judgement: 'MISS',
      });
    }

    if (next.milestone !== null) {
      this.activeMilestone = next.milestone;
      this.milestoneStartAt = now;
      this.cfg.onMilestoneSfx?.(next.milestone);
    }

    const color = this.getJudgementColor(j);
    const showMs = this.cfg.showFastLate !== false;
    const roundedDelta = typeof deltaMs === 'number' ? Math.round(deltaMs) : 0;
    const deltaLabel =
      showMs &&
      typeof deltaMs === 'number' &&
      j !== 'MISS' &&
      (j !== 'PERFECT' || Math.abs(roundedDelta) >= 14)
        ? roundedDelta < 0
          ? `FAST ${roundedDelta}ms`
          : `LATE +${roundedDelta}ms`
        : undefined;

    this.floatingJudge = { text: j, color, startAt: now, deltaLabel };
    this.lastJudgementLane = lane;

    if (lane >= 0 && lane < this.receptorImpact.length) {
      if (j === 'MISS') {
        this.laneMissFlash[lane] = 1;
        this.judgeShake = Math.min(1, this.judgeShake + 0.75);
      } else {
        this.receptorImpact[lane] = j === 'PERFECT' ? 1 : j === 'GOOD' ? 0.82 : 0.6;
        this.receptorImpactColor[lane] = color;
        if (this.cfg.effectsEnabled) {
          this.spawnHitBurst(lane, color, now, j);
        }
      }
    }

    // Check HP depletion -> STAGE OUT (Fail)
    const isDepleted = this.health <= 0;
    if (this.cfg.enableFail !== false && !this.cfg.autoPlay && (hpUpdate.failed || isDepleted)) {
      this.health = 0;
      this.displayHealth = 0;
      this.failed = true;
      this.ended = true;
      this.cfg.onFailSfx?.();
      const finalSnap = this.buildSnapshot(this.getChartTimeMs());
      this.cfg.onHudUpdate(finalSnap);
      this.cfg.onFinish(finalSnap, this.cfg.chart.notes);
      return;
    }

    this.cfg.onJudgementSfx(j);
    this.pushHud(true, this.getChartTimeMs());
  }

  private getJudgementColor(j: JudgementType): string {
    const c = this.judgeSkin.colors;
    if (j === 'PERFECT') return c.perfect;
    if (j === 'GOOD') return c.good;
    if (j === 'OFFBEAT') return c.offbeat;
    return c.miss;
  }

  private spawnHitBurst(lane: number, color: string, now: number, judgement: JudgementType) {
    const slot = this.bursts[this.burstCursor];
    this.burstCursor = (this.burstCursor + 1) % MAX_BURSTS;
    slot.active = true;
    slot.lane = lane;
    slot.color = color;
    slot.startAt = now;
    slot.judgement = judgement;

    // Spawn crisp directional shards from the hit receptor (zero-GC pool reuse)
    const { boardX, laneWidth } = this.getLaneGeometry();
    const isUp = this.cfg.scrollDirection === 'up';
    const judgeY = isUp ? this.height * (1 - this.cfg.judgeLinePos) : this.height * this.cfg.judgeLinePos;
    const cx = boardX + lane * laneWidth + laneWidth / 2;
    const sparkCount = judgement === 'PERFECT' ? 9 : judgement === 'GOOD' ? 6 : 3;
    const dirY = isUp ? 1 : -1;

    for (let i = 0; i < sparkCount; i++) {
      const sp = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
      const spread = (i / Math.max(1, sparkCount - 1) - 0.5) * Math.PI * 0.85 + (Math.random() - 0.5) * 0.25;
      const speed = (135 + Math.random() * 195) * (judgement === 'PERFECT' ? 1.12 : 0.85);
      sp.active = true;
      sp.x = cx + (Math.random() - 0.5) * (laneWidth * 0.36);
      sp.y = judgeY;
      sp.vx = Math.sin(spread) * speed;
      sp.vy = Math.cos(spread) * speed * dirY * 0.92;
      sp.size = judgement === 'PERFECT' ? 2.4 + Math.random() * 2.2 : 2 + Math.random() * 1.4;
      sp.age = 0;
      sp.maxLife = 0.26 + Math.random() * 0.16;
      sp.color = i % 3 === 0 ? '#FFFFFF' : color;
      sp.kind = 'shard';
    }
  }

  private spawnHoldEmber(lane: number, color: string) {
    const { boardX, laneWidth } = this.getLaneGeometry();
    const isUp = this.cfg.scrollDirection === 'up';
    const judgeY = isUp ? this.height * (1 - this.cfg.judgeLinePos) : this.height * this.cfg.judgeLinePos;
    const sp = this.sparks[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
    const dirY = isUp ? 1 : -1;
    sp.active = true;
    sp.x = boardX + lane * laneWidth + laneWidth * (0.25 + Math.random() * 0.5);
    sp.y = judgeY;
    sp.vx = (Math.random() - 0.5) * 58;
    sp.vy = (90 + Math.random() * 110) * dirY;
    sp.size = 1.8 + Math.random() * 1.6;
    sp.age = 0;
    sp.maxLife = 0.24 + Math.random() * 0.14;
    sp.color = Math.random() < 0.35 ? '#FFFFFF' : color;
    sp.kind = 'ember';
  }

  private tick(now: number, dt: number) {
    // Frame-rate-independent exponential smoothing for lane glows, impacts, and miss flashes
    const glowFactor = 1 - Math.exp(-18 * dt);
    const impactDecay = Math.exp(-14.5 * dt);
    const missDecay = Math.exp(-9.5 * dt);
    for (let i = 0; i < this.laneGlow.length; i++) {
      const target = this.keyPressed[i] ? 1 : 0;
      this.laneGlow[i] += (target - this.laneGlow[i]) * glowFactor;
      if (this.receptorImpact[i] > 0.004) {
        this.receptorImpact[i] *= impactDecay;
      } else {
        this.receptorImpact[i] = 0;
      }
      if (this.laneMissFlash[i] > 0.004) {
        this.laneMissFlash[i] *= missDecay;
      } else {
        this.laneMissFlash[i] = 0;
      }
    }

    if (this.judgeShake > 0.004) {
      this.judgeShake *= Math.exp(-22 * dt);
    } else {
      this.judgeShake = 0;
    }

    // Smooth HP gauge interpolation
    this.displayHealth += (this.health - this.displayHealth) * (1 - Math.exp(-12 * dt));

    // Update fixed-pool bursts, sparks & timing ticks in place (zero per-frame GC allocations)
    for (let i = 0; i < MAX_BURSTS; i++) {
      const b = this.bursts[i];
      if (b.active && now - b.startAt >= 360) {
        b.active = false;
      }
    }
    for (let i = 0; i < MAX_SPARKS; i++) {
      const sp = this.sparks[i];
      if (!sp.active) continue;
      sp.age += dt;
      if (sp.age >= sp.maxLife) {
        sp.active = false;
        continue;
      }
      const drag = Math.exp(-4.2 * dt);
      sp.vx *= drag;
      sp.vy *= drag;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
    }
    for (let i = 0; i < MAX_ERROR_TICKS; i++) {
      const t = this.errorTicks[i];
      if (t.active && now - t.at >= 4200) {
        t.active = false;
      }
    }

    if (this.paused || this.ended) return;

    // Emit subtle rising plasma embers for active hold notes
    if (this.cfg.effectsEnabled) {
      this.holdEmberAcc += dt;
      if (this.holdEmberAcc >= 0.048) {
        this.holdEmberAcc = 0;
        const keyCount = this.cfg.chart.keyCount;
        for (let i = this.firstActiveIdx; i < this.notes.length; i++) {
          const n = this.notes[i];
          if (n.state === 'holding') {
            this.spawnHoldEmber(n.lane, this.resolveLaneColor(n.lane, keyCount, Boolean(n.accent)));
          } else if (n.timeMs > this.getChartTimeMs() + 200) {
            break;
          }
        }
      }
    }

    const timeMs = this.getChartTimeMs();
    const judgeTime = timeMs - this.cfg.judgeOffsetMs;
    const missMs = this.cfg.windows.missMs;

    // Auto-DJ Showcase mode: hit and release every note at exact 0ms PERFECT timing
    if (this.cfg.autoPlay) {
      for (let lane = 0; lane < this.keyPressed.length; lane++) {
        const hasActiveHold = this.notes.some(
          (n) => n.lane === lane && n.state === 'holding'
        );
        if (!hasActiveHold) this.keyPressed[lane] = false;
      }
      for (let i = this.firstActiveIdx; i < this.notes.length; i++) {
        const note = this.notes[i];
        if (note.timeMs > judgeTime + 12) break;
        if (note.state === 'pending' && judgeTime >= note.timeMs) {
          this.keyPressed[note.lane] = true;
          if (note.type === 'hold' && note.durationMs > 0) {
            note.state = 'holding';
            this.recordJudgement(note.lane, 'PERFECT', 0);
          } else {
            note.state = 'hit';
            this.recordJudgement(note.lane, 'PERFECT', 0);
          }
        } else if (note.state === 'holding' && judgeTime >= note.timeMs + note.durationMs) {
          note.state = 'hit';
          this.keyPressed[note.lane] = false;
          this.recordJudgement(note.lane, 'PERFECT', 0);
        }
      }
    }

    // Advance culling cursor past permanently resolved notes
    while (
      this.firstActiveIdx < this.notes.length &&
      (this.notes[this.firstActiveIdx].state === 'hit' ||
        this.notes[this.firstActiveIdx].state === 'missed')
    ) {
      this.firstActiveIdx += 1;
    }

    // Auto-miss passed notes & resolve holds past tail
    for (let i = this.firstActiveIdx; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.state === 'hit' || note.state === 'missed') continue;

      if (note.state === 'pending' && judgeTime - note.timeMs > missMs) {
        note.state = 'missed';
        if (note.type === 'hold' && note.durationMs > 0) {
          this.recordJudgement(note.lane, 'MISS');
          if (!this.ended) {
            this.recordJudgement(note.lane, 'MISS', undefined, true);
          }
        } else {
          this.recordJudgement(note.lane, 'MISS');
        }
        if (this.ended) return;
      } else if (note.state === 'holding') {
        const endMs = note.timeMs + note.durationMs;
        if (judgeTime >= endMs + missMs * 0.5) {
          note.state = 'hit';
          // If note was paused while holding and key wasn't re-pressed, award GOOD gracefully
          this.recordJudgement(
            note.lane,
            note.wasPausedWhileHolding ? 'GOOD' : 'PERFECT'
          );
        }
      } else if (note.timeMs - judgeTime > missMs * 2) {
        // Notes are sorted chronologically, no need to scan future notes for auto-miss
        break;
      }
    }

    // Check song finish (only allow early finish shortcut within the final 6s outro window)
    const durationMs = this.getDurationMs();
    const allResolved = this.firstActiveIdx >= this.notes.length;
    const lastNote = this.notes[this.notes.length - 1];
    const lastNoteEndMs = lastNote ? lastNote.timeMs + lastNote.durationMs : 0;
    const nearSongEnd = timeMs >= Math.max(0, durationMs - 6000);
    if (
      timeMs >= durationMs ||
      (allResolved &&
        this.notes.length > 0 &&
        nearSongEnd &&
        timeMs >= lastNoteEndMs + 1350)
    ) {
      this.ended = true;
      const finalSnap = this.buildSnapshot(timeMs);
      this.cfg.onHudUpdate(finalSnap);
      this.cfg.onFinish(finalSnap, this.cfg.chart.notes);
      return;
    }

    // Push HUD snapshot at ~15Hz to keep React ultra light
    if (now - this.lastHudPushAt >= 66) {
      this.pushHud(false, timeMs);
      this.lastHudPushAt = now;
    }
  }

  private buildSnapshot(timeMs: number): HudSnapshot {
    const durationMs = this.getDurationMs();
    const score = calculateScore(this.counts, this.totalJudgements, this.maxCombo);
    const accuracy = calculateAccuracy(this.counts);
    let activeHoldCount = 0;
    for (let i = this.firstActiveIdx; i < this.notes.length; i++) {
      if (this.notes[i].state === 'holding') activeHoldCount += 1;
      else if (this.notes[i].timeMs > timeMs + 200) break;
    }

    return {
      timeMs: Math.max(0, timeMs),
      durationMs,
      score,
      accuracy,
      combo: this.combo,
      maxCombo: this.maxCombo,
      lastJudgement: this.lastJudgement,
      lastJudgementSeq: this.lastJudgementSeq,
      counts: { ...this.counts },
      paused: this.paused,
      ended: this.ended,
      failed: this.failed,
      health: this.health,
      damageSeq: this.damageSeq,
      progressRatio: Math.max(0, Math.min(1, timeMs / Math.max(1, durationMs))),
      milestone:
        this.activeMilestone && performance.now() - this.milestoneStartAt < 1200
          ? this.activeMilestone
          : null,
      fps: this.fps,
      lastDeltaMs: this.lastDeltaMs,
      avgAbsErrorMs:
        this.errorSamples > 0
          ? Math.round((this.errorSumAbs / this.errorSamples) * 10) / 10
          : 0,
      meanSignedErrorMs:
        this.errorSamples > 0
          ? Math.round((this.errorSumSigned / this.errorSamples) * 10) / 10
          : 0,
      unstableRate:
        this.errorSamples >= 2
          ? Math.round(Math.sqrt(this.welfordM2 / (this.errorSamples - 1)) * 10 * 10) / 10
          : 0,
      hitTimeline: this.ended ? this.hitTimeline.slice() : undefined,
      fastCount: this.fastCount,
      lateCount: this.lateCount,
      visibleNotes: this.visibleNoteCount,
      totalNotes: this.notes.length,
      activeHoldCount,
      pressedLanes: this.keyPressed
        .map((pressed, idx) => (pressed ? idx : -1))
        .filter((idx) => idx >= 0),
      lastJudgementLane: this.lastJudgementLane,
    };
  }

  private pushHud(force: boolean, timeMs: number) {
    if (force) this.lastHudPushAt = performance.now();
    this.cfg.onHudUpdate(this.buildSnapshot(timeMs));
  }

  private render(now: number) {
    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    ctx.clearRect(0, 0, W, H);

    const {
      keyCount,
      boardWidth: laneMaxW,
      laneWidth: laneW,
      boardX,
    } = this.getLaneGeometry();

    const isUp = this.cfg.scrollDirection === 'up';
    const baseJudgeY = isUp ? H * (1 - this.cfg.judgeLinePos) : H * this.cfg.judgeLinePos;
    const shakeOffset =
      this.judgeShake > 0.01 ? Math.sin(now * 0.085) * 2.4 * this.judgeShake : 0;
    const judgeY = baseJudgeY + shakeOffset;
    const pxPerMs = (0.34 + this.cfg.noteSpeed * 0.22) * (H / 760);
    const lookAheadMs = H / Math.max(0.05, pxPerMs) + 300;
    const noteH = Math.max(11, Math.min(22, 14 * this.cfg.noteScale));
    const timeMs = this.started
      ? this.visualClock.sample(
          this.getChartTimeMs(),
          now,
          this.cfg.playbackRate ?? 1,
          this.paused || this.ended
        )
      : -9999;

    // Cache horizontal judge-line gradient (rebuilt only on resize/skin change)
    const gradKey = `${W}:${H}:${boardX}:${laneMaxW}:${this.lineSkin.id}:${this.noteSkin.id}`;
    if (this.cachedGradKey !== gradKey) {
      const jGrad = ctx.createLinearGradient(boardX, 0, boardX + laneMaxW, 0);
      jGrad.addColorStop(0, this.lineSkin.gear.frameAccent);
      jGrad.addColorStop(0.5, this.lineSkin.colors.judgeLine);
      jGrad.addColorStop(1, this.lineSkin.gear.frameAccentAlt);
      this.cachedJudgeLineGrad = jGrad;
      this.cachedGradKey = gradKey;
    }

    // 1. Sculpted BEATVERSE Gear Chassis (Offscreen-cached for 120fps) + BPM-Synced Hardware Accents
    const feverTier =
      this.combo >= 300 ? 5 : this.combo >= 200 ? 4 : this.combo >= 100 ? 3 : this.combo >= 50 ? 2 : 1;
    const bpmForPulse = Math.max(40, this.cfg.chart.bpm || 120);
    const beatMsForPulse = 60000 / bpmForPulse;
    const beatPulse = this.started
      ? 1 -
        (((Math.max(0, timeMs) % beatMsForPulse) + beatMsForPulse) % beatMsForPulse) /
          beatMsForPulse
      : 0.35;

    const railW = computeEffectiveRailWidth(this.laneSkin, boardX);
    const staticGeom: GearRenderGeometry = {
      W,
      H,
      boardX,
      boardW: laneMaxW,
      laneW,
      keyCount,
      judgeY: baseJudgeY,
      isUp,
      railW,
    };
    const liveGeom: GearRenderGeometry = { ...staticGeom, judgeY };

    const staticGearKey = `${W}:${H}:${this.dpr}:${keyCount}:${Math.round(baseJudgeY)}:${isUp ? 1 : 0}:${this.laneSkin.id}`;
    if (this.gearCacheKey !== staticGearKey || !this.gearCacheCanvas) {
      if (!this.gearCacheCanvas) {
        this.gearCacheCanvas = document.createElement('canvas');
      }
      const pw = Math.max(1, Math.floor(W * this.dpr));
      const ph = Math.max(1, Math.floor(H * this.dpr));
      if (this.gearCacheCanvas.width !== pw || this.gearCacheCanvas.height !== ph) {
        this.gearCacheCanvas.width = pw;
        this.gearCacheCanvas.height = ph;
      }
      const gCtx = this.gearCacheCanvas.getContext('2d');
      if (gCtx) {
        gCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        gCtx.clearRect(0, 0, W, H);
        renderStaticGearChassis(gCtx, this.laneSkin, staticGeom);
        this.gearCacheKey = staticGearKey;
      }
    }
    if (this.gearCacheCanvas) {
      ctx.drawImage(this.gearCacheCanvas, 0, 0, W, H);
    }

    renderDynamicGearAccents(
      ctx,
      this.laneSkin,
      liveGeom,
      beatPulse,
      feverTier,
      this.cfg.effectsEnabled
    );

    // 2. Pressed feedback beams & restrained miss flashes (lane dividers are rendered inside gear chassis)
    for (let i = 0; i < keyCount; i++) {
      const lx = boardX + i * laneW;

      const glow = this.laneGlow[i];
      if (glow > 0.02) {
        const laneBeamColor = this.resolveLaneColor(i, keyCount, false);
        const beamH = Math.min(H * 0.42, isUp ? H - judgeY : judgeY);
        const grad = ctx.createLinearGradient(0, judgeY, 0, isUp ? judgeY + beamH : judgeY - beamH);
        grad.addColorStop(0, `${laneBeamColor}54`);
        grad.addColorStop(0.42, `${laneBeamColor}1E`);
        grad.addColorStop(1, 'transparent');
        ctx.save();
        ctx.globalAlpha = glow;
        ctx.fillStyle = grad;
        ctx.fillRect(lx + 1, isUp ? judgeY : Math.max(0, judgeY - beamH), laneW - 2, beamH);
        ctx.restore();
      }

      const missFlash = this.laneMissFlash[i];
      if (missFlash > 0.02 && this.cfg.effectsEnabled) {
        const flashH = Math.min(H * 0.24, isUp ? H - judgeY : judgeY);
        const mGrad = ctx.createLinearGradient(0, judgeY, 0, isUp ? judgeY + flashH : judgeY - flashH);
        mGrad.addColorStop(0, 'rgba(244, 63, 94, 0.34)');
        mGrad.addColorStop(1, 'transparent');
        ctx.save();
        ctx.globalAlpha = missFlash;
        ctx.fillStyle = mGrad;
        ctx.fillRect(lx + 1, isUp ? judgeY : Math.max(0, judgeY - flashH), laneW - 2, flashH);
        ctx.restore();
      }
    }

    // 3. Subtle Measure lines (only when started)
    if (this.started) {
      const bpm = Math.max(40, this.cfg.chart.bpm || 120);
      const beatMs = 60000 / bpm;
      const firstBeat = Math.floor((timeMs - 600) / beatMs) * beatMs;
      ctx.save();
      for (let bt = firstBeat; bt < timeMs + lookAheadMs; bt += beatMs) {
        if (bt < 0) continue;
        const dist = (bt - timeMs) * pxPerMs;
        const by = isUp ? judgeY + dist : judgeY - dist;
        if (by < -10 || by > H + 10) continue;
        const isMeasure = Math.round(bt / beatMs) % 4 === 0;
        ctx.fillStyle = isMeasure ? 'rgba(255,255,255,0.085)' : 'rgba(255,255,255,0.024)';
        ctx.fillRect(boardX + 1, by, laneMaxW - 2, isMeasure ? 1.25 : 1);
      }
      ctx.restore();
    }

    // 4. Render visible notes (High-FPS layered halo without per-note Gaussian shadowBlur stalls!)
    let visible = 0;
    if (this.started) {
      const effectsOn = this.cfg.effectsEnabled;
      const noteShape = this.noteSkin.noteShape;
      for (let i = this.firstActiveIdx; i < this.notes.length; i++) {
        const note = this.notes[i];
        if (note.state === 'hit' || note.state === 'missed') continue;
        if (note.timeMs - timeMs > lookAheadMs) break; // sorted!

        const headDist = (note.timeMs - timeMs) * pxPerMs;
        const tailDist = (note.timeMs + note.durationMs - timeMs) * pxPerMs;
        let headY = isUp ? judgeY + headDist : judgeY - headDist;
        const tailY = isUp ? judgeY + tailDist : judgeY - tailDist;

        if (note.state === 'holding') headY = judgeY;

        const minY = Math.min(headY, tailY);
        const maxY = Math.max(headY, tailY);
        if (maxY < -60 || minY > H + 60) continue;
        visible += 1;

        const lx = boardX + note.lane * laneW;
        const padX = Math.max(3, laneW * 0.055);
        const nw = laneW - padX * 2;
        const nx = lx + padX;
        const primaryColor = this.resolveLaneColor(note.lane, keyCount, Boolean(note.accent));

        // Simultaneous Multi-Key Chord Connector Bar (improves sight-reading on Hard/Expert!)
        if (
          note.state === 'pending' &&
          note.chordMinLane !== undefined &&
          note.chordMaxLane !== undefined
        ) {
          const xStart = boardX + note.chordMinLane * laneW + laneW * 0.5;
          const xEnd = boardX + note.chordMaxLane * laneW + laneW * 0.5;
          const barW = Math.max(4, xEnd - xStart);
          ctx.save();
          ctx.fillStyle = 'rgba(6, 8, 16, 0.72)';
          this.drawRoundRect(ctx, xStart, headY - 2.5, barW, 5, 2.5);
          ctx.fill();
          ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
          this.drawRoundRect(ctx, xStart + 1, headY - 1.25, Math.max(2, barW - 2), 2.5, 1.25);
          ctx.fill();
          ctx.restore();
        }

        if (note.type === 'hold' && note.durationMs > 0) {
          const bodyTop = Math.min(headY, tailY);
          const bodyH = Math.max(4, Math.abs(tailY - headY));
          const isHolding = note.state === 'holding';

          // Soft outer hold aura (fast layered stroke instead of expensive shadowBlur)
          if (effectsOn) {
            ctx.globalAlpha = isHolding ? 0.24 : 0.13;
            ctx.fillStyle = primaryColor;
            this.drawRoundRect(ctx, nx - 2, bodyTop, nw + 4, bodyH, 6);
            ctx.fill();
            ctx.globalAlpha = 1;
          }

          // Frosted translucent crystal glass body
          ctx.fillStyle = `${primaryColor}${isHolding ? '52' : '30'}`;
          this.drawRoundRect(ctx, nx, bodyTop, nw, bodyH, 5);
          ctx.fill();

          // Luminous outer crystal border
          ctx.strokeStyle = isHolding ? '#FFFFFF' : primaryColor;
          ctx.lineWidth = isHolding ? 2.1 : 1.6;
          this.drawRoundRect(ctx, nx, bodyTop, nw, bodyH, 5);
          ctx.stroke();

          // Center vertical energy spine inside hold body
          if (bodyH > 10) {
            ctx.strokeStyle = isHolding
              ? 'rgba(255, 255, 255, 0.85)'
              : 'rgba(255, 255, 255, 0.44)';
            ctx.lineWidth = isHolding ? 2.4 : 1.8;
            ctx.beginPath();
            ctx.moveTo(nx + nw / 2, bodyTop + 3);
            ctx.lineTo(nx + nw / 2, bodyTop + bodyH - 3);
            ctx.stroke();
          }

          // Glowing Tail Cap bar
          const capH = Math.max(7, noteH * 0.58);
          ctx.fillStyle = primaryColor;
          this.drawRoundRect(ctx, nx, tailY - capH / 2, nw, capH, capH / 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.85)';
          this.drawRoundRect(ctx, nx + 3, tailY - 1.5, Math.max(4, nw - 6), 3, 1.5);
          ctx.fill();

          // Active hold plasma pulse at judgement line
          if (isHolding && effectsOn) {
            const pulseR = laneW * (0.28 + 0.09 * Math.sin(now * 0.026));
            ctx.save();
            ctx.globalAlpha = 0.88;
            ctx.strokeStyle = primaryColor;
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.ellipse(lx + laneW / 2, judgeY, pulseR, pulseR * 0.42, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.globalAlpha = 0.34;
            ctx.fillStyle = '#FFFFFF';
            ctx.beginPath();
            ctx.ellipse(lx + laneW / 2, judgeY, pulseR * 0.55, pulseR * 0.22, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }

        // Soft outer luminous halo (GPU-friendly crisp glow, zero shadowBlur stall)
        if (effectsOn) {
          ctx.globalAlpha = note.state === 'holding' ? 0.34 : 0.22;
          ctx.fillStyle = primaryColor;
          this.drawNoteShape(
            ctx,
            nx - 2.5,
            headY - noteH / 2 - 2.5,
            nw + 5,
            noteH + 5,
            noteShape
          );
          ctx.fill();
          ctx.globalAlpha = 1;
        }

        // Crisp saturated Tap / Hold-Head capsule body with high-contrast bevel rim
        ctx.fillStyle = primaryColor;
        this.drawNoteShape(ctx, nx, headY - noteH / 2, nw, noteH, noteShape);
        ctx.fill();
        ctx.strokeStyle = 'rgba(6, 8, 16, 0.55)';
        ctx.lineWidth = 1.25;
        ctx.stroke();

        // Crisp bright white inner specular core
        ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
        const coreH = Math.max(3, noteH * 0.32);
        this.drawRoundRect(
          ctx,
          nx + 3,
          headY - coreH / 2,
          Math.max(6, nw - 6),
          coreH,
          coreH / 2
        );
        ctx.fill();
      }
    }
    this.visibleNoteCount = visible;

    // 5. Sculpted Theme Judgement Line, Tactile Lane Receptors & Key Deck / Hints
    const isClassicLine = this.lineSkin.gear.style === 'classic_default';
    ctx.save();
    if (this.cfg.effectsEnabled) {
      ctx.globalAlpha = 0.3 + beatPulse * 0.16;
      ctx.fillStyle = this.cachedJudgeLineGrad ?? this.lineSkin.colors.judgeLine;
      ctx.fillRect(boardX, judgeY - 5.5, laneMaxW, 11);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = this.cachedJudgeLineGrad ?? this.lineSkin.colors.judgeLine;
    ctx.fillRect(boardX, judgeY - (isClassicLine ? 1.75 : 2), laneMaxW, isClassicLine ? 3.5 : 4);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.fillRect(boardX, judgeY - 0.65, laneMaxW, 1.3);
    if (!isClassicLine) {
      // Crisp metallic judge-line anchor lugs locking into sculpted arcade side rails
      ctx.fillStyle = this.lineSkin.gear.frameAccent;
      ctx.fillRect(boardX - 3, judgeY - 4, 4, 8);
      ctx.fillStyle = this.lineSkin.gear.frameAccentAlt;
      ctx.fillRect(boardX + laneMaxW - 1, judgeY - 4, 4, 8);
    }
    ctx.restore();

    // Per-lane tactile receptor recoil flash on press / hit
    if (this.started) {
      for (let i = 0; i < keyCount; i++) {
        const impact = this.receptorImpact[i];
        const glow = this.laneGlow[i];
        if (impact <= 0.02 && glow <= 0.02) continue;

        const lx = boardX + i * laneW;
        const padX = Math.max(3, laneW * 0.055);
        const nw = laneW - padX * 2;
        const nx = lx + padX;
        const recoilY = (isUp ? -1 : 1) * impact * 3.2;
        const rColor = impact > 0.06 ? this.receptorImpactColor[i] : this.resolveLaneColor(i, keyCount, false);

        ctx.save();
        if (glow > 0.03) {
          ctx.globalAlpha = glow * 0.45;
          ctx.strokeStyle = rColor;
          ctx.lineWidth = 1.6;
          this.drawRoundRect(ctx, nx, judgeY - noteH / 2 + recoilY, nw, noteH, 6);
          ctx.stroke();
        }
        if (impact > 0.04 && this.cfg.effectsEnabled) {
          // Crisp horizontal arcade impact flare along the judge line
          const flareW = laneW * (0.7 + (1 - impact) * 0.7);
          const cx = lx + laneW / 2;
          ctx.globalAlpha = impact * 0.92;
          ctx.fillStyle = '#FFFFFF';
          this.drawRoundRect(ctx, cx - flareW / 2, judgeY - 2 + recoilY, flareW, 4, 2);
          ctx.fill();
          ctx.globalAlpha = impact * 0.48;
          ctx.fillStyle = rColor;
          this.drawRoundRect(ctx, nx - 2, judgeY - noteH * 0.65 + recoilY, nw + 4, noteH * 1.3, 8);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // Illuminated Mechanical Keycap Deck (or classic auto-fading minimal key hints for default skin)
    const classicIntroAlpha = !this.started
      ? 0.62
      : timeMs < 2400
        ? 0.62
        : timeMs < 4000
          ? Math.max(0, 0.62 * (1 - (timeMs - 2400) / 1600))
          : 0;
    renderMechanicalKeyDeck(ctx, this.laneSkin, liveGeom, {
      keyBindings: this.cfg.keyBindings,
      keyPressed: this.keyPressed,
      laneGlow: this.laneGlow,
      receptorImpact: this.receptorImpact,
      showHpBar: this.started && this.cfg.enableFail !== false,
      compact: W < 500,
      classicKeyHintAlpha: classicIntroAlpha,
    });

    // 6. Dual-Ring Shockwaves + Zero-GC Directional Hit Sparks & Hold Embers
    if (this.cfg.effectsEnabled) {
      for (let i = 0; i < MAX_BURSTS; i++) {
        const b = this.bursts[i];
        if (!b.active) continue;
        const age = Math.min(1, (now - b.startAt) / 360);
        const easeOut = 1 - Math.pow(1 - age, 3);
        const cx = boardX + b.lane * laneW + laneW / 2;
        const radius = laneW * 0.2 + easeOut * (laneW * 0.68);
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - age);
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 3.2 * (1 - age) + 0.8;
        ctx.beginPath();
        ctx.ellipse(cx, judgeY, radius, radius * 0.4, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Crisp inner bright flash ring on PERFECT hits
        if (b.judgement === 'PERFECT' && age < 0.55) {
          const innerP = age / 0.55;
          const innerR = laneW * 0.12 + innerP * (laneW * 0.36);
          ctx.globalAlpha = Math.max(0, (1 - innerP) * 0.88);
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 2 * (1 - innerP) + 0.6;
          ctx.beginPath();
          ctx.ellipse(cx, judgeY, innerR, innerR * 0.36, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Draw pooled sparks & hold embers
      ctx.save();
      for (let i = 0; i < MAX_SPARKS; i++) {
        const sp = this.sparks[i];
        if (!sp.active) continue;
        const lifeRatio = 1 - sp.age / sp.maxLife;
        if (lifeRatio <= 0) continue;
        ctx.globalAlpha = Math.min(1, lifeRatio * 1.15);
        ctx.fillStyle = sp.color;
        if (sp.kind === 'shard') {
          const r = sp.size * (0.45 + lifeRatio * 0.7);
          ctx.beginPath();
          ctx.moveTo(sp.x, sp.y - r * 1.35);
          ctx.lineTo(sp.x + r, sp.y);
          ctx.lineTo(sp.x, sp.y + r * 1.35);
          ctx.lineTo(sp.x - r, sp.y);
          ctx.closePath();
          ctx.fill();
        } else {
          const r = sp.size * (0.5 + lifeRatio * 0.6);
          ctx.fillRect(sp.x - r / 2, sp.y - r / 2, r, r);
        }
      }
      ctx.restore();
    }

    // 7. Combo, Live AP/FC Status Pill & Milestone Sweep
    const centerY = isUp ? H * 0.56 : H * 0.42;
    if (this.combo >= 2) {
      const popAge = this.floatingJudge ? (now - this.floatingJudge.startAt) / 145 : 1;
      const bump =
        popAge < 1 ? 1 + Math.sin(popAge * Math.PI) * 0.16 + (1 - popAge) * 0.08 : 1;
      ctx.save();
      ctx.translate(W / 2, centerY);
      ctx.scale(bump, bump);
      if (this.cfg.effectsEnabled) {
        ctx.shadowColor = this.comboSkin.colors.comboGlow;
        ctx.shadowBlur = this.combo >= 100 ? 22 : 12;
      }
      ctx.font = `900 ${this.combo >= 100 ? 58 : 50}px "Plus Jakarta Sans", "Inter", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle =
        feverTier >= 5 && this.comboSkin.id === 'default'
          ? '#FEF08A'
          : this.comboSkin.colors.comboPrimary;
      ctx.fillText(String(this.combo), 0, 0);

      ctx.shadowBlur = 0;
      ctx.font = '700 11px "Plus Jakarta Sans", "Inter", sans-serif';
      ctx.fillStyle = 'rgba(245,245,250,0.68)';
      ctx.fillText(this.cfg.autoPlay ? 'AUTO DJ' : 'COMBO', 0, 34);

      // Minimal live AP / FC streak tag when maintaining a clean combo (>= 10)
      if (!this.cfg.autoPlay && this.combo >= 10 && this.counts.MISS === 0) {
        const isApAlive = this.counts.GOOD === 0 && this.counts.OFFBEAT === 0;
        const badgeText = isApAlive ? 'AP' : 'FC';
        const badgeColor = isApAlive ? '#FDE047' : '#38BDF8';
        ctx.font = '800 9.5px "Plus Jakarta Sans", "Inter", sans-serif';
        ctx.fillStyle = isApAlive ? 'rgba(250, 204, 21, 0.16)' : 'rgba(56, 189, 248, 0.15)';
        this.drawRoundRect(ctx, -15, 43, 30, 14, 7);
        ctx.fill();
        ctx.fillStyle = badgeColor;
        ctx.fillText(badgeText, 0, 50.5);
      }

      if (feverTier >= 2) {
        const feverLabel = feverTier >= 5 ? 'MAX FEVER x5' : `FEVER x${feverTier}`;
        ctx.font = '800 11px "Plus Jakarta Sans", "Inter", sans-serif';
        ctx.fillStyle = feverTier >= 5 ? '#FFE066' : feverTier === 4 ? '#FF6F95' : '#00D9FF';
        ctx.fillText(feverLabel, 0, -38);
      }
      ctx.restore();
    }

    if (this.activeMilestone && now - this.milestoneStartAt < 1100 && this.cfg.effectsEnabled) {
      const p = (now - this.milestoneStartAt) / 1100;
      const alpha = p < 0.18 ? p / 0.18 : 1 - (p - 0.18) / 0.82;
      const lineSpread = Math.min(1, p * 3.4) * Math.min(120, laneMaxW * 0.42);
      const my = centerY - 64 - p * 14;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.strokeStyle = this.comboSkin.colors.judgeLine;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(W / 2 - lineSpread, my + 12);
      ctx.lineTo(W / 2 + lineSpread, my + 12);
      ctx.stroke();

      ctx.font = '800 20px "Plus Jakarta Sans", "Inter", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = this.comboSkin.colors.judgeLine;
      ctx.fillText(`${this.activeMilestone} COMBO`, W / 2, my);
      ctx.restore();
    }

    // 8. Floating judgement label
    if (this.floatingJudge) {
      const age = (now - this.floatingJudge.startAt) / 520;
      if (age < 1) {
        const alpha = age < 0.15 ? 1 : 1 - (age - 0.15) / 0.85;
        const scale = age < 0.12 ? 1.22 - age * 1.85 : 1;
        const jy = centerY + 74;
        ctx.save();
        ctx.translate(W / 2, jy);
        ctx.scale(scale, scale);
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.font = '900 27px "Plus Jakarta Sans", "Inter", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = this.floatingJudge.color;
        if (this.cfg.effectsEnabled) {
          ctx.shadowColor = this.floatingJudge.color;
          ctx.shadowBlur = 14;
        }
        ctx.fillText(this.floatingJudge.text, 0, 0);

        if (this.floatingJudge.deltaLabel) {
          ctx.shadowBlur = 0;
          ctx.font = '700 11px "Plus Jakarta Sans", "Inter", sans-serif';
          ctx.fillStyle = this.floatingJudge.deltaLabel.startsWith('FAST') ? '#38BDF8' : '#FBBF24';
          ctx.fillText(this.floatingJudge.deltaLabel, 0, 21);
        }
        ctx.restore();
      }
    }

    // 9. Sleek Live Timing Error Bar (FAST <-> PERFECT <-> LATE scatter gauge + moving average caret)
    if (this.started && (this.cfg.showFastLate !== false || this.cfg.showSyncDebug) && this.errorSamples > 0) {
      const barW = Math.min(200, laneMaxW * 0.68);
      const barX = (W - barW) / 2;
      const barY = centerY + 114;
      const maxRange = Math.max(120, this.cfg.windows.missMs);
      const halfW = barW / 2;

      ctx.save();
      // Subtle matte capsule backdrop
      ctx.fillStyle = 'rgba(8, 10, 16, 0.56)';
      this.drawRoundRect(ctx, barX, barY, barW, 6, 3);
      ctx.fill();

      // Color-coded judgement zones (OFFBEAT -> GOOD -> PERFECT)
      const offW = Math.min(halfW, (this.cfg.windows.offbeatMs / maxRange) * halfW);
      const goodW = Math.min(halfW, (this.cfg.windows.goodMs / maxRange) * halfW);
      const perfW = Math.min(halfW, (this.cfg.windows.perfectMs / maxRange) * halfW);

      ctx.fillStyle = 'rgba(251, 191, 36, 0.24)';
      ctx.fillRect(W / 2 - offW, barY + 1.5, offW * 2, 3);
      ctx.fillStyle = 'rgba(52, 211, 153, 0.32)';
      ctx.fillRect(W / 2 - goodW, barY + 1.5, goodW * 2, 3);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.fillRect(W / 2 - perfW, barY + 1.5, perfW * 2, 3);

      // Center 0ms hairline
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.fillRect(W / 2 - 0.75, barY - 2, 1.5, 10);

      // Recent individual hit ticks
      for (let i = 0; i < MAX_ERROR_TICKS; i++) {
        const tick = this.errorTicks[i];
        if (!tick.active) continue;
        const age = (now - tick.at) / 4200;
        if (age >= 1) continue;
        const clamped = Math.max(-maxRange, Math.min(maxRange, tick.deltaMs));
        const tx = W / 2 + (clamped / maxRange) * halfW;
        ctx.globalAlpha = Math.max(0.12, (1 - age) * 0.9);
        ctx.fillStyle = tick.color;
        ctx.fillRect(tx - 1, barY - 1, 2, 8);
      }

      // Smoothed moving-average pointer caret right above bar
      const avgClamped = Math.max(-maxRange, Math.min(maxRange, this.smoothedErrorMs));
      const avgX = W / 2 + (avgClamped / maxRange) * halfW;
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.moveTo(avgX, barY - 1.5);
      ctx.lineTo(avgX - 3.5, barY - 6);
      ctx.lineTo(avgX + 3.5, barY - 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 10. Rhythm Plus V2-style horizontal straight HP bar aligned to the bottom of the highway
    if (this.started && this.cfg.enableFail !== false) {
      const barPad = 8;
      const barX = boardX + barPad;
      const barW = Math.max(120, laneMaxW - barPad * 2);
      const barH = 7;
      const barY = H - 15;
      const ratio = Math.max(0, Math.min(1, this.displayHealth / INITIAL_HEALTH));
      const isDanger = this.displayHealth <= 38;
      const isCritical = this.displayHealth <= 22;
      const isWarn = this.displayHealth <= 55;
      const pulse = isDanger ? 0.68 + Math.sin(now * (isCritical ? 0.016 : 0.01)) * 0.32 : 1;

      ctx.save();
      // Subtle label row right above the bottom bar
      ctx.font = '700 9px "Plus Jakarta Sans", "Inter", sans-serif';
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'left';
      ctx.fillStyle = isDanger ? '#FF6B8B' : isWarn ? '#FFBE3B' : 'rgba(245, 245, 250, 0.55)';
      ctx.fillText(isDanger ? 'HP DANGER' : 'HP', barX + 2, barY - 3);

      ctx.textAlign = 'right';
      ctx.fillStyle = isDanger ? '#FF88A8' : isWarn ? '#FFE066' : 'rgba(0, 217, 255, 0.78)';
      ctx.fillText(`${Math.ceil(this.displayHealth)}%`, barX + barW - 2, barY - 3);

      // Horizontal capsule track
      ctx.fillStyle = 'rgba(11, 11, 18, 0.76)';
      ctx.strokeStyle = isDanger
        ? `rgba(255, 59, 107, ${(0.45 + pulse * 0.45).toFixed(3)})`
        : 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      this.drawRoundRect(ctx, barX, barY, barW, barH, 3.5);
      ctx.fill();
      ctx.stroke();

      // Horizontal left-to-right neon fill
      if (ratio > 0.005) {
        const fillW = Math.max(6, (barW - 2) * ratio);
        const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
        if (isDanger) {
          grad.addColorStop(0, '#FF1E56');
          grad.addColorStop(1, '#FF6B8B');
        } else if (isWarn) {
          grad.addColorStop(0, '#FF7A3B');
          grad.addColorStop(1, '#FFE066');
        } else if (this.uiSkin.gear.style === 'classic_default') {
          grad.addColorStop(0, '#9B6CFF');
          grad.addColorStop(0.5, '#00D9FF');
          grad.addColorStop(1, '#2DE0A0');
        } else {
          grad.addColorStop(0, this.uiSkin.gear.frameAccent);
          grad.addColorStop(0.55, this.uiSkin.colors.judgeLine);
          grad.addColorStop(1, this.uiSkin.gear.frameAccentAlt);
        }
        ctx.shadowColor = isDanger
          ? '#FF2A5F'
          : isWarn
            ? '#FFBE3B'
            : this.uiSkin.gear.style === 'classic_default'
              ? '#00D9FF'
              : this.uiSkin.colors.judgeLine;
        ctx.shadowBlur = isDanger ? 14 * pulse : 8;
        ctx.fillStyle = grad;
        this.drawRoundRect(ctx, barX + 1, barY + 1, fillW, barH - 2, 2.5);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      ctx.restore();
    }
  }

  private resolveLaneColor(lane: number, keyCount: number, isAccent: boolean): string {
    return resolveLaneNoteColor(this.noteSkin, lane, keyCount, isAccent);
  }

  private drawNoteShape(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    shape: SkinPalette['noteShape']
  ) {
    drawNoteShapePath(ctx, x, y, w, h, shape);
  }

  private drawRoundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ) {
    drawRoundRectPath(ctx, x, y, w, h, r);
  }
}
