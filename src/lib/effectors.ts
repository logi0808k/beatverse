import type { ChartNote, JudgementWindows, KeyCount, LaneEffector } from '../types/game';

function seededShuffle(arr: number[], seedInput: number): number[] {
  const copy = [...arr];
  let s = Math.abs(Math.floor(seedInput)) || 1234567;
  for (let i = copy.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) % 4294967296;
    const j = s % (i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Applies DJMAX-style lane effectors (MIRROR, RANDOM, HALF-RANDOM) cleanly
 * as a bijective lane permutation so chords and hold notes never collide.
 */
export function applyLaneEffector(
  notes: ChartNote[],
  keyCount: KeyCount,
  effector: LaneEffector = 'none',
  seed = Date.now()
): { notes: ChartNote[]; laneMap: number[] } {
  const identity = Array.from({ length: keyCount }, (_, i) => i);
  if (effector === 'none') {
    return { notes, laneMap: identity };
  }

  let laneMap = identity;
  if (effector === 'mirror') {
    laneMap = identity.map((i) => keyCount - 1 - i);
  } else if (effector === 'random') {
    laneMap = seededShuffle(identity, seed);
    // Avoid returning accidental identity permutation
    if (laneMap.every((v, idx) => v === idx) && keyCount >= 2) {
      laneMap = [...laneMap.slice(1), laneMap[0]];
    }
  } else if (effector === 'half_random') {
    const mid = Math.floor(keyCount / 2);
    const left = seededShuffle(identity.slice(0, mid), seed);
    const hasCenter = keyCount % 2 === 1;
    const rightStart = hasCenter ? mid + 1 : mid;
    const right = seededShuffle(identity.slice(rightStart), seed + 9973);
    laneMap = hasCenter ? [...left, mid, ...right] : [...left, ...right];
  }

  const transformed = notes.map((n) => ({
    ...n,
    lane: laneMap[Math.max(0, Math.min(keyCount - 1, n.lane))] ?? n.lane,
  }));

  return { notes: transformed, laneMap };
}

/**
 * Tightens timing windows by ~28% for DJMAX HARD JUDGEMENT mode.
 */
export function getEffectiveJudgementWindows(
  base: JudgementWindows,
  hardMode = false
): JudgementWindows {
  if (!hardMode) return base;
  return {
    perfectMs: Math.max(22, Math.round(base.perfectMs * 0.7)),
    goodMs: Math.max(50, Math.round(base.goodMs * 0.74)),
    offbeatMs: Math.max(85, Math.round(base.offbeatMs * 0.78)),
    missMs: Math.max(125, Math.round(base.missMs * 0.85)),
  };
}
