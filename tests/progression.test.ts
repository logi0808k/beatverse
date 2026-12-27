import { describe, expect, it } from 'vitest';
import { calculatePlayXp, getLevelStateFromTotalXp, xpRequiredForLevel } from '../src/lib/progression';
import { evaluateNewAchievements } from '../src/lib/achievements';
import { isSkinUnlocked } from '../src/lib/skins';

describe('progression, skins, and achievements', () => {
  it('increases XP requirements progressively as level rises', () => {
    expect(xpRequiredForLevel(2)).toBeGreaterThan(xpRequiredForLevel(1));
    expect(xpRequiredForLevel(10)).toBeGreaterThan(xpRequiredForLevel(5));
  });

  it('derives accurate level state from total XP', () => {
    expect(getLevelStateFromTotalXp(0).level).toBe(1);
    const req1 = xpRequiredForLevel(1);
    expect(getLevelStateFromTotalXp(req1).level).toBe(2);
    expect(getLevelStateFromTotalXp(req1 + 50).currentXp).toBe(50);
  });

  it('blocks XP farming for very short plays and applies diminishing returns', () => {
    const abused = calculatePlayXp({
      score: 900000,
      maxScore: 1000000,
      accuracy: 99,
      cleared: true,
      difficulty: 'expert',
      durationPlayedSec: 4,
      isFirstSongClear: true,
      isFirstDifficultyClear: true,
      recentSameChartPlaysLast10Min: 0,
      totalJudgements: 3,
      actualInputs: 3,
    });
    expect(abused.totalXp).toBe(0);

    const fresh = calculatePlayXp({
      score: 920000,
      maxScore: 1000000,
      accuracy: 96,
      cleared: true,
      difficulty: 'normal',
      durationPlayedSec: 65,
      isFirstSongClear: false,
      isFirstDifficultyClear: false,
      recentSameChartPlaysLast10Min: 0,
      totalJudgements: 120,
      actualInputs: 120,
    });
    const spammed = calculatePlayXp({
      score: 920000,
      maxScore: 1000000,
      accuracy: 96,
      cleared: true,
      difficulty: 'normal',
      durationPlayedSec: 65,
      isFirstSongClear: false,
      isFirstDifficultyClear: false,
      recentSameChartPlaysLast10Min: 6,
      totalJudgements: 120,
      actualInputs: 120,
    });
    expect(spammed.totalXp).toBeLessThan(fresh.totalXp);
    expect(spammed.antiFarmFactor).toBe(0.25);
  });

  it('gates locked skins properly by player level', () => {
    expect(isSkinUnlocked('default', 1)).toBe(true);
    expect(isSkinUnlocked('neon', 1)).toBe(false);
    expect(isSkinUnlocked('neon', 2)).toBe(true);
    expect(isSkinUnlocked('glow', 9)).toBe(false);
    expect(isSkinUnlocked('glow', 10)).toBe(true);
  });

  it('unlocks matching achievements without duplicating existing ones', () => {
    const unlocked = evaluateNewAchievements({
      result: {
        id: 'r1',
        chartId: 'c1',
        songId: 's1',
        chartTitle: 'Test',
        artist: 'A',
        difficulty: 'expert',
        keyCount: 4,
        score: 950000,
        maxScore: 1000000,
        accuracy: 97,
        grade: 'S',
        maxCombo: 150,
        totalJudgements: 150,
        counts: { PERFECT: 140, GOOD: 10, OFFBEAT: 0, MISS: 0 },
        cleared: true,
        fullCombo: true,
        allPerfect: false,
        durationPlayedSec: 60,
        source: 'ai',
        xpEarned: 200,
        xpBreakdown: [],
        previousBestScore: null,
        isNewBest: true,
        levelBefore: 1,
        levelAfter: 2,
        unlockedSkins: [],
        unlockedAchievements: [],
        verifiedByServer: false,
        playedAt: new Date().toISOString(),
      },
      existingIds: ['first_play'],
      clearedEasyBuiltinIds: [],
      requiredEasyBuiltinIds: ['e1'],
      cumulativeComboCount: 150,
      publishedChartsCount: 0,
    });

    const ids = unlocked.map((a) => a.id);
    expect(ids).not.toContain('first_play');
    expect(ids).toContain('first_clear');
    expect(ids).toContain('combo_100');
    expect(ids).toContain('full_combo');
    expect(ids).toContain('expert_clear');
    expect(ids).toContain('ai_map_play');
  });
});
