import { describe, expect, it } from 'vitest';
import {
  computeAutoCalibrationResult,
  computePostPlayOffsetSuggestion,
  computeTrimmedStats,
  normalizeBeatDeltaMs,
} from '../src/lib/calibration';

describe('keyboard timing auto-calibration math', () => {
  it('maps elapsed beat timestamps to signed early/late deltas accurately', () => {
    expect(normalizeBeatDeltaMs(1000, 500)).toBe(0);
    expect(normalizeBeatDeltaMs(1036, 500)).toBe(36); // 36ms LATE
    expect(normalizeBeatDeltaMs(1478, 500)).toBe(-22); // 22ms FAST relative to 1500ms beat
    expect(normalizeBeatDeltaMs(2240, 500)).toBe(240);
  });

  it('filters accidental off-beat outlier taps via IQR trimming', () => {
    const samples = [34, 36, 32, 35, 38, 195, 33, 35, 37, -180];
    const stats = computeTrimmedStats(samples);
    expect(stats.outlierCount).toBe(2);
    expect(stats.meanMs).toBeGreaterThanOrEqual(33);
    expect(stats.meanMs).toBeLessThanOrEqual(37);
    expect(stats.stability).toBe('excellent');
  });

  it('computes 1-step quick and 2-step separated audio/keyboard offsets yielding 0ms residual delay', () => {
    // Quick 1-step with Bluetooth + keyboard latency (~115ms)
    const quick = computeAutoCalibrationResult({
      mode: 'quick',
      audioTapDeltas: [112, 118, 115, 114, 116, 113, 117, 115],
    });
    expect(quick.totalCompensationMs).toBe(115);
    expect(quick.judgeOffsetMs).toBe(35);
    expect(quick.audioOffsetMs).toBe(80);
    // Verify RhythmEngine formula: delta = externalElapsed - audioOffset - judgeOffset = 0ms!
    expect(115 - quick.audioOffsetMs - quick.judgeOffsetMs).toBe(0);

    // 2-step precision separating pure audio latency (+95ms) from display/keyboard latency (+22ms)
    const twoStep = computeAutoCalibrationResult({
      mode: 'two_step',
      audioTapDeltas: [116, 118, 115, 117, 119, 116, 118, 117], // mean = 117ms
      visualTapDeltas: [21, 23, 22, 20, 24, 22, 21, 23], // mean = 22ms
    });
    expect(twoStep.judgeOffsetMs).toBe(22);
    expect(twoStep.audioOffsetMs).toBe(95);
    expect(twoStep.totalCompensationMs).toBe(117);
    expect(117 - twoStep.audioOffsetMs - twoStep.judgeOffsetMs).toBe(0);
  });

  it('recommends post-play 1-click offset adjustment only on consistent bias', () => {
    const quiet = computePostPlayOffsetSuggestion({
      meanSignedErrorMs: 6.5,
      hitSamples: 50,
      currentAudioOffsetMs: 10,
      currentJudgeOffsetMs: 5,
    });
    expect(quiet.shouldSuggest).toBe(false);

    const lateBias = computePostPlayOffsetSuggestion({
      meanSignedErrorMs: 26.4,
      hitSamples: 40,
      currentAudioOffsetMs: 20,
      currentJudgeOffsetMs: 10,
    });
    expect(lateBias.shouldSuggest).toBe(true);
    expect(lateBias.direction).toBe('LATE');
    expect(lateBias.adjustMs).toBe(26);
    expect(lateBias.nextAudioOffsetMs).toBe(20);
    expect(lateBias.nextJudgeOffsetMs).toBe(36);
  });
});
