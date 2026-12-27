import type { DifficultyKey } from '../types/game';

/**
 * Progressive XP required to go from `level` to `level + 1`.
 * Level 1 -> 2: 200 XP
 * Level 2 -> 3: 320 XP
 * Level 5 -> 6: 760 XP
 * Level 10 -> 11: 1850 XP
 */
export function xpRequiredForLevel(level: number): number {
  const safeLevel = Math.max(1, Math.floor(level));
  return Math.round(140 + safeLevel * 60 + Math.pow(safeLevel, 1.75) * 18);
}

export function getLevelStateFromTotalXp(totalXp: number): {
  level: number;
  currentXp: number;
  xpToNextLevel: number;
  progressRatio: number;
} {
  let remaining = Math.max(0, Math.floor(totalXp));
  let level = 1;
  while (level < 200) {
    const req = xpRequiredForLevel(level);
    if (remaining < req) {
      return {
        level,
        currentXp: remaining,
        xpToNextLevel: req,
        progressRatio: remaining / req,
      };
    }
    remaining -= req;
    level += 1;
  }
  const maxReq = xpRequiredForLevel(200);
  return { level: 200, currentXp: remaining, xpToNextLevel: maxReq, progressRatio: 1 };
}

export interface XpCalcInput {
  score: number;
  maxScore: number;
  accuracy: number; // 0..100
  cleared: boolean;
  difficulty: DifficultyKey;
  durationPlayedSec: number;
  isFirstSongClear: boolean;
  isFirstDifficultyClear: boolean;
  recentSameChartPlaysLast10Min: number;
  totalJudgements: number;
  actualInputs: number; // non-miss inputs
}

const DIFF_MULTIPLIER: Record<DifficultyKey, number> = {
  easy: 1.0,
  normal: 1.25,
  hard: 1.55,
  expert: 1.9,
};

export function calculatePlayXp(input: XpCalcInput): {
  totalXp: number;
  breakdown: { label: string; amount: number }[];
  antiFarmFactor: number;
} {
  const breakdown: { label: string; amount: number }[] = [];

  // Anti-abuse guard: require minimal play duration & active inputs
  if (input.durationPlayedSec < 12 || input.totalJudgements < 5 || input.actualInputs === 0) {
    return {
      totalXp: 0,
      breakdown: [{ label: '최소 플레이 조건 미충족', amount: 0 }],
      antiFarmFactor: 0,
    };
  }

  // Diminishing returns if spamming same chart repeatedly within 10 minutes
  let antiFarmFactor = 1;
  if (input.recentSameChartPlaysLast10Min >= 6) antiFarmFactor = 0.25;
  else if (input.recentSameChartPlaysLast10Min >= 4) antiFarmFactor = 0.5;
  else if (input.recentSameChartPlaysLast10Min >= 2) antiFarmFactor = 0.8;

  const mult = DIFF_MULTIPLIER[input.difficulty];
  const baseClear = input.cleared ? Math.round(70 * mult) : Math.round(25 * mult);
  breakdown.push({ label: input.cleared ? '곡 클리어' : '플레이 참여', amount: baseClear });

  const accBonus =
    input.accuracy >= 98
      ? 90
      : input.accuracy >= 94
        ? 65
        : input.accuracy >= 88
          ? 40
          : input.accuracy >= 80
            ? 20
            : 0;
  if (accBonus > 0) {
    breakdown.push({ label: `정확도 보너스 (${input.accuracy.toFixed(1)}%)`, amount: accBonus });
  }

  const scoreRatio = input.maxScore > 0 ? Math.min(1, input.score / input.maxScore) : 0;
  const scoreBonus = Math.round(scoreRatio * 55 * mult);
  if (scoreBonus > 0) {
    breakdown.push({ label: '점수 보너스', amount: scoreBonus });
  }

  if (input.cleared && input.isFirstSongClear) {
    breakdown.push({ label: '새 곡 첫 클리어', amount: 80 });
  }

  if (input.cleared && input.isFirstDifficultyClear) {
    breakdown.push({ label: `${input.difficulty.toUpperCase()} 첫 클리어`, amount: 60 });
  }

  const rawTotal = breakdown.reduce((sum, item) => sum + item.amount, 0);
  const adjusted = Math.round(rawTotal * antiFarmFactor);
  if (antiFarmFactor < 1) {
    breakdown.push({
      label: `반복 플레이 보정 (×${antiFarmFactor})`,
      amount: adjusted - rawTotal,
    });
  }

  return { totalXp: Math.max(0, adjusted), breakdown, antiFarmFactor };
}
