import { describe, expect, it } from 'vitest';
import { validateAndRepairChart } from '../src/lib/chartValidator';
import type { ChartNote } from '../src/types/game';

describe('chartValidator', () => {
  it('flags out-of-bounds, invalid lanes, and overlapping notes in strict mode', () => {
    const notes: ChartNote[] = [
      { id: '1', lane: 0, timeMs: -50, durationMs: 0, type: 'tap' },
      { id: '2', lane: 9, timeMs: 1000, durationMs: 0, type: 'tap' },
      { id: '3', lane: 1, timeMs: 2000, durationMs: 1000, type: 'hold' },
      { id: '4', lane: 1, timeMs: 2500, durationMs: 0, type: 'tap' },
      { id: '5', lane: 2, timeMs: 20000, durationMs: 0, type: 'tap' },
    ];

    const strict = validateAndRepairChart(
      notes,
      { keyCount: 4, durationMs: 15000, bpm: 120, difficulty: 'normal' },
      false
    );
    expect(strict.report.valid).toBe(false);
    expect(strict.report.errors.some((e) => e.code === 'INVALID_TIME')).toBe(true);
    expect(strict.report.errors.some((e) => e.code === 'INVALID_LANE')).toBe(true);
    expect(strict.report.errors.some((e) => e.code === 'OVERLAPPING_NOTE')).toBe(true);
    expect(strict.report.errors.some((e) => e.code === 'OUT_OF_BOUNDS')).toBe(true);
  });

  it('auto-repairs broken notes into a playable chart', () => {
    const notes: ChartNote[] = [
      { id: 'a', lane: 0, timeMs: 1000, durationMs: 0, type: 'tap' },
      { id: 'b', lane: 0, timeMs: 1020, durationMs: 0, type: 'tap' }, // overlap
      { id: 'c', lane: 1, timeMs: 2000, durationMs: 50, type: 'hold' }, // too short hold
      { id: 'd', lane: 5, timeMs: 3000, durationMs: 0, type: 'tap' }, // lane clamp
      { id: 'e', lane: 2, timeMs: 14500, durationMs: 2000, type: 'hold' }, // hold exceeds end
    ];

    const repaired = validateAndRepairChart(
      notes,
      { keyCount: 4, durationMs: 15000, bpm: 120, difficulty: 'normal' },
      true
    );
    expect(repaired.report.valid).toBe(true);
    expect(repaired.report.repairedCount).toBeGreaterThan(0);
    expect(repaired.notes.every((n) => n.lane >= 0 && n.lane < 4)).toBe(true);
    expect(repaired.notes.every((n) => n.timeMs + n.durationMs <= 15000)).toBe(true);
  });
});
