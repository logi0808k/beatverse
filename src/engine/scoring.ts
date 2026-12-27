import {
  DEFAULT_JUDGEMENT_WEIGHTS,
  DEFAULT_JUDGEMENT_WINDOWS,
  type ChartNote,
  type JudgementCounts,
  type JudgementType,
  type JudgementWeights,
  type JudgementWindows,
} from '../types/game';

/**
 * Classifies timing error in milliseconds into a JudgementType, or null if outside miss window
 * (too early to judge yet).
 */
export function judgeTiming(
  deltaMs: number,
  windows: JudgementWindows = DEFAULT_JUDGEMENT_WINDOWS
): JudgementType | null {
  const abs = Math.abs(deltaMs);
  if (abs <= windows.perfectMs) return 'PERFECT';
  if (abs <= windows.goodMs) return 'GOOD';
  if (abs <= windows.offbeatMs) return 'OFFBEAT';
  if (abs <= windows.missMs) return 'MISS';
  return null;
}

/**
 * Counts total judgement events in a chart:
 * - tap note = 1 judgement
 * - hold note = 2 judgements (head + tail release)
 */
export function countTotalJudgements(notes: ChartNote[]): number {
  return notes.reduce((acc, n) => acc + (n.type === 'hold' && n.durationMs > 0 ? 2 : 1), 0);
}

/**
 * Deterministic maximum score formula:
 * 1,000,000 base normalized accuracy score (900,000) + combo bonus up to 100,000
 */
export const MAX_SCORE = 1_000_000;

export function calculateAccuracy(
  counts: JudgementCounts,
  weights: JudgementWeights = DEFAULT_JUDGEMENT_WEIGHTS
): number {
  const total = counts.PERFECT + counts.GOOD + counts.OFFBEAT + counts.MISS;
  if (total === 0) return 100;
  const earned =
    counts.PERFECT * weights.PERFECT +
    counts.GOOD * weights.GOOD +
    counts.OFFBEAT * weights.OFFBEAT +
    counts.MISS * weights.MISS;
  return Math.round((earned / total) * 10000) / 100;
}

export function calculateScore(
  counts: JudgementCounts,
  totalJudgements: number,
  maxCombo: number,
  weights: JudgementWeights = DEFAULT_JUDGEMENT_WEIGHTS
): number {
  if (totalJudgements <= 0) return 0;
  const earnedWeight =
    counts.PERFECT * weights.PERFECT +
    counts.GOOD * weights.GOOD +
    counts.OFFBEAT * weights.OFFBEAT;
  const accuracyComponent = (earnedWeight / totalJudgements) * 900_000;
  const comboComponent = (Math.min(maxCombo, totalJudgements) / totalJudgements) * 100_000;
  return Math.round(accuracyComponent + comboComponent);
}

export function calculateGrade(
  accuracy: number,
  cleared: boolean
): 'S+' | 'S' | 'A' | 'B' | 'C' | 'D' | 'F' {
  if (!cleared) return 'F';
  if (accuracy >= 98) return 'S+';
  if (accuracy >= 94) return 'S';
  if (accuracy >= 88) return 'A';
  if (accuracy >= 80) return 'B';
  if (accuracy >= 70) return 'C';
  return 'D';
}

export function isChartCleared(accuracy: number): boolean {
  return accuracy >= 60;
}

export function getNextComboState(
  currentCombo: number,
  maxCombo: number,
  judgement: JudgementType
): { combo: number; maxCombo: number; milestone: number | null } {
  if (judgement === 'MISS') {
    return { combo: 0, maxCombo, milestone: null };
  }
  const combo = currentCombo + 1;
  const nextMax = Math.max(maxCombo, combo);
  const milestone = combo === 50 || combo === 100 || combo === 300 || (combo > 300 && combo % 200 === 0) ? combo : null;
  return { combo, maxCombo: nextMax, milestone };
}
