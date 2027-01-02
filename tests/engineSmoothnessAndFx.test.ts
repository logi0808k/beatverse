import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { VisualClockSmoother } from '../src/engine/visualClock';
import {
  normalizeWheelDeltaY,
  shouldBypassSmoothScroll,
  stepSmoothScroll,
} from '../src/lib/smoothScroll';

const ROOT = path.resolve(__dirname, '..');
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('120fps VisualClockSmoother for silky note scrolling', () => {
  it('interpolates monotonically across discrete audio hardware quanta without micro-stutter or drift', () => {
    const clock = new VisualClockSmoother();
    clock.reset(0, 1000);

    // Simulate 120Hz rAF frames (~8.33ms) while raw audio clock steps coarsely every 20ms
    const samples: number[] = [];
    for (let frame = 1; frame <= 60; frame++) {
      const perfMs = 1000 + frame * 8.3333;
      const trueAudioMs = frame * 8.3333;
      const quantizedAudioMs = Math.floor(trueAudioMs / 20) * 20;
      const visual = clock.sample(quantizedAudioMs, perfMs, 1, false);
      samples.push(visual);

      // Must stay tightly phase-locked within ±18ms of quantized raw audio
      expect(Math.abs(visual - quantizedAudioMs)).toBeLessThanOrEqual(18.01);
    }

    // Must advance monotonically (zero backward jitter!) and have smooth per-frame steps
    for (let i = 1; i < samples.length; i++) {
      const step = samples[i] - samples[i - 1];
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThan(15);
    }
  });

  it('snaps cleanly on large seeks / buffering recovery and respects playbackRate', () => {
    const clock = new VisualClockSmoother();
    clock.reset(1000, 5000);

    // 0.5X slow practice advances at half wall-clock rate
    const v1 = clock.sample(1008, 5016, 0.5, false);
    expect(v1).toBeGreaterThan(1005);
    expect(v1).toBeLessThan(1012);

    // Seek jump (> 45ms) snaps immediately without lag
    const snapped = clock.sample(8500, 5032, 0.5, false);
    expect(snapped).toBe(8500);

    // Paused state locks straight to raw audio time
    const paused = clock.sample(8500, 5100, 1, true);
    expect(paused).toBe(8500);
  });
});

describe('Desktop PC smooth wheel scroll engine', () => {
  it('normalizes pixel, line, and page wheel deltas cleanly', () => {
    expect(normalizeWheelDeltaY(100, 0, 800)).toBe(100);
    expect(normalizeWheelDeltaY(3, 1, 800)).toBe(108);
    expect(normalizeWheelDeltaY(1, 2, 800)).toBe(680);
    expect(normalizeWheelDeltaY(Number.NaN, 0, 800)).toBe(0);
  });

  it('converges smoothly within bounds and terminates without infinite rAF spinning', () => {
    let cur = 0;
    const target = 360;
    let done = false;
    let frames = 0;

    while (!done && frames < 240) {
      const res = stepSmoothScroll(cur, target, 1 / 60, 1200);
      expect(res.nextY).toBeGreaterThanOrEqual(cur);
      expect(res.nextY).toBeLessThanOrEqual(1200);
      cur = res.nextY;
      done = res.done;
      frames += 1;
    }

    expect(done).toBe(true);
    expect(cur).toBe(target);
    expect(frames).toBeLessThan(90);

    // Clamps cleanly against document bottom
    const bottom = stepSmoothScroll(1150, 1800, 1 / 60, 1200);
    expect(bottom.clampedTarget).toBe(1200);
    expect(bottom.nextY).toBeLessThanOrEqual(1200);
  });

  it('always bypasses smooth scroll for zoom gestures (Ctrl/Meta)', () => {
    expect(shouldBypassSmoothScroll(null, 120, true)).toBe(true);
  });
});

describe('Zero-GC arcade VFX, gameplay QoL, and PC-only smooth scroll wiring', () => {
  it('uses VisualClockSmoother, fixed VFX pools, cached gradients, and live timing bar in RhythmEngine', () => {
    const engineSrc = readSrc('src/engine/RhythmEngine.ts');
    expect(engineSrc).toContain('new VisualClockSmoother()');
    expect(engineSrc).toContain('MAX_BURSTS');
    expect(engineSrc).toContain('MAX_SPARKS');
    expect(engineSrc).toContain('MAX_ERROR_TICKS');
    expect(engineSrc).toContain('cachedJudgeLineGrad');
    expect(engineSrc).toContain('spawnHitBurst');
    expect(engineSrc).toContain('spawnHoldEmber');
    expect(engineSrc).not.toContain('this.bursts = this.bursts.filter');
    expect(engineSrc).not.toContain('this.errorTicks = this.errorTicks.filter');
  });

  it('wires live speed hotkeys, quick restart, and smooth-scroll lock in GamePlayView', () => {
    const gameplaySrc = readSrc('src/components/game/GamePlayView.tsx');
    expect(gameplaySrc).toContain('data-smooth-scroll-lock="true"');
    expect(gameplaySrc).toContain('data-testid="live-speed-badge"');
    expect(gameplaySrc).toContain("e.code === 'BracketLeft'");
    expect(gameplaySrc).toContain("e.code === 'BracketRight'");
    expect(gameplaySrc).toContain("e.code === 'Backquote'");
    expect(gameplaySrc).toContain('playbackRate: rate');
  });

  it('gates Desktop PC smooth scroll strictly behind !isMobileUi and protects Studio editor timeline', () => {
    const shellSrc = readSrc('src/components/layout/AppShell.tsx');
    const studioSrc = readSrc('src/pages/StudioPage.tsx');
    const resultSrc = readSrc('src/components/game/ResultView.tsx');

    expect(shellSrc).toContain('if (isMobileUi || !settings.animationsEnabled || scrollLocked) return;');
    expect(shellSrc).toContain('installDesktopSmoothScroll()');
    expect(shellSrc).toContain('HeaderScrollProgress');
    expect(shellSrc).toContain('ScrollToTopButton');
    expect(studioSrc).toContain('data-smooth-scroll-ignore');
    expect(resultSrc).toContain('ON-TIME');
    expect(resultSrc).toContain('bv-grade-sheen');
  });
});
