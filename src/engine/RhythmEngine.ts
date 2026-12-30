import { getSkinById } from '../lib/skins';
import { formatKeyCode } from '../data/keyLayouts';
import type { ChartNote, JudgementCounts, JudgementType, SkinPalette } from '../types/game';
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

interface RuntimeNote extends ChartNote {
  state: 'pending' | 'holding' | 'hit' | 'missed';
  wasPausedWhileHolding?: boolean;
}

interface HitBurst {
  lane: number;
  color: string;
  startAt: number;
  judgement: JudgementType;
}

interface FloatingJudge {
  text: string;
  color: string;
  startAt: number;
  deltaLabel?: string;
}

interface ErrorTick {
  deltaMs: number;
  color: string;
  at: number;
}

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

  // Timing telemetry (Phase 2)
  private lastDeltaMs: number | null = null;
  private errorSumAbs = 0;
  private errorSumSigned = 0;
  private errorSamples = 0;
  private fastCount = 0;
  private lateCount = 0;
  private errorTicks: ErrorTick[] = [];
  private fps = 60;
  private fpsFrames = 0;
  private fpsLastSample = 0;
  private visibleNoteCount = 0;

  private keyPressed: boolean[] = [];
  private laneGlow: number[] = [];
  private bursts: HitBurst[] = [];
  private floatingJudge: FloatingJudge | null = null;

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

    this.notes = cfg.chart.notes
      .slice()
      .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane)
      .map((n) => ({ ...n, state: 'pending' }));

    this.totalJudgements = Math.max(1, countTotalJudgements(cfg.chart.notes));
    this.keyPressed = new Array(cfg.chart.keyCount).fill(false);
    this.laneGlow = new Array(cfg.chart.keyCount).fill(0);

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
    if (typeof deltaMs === 'number' && Number.isFinite(deltaMs)) {
      this.lastDeltaMs = Math.round(deltaMs);
      if (j !== 'MISS') {
        this.errorSumAbs += Math.abs(deltaMs);
        this.errorSumSigned += deltaMs;
        this.errorSamples += 1;
        if (deltaMs < -8) this.fastCount += 1;
        else if (deltaMs > 8) this.lateCount += 1;
      }
      this.errorTicks.push({
        deltaMs: Math.max(-180, Math.min(180, deltaMs)),
        color: this.getJudgementColor(j),
        at: now,
      });
      if (this.errorTicks.length > 24) this.errorTicks.shift();
    }

    if (next.milestone !== null) {
      this.activeMilestone = next.milestone;
      this.milestoneStartAt = now;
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

    if (this.cfg.effectsEnabled && j !== 'MISS') {
      this.bursts.push({ lane, color, startAt: now, judgement: j });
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

  private tick(now: number, dt: number) {
    // Update smooth lane press glow
    for (let i = 0; i < this.laneGlow.length; i++) {
      const target = this.keyPressed[i] ? 1 : 0;
      this.laneGlow[i] += (target - this.laneGlow[i]) * Math.min(1, dt * 18);
    }

    // Smooth HP gauge interpolation
    this.displayHealth += (this.health - this.displayHealth) * Math.min(1, dt * 12);

    // Expire visual bursts & debug ticks
    this.bursts = this.bursts.filter((b) => now - b.startAt < 380);
    this.errorTicks = this.errorTicks.filter((t) => now - t.at < 3500);

    if (this.paused || this.ended) return;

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
    const judgeY = isUp ? H * (1 - this.cfg.judgeLinePos) : H * this.cfg.judgeLinePos;
    const pxPerMs = (0.34 + this.cfg.noteSpeed * 0.22) * (H / 760);
    const lookAheadMs = H / Math.max(0.05, pxPerMs) + 300;
    const noteH = Math.max(11, Math.min(22, 14 * this.cfg.noteScale));
    const timeMs = this.started ? this.getChartTimeMs() : -9999;

    const isDefaultLineSkin = this.lineSkin.id === 'default';
    const leftRailTop = isDefaultLineSkin ? '#38BDF8' : this.lineSkin.colors.judgeLine;
    const leftRailBottom = isDefaultLineSkin ? '#FF5E9C' : this.noteSkin.colors.notePrimary;
    const rightRailTop = isDefaultLineSkin ? '#22D3EE' : this.lineSkin.colors.judgeLine;
    const rightRailBottom = isDefaultLineSkin ? '#FF7EB3' : this.noteSkin.colors.noteSecondary;

    // 1. Translucent glass highway column + Neon gradient side rails + Combo FEVER aura
    const feverTier =
      this.combo >= 300 ? 5 : this.combo >= 200 ? 4 : this.combo >= 100 ? 3 : this.combo >= 50 ? 2 : 1;
    const bpmForPulse = Math.max(40, this.cfg.chart.bpm || 120);
    const beatMsForPulse = 60000 / bpmForPulse;
    const beatPulse = this.started
      ? 1 -
        (((Math.max(0, timeMs) % beatMsForPulse) + beatMsForPulse) % beatMsForPulse) /
          beatMsForPulse
      : 0.35;

    ctx.save();
    ctx.fillStyle =
      this.laneSkin.id === 'default' ? 'rgba(11, 12, 20, 0.62)' : this.laneSkin.colors.laneBg;
    ctx.fillRect(boardX, 0, laneMaxW, H);

    // Subtle soft ambient outer bloom along left & right highway edges
    if (this.cfg.effectsEnabled) {
      const baseGlowW = feverTier >= 2 ? 18 + feverTier * 4 : 16;
      const glowAlpha =
        feverTier >= 2
          ? (0.16 + feverTier * 0.04) * (0.68 + beatPulse * 0.32)
          : 0.14;
      const leftBloomColor =
        feverTier >= 5 ? '#FFE066' : feverTier === 4 ? '#FF3B6B' : '#FF5E9C';
      const rightBloomColor =
        feverTier >= 5 ? '#FFE066' : feverTier === 4 ? '#FF3B6B' : '#00E5FF';

      const leftGrad = ctx.createLinearGradient(boardX - baseGlowW, 0, boardX + 4, 0);
      leftGrad.addColorStop(0, 'transparent');
      leftGrad.addColorStop(1, leftBloomColor);
      ctx.globalAlpha = glowAlpha;
      ctx.fillStyle = leftGrad;
      ctx.fillRect(boardX - baseGlowW, 0, baseGlowW + 4, H);

      const rightGrad = ctx.createLinearGradient(
        boardX + laneMaxW - 4,
        0,
        boardX + laneMaxW + baseGlowW,
        0
      );
      rightGrad.addColorStop(0, rightBloomColor);
      rightGrad.addColorStop(1, 'transparent');
      ctx.fillStyle = rightGrad;
      ctx.fillRect(boardX + laneMaxW - 4, 0, baseGlowW + 4, H);
    }

    // Crisp luminous vertical left & right highway rails (top-to-bottom 0..H)
    ctx.globalAlpha = feverTier >= 2 ? 0.72 + beatPulse * 0.2 : 0.68;
    ctx.lineWidth = 2;

    const leftRailGrad = ctx.createLinearGradient(0, 0, 0, H);
    leftRailGrad.addColorStop(0, leftRailTop);
    leftRailGrad.addColorStop(0.55, '#B56CFF');
    leftRailGrad.addColorStop(1, leftRailBottom);
    ctx.strokeStyle = leftRailGrad;
    ctx.beginPath();
    ctx.moveTo(boardX, 0);
    ctx.lineTo(boardX, H);
    ctx.stroke();

    const rightRailGrad = ctx.createLinearGradient(0, 0, 0, H);
    rightRailGrad.addColorStop(0, rightRailTop);
    rightRailGrad.addColorStop(0.65, '#38BDF8');
    rightRailGrad.addColorStop(1, rightRailBottom);
    ctx.strokeStyle = rightRailGrad;
    ctx.beginPath();
    ctx.moveTo(boardX + laneMaxW, 0);
    ctx.lineTo(boardX + laneMaxW, H);
    ctx.stroke();
    ctx.restore();

    // 2. Lane dividers & pressed feedback beams
    for (let i = 0; i < keyCount; i++) {
      const lx = boardX + i * laneW;
      if (i > 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.028)';
        ctx.fillRect(lx, 0, 1, H);
      }

      const glow = this.laneGlow[i];
      if (glow > 0.02) {
        const laneBeamColor = this.resolveLaneColor(i, keyCount, false);
        const grad = ctx.createLinearGradient(0, judgeY, 0, isUp ? H * 0.65 : judgeY - H * 0.36);
        grad.addColorStop(0, `${laneBeamColor}44`);
        grad.addColorStop(1, 'transparent');
        ctx.save();
        ctx.globalAlpha = glow;
        ctx.fillStyle = grad;
        ctx.fillRect(
          lx + 1,
          isUp ? judgeY : Math.max(0, judgeY - H * 0.36),
          laneW - 2,
          H * 0.36
        );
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
        if (!isMeasure) continue;
        ctx.fillStyle = 'rgba(255,255,255,0.065)';
        ctx.fillRect(boardX + 1, by, laneMaxW - 2, 1);
      }
      ctx.restore();
    }

    // 4. Render visible notes (Translucent Crystal Glass Hold Notes + Luminous Capsule Tap Notes)
    let visible = 0;
    if (this.started) {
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

        if (note.type === 'hold' && note.durationMs > 0) {
          ctx.save();
          const bodyTop = Math.min(headY, tailY);
          const bodyH = Math.max(4, Math.abs(tailY - headY));
          const isHolding = note.state === 'holding';

          // Frosted translucent neon glass rectangle (full tap-note width)
          const bodyGrad = ctx.createLinearGradient(nx, bodyTop, nx, bodyTop + bodyH);
          bodyGrad.addColorStop(0, `${primaryColor}${isHolding ? '52' : '33'}`);
          bodyGrad.addColorStop(0.5, `${primaryColor}${isHolding ? '42' : '24'}`);
          bodyGrad.addColorStop(1, `${primaryColor}${isHolding ? '66' : '40'}`);
          ctx.fillStyle = bodyGrad;
          this.drawRoundRect(ctx, nx, bodyTop, nw, bodyH, 5);
          ctx.fill();

          // Luminous outer crystal border
          if (this.cfg.effectsEnabled) {
            ctx.shadowColor = primaryColor;
            ctx.shadowBlur = isHolding ? 16 : 9;
          }
          ctx.strokeStyle = isHolding ? '#FFFFFF' : primaryColor;
          ctx.lineWidth = isHolding ? 2.2 : 1.7;
          this.drawRoundRect(ctx, nx, bodyTop, nw, bodyH, 5);
          ctx.stroke();
          ctx.shadowBlur = 0;

          // Center vertical spine beam inside hold body
          if (bodyH > 10) {
            ctx.strokeStyle = isHolding
              ? 'rgba(255, 255, 255, 0.78)'
              : 'rgba(255, 255, 255, 0.42)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(nx + nw / 2, bodyTop + 3);
            ctx.lineTo(nx + nw / 2, bodyTop + bodyH - 3);
            ctx.stroke();
          }

          // Glowing Tail Cap bar
          const capH = Math.max(7, noteH * 0.58);
          ctx.fillStyle = primaryColor;
          if (this.cfg.effectsEnabled) {
            ctx.shadowColor = primaryColor;
            ctx.shadowBlur = 8;
          }
          this.drawRoundRect(ctx, nx, tailY - capH / 2, nw, capH, capH / 2);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.fillStyle = 'rgba(255,255,255,0.82)';
          this.drawRoundRect(ctx, nx + 3, tailY - 1.5, Math.max(4, nw - 6), 3, 1.5);
          ctx.fill();

          // Active hold plasma pulse at judgement line
          if (isHolding && this.cfg.effectsEnabled) {
            const pulseR = laneW * (0.28 + 0.1 * Math.sin(now * 0.024));
            ctx.globalAlpha = 0.85;
            ctx.strokeStyle = primaryColor;
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.ellipse(lx + laneW / 2, judgeY, pulseR, pulseR * 0.42, 0, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
        }

        // Luminous neon capsule Tap / Hold-Head bar
        ctx.save();
        if (this.cfg.effectsEnabled) {
          ctx.shadowColor = primaryColor;
          ctx.shadowBlur = note.state === 'holding' ? 18 : 13;
        }
        ctx.fillStyle = primaryColor;
        this.drawNoteShape(ctx, nx, headY - noteH / 2, nw, noteH, this.noteSkin.noteShape);
        ctx.fill();

        // Crisp bright white inner specular core
        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
        const coreH = Math.max(3, noteH * 0.34);
        this.drawRoundRect(
          ctx,
          nx + 3,
          headY - coreH / 2,
          Math.max(6, nw - 6),
          coreH,
          coreH / 2
        );
        ctx.fill();
        ctx.restore();
      }
    }
    this.visibleNoteCount = visible;

    // 5. Gradient Judgement Line & Auto-Fading Minimal Key Hints
    ctx.save();
    const judgeLineGrad = ctx.createLinearGradient(boardX, 0, boardX + laneMaxW, 0);
    if (isDefaultLineSkin) {
      judgeLineGrad.addColorStop(0, '#FF5E9C');
      judgeLineGrad.addColorStop(0.5, '#C084FC');
      judgeLineGrad.addColorStop(1, '#22D3EE');
    } else {
      judgeLineGrad.addColorStop(0, this.lineSkin.colors.judgeLine);
      judgeLineGrad.addColorStop(1, this.noteSkin.colors.noteSecondary);
    }
    if (this.cfg.effectsEnabled) {
      ctx.shadowColor = isDefaultLineSkin ? '#C084FC' : this.lineSkin.colors.judgeGlow;
      ctx.shadowBlur = 16;
    }
    ctx.fillStyle = judgeLineGrad;
    ctx.fillRect(boardX, judgeY - 1.75, laneMaxW, 3.5);
    ctx.restore();

    // Subtle key hints: visible during first 3.8s of song (then auto-fade for ultra-clean highway like Rhythm Plus V2)
    if (this.started) {
      const introAlpha =
        timeMs < 2400 ? 0.62 : timeMs < 4000 ? Math.max(0, 0.62 * (1 - (timeMs - 2400) / 1600)) : 0;
      for (let i = 0; i < keyCount; i++) {
        const pressed = this.keyPressed[i];
        const glow = this.laneGlow[i];
        const alpha = Math.max(introAlpha, glow * 0.78);
        if (alpha <= 0.02) continue;

        const lx = boardX + i * laneW;
        const ry = isUp ? judgeY - 26 : judgeY + 18;
        const laneColor = this.resolveLaneColor(i, keyCount, false);

        ctx.save();
        ctx.globalAlpha = alpha;
        if (pressed) {
          ctx.fillStyle = `${laneColor}33`;
          const padX = Math.max(4, laneW * 0.1);
          this.drawRoundRect(ctx, lx + padX, ry - 11, laneW - padX * 2, 22, 6);
          ctx.fill();
        }
        ctx.fillStyle = pressed ? '#FFFFFF' : 'rgba(245,245,250,0.82)';
        ctx.font = '700 11px "Plus Jakarta Sans", "Inter", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const label = formatKeyCode(this.cfg.keyBindings[i] || `K${i + 1}`);
        ctx.fillText(label, lx + laneW / 2, ry);
        ctx.restore();
      }
    }

    // 6. Hit burst effects
    if (this.cfg.effectsEnabled) {
      for (const b of this.bursts) {
        const age = (now - b.startAt) / 380;
        const cx = boardX + b.lane * laneW + laneW / 2;
        const radius = laneW * 0.25 + age * (laneW * 0.65);
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - age);
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 4 * (1 - age) + 1;
        ctx.beginPath();
        ctx.ellipse(cx, judgeY, radius, radius * 0.42, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 7. Combo & Milestone
    const centerY = isUp ? H * 0.56 : H * 0.42;
    if (this.combo >= 2) {
      const bump =
        this.floatingJudge && now - this.floatingJudge.startAt < 140
          ? 1 + (1 - (now - this.floatingJudge.startAt) / 140) * 0.22
          : 1;
      ctx.save();
      ctx.translate(W / 2, centerY);
      ctx.scale(bump, bump);
      if (this.cfg.effectsEnabled) {
        ctx.shadowColor = this.comboSkin.colors.comboGlow;
        ctx.shadowBlur = this.combo >= 100 ? 28 : 16;
      }
      ctx.font = `900 ${this.combo >= 100 ? 58 : 50}px "Plus Jakarta Sans", "Inter", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = this.comboSkin.colors.comboPrimary;
      ctx.fillText(String(this.combo), 0, 0);

      ctx.shadowBlur = 0;
      ctx.font = '700 12px "Plus Jakarta Sans", "Inter", sans-serif';
      ctx.fillStyle = 'rgba(245,245,250,0.72)';
      ctx.fillText(this.cfg.autoPlay ? 'AUTO DJ COMBO' : 'COMBO', 0, 34);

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
      const alpha = p < 0.2 ? p / 0.2 : 1 - (p - 0.2) / 0.8;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = '800 22px "Plus Jakarta Sans", "Inter", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = this.comboSkin.colors.judgeLine;
      ctx.shadowColor = this.comboSkin.colors.comboGlow;
      ctx.shadowBlur = 24;
      ctx.fillText(`${this.activeMilestone} COMBO!`, W / 2, centerY - 62 - p * 18);
      ctx.restore();
    }

    // 8. Floating judgement label
    if (this.floatingJudge) {
      const age = (now - this.floatingJudge.startAt) / 520;
      if (age < 1) {
        const alpha = age < 0.15 ? 1 : 1 - (age - 0.15) / 0.85;
        const scale = age < 0.12 ? 1.24 - age * 2 : 1;
        const jy = centerY + 68;
        ctx.save();
        ctx.translate(W / 2, jy);
        ctx.scale(scale, scale);
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.font = '900 28px "Plus Jakarta Sans", "Inter", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = this.floatingJudge.color;
        if (this.cfg.effectsEnabled) {
          ctx.shadowColor = this.floatingJudge.color;
          ctx.shadowBlur = 18;
        }
        ctx.fillText(this.floatingJudge.text, 0, 0);

        if (this.floatingJudge.deltaLabel) {
          ctx.shadowBlur = 0;
          ctx.font = '700 11px "Plus Jakarta Sans", "Inter", sans-serif';
          ctx.fillStyle = this.floatingJudge.deltaLabel.startsWith('FAST') ? '#00D9FF' : '#FFBE3B';
          ctx.fillText(this.floatingJudge.deltaLabel, 0, 22);
        }
        ctx.restore();
      }
    }

    // 9. Optional Hit Error Bar (FAST / LATE visual timing calibrator when Debug enabled)
    if (this.cfg.showSyncDebug) {
      const barW = Math.min(260, laneMaxW * 0.85);
      const barX = (W - barW) / 2;
      const barY = isUp ? judgeY - 58 : judgeY + 52;
      const maxRange = 180;
      ctx.save();
      ctx.fillStyle = 'rgba(11, 11, 18, 0.72)';
      this.drawRoundRect(ctx, barX, barY, barW, 12, 6);
      ctx.fill();

      // Perfect zone indicator
      const perfW = (this.cfg.windows.perfectMs / maxRange) * (barW / 2);
      ctx.fillStyle = 'rgba(0, 217, 255, 0.28)';
      ctx.fillRect(W / 2 - perfW, barY + 2, perfW * 2, 8);

      // Center 0ms marker
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(W / 2 - 1, barY - 2, 2, 16);

      // Individual recent timing ticks
      for (const tick of this.errorTicks) {
        const age = (now - tick.at) / 3500;
        const tx = W / 2 + (tick.deltaMs / maxRange) * (barW / 2);
        ctx.globalAlpha = Math.max(0.1, 1 - age);
        ctx.fillStyle = tick.color;
        ctx.fillRect(tx - 1.5, barY + 1, 3, 10);
      }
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
        } else {
          grad.addColorStop(0, '#9B6CFF');
          grad.addColorStop(0.5, '#00D9FF');
          grad.addColorStop(1, '#2DE0A0');
        }
        ctx.shadowColor = isDanger ? '#FF2A5F' : isWarn ? '#FFBE3B' : '#00D9FF';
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
    if (this.noteSkin.id === 'default') {
      if (keyCount % 2 === 1 && lane === Math.floor(keyCount / 2)) {
        return '#FFE066';
      }
      if (lane === 0) return '#FF6B9E';
      if (lane === keyCount - 1) return '#22D3EE';
      if (lane < keyCount / 2) return '#C084FC';
      return '#7DD3FC';
    }
    const isOuter = lane === 0 || lane === keyCount - 1;
    const isCenter = keyCount % 2 === 1 && lane === Math.floor(keyCount / 2);
    if (isAccent || isCenter) return this.noteSkin.colors.noteAccent;
    if (isOuter) return this.noteSkin.colors.notePrimary;
    return this.noteSkin.colors.noteSecondary;
  }

  private drawNoteShape(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    shape: SkinPalette['noteShape']
  ) {
    if (shape === 'bar') {
      ctx.beginPath();
      ctx.rect(x, y + h * 0.15, w, h * 0.7);
      return;
    }
    if (shape === 'pill') {
      this.drawRoundRect(ctx, x, y, w, h, h / 2);
      return;
    }
    if (shape === 'sharp') {
      ctx.beginPath();
      ctx.moveTo(x + 8, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w - 8, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      return;
    }
    if (shape === 'diamond') {
      ctx.beginPath();
      ctx.moveTo(x + w * 0.1, y);
      ctx.lineTo(x + w * 0.9, y);
      ctx.lineTo(x + w, y + h * 0.5);
      ctx.lineTo(x + w * 0.9, y + h);
      ctx.lineTo(x + w * 0.1, y + h);
      ctx.lineTo(x, y + h * 0.5);
      ctx.closePath();
      return;
    }
    this.drawRoundRect(ctx, x, y, w, h, 7);
  }

  private drawRoundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }
}
