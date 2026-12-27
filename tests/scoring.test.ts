import { describe, expect, it } from 'vitest';
import {
  INITIAL_HEALTH,
  applyHealthDelta,
  calculateAccuracy,
  calculateGrade,
  calculateScore,
  countTotalJudgements,
  getNextComboState,
  isChartCleared,
  judgeTiming,
} from '../src/engine/scoring';
import type { ChartNote } from '../src/types/game';

describe('scoring & judgement engine', () => {
  it('classifies timing errors into PERFECT / GOOD / OFFBEAT / MISS / null', () => {
    expect(judgeTiming(0)).toBe('PERFECT');
    expect(judgeTiming(-45)).toBe('PERFECT');
    expect(judgeTiming(46)).toBe('GOOD');
    expect(judgeTiming(-95)).toBe('GOOD');
    expect(judgeTiming(120)).toBe('OFFBEAT');
    expect(judgeTiming(145)).toBe('OFFBEAT');
    expect(judgeTiming(165)).toBe('MISS');
    expect(judgeTiming(-190)).toBe('MISS');
    expect(judgeTiming(220)).toBeNull();
  });

  it('counts tap notes as 1 judgement and hold notes as 2 judgements', () => {
    const notes: ChartNote[] = [
      { id: '1', lane: 0, timeMs: 1000, durationMs: 0, type: 'tap' },
      { id: '2', lane: 1, timeMs: 2000, durationMs: 500, type: 'hold' },
      { id: '3', lane: 2, timeMs: 3000, durationMs: 0, type: 'tap' },
    ];
    expect(countTotalJudgements(notes)).toBe(4);
  });

  it('calculates accuracy with 100% / 70% / 30% / 0% weights', () => {
    expect(calculateAccuracy({ PERFECT: 10, GOOD: 0, OFFBEAT: 0, MISS: 0 })).toBe(100);
    expect(calculateAccuracy({ PERFECT: 1, GOOD: 1, OFFBEAT: 1, MISS: 1 })).toBe(50);
    expect(calculateAccuracy({ PERFECT: 0, GOOD: 10, OFFBEAT: 0, MISS: 0 })).toBe(70);
  });

  it('calculates normalized score with full combo bonus', () => {
    const perfectScore = calculateScore({ PERFECT: 100, GOOD: 0, OFFBEAT: 0, MISS: 0 }, 100, 100);
    expect(perfectScore).toBe(1_000_000);

    const zeroScore = calculateScore({ PERFECT: 0, GOOD: 0, OFFBEAT: 0, MISS: 100 }, 100, 0);
    expect(zeroScore).toBe(0);
  });

  it('handles grades and clear threshold properly', () => {
    expect(isChartCleared(60)).toBe(true);
    expect(isChartCleared(59.9)).toBe(false);
    expect(calculateGrade(99, true)).toBe('S+');
    expect(calculateGrade(95, true)).toBe('S');
    expect(calculateGrade(90, true)).toBe('A');
    expect(calculateGrade(50, false)).toBe('F');
  });

  it('resets combo on MISS and OFFBEAT (health-draining judgements) and triggers milestones at 50 / 100 / 300', () => {
    expect(getNextComboState(49, 49, 'PERFECT')).toEqual({ combo: 50, maxCombo: 50, milestone: 50 });
    expect(getNextComboState(99, 99, 'GOOD')).toEqual({ combo: 100, maxCombo: 100, milestone: 100 });
    expect(getNextComboState(299, 299, 'PERFECT')).toEqual({ combo: 300, maxCombo: 300, milestone: 300 });
    expect(getNextComboState(120, 120, 'MISS')).toEqual({ combo: 0, maxCombo: 120, milestone: null });
    expect(getNextComboState(85, 85, 'OFFBEAT')).toEqual({ combo: 0, maxCombo: 85, milestone: null });
  });

  it('drains health on MISS/OFFBEAT, recovers on PERFECT/GOOD, and triggers OUT at 0 HP', () => {
    let hp = INITIAL_HEALTH;
    expect(hp).toBe(100);

    // 11 consecutive MISSes leave player barely alive in critical red danger
    for (let i = 0; i < 11; i++) {
      const res = applyHealthDelta(hp, 'MISS');
      hp = res.health;
      expect(res.failed).toBe(false);
    }
    expect(hp).toBeLessThan(15);

    // PERFECT recovers HP slightly (capped at 100)
    const recovered = applyHealthDelta(hp, 'PERFECT');
    expect(recovered.health).toBeGreaterThan(hp);
    expect(applyHealthDelta(99.5, 'PERFECT').health).toBe(100);

    // Next MISS drops remaining critical HP to 0 -> failed: true (STAGE OUT)
    const out = applyHealthDelta(5, 'MISS');
    expect(out.health).toBe(0);
    expect(out.failed).toBe(true);
  });
});
