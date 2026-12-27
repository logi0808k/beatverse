import { describe, expect, it } from 'vitest';
import { BUILTIN_CHARTS } from '../src/lib/builtinCharts';
import { validateAndRepairChart } from '../src/lib/chartValidator';
import { calculateAccuracy, calculateGrade, calculateScore, countTotalJudgements } from '../src/engine/scoring';
import { extractYouTubeId } from '../src/lib/youtube';

describe('Phase 2 regression & stress tests', () => {
  it('validates all 28 built-in charts across 4K/6K/7K/8K with zero critical errors', () => {
    expect(BUILTIN_CHARTS.length).toBe(28);
    for (const chart of BUILTIN_CHARTS) {
      const { report } = validateAndRepairChart(
        chart.notes,
        {
          keyCount: chart.keyCount,
          durationMs: (chart.endTimeSec - chart.startTimeSec) * 1000,
          bpm: chart.bpm,
          difficulty: chart.difficulty,
        },
        false
      );
      expect(report.valid, `Chart ${chart.id} failed validation: ${JSON.stringify(report.errors)}`).toBe(true);
      expect(report.noteCount).toBeGreaterThan(20);
      expect(chart.notes.every((n) => n.lane >= 0 && n.lane < chart.keyCount)).toBe(true);
    }
  });

  it('handles high-density 1200-note Expert stress chart quickly', () => {
    const denseNotes = Array.from({ length: 1200 }, (_, i) => ({
      id: `d_${i}`,
      lane: i % 8,
      timeMs: 1000 + i * 95,
      durationMs: 0,
      type: 'tap' as const,
      accent: i % 8 === 0,
    }));
    const t0 = performance.now();
    const res = validateAndRepairChart(
      denseNotes,
      { keyCount: 8, durationMs: 130000, bpm: 158, difficulty: 'expert' },
      false
    );
    const elapsedMs = performance.now() - t0;
    expect(res.report.noteCount).toBe(1200);
    expect(elapsedMs).toBeLessThan(500);
  });

  it('scores mixed tap + hold + chord judgements accurately', () => {
    const notes = [
      { id: 'c1', lane: 0, timeMs: 1000, durationMs: 0, type: 'tap' as const },
      { id: 'c2', lane: 3, timeMs: 1000, durationMs: 0, type: 'tap' as const }, // chord
      { id: 'h1', lane: 1, timeMs: 2000, durationMs: 600, type: 'hold' as const }, // 2 judgements
    ];
    const total = countTotalJudgements(notes);
    expect(total).toBe(4);
    const counts = { PERFECT: 2, GOOD: 1, OFFBEAT: 1, MISS: 0 };
    expect(calculateAccuracy(counts)).toBe(75);
    expect(calculateScore(counts, total, 4)).toBe(775000);
    expect(calculateGrade(75, true)).toBe('C');
  });

  it('handles YouTube live and embed URLs safely', () => {
    expect(extractYouTubeId('https://www.youtube.com/live/5qap5aO4i9A?feature=share')).toBe('5qap5aO4i9A');
    expect(extractYouTubeId('https://youtube-nocookie.com/embed/5qap5aO4i9A')).toBe('5qap5aO4i9A');
  });

  it('verifies generated built-in synth notes align cleanly with their BPM grid', () => {
    const chart = BUILTIN_CHARTS.find((c) => c.id === 'chart_neon-horizon_4k_normal')!;
    const beatMs = 60000 / chart.bpm;
    const quarter = beatMs / 4;
    let aligned = 0;
    for (const n of chart.notes) {
      const rem = n.timeMs % quarter;
      if (Math.min(rem, quarter - rem) <= 10) aligned++;
    }
    expect(aligned / chart.notes.length).toBeGreaterThan(0.95);
  });
});
