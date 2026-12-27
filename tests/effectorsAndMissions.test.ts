import { describe, expect, it } from 'vitest';
import { applyLaneEffector, getEffectiveJudgementWindows } from '../src/lib/effectors';
import { ARCADE_MISSIONS, evaluateMissionAttempt } from '../src/lib/missions';
import { calculateLpChange, getTierByLp } from '../src/lib/pvpLadder';
import { DEFAULT_JUDGEMENT_WINDOWS, type ChartNote, type PlayResult } from '../src/types/game';

describe('DJ effectors, Ladder LP tiers, and Arcade License Missions', () => {
  const sampleNotes: ChartNote[] = [
    { id: '1', lane: 0, timeMs: 1000, durationMs: 0, type: 'tap' },
    { id: '2', lane: 3, timeMs: 1000, durationMs: 0, type: 'tap' }, // chord on 0 & 3
    { id: '3', lane: 1, timeMs: 1500, durationMs: 300, type: 'hold' },
  ];

  it('applies MIRROR, RANDOM, and HALF-RANDOM effectors bijectively without chord collisions', () => {
    const mirror = applyLaneEffector(sampleNotes, 4, 'mirror');
    expect(mirror.notes[0].lane).toBe(3);
    expect(mirror.notes[1].lane).toBe(0);
    expect(mirror.notes[2].lane).toBe(2);

    const rnd = applyLaneEffector(sampleNotes, 4, 'random', 42);
    expect(new Set(rnd.laneMap).size).toBe(4);
    expect(rnd.notes[0].lane).not.toBe(rnd.notes[1].lane);

    const half = applyLaneEffector(sampleNotes, 6, 'half_random', 99);
    expect(half.laneMap.slice(0, 3).every((l) => l < 3)).toBe(true);
    expect(half.laneMap.slice(3).every((l) => l >= 3)).toBe(true);

    const hardWin = getEffectiveJudgementWindows(DEFAULT_JUDGEMENT_WINDOWS, true);
    expect(hardWin.perfectMs).toBeLessThan(DEFAULT_JUDGEMENT_WINDOWS.perfectMs);
  });

  it('calculates DJMAX-style Ladder LP tiers and promotions accurately', () => {
    expect(getTierByLp(1050).tier.id).toBe('bronze');
    expect(getTierByLp(1400).tier.id).toBe('gold');
    expect(getTierByLp(2450).tier.id).toBe('grandmaster');

    const promo = calculateLpChange({
      myLp: 1340,
      opponentLp: 1380,
      outcome: 'win',
      accuracy: 97.5,
      fullCombo: true,
    });
    expect(promo.delta).toBeGreaterThan(20);
    expect(promo.promoted).toBe(true);
    expect(getTierByLp(promo.nextLp).tier.id).toBe('gold');
  });

  it('evaluates Arcade License Mission pass/fail criteria strictly', () => {
    const mission = ARCADE_MISSIONS[1]; // CLASS II: minAccuracy 88, minMaxCombo 80
    const baseResult: PlayResult = {
      id: 'r1',
      chartId: mission.chartId,
      songId: 's1',
      chartTitle: 'Aurora Pulse',
      artist: 'Lumina',
      difficulty: 'normal',
      keyCount: 4,
      score: 910000,
      maxScore: 1000000,
      accuracy: 92.4,
      grade: 'A',
      maxCombo: 112,
      totalJudgements: 160,
      counts: { PERFECT: 140, GOOD: 15, OFFBEAT: 2, MISS: 3 },
      cleared: true,
      fullCombo: false,
      allPerfect: false,
      durationPlayedSec: 64,
      source: 'builtin',
      xpEarned: 200,
      xpBreakdown: [],
      previousBestScore: null,
      isNewBest: true,
      levelBefore: 2,
      levelAfter: 2,
      unlockedSkins: [],
      unlockedAchievements: [],
      verifiedByServer: false,
      playedAt: new Date().toISOString(),
    };

    expect(evaluateMissionAttempt(mission, baseResult).passed).toBe(true);
    expect(
      evaluateMissionAttempt(mission, { ...baseResult, maxCombo: 55 }).passed
    ).toBe(false);
  });
});
