export type CalibrationStability = 'excellent' | 'good' | 'variable';

export interface TrimmedSampleStats {
  meanMs: number;
  medianMs: number;
  stdDevMs: number;
  keptSamples: number[];
  outlierCount: number;
  stability: CalibrationStability;
  stabilityLabel: string;
}

export interface AutoCalibrationResult {
  mode: 'quick' | 'two_step';
  audioOffsetMs: number;
  judgeOffsetMs: number;
  totalCompensationMs: number;
  stdDevMs: number;
  stability: CalibrationStability;
  stabilityLabel: string;
  keptCount: number;
  outlierCount: number;
  diagnosisText: string;
}

export interface PostPlayCalibrationSuggestion {
  shouldSuggest: boolean;
  adjustMs: number;
  direction: 'FAST' | 'LATE';
  nextAudioOffsetMs: number;
  nextJudgeOffsetMs: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Maps an elapsed timestamp (ms) relative to beat 0 to its signed timing error
 * against the closest beat in [-beatIntervalMs / 2, +beatIntervalMs / 2].
 * Positive (+) means key arrived AFTER the beat (LATE / input+audio delay).
 * Negative (-) means key arrived BEFORE the beat (FAST / early anticipation).
 */
export function normalizeBeatDeltaMs(elapsedMs: number, beatIntervalMs = 500): number {
  if (!Number.isFinite(elapsedMs) || beatIntervalMs <= 0) return 0;
  const nearestBeat = Math.round(elapsedMs / beatIntervalMs);
  const delta = elapsedMs - nearestBeat * beatIntervalMs;
  return Math.round(delta);
}

/**
 * Computes outlier-resistant trimmed mean, median, and standard deviation
 * from keyboard tap timing deltas (in ms).
 */
export function computeTrimmedStats(rawSamples: number[]): TrimmedSampleStats {
  const valid = rawSamples.filter((v) => Number.isFinite(v) && Math.abs(v) <= 235);
  if (valid.length === 0) {
    return {
      meanMs: 0,
      medianMs: 0,
      stdDevMs: 0,
      keptSamples: [],
      outlierCount: rawSamples.length,
      stability: 'variable',
      stabilityLabel: '입력 샘플 부족',
    };
  }

  const sorted = [...valid].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianMs =
    sorted.length % 2 === 1
      ? sorted[mid]
      : Math.round((sorted[mid - 1] + sorted[mid]) / 2);

  let kept = sorted;
  if (sorted.length >= 5) {
    const q1 = sorted[Math.floor(sorted.length * 0.25)];
    const q3 = sorted[Math.floor(sorted.length * 0.75)];
    const iqr = Math.max(16, q3 - q1);
    const low = q1 - iqr * 1.5;
    const high = q3 + iqr * 1.5;
    const iqrFiltered = sorted.filter((v) => v >= low && v <= high);
    if (iqrFiltered.length >= 3) {
      kept = iqrFiltered;
    } else if (sorted.length >= 6) {
      kept = sorted.slice(1, -1);
    }
  }

  const meanExact = kept.reduce((s, v) => s + v, 0) / kept.length;
  const variance =
    kept.reduce((s, v) => s + (v - meanExact) * (v - meanExact), 0) / kept.length;
  const stdDevMs = Math.round(Math.sqrt(variance) * 10) / 10;
  const meanMs = Math.round(meanExact);

  const stability: CalibrationStability =
    stdDevMs <= 15 ? 'excellent' : stdDevMs <= 30 ? 'good' : 'variable';
  const stabilityLabel =
    stability === 'excellent'
      ? '매우 정밀함'
      : stability === 'good'
        ? '안정적'
        : '편차 다소 큼';

  return {
    meanMs,
    medianMs,
    stdDevMs,
    keptSamples: kept,
    outlierCount: Math.max(0, rawSamples.length - kept.length),
    stability,
    stabilityLabel,
  };
}

/**
 * Computes optimal `audioOffsetMs` and `judgeOffsetMs` for RhythmEngine.
 *
 * In RhythmEngine:
 *   visualLineTime = externalTimeMs - audioOffsetMs
 *   judgeTime      = externalTimeMs - (audioOffsetMs + judgeOffsetMs)
 *   delta          = judgeTime - note.timeMs
 *
 * Therefore:
 * - Setting `audioOffsetMs` shifts falling notes to cross the judgement line when sound hits ears.
 * - Setting `judgeOffsetMs` compensates keyboard/display input latency so pressing on time yields delta = 0ms!
 */
export function computeAutoCalibrationResult(params: {
  mode: 'quick' | 'two_step';
  audioTapDeltas: number[];
  visualTapDeltas?: number[];
}): AutoCalibrationResult {
  const audioStats = computeTrimmedStats(params.audioTapDeltas);

  if (
    params.mode === 'two_step' &&
    params.visualTapDeltas &&
    params.visualTapDeltas.length >= 4
  ) {
    const visualStats = computeTrimmedStats(params.visualTapDeltas);
    const judgeOffsetMs = clamp(visualStats.meanMs, -150, 150);
    const audioOffsetMs = clamp(audioStats.meanMs - judgeOffsetMs, -250, 250);
    const totalCompensationMs = audioOffsetMs + judgeOffsetMs;
    const combinedStd =
      Math.round(((audioStats.stdDevMs + visualStats.stdDevMs) / 2) * 10) / 10;
    const stability: CalibrationStability =
      combinedStd <= 15 ? 'excellent' : combinedStd <= 30 ? 'good' : 'variable';
    const stabilityLabel =
      stability === 'excellent'
        ? '매우 정밀함'
        : stability === 'good'
          ? '안정적'
          : '편차 다소 큼';

    return {
      mode: 'two_step',
      audioOffsetMs,
      judgeOffsetMs,
      totalCompensationMs,
      stdDevMs: combinedStd,
      stability,
      stabilityLabel,
      keptCount: audioStats.keptSamples.length + visualStats.keptSamples.length,
      outlierCount: audioStats.outlierCount + visualStats.outlierCount,
      diagnosisText: buildDiagnosisText(audioOffsetMs, judgeOffsetMs),
    };
  }

  // Quick 1-step mode: split measured total latency into input/judge offset + audio sync offset
  const totalMeasured = clamp(audioStats.meanMs, -400, 400);
  const rawInputShare =
    totalMeasured >= 0
      ? Math.min(35, Math.round(totalMeasured * 0.4))
      : Math.max(-35, Math.round(totalMeasured * 0.4));
  let judgeOffsetMs = clamp(rawInputShare, -150, 150);
  const audioOffsetMs = clamp(totalMeasured - judgeOffsetMs, -250, 250);
  // Absorb any remaining milliseconds if audioOffsetMs hit its +/-250 clamp
  judgeOffsetMs = clamp(totalMeasured - audioOffsetMs, -150, 150);
  const totalCompensationMs = audioOffsetMs + judgeOffsetMs;

  return {
    mode: 'quick',
    audioOffsetMs,
    judgeOffsetMs,
    totalCompensationMs,
    stdDevMs: audioStats.stdDevMs,
    stability: audioStats.stability,
    stabilityLabel: audioStats.stabilityLabel,
    keptCount: audioStats.keptSamples.length,
    outlierCount: audioStats.outlierCount,
    diagnosisText: buildDiagnosisText(audioOffsetMs, judgeOffsetMs),
  };
}

function buildDiagnosisText(audioOffsetMs: number, judgeOffsetMs: number): string {
  const total = audioOffsetMs + judgeOffsetMs;
  if (Math.abs(total) <= 8) {
    return '현재 오디오 및 키보드 입력 지연이 거의 없는 최적 환경입니다.';
  }
  if (total > 85) {
    return `무선 이어폰/스피커 또는 브라우저 출력 지연(약 +${total}ms)이 감지되어 노트 타이밍과 키 입력 판정을 함께 앞당겨 보정했습니다.`;
  }
  if (total > 8) {
    return `키보드 입력 및 오디오 출력 지연(+${total}ms)이 감지되어 입력 딜레이가 느껴지지 않도록 보정했습니다.`;
  }
  return `박자보다 평균 ${Math.abs(total)}ms 빠르게 입력하는 경향이 감지되어 판정 타이밍을 맞춤 보정했습니다.`;
}

/**
 * Recommends a 1-click offset adjustment after finishing a real song if systematic
 * FAST or LATE keyboard timing bias (>= 14ms across >= 12 hits) was detected.
 */
export function computePostPlayOffsetSuggestion(params: {
  meanSignedErrorMs?: number;
  hitSamples: number;
  currentAudioOffsetMs: number;
  currentJudgeOffsetMs: number;
}): PostPlayCalibrationSuggestion {
  const mean = params.meanSignedErrorMs ?? 0;
  if (
    !Number.isFinite(mean) ||
    params.hitSamples < 12 ||
    Math.abs(mean) < 14
  ) {
    return {
      shouldSuggest: false,
      adjustMs: 0,
      direction: 'LATE',
      nextAudioOffsetMs: params.currentAudioOffsetMs,
      nextJudgeOffsetMs: params.currentJudgeOffsetMs,
    };
  }

  const adjustMs = Math.round(mean);
  const desiredJudge = params.currentJudgeOffsetMs + adjustMs;
  const nextJudgeOffsetMs = clamp(desiredJudge, -150, 150);
  const remainder = desiredJudge - nextJudgeOffsetMs;
  const nextAudioOffsetMs = clamp(params.currentAudioOffsetMs + remainder, -250, 250);

  return {
    shouldSuggest:
      nextAudioOffsetMs !== params.currentAudioOffsetMs ||
      nextJudgeOffsetMs !== params.currentJudgeOffsetMs,
    adjustMs,
    direction: adjustMs > 0 ? 'LATE' : 'FAST',
    nextAudioOffsetMs,
    nextJudgeOffsetMs,
  };
}
