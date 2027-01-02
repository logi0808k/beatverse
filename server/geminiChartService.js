import { validateAndRepairChart, DIFFICULTY_DENSITY_BOUNDS } from './chartValidator.js';
import { extractYouTubeId } from './youtubeService.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';
export const DEFAULT_GEMINI_CHART_MODEL = 'gemini-3.5-flash-lite';
export const FALLBACK_GEMINI_MODELS = [
  'gemini-helium',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
];
export const FALLBACK_GEMINI_CHART_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
];

const VALID_THINKING_LEVELS = new Set(['MINIMAL', 'LOW', 'MEDIUM', 'HIGH', 'XHIGH']);

export function supportsGeminiThinkingLevel(model) {
  const clean = String(model || '').trim().toLowerCase().replace(/^models\//, '');
  return clean === 'gemini-helium' || clean.startsWith('gemini-helium-') || clean.startsWith('gemini-4-');
}

/**
 * Resolves the Stage 2 fast chart-generation model in Hybrid Mode:
 * - When Stage 1 analysis uses a heavy reasoning model (e.g. `gemini-helium`), Stage 2
 *   automatically pairs it with `DEFAULT_GEMINI_CHART_MODEL` (`gemini-3.5-flash-lite`) so
 *   multi-chunk note JSON generation finishes quickly without API latency timeouts.
 * - Explicit `GEMINI_CHART_MODEL` always wins; non-heavy `GEMINI_MODEL` values (e.g. flash)
 *   stay single-model across both stages.
 */
export function resolveEffectiveChartModel({ geminiModel, geminiChartModel } = {}) {
  const explicitChart = String(geminiChartModel || '').trim().replace(/^models\//, '');
  if (explicitChart) return explicitChart;

  const analysisModel =
    String(geminiModel || DEFAULT_GEMINI_MODEL).trim().replace(/^models\//, '') ||
    DEFAULT_GEMINI_MODEL;

  if (supportsGeminiThinkingLevel(analysisModel)) {
    return DEFAULT_GEMINI_CHART_MODEL;
  }
  return analysisModel;
}

export function resolveGeminiThinkingConfig(
  model,
  { mode = 'chart', configuredThinkingLevel = '' } = {}
) {
  if (!supportsGeminiThinkingLevel(model)) return undefined;

  if (mode === 'probe') {
    return { thinkingLevel: 'MINIMAL', includeThoughts: false };
  }

  const normalizedOverride = String(configuredThinkingLevel || '').trim().toUpperCase();
  if (VALID_THINKING_LEVELS.has(normalizedOverride)) {
    return { thinkingLevel: normalizedOverride, includeThoughts: false };
  }

  // Default to MINIMAL on Helium to avoid long thinking pauses & HTTP timeouts while keeping
  // Helium's multimodal musical understanding. Operators can raise via GEMINI_THINKING_LEVEL.
  return { thinkingLevel: 'MINIMAL', includeThoughts: false };
}

let cachedWorkingModel = null;
let cachedWorkingChartModel = null;

const MIME_NORMALIZATION = {
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/mp3': 'audio/mpeg',
  'audio/x-mpeg': 'audio/mpeg',
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-flac': 'audio/flac',
};

const SUPPORTED_INLINE_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/mp3',
  'audio/mpeg',
  'audio/aiff',
  'audio/aac',
  'audio/ogg',
  'audio/flac',
  'audio/mp4',
]);

const TARGET_DENSITY = {
  easy: { min: 2.0, max: 3.6 },
  normal: { min: 3.4, max: 5.8 },
  hard: { min: 5.0, max: 7.4 },
  expert: { min: 8.4, max: 13.0 },
};

const CHUNK_ARCHETYPES_HIGH = [
  '상/하향 롤링 계단 + 박자별 2동시 입력 전환',
  '지그재그 서펜타인 16분 스트림 + 역방향 꺾기',
  '교대 앵커 트릴(한 손 고정 연타) + 반대 손 이동 패턴',
  '점프스트림(16분 단타 흐름 위 강박 2~3동시 입력 교차)',
  '분할 롱노트(한 레인 유지) + 나머지 레인 16분 콤보 연타',
  '코드잭/브로큰 아르페지오(모양이 매번 바뀌는 연속 동시 입력)',
  '신코페이션 크로스오버 + 프레이즈 끝 24분/32분 짧은 버스트',
];

const CHUNK_ARCHETYPES_STANDARD = [
  '정박 중심 계단과 좌우 대칭 이동',
  '부드러운 파형 흐름과 선택적 롱노트 연결',
  '싱코페이션 8분음표 교대와 악센트 강조',
];

function isTimeInRepeatRegion(timeMs, repeatRegions) {
  if (!Array.isArray(repeatRegions) || repeatRegions.length === 0) return false;
  return repeatRegions.some((r) => timeMs >= Number(r.startMs || 0) && timeMs <= Number(r.endMs || 0));
}

function isChunkMusicallyRepetitive(analysis, chunk) {
  if (analysis?.isRepetitiveTrack) return true;
  const regions = Array.isArray(analysis?.repeatRegions) ? analysis.repeatRegions : [];
  if (regions.length === 0) return false;
  const chunkLen = Math.max(1, chunk.endMs - chunk.startMs);
  let overlapMs = 0;
  for (const r of regions) {
    const s = Math.max(chunk.startMs, Number(r.startMs || 0));
    const e = Math.min(chunk.endMs, Number(r.endMs || 0));
    if (e > s) overlapMs += e - s;
  }
  return overlapMs / chunkLen >= 0.45;
}

/**
 * Deterministic lane-choreography diversifier that eliminates mechanical verbatim
 * pattern loops (e.g. 0-1-2-3-0-1-2-3 or stuck 0+3 chords) outside regions flagged
 * as genuinely repetitive music. Preserves every note's exact `timeMs`, `durationMs`,
 * `type`, and `accent` so audio sync stays 100% intact.
 */
export function diversifyRepetitivePatterns(notes, opts = {}) {
  if (!Array.isArray(notes) || notes.length < 8) {
    return { notes: Array.isArray(notes) ? notes : [], mutatedCount: 0 };
  }
  const keyCount = Math.max(4, Math.min(8, Number(opts.keyCount) || 4));
  const difficulty = DIFFICULTY_DENSITY_BOUNDS[opts.difficulty] ? opts.difficulty : 'normal';
  const bounds = DIFFICULTY_DENSITY_BOUNDS[difficulty];
  const repeatRegions = Array.isArray(opts.repeatRegions) ? opts.repeatRegions : [];
  const isRepetitiveTrack = Boolean(opts.isRepetitiveTrack);

  // Respect intentionally repetitive songs completely
  if (isRepetitiveTrack) {
    return { notes: [...notes], mutatedCount: 0 };
  }

  const tapOverlapGapMs = difficulty === 'expert' ? 34 : 45;
  const sorted = notes
    .map((n) => ({ ...n }))
    .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);

  // Group into simultaneous chord slots (within 22ms)
  const slots = [];
  for (const n of sorted) {
    const last = slots[slots.length - 1];
    if (last && Math.abs(n.timeMs - last.timeMs) <= 22) {
      last.notes.push(n);
    } else {
      slots.push({ timeMs: n.timeMs, notes: [n] });
    }
  }
  if (slots.length < 3) {
    return { notes: sorted, mutatedCount: 0 };
  }

  const sigOf = (slot) =>
    [...slot.notes]
      .map((n) => n.lane)
      .sort((a, b) => a - b)
      .join(',');

  // Check slot safety against all other notes in the timeline before mutating a motif
  const laneClearFor = (targetLane, timeMs, durationMs, ignoreSet) => {
    const endMs = timeMs + (durationMs || 0);
    const isHold = durationMs > 0;
    for (const other of sorted) {
      if (ignoreSet.has(other) || other.lane !== targetLane) continue;
      const otherIsHold = other.type === 'hold' && other.durationMs > 0;
      const otherEnd = other.timeMs + (other.durationMs || 0);
      const startGap = Math.abs(other.timeMs - timeMs);
      if (startGap < bounds.minSameLaneGapMs) return false;
      if (other.timeMs <= timeMs) {
        const req = otherIsHold ? 45 : tapOverlapGapMs;
        if (timeMs < otherEnd + req) return false;
      } else {
        const req = isHold ? 45 : tapOverlapGapMs;
        if (other.timeMs < endMs + req) return false;
      }
    }
    return true;
  };

  // Distinct reversible lane permutations (mirror, shifts, half-swaps, pair-swaps)
  const buildTransforms = () => {
    const list = [(l) => keyCount - 1 - l];
    for (let s = 1; s < keyCount; s++) {
      list.push((l) => (l + s) % keyCount);
    }
    // Pairwise adjacent swap (0<->1, 2<->3, ...)
    list.push((l) => (l % 2 === 0 ? Math.min(keyCount - 1, l + 1) : l - 1));
    // Inner-outer swap / rotated mirror
    list.push((l) => (keyCount - 1 - l + 1) % keyCount);
    list.push((l) => (keyCount - 1 - l + keyCount - 1) % keyCount);
    return list;
  };
  const transforms = buildTransforms();

  const tryApplyLaneMap = (slotSlice, laneFn) => {
    const ignoreSet = new Set();
    for (const sl of slotSlice) {
      for (const n of sl.notes) ignoreSet.add(n);
    }
    const plan = [];
    for (const sl of slotSlice) {
      const usedInSlot = new Set();
      for (const n of sl.notes) {
        const mapped = ((laneFn(n.lane) % keyCount) + keyCount) % keyCount;
        if (usedInSlot.has(mapped)) return false;
        usedInSlot.add(mapped);
        if (!laneClearFor(mapped, n.timeMs, n.durationMs || 0, ignoreSet)) return false;
        plan.push([n, mapped]);
      }
    }
    // Verify we don't accidentally violate clearance between notes INSIDE slotSlice itself
    const laneTrack = new Map();
    for (const [n, mapped] of plan) {
      const arr = laneTrack.get(mapped) || [];
      arr.push({ timeMs: n.timeMs, endMs: n.timeMs + (n.durationMs || 0), isHold: n.type === 'hold' && n.durationMs > 0 });
      laneTrack.set(mapped, arr);
    }
    for (const arr of laneTrack.values()) {
      arr.sort((a, b) => a.timeMs - b.timeMs);
      for (let i = 1; i < arr.length; i++) {
        const prev = arr[i - 1];
        const cur = arr[i];
        if (cur.timeMs - prev.timeMs < bounds.minSameLaneGapMs) return false;
        if (cur.timeMs < prev.endMs + (prev.isHold ? 45 : tapOverlapGapMs)) return false;
      }
    }
    for (const [n, mapped] of plan) {
      n.lane = mapped;
    }
    return true;
  };

  let mutatedCount = 0;

  // Pass 1: Break consecutive identical motif loops of length L = 8, 6, 4, 3, 2
  const sigs = slots.map(sigOf);
  const motifLengths = [8, 6, 4, 3, 2];
  for (const len of motifLengths) {
    const maxAllowedConsecutive = len >= 4 ? 1 : len === 3 ? 1 : 2;
    let i = 0;
    while (i + len * (maxAllowedConsecutive + 1) <= slots.length) {
      const basePattern = sigs.slice(i, i + len).join('|');
      let repeats = 1;
      while (
        i + len * (repeats + 1) <= slots.length &&
        sigs.slice(i + len * repeats, i + len * (repeats + 1)).join('|') === basePattern
      ) {
        repeats += 1;
      }

      if (repeats > maxAllowedConsecutive) {
        for (let r = maxAllowedConsecutive; r < repeats; r++) {
          const startIdx = i + len * r;
          const endIdx = startIdx + len;
          const midTime = slots[Math.floor((startIdx + endIdx - 1) / 2)].timeMs;
          if (isTimeInRepeatRegion(midTime, repeatRegions)) continue;

          const slice = slots.slice(startIdx, endIdx);
          const beforeSig = sigs.slice(startIdx, endIdx).join('|');
          let applied = false;

          // First try rotating through distinct lane transforms
          for (let t = 0; t < transforms.length; t++) {
            const fn = transforms[(startIdx + r * 3 + t) % transforms.length];
            const previewSig = slice
              .map((sl) =>
                sl.notes
                  .map((n) => ((fn(n.lane) % keyCount) + keyCount) % keyCount)
                  .sort((a, b) => a - b)
                  .join(',')
              )
              .join('|');
            if (previewSig === beforeSig) continue;
            if (tryApplyLaneMap(slice, fn)) {
              for (let k = startIdx; k < endIdx; k++) {
                sigs[k] = sigOf(slots[k]);
              }
              mutatedCount += slice.reduce((acc, sl) => acc + sl.notes.length, 0);
              applied = true;
              break;
            }
          }

          // Fallback: reverse lane assignments within slice when all slots are single taps
          if (!applied && slice.every((sl) => sl.notes.length === 1 && sl.notes[0].type !== 'hold')) {
            const reversed = slice.map((sl) => sl.notes[0].lane).reverse();
            const ignoreSet = new Set(slice.map((sl) => sl.notes[0]));
            let ok = reversed.join(',') !== slice.map((sl) => sl.notes[0].lane).join(',');
            if (ok) {
              for (let k = 0; k < slice.length; k++) {
                const n = slice[k].notes[0];
                if (!laneClearFor(reversed[k], n.timeMs, 0, ignoreSet)) {
                  ok = false;
                  break;
                }
              }
            }
            if (ok) {
              for (let k = 0; k < slice.length; k++) {
                slice[k].notes[0].lane = reversed[k];
                sigs[startIdx + k] = sigOf(slice[k]);
              }
              mutatedCount += slice.length;
            }
          }
        }
        i += len * repeats;
      } else {
        i += 1;
      }
    }
  }

  // Pass 2: Break excessive non-adjacent verbatim 4-slot repeats in a rolling 24-slot window
  const recentFour = new Map();
  for (let i = 0; i + 4 <= slots.length; i++) {
    const midTime = slots[i + 2].timeMs;
    if (isTimeInRepeatRegion(midTime, repeatRegions)) continue;
    const key = sigs.slice(i, i + 4).join('|');
    const seenAt = (recentFour.get(key) || []).filter((idx) => i - idx <= 24);
    if (seenAt.length >= 2) {
      const slice = slots.slice(i, i + 4);
      for (let t = 0; t < transforms.length; t++) {
        const fn = transforms[(i + t) % transforms.length];
        const preview = slice
          .map((sl) =>
            sl.notes
              .map((n) => ((fn(n.lane) % keyCount) + keyCount) % keyCount)
              .sort((a, b) => a - b)
              .join(',')
          )
          .join('|');
        if (preview === key) continue;
        if (tryApplyLaneMap(slice, fn)) {
          for (let k = i; k < i + 4; k++) {
            sigs[k] = sigOf(slots[k]);
          }
          mutatedCount += slice.reduce((acc, sl) => acc + sl.notes.length, 0);
          break;
        }
      }
      const nextKey = sigs.slice(i, i + 4).join('|');
      recentFour.set(nextKey, [...(recentFour.get(nextKey) || []), i]);
    } else {
      recentFour.set(key, [...seenAt, i]);
    }
  }

  // Pass 3: Break 3+ consecutive identical chord shapes (e.g. 0+3, 0+3, 0+3)
  let chordRun = 1;
  for (let i = 1; i < slots.length; i++) {
    if (slots[i].notes.length >= 2 && sigs[i] === sigs[i - 1]) {
      chordRun += 1;
      if (chordRun >= 3 && !isTimeInRepeatRegion(slots[i].timeMs, repeatRegions)) {
        for (let t = 0; t < transforms.length; t++) {
          const fn = transforms[(i + chordRun + t) % transforms.length];
          const preview = slots[i].notes
            .map((n) => ((fn(n.lane) % keyCount) + keyCount) % keyCount)
            .sort((a, b) => a - b)
            .join(',');
          if (preview === sigs[i]) continue;
          if (tryApplyLaneMap([slots[i]], fn)) {
            sigs[i] = sigOf(slots[i]);
            mutatedCount += slots[i].notes.length;
            chordRun = 1;
            break;
          }
        }
      }
    } else {
      chordRun = 1;
    }
  }

  const finalNotes = sorted.sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
  return { notes: finalNotes, mutatedCount };
}

/**
 * Tightens abnormally sparse intervals ONLY for `hard` and `expert` charts so notes
 * sit closer together and feel authentically challenging even if Gemini generated a
 * conservative draft. Never touches `easy` or `normal`, and respects deliberate `break_stop` gaps.
 */
export function densifySparseHighDifficultyChart(notes, { analysis, keyCount, difficulty }) {
  if (difficulty !== 'hard' && difficulty !== 'expert') {
    return { notes: [...notes], addedCount: 0 };
  }
  const safeKeys = Math.max(4, Math.min(8, Number(keyCount) || 4));
  const durationMs = Math.max(5000, Math.round(Number(analysis?.durationMs) || 60000));
  const bpm = Math.max(55, Math.min(240, Number(analysis?.estimatedBpm) || 126));
  const beatMs = 60000 / bpm;
  const activeStartMs = Math.max(0, Math.round(Number(analysis?.musicStartMs) || 0));
  const rawEnd = Math.round(Number(analysis?.musicEndMs) || durationMs - 250);
  const activeEndMs = Math.max(
    activeStartMs + 4000,
    Math.min(durationMs - 250, rawEnd > activeStartMs + 2000 ? rawEnd : durationMs - 250)
  );
  const activeSec = Math.max(1, (activeEndMs - activeStartMs) / 1000);
  const currentDensity = notes.length / activeSec;

  const targetFloor = difficulty === 'expert' ? 8.6 : 5.2;
  const bounds = DIFFICULTY_DENSITY_BOUNDS[difficulty];
  const minInsertedStepMs = Math.max(beatMs * 0.25, difficulty === 'expert' ? 76 : 118);
  const maxAllowedGapMs =
    difficulty === 'expert'
      ? Math.max(minInsertedStepMs * 1.5, beatMs * 0.48)
      : Math.max(minInsertedStepMs * 1.5, beatMs * 0.85);

  const sorted = [...notes].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
  const stopMoments = Array.isArray(analysis?.keyMoments)
    ? analysis.keyMoments.filter((m) => m.kind === 'break_stop')
    : [];
  const inStopWindow = (t) =>
    stopMoments.some((m) => t > m.timeMs && t <= m.timeMs + beatMs * 1.6);

  const laneEnd = new Array(safeKeys).fill(-9999);
  const laneStart = new Array(safeKeys).fill(-9999);
  const laneWasHold = new Array(safeKeys).fill(false);

  // Build quick slot view to spot gaps
  const slotTimes = [];
  for (const n of sorted) {
    if (slotTimes.length === 0 || n.timeMs - slotTimes[slotTimes.length - 1] > 24) {
      slotTimes.push(Math.round(n.timeMs));
    }
  }

  // Register existing notes for lane conflict checking
  const added = [];
  let cursorLane = Math.floor(safeKeys / 2);
  let patternStep = 0;

  const allOccupied = [...sorted];
  const canPlaceAt = (lane, timeMs) => {
    for (const o of allOccupied) {
      if (o.lane !== lane) continue;
      if (Math.abs(o.timeMs - timeMs) < bounds.minSameLaneGapMs) return false;
      const oHold = o.type === 'hold' && o.durationMs > 0;
      const oEnd = o.timeMs + (o.durationMs || 0);
      if (o.timeMs <= timeMs && timeMs < oEnd + (oHold ? 45 : difficulty === 'expert' ? 34 : 45)) {
        return false;
      }
      if (o.timeMs > timeMs && o.timeMs < timeMs + (difficulty === 'expert' ? 34 : 45)) {
        return false;
      }
    }
    return true;
  };

  // Pick a varied non-repeating next lane
  const nextVariedLane = (timeMs, avoidLane = -1) => {
    const seq = [
      (cursorLane + 1) % safeKeys,
      (cursorLane + safeKeys - 1) % safeKeys,
      safeKeys - 1 - cursorLane,
      (cursorLane + 2) % safeKeys,
      (cursorLane + 3) % safeKeys,
    ];
    const startOff = patternStep % seq.length;
    patternStep += 1;
    for (let k = 0; k < seq.length; k++) {
      const cand = seq[(startOff + k) % seq.length];
      if (cand !== avoidLane && canPlaceAt(cand, timeMs)) return cand;
    }
    for (let alt = 0; alt < safeKeys; alt++) {
      if (alt !== avoidLane && canPlaceAt(alt, timeMs)) return alt;
    }
    return -1;
  };

  // 1. Tighten sparse time gaps between existing consecutive slots
  const alreadyDenseEnough =
    currentDensity >= (difficulty === 'expert' ? 11.2 : 6.6);
  const gapFloorToFill = alreadyDenseEnough ? 1100 : maxAllowedGapMs;

  for (let i = 1; i < slotTimes.length; i++) {
    const prevT = slotTimes[i - 1];
    const nextT = slotTimes[i];
    const gap = nextT - prevT;
    if (gap <= gapFloorToFill || gap > 5500) continue; // giant gaps handled by ensureFullSongCoverage

    const subCount = Math.min(
      8,
      Math.floor(gap / minInsertedStepMs) - 1
    );
    if (subCount <= 0) continue;

    for (let s = 1; s <= subCount; s++) {
      const t = Math.round(prevT + (gap * s) / (subCount + 1));
      if (t < activeStartMs || t > activeEndMs - 160 || inStopWindow(t)) continue;
      // Snap cleanly to 1/4 beat (16th) grid when nearby so rhythm stays tight
      const quarter = beatMs / 4;
      const phase = ((t - activeStartMs) % quarter + quarter) % quarter;
      const snappedT =
        Math.min(phase, quarter - phase) <= 22
          ? Math.round(t - (phase <= quarter / 2 ? phase : phase - quarter))
          : t;
      if (snappedT <= prevT + 42 || snappedT >= nextT - 42) continue;

      const lane = nextVariedLane(snappedT);
      if (lane < 0) continue;
      const n = {
        lane,
        timeMs: snappedT,
        durationMs: 0,
        type: 'tap',
        accent: false,
      };
      added.push(n);
      allOccupied.push(n);
      cursorLane = lane;

      // Add occasional chord layer on Expert if still well below density target
      if (difficulty === 'expert' && currentDensity < targetFloor * 0.85 && s % 3 === 1) {
        const pair = nextVariedLane(snappedT, lane);
        if (pair >= 0) {
          const pn = { lane: pair, timeMs: snappedT, durationMs: 0, type: 'tap', accent: true };
          added.push(pn);
          allOccupied.push(pn);
        }
      }
    }
  }

  // 2. If overall density is still below floor, layer tasteful chords on existing strong slots
  const projectedDensity = (sorted.length + added.length) / activeSec;
  if (projectedDensity < targetFloor) {
    const bySlot = new Map();
    for (const n of sorted) {
      const b = Math.round(n.timeMs / 24) * 24;
      const list = bySlot.get(b) || [];
      list.push(n);
      bySlot.set(b, list);
    }
    const maxChord =
      difficulty === 'expert' ? (safeKeys >= 6 ? 3 : 3) : 2;
    let slotIdx = 0;
    for (const list of bySlot.values()) {
      slotIdx += 1;
      const t = list[0].timeMs;
      if (inStopWindow(t) || list.length >= maxChord) continue;
      const shouldLayer =
        difficulty === 'expert' ? slotIdx % 3 === 0 : slotIdx % 4 === 0;
      if (!shouldLayer) continue;
      const pair = nextVariedLane(t, list[0].lane);
      if (pair >= 0 && !list.some((x) => x.lane === pair)) {
        const pn = { lane: pair, timeMs: t, durationMs: 0, type: 'tap', accent: true };
        added.push(pn);
        allOccupied.push(pn);
      }
      if ((sorted.length + added.length) / activeSec >= targetFloor * 1.05) break;
    }
  }

  void laneEnd;
  void laneStart;
  void laneWasHold;

  return {
    notes: [...sorted, ...added].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane),
    addedCount: added.length,
  };
}

/**
 * Gently loosens over-clumped highlight/climax bursts ONLY for `hard` charts.
 * Preserves Hard's arcade excitement (8th grooves, punchy 2-chords, 16th highlight bursts),
 * while trimming chord stacks embedded inside rapid 16th streams and capping local 1-second
 * clumps at ~8 notes/sec so highlights stay crisp, readable, and fun.
 */
export function relieveHardClimaxClumps(notes, { bpm = 126, difficulty = 'hard', keyCount = 4 } = {}) {
  if (difficulty !== 'hard' || !Array.isArray(notes) || notes.length < 12) {
    return { notes: Array.isArray(notes) ? [...notes] : [], relievedCount: 0 };
  }

  const safeBpm = Math.max(55, Math.min(240, Number(bpm) || 126));
  const beatMs = 60000 / safeBpm;
  const rapidStreamThresholdMs = Math.max(135, beatMs * 0.34);
  const maxLocalWindowNotes = 8; // <= 8 notes in any 1000ms climax window (keeps bursts crisp, never a 11+ wall)
  const maxChordForHard = Number(keyCount) <= 4 ? 2 : 3;

  const working = notes
    .map((n) => ({ ...n }))
    .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);

  const buildSlots = (arr) => {
    const slots = [];
    for (const n of arr) {
      if (n._drop) continue;
      const last = slots[slots.length - 1];
      if (last && Math.abs(n.timeMs - last.timeMs) <= 22) {
        last.notes.push(n);
      } else {
        slots.push({ timeMs: n.timeMs, notes: [n] });
      }
    }
    return slots;
  };

  let relievedCount = 0;

  // Pass 1: Trim oversized 4K chords (>2) and de-stack chords jammed directly inside rapid 16th streams
  const slots1 = buildSlots(working);
  for (let i = 0; i < slots1.length; i++) {
    const slot = slots1[i];
    if (slot.notes.length > maxChordForHard) {
      const sortedInSlot = [...slot.notes].sort((a, b) => {
        const scoreA = (a.type === 'hold' ? 4 : 0) + (a.accent ? 2 : 0);
        const scoreB = (b.type === 'hold' ? 4 : 0) + (b.accent ? 2 : 0);
        return scoreB - scoreA;
      });
      for (let k = maxChordForHard; k < sortedInSlot.length; k++) {
        sortedInSlot[k]._drop = true;
        relievedCount += 1;
      }
    }

    const activeInSlot = slot.notes.filter((n) => !n._drop);
    if (activeInSlot.length >= 2) {
      const prevGap = i > 0 ? slot.timeMs - slots1[i - 1].timeMs : 9999;
      const nextGap = i + 1 < slots1.length ? slots1[i + 1].timeMs - slot.timeMs : 9999;
      // Chord sandwiched tightly between rapid 16th neighbors -> keep single primary note so the burst flows cleanly
      if (prevGap <= rapidStreamThresholdMs && nextGap <= rapidStreamThresholdMs) {
        const keep = activeInSlot.find((n) => n.type === 'hold') || activeInSlot[0];
        for (const n of activeInSlot) {
          if (n !== keep) {
            n._drop = true;
            relievedCount += 1;
          }
        }
      }
    }
  }

  // Pass 2: Rolling 1000ms climax density cap — gently relieve only excessive clumps (>8 notes/s)
  let guard = 0;
  while (guard < 400) {
    guard += 1;
    const slots = buildSlots(working);
    let trimmedInPass = false;

    for (let i = 0; i < slots.length; i++) {
      const winStart = slots[i].timeMs;
      const winEnd = winStart + 1000;
      const winSlotIndices = [];
      let winNoteCount = 0;
      for (let j = i; j < slots.length && slots[j].timeMs <= winEnd; j++) {
        winSlotIndices.push(j);
        winNoteCount += slots[j].notes.length;
      }
      if (winNoteCount <= maxLocalWindowNotes) continue;

      // Priority 1: Trim an extra chord note inside the clumped window (preferring non-first slot so downbeat punch stays)
      let candidate = null;
      for (let idx = winSlotIndices.length - 1; idx >= 0; idx--) {
        const sl = slots[winSlotIndices[idx]];
        if (sl.notes.length >= 2) {
          const removable = sl.notes.find((n) => n.type !== 'hold') || sl.notes[sl.notes.length - 1];
          if (removable) {
            candidate = removable;
            break;
          }
        }
      }

      // Priority 2: Drop one tightly packed non-hold, non-accent intermediate 16th filler note (keep accents & breathing!)
      if (!candidate) {
        let bestScore = Infinity;
        for (let k = 1; k < winSlotIndices.length - 1; k++) {
          const sIdx = winSlotIndices[k];
          const sl = slots[sIdx];
          if (sl.notes.length !== 1) continue;
          const note = sl.notes[0];
          if (note.type === 'hold') continue;
          const prevGap = sl.timeMs - slots[sIdx - 1].timeMs;
          const nextGap = slots[sIdx + 1].timeMs - sl.timeMs;
          if (prevGap > 180 && nextGap > 180) continue;
          const score = Math.min(prevGap, nextGap) + (note.accent ? 95 : 0);
          if (score < bestScore) {
            bestScore = score;
            candidate = note;
          }
        }
      }

      if (candidate) {
        candidate._drop = true;
        relievedCount += 1;
        trimmedInPass = true;
        break;
      }
    }

    if (!trimmedInPass) break;
  }

  const finalNotes = working
    .filter((n) => !n._drop)
    .map(({ _drop, ...clean }) => clean)
    .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);

  return { notes: finalNotes, relievedCount };
}

export function normalizeAudioMimeType(mime) {
  const clean = String(mime || '').split(';')[0].trim().toLowerCase();
  const mapped = MIME_NORMALIZATION[clean] || clean;
  return SUPPORTED_INLINE_AUDIO_MIMES.has(mapped) ? mapped : null;
}

/**
 * Canonicalizes any YouTube watch / short / shorts / embed URL or 11-char video ID
 * into `https://www.youtube.com/watch?v=VIDEO_ID` (stripping `&t=`, `&list=`, `?si=`
 * parameters that can trigger HTTP 400 in Gemini's multimodal `fileData.fileUri` parser).
 */
export function normalizeYouTubeWatchUri(rawUrlOrId) {
  const videoId = extractYouTubeId(String(rawUrlOrId || '').trim());
  if (!videoId) return null;
  return `https://www.youtube.com/watch?v=${videoId}`;
}

function isInvalidApiKeyError(httpStatus, rawBody) {
  const lower = String(rawBody || '').toLowerCase();
  if (httpStatus === 401) return true;
  if (
    (httpStatus === 400 || httpStatus === 403) &&
    (lower.includes('api_key_invalid') ||
      lower.includes('api key not valid') ||
      lower.includes('api key expired') ||
      lower.includes('unauthenticated'))
  ) {
    return true;
  }
  return false;
}

export function extractSuggestedModelFromError(errText, failedModel) {
  const text = String(errText || '');
  const useMatch = text.match(/use\s+models\/([a-zA-Z0-9._-]+)/i);
  if (useMatch?.[1] && useMatch[1] !== failedModel) {
    return useMatch[1];
  }
  const all = [...text.matchAll(/models\/([a-zA-Z0-9._-]+)/g)].map((m) => m[1]);
  return all.find((m) => m && m !== failedModel) || null;
}

export function isModelUnavailableError(status, errText) {
  const lower = String(errText || '').toLowerCase();
  if (status === 404) return true;
  if (
    status === 400 &&
    (lower.includes('no longer available') ||
      lower.includes('not found') ||
      lower.includes('not supported for generatecontent') ||
      lower.includes('deprecated'))
  ) {
    return true;
  }
  return false;
}

export function buildCandidateModels(configuredModel, { stage = 'analysis' } = {}) {
  const isChartStage = stage === 'chart';
  const fallbackList = isChartStage ? FALLBACK_GEMINI_CHART_MODELS : FALLBACK_GEMINI_MODELS;
  const cached = isChartStage ? cachedWorkingChartModel : cachedWorkingModel;
  const defaultModel = isChartStage ? DEFAULT_GEMINI_CHART_MODEL : DEFAULT_GEMINI_MODEL;
  const raw = [
    cached,
    configuredModel,
    defaultModel,
    ...fallbackList,
  ];
  const seen = new Set();
  const ordered = [];
  for (const m of raw) {
    const clean = String(m || '').trim().replace(/^models\//, '');
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      ordered.push(clean);
    }
  }
  return ordered;
}

export function getActiveGeminiModel(configuredModel) {
  return cachedWorkingModel || String(configuredModel || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
}

export function getActiveGeminiChartModel(configuredModel, configuredChartModel) {
  return (
    cachedWorkingChartModel ||
    resolveEffectiveChartModel({
      geminiModel: configuredModel,
      geminiChartModel: configuredChartModel,
    })
  );
}

export function getGeminiPipelineStatus({
  geminiModel = DEFAULT_GEMINI_MODEL,
  geminiChartModel = '',
  geminiThinkingLevel = '',
} = {}) {
  const analysisModel = getActiveGeminiModel(geminiModel);
  const chartModel = getActiveGeminiChartModel(geminiModel, geminiChartModel);
  const thinkingCfg = resolveGeminiThinkingConfig(analysisModel, {
    mode: 'blueprint',
    configuredThinkingLevel: geminiThinkingLevel,
  });
  return {
    geminiModel: analysisModel,
    geminiChartModel: chartModel,
    hybridMode: analysisModel !== chartModel,
    thinkingLevel: thinkingCfg?.thinkingLevel || null,
  };
}

export function resetCachedGeminiModel() {
  cachedWorkingModel = null;
  cachedWorkingChartModel = null;
}

const NOTE_ITEM_SCHEMA = {
  type: 'OBJECT',
  required: ['lane', 'timeMs', 'durationMs', 'type'],
  properties: {
    lane: { type: 'INTEGER' },
    timeMs: { type: 'NUMBER' },
    durationMs: { type: 'NUMBER' },
    type: { type: 'STRING', enum: ['tap', 'hold'] },
    accent: { type: 'BOOLEAN' },
  },
};

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['metadata', 'musicalAnalysis', 'notes'],
  properties: {
    metadata: {
      type: 'OBJECT',
      required: ['title', 'artist', 'bpm', 'durationSec', 'difficulty', 'timeSignature', 'styleSummary'],
      properties: {
        title: { type: 'STRING' },
        artist: { type: 'STRING' },
        bpm: { type: 'NUMBER' },
        durationSec: { type: 'NUMBER' },
        difficulty: { type: 'STRING' },
        timeSignature: { type: 'STRING' },
        styleSummary: { type: 'STRING' },
      },
    },
    musicalAnalysis: {
      type: 'OBJECT',
      required: ['mood', 'drumCharacter', 'melodyShiftSummary', 'climaxRangeMs'],
      properties: {
        mood: { type: 'STRING' },
        drumCharacter: { type: 'STRING' },
        melodyShiftSummary: { type: 'STRING' },
        climaxRangeMs: {
          type: 'ARRAY',
          items: { type: 'NUMBER' },
        },
        breakRangeMs: {
          type: 'ARRAY',
          items: { type: 'NUMBER' },
        },
      },
    },
    notes: {
      type: 'ARRAY',
      items: NOTE_ITEM_SCHEMA,
    },
  },
};

const CHUNK_NOTES_SCHEMA = {
  type: 'OBJECT',
  required: ['notes'],
  properties: {
    notes: {
      type: 'ARRAY',
      items: NOTE_ITEM_SCHEMA,
    },
  },
};

const DIFFICULTY_GUIDE = {
  easy: '기존 보통급 이상 밀도(2.0~3.6 노트/초), 정박 중심의 경쾌한 계단·교대 패턴, 클라이맥스와 스네어에서 간헐적 2동시 입력 및 8분음표 픽업.',
  normal: '기존 어려움급 밀도(3.4~5.8 노트/초), 역동적인 웨이브·계단, 8분음표 싱코페이션, 잦은 2동시 입력, 클라이맥스 짧은 16분음표 연타.',
  hard: '도전적인 아케이드 어려움 밀도(5.0~7.4 노트/초). 8분음표 그루브와 강박 2동시 입력을 중심으로 구성하고, 하이라이트·클라이맥스에서는 3~4연타 16분음표 버스트와 트릴을 마디마다 완급 있게 배치하세요. 하이라이트에서 16분 연타 위에 동시 입력을 겹쳐 노트가 지나치게 뭉치지 않도록 숨통을 확보하되, 손맛과 리듬감은 확실히 살리세요.',
  expert: '상급 전문가 밀도(8.4~13.0 노트/초). 16분음표 스트림·점프스트림·변화감 있는 계단·분할 롱노트+타격·클라이맥스 강박 2~3동시 입력을 쫀득하게 구성하되, 브레이크 구간에는 숨 쉴 여지를 두고 무리한 4동시 코드잭 남발은 피하세요.',
};

/**
 * Splits a full-length song into musical chunks sized safely below the output token limit.
 * Hard & Expert use tighter windows so high-density 16th/24th/32nd patterns never truncate.
 */
export function planSongChunks(analysis, difficulty = 'normal') {
  const durationMs = Math.max(5000, Math.round(Number(analysis.durationMs) || 60000));
  const rawStart = Math.max(0, Math.round(Number(analysis.musicStartMs) || 0));
  const rawEnd = Math.round(Number(analysis.musicEndMs) || durationMs - 250);
  const activeStartMs = Math.min(rawStart, Math.max(0, durationMs - 4000));
  const activeEndMs = Math.max(
    activeStartMs + 4000,
    Math.min(durationMs - 250, rawEnd > activeStartMs + 2000 ? rawEnd : durationMs - 250)
  );
  const activeLenMs = activeEndMs - activeStartMs;

  const isExpert = difficulty === 'expert';
  const isHard = difficulty === 'hard';
  const singleThresholdMs = isExpert ? 24000 : isHard ? 32000 : 50000;
  const targetWindowMs = isExpert ? 19000 : isHard ? 25000 : 38000;
  const maxChunks = isExpert || isHard ? 12 : 8;

  if (activeLenMs <= singleThresholdMs) {
    return [{ index: 0, total: 1, startMs: activeStartMs, endMs: activeEndMs }];
  }

  const chunkCount = Math.min(maxChunks, Math.max(2, Math.ceil(activeLenMs / targetWindowMs)));
  const stepMs = activeLenMs / chunkCount;
  const chunks = [];
  for (let i = 0; i < chunkCount; i++) {
    const startMs = Math.round(activeStartMs + i * stepMs);
    const endMs = i === chunkCount - 1 ? activeEndMs : Math.round(activeStartMs + (i + 1) * stepMs);
    chunks.push({ index: i, total: chunkCount, startMs, endMs });
  }
  return chunks;
}

function sampleChunkData(analysis, startMs, endMs) {
  const beatsInWindow = (analysis.beatTimesMs || []).filter((t) => t >= startMs && t <= endMs);
  const onsetsInWindow = (analysis.onsets || []).filter((o) => o.timeMs >= startMs && o.timeMs <= endMs);

  // Evenly pick up to 180 strongest onsets inside this chunk
  let compactOnsets = onsetsInWindow;
  if (compactOnsets.length > 180) {
    const step = compactOnsets.length / 180;
    const picked = [];
    for (let i = 0; i < 180; i++) {
      picked.push(compactOnsets[Math.floor(i * step)]);
    }
    compactOnsets = picked;
  }

  const sectionsInWindow = (analysis.sections || []).filter(
    (s) => s.endMs >= startMs && s.startMs <= endMs
  );

  return {
    beats: beatsInWindow.slice(0, 180).map((t) => Math.round(t)),
    onsets: compactOnsets.map((o) => ({
      t: Math.round(o.timeMs),
      b: o.band,
      s: Number(o.strength.toFixed(2)),
    })),
    sections: sectionsInWindow,
  };
}

function buildChunkPrompt({
  title,
  artist,
  keyCount,
  difficulty,
  analysis,
  chunk,
  includeMetadata,
  previousErrors,
}) {
  const bounds = DIFFICULTY_DENSITY_BOUNDS[difficulty] || DIFFICULTY_DENSITY_BOUNDS.normal;
  const target = TARGET_DENSITY[difficulty] || TARGET_DENSITY.normal;
  const isHighDiff = difficulty === 'hard' || difficulty === 'expert';
  const isRepetitive = isChunkMusicallyRepetitive(analysis, chunk);
  const archetypes = isHighDiff ? CHUNK_ARCHETYPES_HIGH : CHUNK_ARCHETYPES_STANDARD;
  const chunkArchetype = archetypes[chunk.index % archetypes.length];
  const chunkSec = Math.max(4, (chunk.endMs - chunk.startMs) / 1000);
  const targetMinNotes = Math.max(8, Math.round(chunkSec * target.min));
  const targetMaxNotes = Math.max(targetMinNotes + 8, Math.round(chunkSec * target.max));
  const data = sampleChunkData(analysis, chunk.startMs, chunk.endMs);
  const maxChordForKeys =
    difficulty === 'expert' && keyCount >= 6
      ? Math.min(keyCount, 5)
      : difficulty === 'hard' && keyCount === 4
        ? 2
        : Math.min(keyCount, bounds.maxChord);

  const lines = [
    '당신은 전문 리듬게임 채보 디자이너(BEATVERSE Chart AI)입니다.',
    '반드시 제공된 JSON 스키마로만 응답하세요. 설명 텍스트나 마크다운 코드펜스를 포함하지 마세요.',
    '',
    '[곡 및 요청 정보]',
    `- 제목: ${title}`,
    `- 아티스트: ${artist}`,
    `- 키 개수: ${keyCount}K (lane 범위: 0 ~ ${keyCount - 1})`,
    `- 난이도: ${difficulty} — ${DIFFICULTY_GUIDE[difficulty] || DIFFICULTY_GUIDE.normal}`,
    `- 전체 곡 길이: ${analysis.durationMs}ms (${analysis.durationSec}초)`,
    `- 추정 BPM: ${analysis.estimatedBpm} (신뢰도: ${Math.round((analysis.bpmConfidence || 0.7) * 100)}%)`,
    `- 박자표: ${analysis.timeSignature || '4/4'}`,
    `- 허용 동일 레인 최소 간격: ${bounds.minSameLaneGapMs}ms / 최대 동시 입력: ${maxChordForKeys}개`,
    `- 이 파트 핵심 패턴 스타일: ${chunkArchetype}`,
    '',
    `[이번 생성 구간 — 파트 ${chunk.index + 1}/${chunk.total} (필수 범위!)]`,
    `- 생성 시간 범위: ${chunk.startMs}ms ~ ${chunk.endMs}ms (길이 ${chunkSec.toFixed(1)}초)`,
    `- 목표 노트 개수: 최소 ${targetMinNotes}개 ~ 최대 ${targetMaxNotes}개`,
    `- 중요: 반드시 ${chunk.startMs}ms 부근부터 ${chunk.endMs}ms 끝부분까지 중간에 끊기지 않고 고르게 노트를 채우세요!`,
    '',
    '[이 구간의 오디오 분석 결과]',
    `구간(sections): ${JSON.stringify(data.sections)}`,
    `비트 그리드(beatTimesMs): ${JSON.stringify(data.beats)}`,
    `온셋 이벤트(kick/snare/hihat/melody): ${JSON.stringify(data.onsets)}`,
  ];

  if (includeMetadata) {
    lines.push(
      `전체 곡 구간 요약: ${JSON.stringify(analysis.sections || [])}`,
      `반복 구간(repeatRegions): ${JSON.stringify(analysis.repeatRegions || [])}`
    );
  }

  lines.push(
    '',
    '[채보 제작 핵심 원칙]',
    '1. 난이도에 맞는 완전히 독립적인 채보를 설계하세요. (단순 축소 금지)',
    '2. 강한 킥 드럼에는 주요 노트, 스네어에는 강조 노트(accent: true), 하이햇/클라이맥스에는 난이도별 추가 노트를 배치하세요.',
    difficulty === 'expert'
      ? `3. [고난도 촘촘한 간격 필수] 노트 간격이 멀어져 쉬워지지 않도록 16분음표(${Math.round(60000 / Math.max(55, analysis.estimatedBpm || 126) / 4)}ms) 기준의 촘촘한 스트림·점프·핸드·코드잭을 연속 배치하고, 조용한 구간에서도 성긴 4분음표 공백 없이 밀도를 높게 유지하세요.`
      : difficulty === 'hard'
        ? `3. [어려움 완급 조절 필수] 8분음표 그루브와 포인트 16분음표(${Math.round(60000 / Math.max(55, analysis.estimatedBpm || 126) / 4)}ms) 3~4연타 버스트를 교차 배치해 도전적인 손맛을 살리세요. 단, 하이라이트/클라이맥스에서 16분 스트림 위에 동시 입력을 겹쳐 뭉치지 않게 하고 마디 내 완급과 가독성을 유지하세요.`
        : '3. 조용한 break/intro/outro 구간에서는 노트 밀도를 낮추고 여운 있는 롱 노트를 활용하세요.',
    isRepetitive
      ? '4. [반복 리듬 유지] 이 구간은 실제 음악 자체가 반복되는 루프/후렴 구간입니다. 핵심 리듬 모티프를 살리되 프레이즈 끝부분에는 미러나 짧은 필인으로 단조로움을 완화하세요.'
      : '4. [반복 패턴 금지 — 최우선] 이 곡(또는 이 구간)은 반복 루프 비트가 아닙니다! 똑같은 4음/8음 레인 시퀀스(예: 0-1-2-3-0-1-2-3, 0-2-1-3-0-2-1-3, 1-2-1-2)를 연속 2회 이상 복사하지 마세요. 매 마디마다 시작 레인, 진행 방향(상향/하향/지그재그/대칭), 동시 입력 조합(0+2, 1+3, 0+1, 2+3, 1+2 등), 리듬 분할(16분·24분·싱코페이션)을 다채롭게 변주하세요.',
    `5. 모든 노트의 timeMs는 반드시 ${chunk.startMs} 이상, ${chunk.endMs} 이하이어야 합니다.`,
    `6. 같은 레인의 이전 노트(특히 롱 노트 종료) 이후 최소 ${isHighDiff ? bounds.minSameLaneGapMs : 80}ms 이내에는 겹치는 노트를 배치하지 마세요.`,
    '7. hold 노트의 durationMs는 160ms 이상 4500ms 이하로 설정하고 tap 노트는 반드시 durationMs: 0으로 설정하세요.',
    '8. 구간 끝부분까지 빠짐없이 채워 원곡이 끝까지 이어지도록 구성하세요.'
  );

  if (previousErrors?.length) {
    lines.push(
      '',
      '[이전 생성 검증 오류 — 반드시 모두 수정할 것]',
      ...previousErrors.slice(0, 10)
    );
  }

  return lines.join('\n');
}

/**
 * Synthesizes beat-synced fill notes strictly inside an uncovered [gapStartMs, gapEndMs]
 * window using real acoustic beats, onsets, and section energy so no full song ever ends early.
 */
function synthesizeWindowNotes({ analysis, keyCount, difficulty, windowStartMs, windowEndMs, seed = 1 }) {
  const bpm = Math.max(40, Math.min(300, Number(analysis.estimatedBpm) || 120));
  const beatMs = 60000 / bpm;
  const beats = (analysis.beatTimesMs || []).filter(
    (t) => t >= windowStartMs && t <= windowEndMs
  );

  const grid = [];
  if (beats.length >= 2) {
    for (const b of beats) grid.push(Math.round(b));
  } else {
    for (let t = windowStartMs + beatMs * 0.5; t <= windowEndMs - 150; t += beatMs) {
      grid.push(Math.round(t));
    }
  }

  const onsets = (analysis.onsets || []).filter(
    (o) => o.timeMs >= windowStartMs && o.timeMs <= windowEndMs
  );
  const getSection = (t) =>
    (analysis.sections || []).find((s) => t >= s.startMs && t <= s.endMs) || {
      name: 'verse',
      energy: 0.55,
    };

  let state = (seed * 2654435761 + Math.round(windowStartMs) + keyCount * 31) >>> 0;
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };

  let prevLane = Math.floor(keyCount / 2);
  let dir = 1;
  const laneEnd = new Array(keyCount).fill(-9999);
  const notes = [];

  const minLaneGap = difficulty === 'expert' ? 40 : difficulty === 'hard' ? 54 : 75;
  const pickLane = (pref, t, avoid = -1) => {
    const base = ((pref % keyCount) + keyCount) % keyCount;
    if (base !== avoid && t >= laneEnd[base] + minLaneGap) return base;
    for (let o = 1; o < keyCount; o++) {
      const alt = (base + o) % keyCount;
      if (alt !== avoid && t >= laneEnd[alt] + minLaneGap) return alt;
    }
    return -1;
  };

  const push = (t, lane, dur = 0, accent = false) => {
    if (lane < 0 || lane >= keyCount) return;
    if (t < windowStartMs || t > windowEndMs - 150) return;
    if (t < laneEnd[lane] + minLaneGap) return;
    const isHold = dur >= 180 && t + dur <= windowEndMs - 120;
    notes.push({
      lane,
      timeMs: Math.round(t),
      durationMs: isHold ? Math.round(dur) : 0,
      type: isHold ? 'hold' : 'tap',
      accent,
    });
    laneEnd[lane] = t + (isHold ? dur : 0);
    prevLane = lane;
  };

  // Precomputed chord shapes so consecutive chords never spam the exact same pair
  const chordPairs = [];
  for (let a = 0; a < keyCount; a++) {
    for (let b = a + 1; b < keyCount; b++) {
      chordPairs.push([a, b]);
    }
  }
  let lastPairKey = '';
  let lastBarArchetype = -1;
  let barArchetype = 0;

  const pickChordPair = (seedIdx) => {
    for (let k = 0; k < chordPairs.length; k++) {
      const pair = chordPairs[(seedIdx + k) % chordPairs.length];
      const pk = `${pair[0]},${pair[1]}`;
      if (pk !== lastPairKey) {
        lastPairKey = pk;
        return pair;
      }
    }
    return chordPairs[0] || [0, keyCount - 1];
  };

  for (let i = 0; i < grid.length; i++) {
    const t = grid[i];
    const sec = getSection(t);
    const barPos = i % 4;
    if (barPos === 0) {
      let nextArch = Math.floor(rand() * 6);
      if (nextArch === lastBarArchetype) nextArch = (nextArch + 1 + Math.floor(rand() * 4)) % 6;
      barArchetype = nextArch;
      lastBarArchetype = nextArch;
    }
    const hasKick = onsets.some((o) => o.band === 'kick' && Math.abs(o.timeMs - t) <= 75);
    const hasSnare = onsets.some((o) => o.band === 'snare' && Math.abs(o.timeMs - t) <= 75);

    if (difficulty === 'easy') {
      // Elevated to former NORMAL (unchanged by Hard/Expert patch)
      let next = prevLane + dir;
      if (next < 0 || next >= keyCount) {
        dir *= -1;
        next = prevLane + dir;
      }
      const lane = pickLane(next, t);
      push(t, lane, i % 8 === 0 && sec.name !== 'climax' ? beatMs * 1.2 : 0, hasKick || i % 4 === 0);
      if ((sec.name === 'climax' || hasSnare) && i % 4 === 2 && rand() < 0.5) {
        const opp = pickLane(keyCount - 1 - lane, t);
        if (opp !== lane) push(t, opp, 0, true);
      }
      if ((sec.name === 'climax' || sec.energy > 0.58) && i % 2 === 1 && rand() < 0.55) {
        const ht = t + beatMs * 0.5;
        push(ht, pickLane(prevLane + dir, ht), 0, false);
      }
    } else if (difficulty === 'normal') {
      // Elevated to former HARD (unchanged by Hard/Expert patch)
      const lane = pickLane(prevLane + dir, t);
      if (lane === 0 || lane === keyCount - 1) dir *= -1;
      push(t, lane, i % 8 === 0 && sec.energy < 0.7 ? beatMs * 0.75 : 0, i % 4 === 0 || hasSnare);
      if ((sec.name === 'climax' && i % 2 === 0) || (hasSnare && rand() < 0.55)) {
        const opp = pickLane(keyCount - 1 - lane, t);
        if (opp !== lane) push(t, opp, 0, true);
      }
      const ht = t + beatMs * 0.5;
      if (sec.energy > 0.38 || sec.name === 'climax') {
        push(ht, pickLane((lane + 1 + (i % 2)) % keyCount, ht), 0, false);
      }
      if (sec.name === 'climax' && i % 4 === 3 && rand() < 0.65) {
        push(t + beatMs * 0.25, pickLane((lane + 1) % keyCount, t + beatMs * 0.25), 0, false);
        push(t + beatMs * 0.75, pickLane((lane + 2) % keyCount, t + beatMs * 0.75), 0, false);
      }
    } else if (difficulty === 'hard') {
      // HARD (crisp challenging arcade): rhythmic 8th grooves + clean 16th highlight bursts without clumping chords onto streams
      const isClimax = sec.name === 'climax' || sec.energy >= 0.75;
      const isBreak = sec.name === 'break';
      const barIdx = Math.floor(i / 4);
      const anchor = (i + barArchetype) % keyCount;

      if (barArchetype === 4 && barPos === 0 && !isClimax) {
        const holdLane = i % 8 === 0 ? 0 : keyCount - 1;
        push(t, holdLane, beatMs * 0.9, true);
        for (let s = 0; s < 2; s++) {
          const st = t + (beatMs * s) / 2;
          const freeLane = pickLane((holdLane + 1 + s) % keyCount, st, holdLane);
          push(st, freeLane, 0, s === 0);
        }
        continue;
      }

      // Climax call-and-response: punchy 8th+chord on beats 0/2, crisp single-line 16th bursts on beat 1 (and beat 3 on odd bars)
      const subdiv = isBreak
        ? 2
        : isClimax
          ? barPos === 1 || (barPos === 3 && barIdx % 2 === 1)
            ? 4
            : 2
          : sec.energy > 0.65 && barPos === 3
            ? 4
            : 2;
      for (let s = 0; s < subdiv; s++) {
        const st = t + (beatMs * s) / subdiv;
        let pref = prevLane + 1;
        if (barArchetype === 0) pref = (anchor + s) % keyCount;
        else if (barArchetype === 1) pref = keyCount - 1 - ((anchor + s) % keyCount);
        else if (barArchetype === 2) pref = s % 2 === 0 ? anchor : (anchor + 2 + (barPos % 2)) % keyCount;
        else if (barArchetype === 3) pref = s % 2 === 0 ? (prevLane + 1) % keyCount : (prevLane + keyCount - 1) % keyCount;
        else pref = Math.floor(rand() * keyCount);

        const lane = pickLane(pref, st);
        push(st, lane, 0, s === 0 && (barPos % 2 === 0 || isClimax));

        // Keep chords crisp on 8th-groove beats (never stack chords directly onto 16th streams in Hard highlights!)
        if (
          s === 0 &&
          subdiv === 2 &&
          ((barPos === 0 && sec.energy > 0.45) ||
            (isClimax && barPos === 2) ||
            (hasSnare && rand() < 0.45))
        ) {
          const [pA, pB] = pickChordPair(i * 3 + barArchetype + s);
          const second = pA === lane ? pB : pA;
          const chordL = pickLane(second, st, lane);
          if (chordL >= 0) push(st, chordL, 0, true);
        }
      }
    } else {
      // EXPERT (refined high-tier): tight 16th streams & jumpstreams, climax 2-3 chords, musical breathing on breaks
      const isClimax = sec.name === 'climax' || sec.energy >= 0.74;
      const isBreak = sec.name === 'break';
      const anchor = (i * 3 + barArchetype + Math.floor(rand() * keyCount)) % keyCount;

      if (barArchetype === 4 && barPos === 0 && !isBreak) {
        const holdLane = (i + barArchetype) % keyCount;
        push(t, holdLane, beatMs * 0.85, true);
        for (let s = 0; s < 4; s++) {
          const st = t + (beatMs * s) / 4;
          const freeLane = pickLane((holdLane + 1 + s + (barPos % 2)) % keyCount, st, holdLane);
          push(st, freeLane, 0, s === 0);
        }
        continue;
      }

      const subdiv = isBreak ? 2 : isClimax || sec.energy > 0.52 || barPos >= 1 ? 4 : 2;
      for (let s = 0; s < subdiv; s++) {
        const st = t + (beatMs * s) / subdiv;
        let pref = (anchor + s) % keyCount;
        if (barArchetype === 0) pref = (anchor + s) % keyCount;
        else if (barArchetype === 1) pref = keyCount - 1 - ((anchor + s) % keyCount);
        else if (barArchetype === 2) pref = s % 2 === 0 ? anchor : (anchor + 1 + ((i + s) % Math.max(1, keyCount - 1))) % keyCount;
        else if (barArchetype === 3) pref = [0, keyCount - 1, 1, Math.max(0, keyCount - 2)][s % 4];
        else if (barArchetype === 5) pref = (prevLane + (s % 2 === 0 ? 1 : 2)) % keyCount;

        const lane = pickLane(pref, st);
        push(st, lane, 0, s === 0 || (s === 2 && isClimax));

        const wantsChord =
          (s === 0 && (!isBreak || barPos === 0)) ||
          (s === 2 && isClimax && barPos % 2 === 0);

        if (wantsChord) {
          const [pA, pB] = pickChordPair(i * 5 + s * 2 + barArchetype);
          const second = pA === lane ? pB : pA;
          const chordL = pickLane(second, st, lane);
          if (chordL >= 0) push(st, chordL, 0, true);
          if (s === 0 && isClimax && barPos === 0) {
            const third = pickLane((lane + chordL + 1) % keyCount, st, lane);
            if (third >= 0 && third !== chordL) push(st, third, 0, true);
          }
        }
      }

      if (barPos === 3 && isClimax && beatMs / 6 >= 58) {
        const ft = t + beatMs * 0.5 + beatMs / 6;
        if (ft < t + beatMs - 45) {
          push(ft, pickLane((prevLane + 1) % keyCount, ft), 0, false);
        }
      }
    }
  }

  return notes;
}

/**
 * Ensures full temporal coverage across [activeStartMs, activeEndMs] by filling
 * any dead stretch (> 5.5s) or premature tail cutoff (> 4.5s before song end).
 */
export function ensureFullSongCoverage(notes, { analysis, keyCount, difficulty }) {
  const durationMs = Math.max(5000, Math.round(Number(analysis.durationMs) || 60000));
  const activeStartMs = Math.max(0, Math.round(Number(analysis.musicStartMs) || 0));
  const rawEnd = Math.round(Number(analysis.musicEndMs) || durationMs - 250);
  const activeEndMs = Math.max(
    activeStartMs + 4000,
    Math.min(durationMs - 250, rawEnd > activeStartMs + 2000 ? rawEnd : durationMs - 250)
  );

  const sorted = [...notes].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
  const added = [];
  let filledGaps = 0;

  // Tighter dead-gap filling exclusively for Hard & Expert
  const maxMidGapMs = difficulty === 'expert' ? 1400 : difficulty === 'hard' ? 2200 : 5500;
  const maxTailGapMs = difficulty === 'expert' ? 1200 : difficulty === 'hard' ? 2000 : 4500;

  // Find uncovered intervals across [activeStartMs, activeEndMs]
  const gaps = [];
  let cursor = activeStartMs;
  for (const n of sorted) {
    const start = Math.max(activeStartMs, Math.round(n.timeMs));
    const end = Math.min(activeEndMs, Math.round(n.timeMs + (n.durationMs || 0)));
    if (start - cursor > maxMidGapMs) {
      gaps.push([cursor + 200, start - 200]);
    }
    if (end > cursor) cursor = end;
  }
  if (activeEndMs - cursor > maxTailGapMs) {
    gaps.push([cursor + (sorted.length > 0 ? 250 : 0), activeEndMs]);
  }

  for (let i = 0; i < gaps.length; i++) {
    const [gs, ge] = gaps[i];
    if (ge - gs < 1500) continue;
    const fill = synthesizeWindowNotes({
      analysis,
      keyCount,
      difficulty,
      windowStartMs: gs,
      windowEndMs: ge,
      seed: i + 17,
    });
    if (fill.length > 0) {
      added.push(...fill);
      filledGaps += 1;
    }
  }

  return {
    notes: [...sorted, ...added].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane),
    filledGaps,
    addedCount: added.length,
  };
}

async function callSingleGeminiModel({
  apiKey,
  model,
  prompt,
  schema = RESPONSE_SCHEMA,
  audioBase64,
  audioMimeType,
  youtubeFileUri,
  useSchema = true,
  temperature,
  thinkingMode = 'chart',
  configuredThinkingLevel = '',
  omitThinkingConfig = false,
  fetchImpl = fetch,
}) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const parts = [];
  // Official Gemini REST multimodal YouTube stream reference (no server video/audio download)
  if (youtubeFileUri) {
    parts.push({
      fileData: {
        mimeType: 'video/mp4',
        fileUri: youtubeFileUri,
      },
    });
  }
  parts.push({ text: prompt });

  const safeMime = normalizeAudioMimeType(audioMimeType);
  // Attach authorized inline audio only when within safe inline limit (~14MB base64 ≈ 10MB file)
  if (!youtubeFileUri && audioBase64 && safeMime && audioBase64.length < 14_000_000) {
    parts.push({
      inlineData: {
        mimeType: safeMime,
        data: audioBase64,
      },
    });
  }

  const resolvedTemp =
    typeof temperature === 'number' ? temperature : youtubeFileUri ? 0.35 : 0.78;
  const thinkingConfig = omitThinkingConfig
    ? undefined
    : resolveGeminiThinkingConfig(model, {
        mode: thinkingMode,
        configuredThinkingLevel,
      });
  const generationConfig = {
    responseMimeType: 'application/json',
    temperature: resolvedTemp,
    maxOutputTokens: supportsGeminiThinkingLevel(model) ? 24576 : 16384,
  };
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig;
  }
  if (useSchema && schema) {
    generationConfig.responseSchema = schema;
  }

  const controller = new AbortController();
  const isHeavyModel = supportsGeminiThinkingLevel(model);
  const timeoutMs = youtubeFileUri
    ? isHeavyModel
      ? 55000
      : 75000
    : isHeavyModel
      ? 50000
      : 55000;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      // Graceful safeguard: if an endpoint variant rejects thinkingConfig with HTTP 400, retry once without it
      if (
        res.status === 400 &&
        thinkingConfig &&
        !omitThinkingConfig &&
        /thinking/i.test(errText)
      ) {
        clearTimeout(timeout);
        return callSingleGeminiModel({
          apiKey,
          model,
          prompt,
          schema,
          audioBase64,
          audioMimeType,
          youtubeFileUri,
          useSchema,
          temperature,
          thinkingMode,
          configuredThinkingLevel,
          omitThinkingConfig: true,
          fetchImpl,
        });
      }
      const err = new Error(
        `Gemini API 요청 실패 (HTTP ${res.status}): ${errText.slice(0, 260) || res.statusText}`
      );
      err.httpStatus = res.status;
      err.rawBody = errText;
      err.status = res.status === 429 ? 429 : 502;
      throw err;
    }

    const payload = await res.json();
    const responseParts = Array.isArray(payload?.candidates?.[0]?.content?.parts)
      ? payload.candidates[0].content.parts
      : [];
    const rawText =
      responseParts.find((p) => !p?.thought && typeof p?.text === 'string' && p.text.trim())
        ?.text ||
      responseParts
        .map((p) => (typeof p?.text === 'string' ? p.text : ''))
        .join('\n')
        .trim();
    if (!rawText) {
      throw new Error('Gemini API가 빈 응답을 반환했습니다.');
    }

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      const match = rawText.match(/\{[\s\S]*\}/);
      if (!match) {
        throw new Error('Gemini API 응답을 JSON으로 파싱할 수 없습니다.');
      }
      parsed = JSON.parse(match[0]);
    }
    return { parsed, modelUsed: model };
  } finally {
    clearTimeout(timeout);
  }
}

async function callGeminiWithFallback({
  apiKey,
  configuredModel,
  stage = 'analysis',
  prompt,
  schema = RESPONSE_SCHEMA,
  audioBase64,
  audioMimeType,
  youtubeFileUri,
  fallbackPromptWithoutYouTube,
  warnings,
  temperature,
  thinkingMode = 'chart',
  configuredThinkingLevel = '',
  fetchImpl = fetch,
}) {
  const queue = buildCandidateModels(configuredModel, { stage });
  const tried = new Set();
  let lastError = null;
  let youtubeModelRetries = 0;

  const rememberWorkingModel = (modelName) => {
    if (stage === 'chart') {
      cachedWorkingChartModel = modelName;
    } else {
      cachedWorkingModel = modelName;
    }
  };

  while (queue.length > 0) {
    const candidate = queue.shift();
    if (!candidate || tried.has(candidate)) continue;
    tried.add(candidate);

    try {
      const result = await callSingleGeminiModel({
        apiKey,
        model: candidate,
        prompt,
        schema,
        audioBase64,
        audioMimeType,
        youtubeFileUri,
        useSchema: true,
        temperature,
        thinkingMode,
        configuredThinkingLevel,
        fetchImpl,
      });
      rememberWorkingModel(candidate);
      if (configuredModel && candidate !== configuredModel) {
        warnings?.push(
          `모델(${configuredModel}) 대신 빠른 응답 모델(${candidate})로 자동 전환했습니다.`
        );
      }
      return { ...result, usedYouTubeAudio: Boolean(youtubeFileUri) };
    } catch (err) {
      lastError = err;
      const httpStatus = Number(err?.httpStatus || 0);
      const rawBody = String(err?.rawBody || err?.message || '');

      if (isModelUnavailableError(httpStatus, rawBody)) {
        const suggested = extractSuggestedModelFromError(rawBody, candidate);
        if (suggested && !tried.has(suggested)) {
          queue.unshift(suggested);
        }
        continue;
      }

      if (isInvalidApiKeyError(httpStatus, rawBody) || httpStatus === 429) {
        throw err;
      }

      // If a heavy model times out or hits transient 5xx overload, fail over immediately to the next fast model
      const isTimeoutOrOverload =
        err?.name === 'AbortError' ||
        /aborted|timeout|timed out/i.test(rawBody) ||
        httpStatus === 500 ||
        httpStatus === 503 ||
        httpStatus === 504;
      if (isTimeoutOrOverload && queue.length > 0) {
        warnings?.push(
          `${candidate} 응답 지연으로 고속 모델로 자동 전환해 생성을 이어갔습니다.`
        );
        continue;
      }

      // If YouTube multimodal `fileData` failed (e.g. model variant lacks YouTube URI support,
      // OR the YouTube video is Unlisted / Private / Age-gated / Region-restricted / Daily quota reached):
      if (youtubeFileUri && (httpStatus === 400 || httpStatus === 403)) {
        const lower = rawBody.toLowerCase();
        const looksLikeVideoPrivacyRestriction =
          lower.includes('private') ||
          lower.includes('unlisted') ||
          lower.includes('permission') ||
          lower.includes('age') ||
          lower.includes('unavailable') ||
          lower.includes('cannot access');

        // Try one alternate multimodal model (e.g. gemini-3.5-flash-lite / gemini-3.8-flash) first
        // if this failure might be model-specific rather than video privacy
        if (!looksLikeVideoPrivacyRestriction && youtubeModelRetries < 1 && queue.length > 0) {
          youtubeModelRetries += 1;
          continue;
        }

        // Graceful fallback to metadata-only blueprint so the user never hits a hard failure
        try {
          const textOnly = await callSingleGeminiModel({
            apiKey,
            model: candidate,
            prompt: fallbackPromptWithoutYouTube || prompt,
            schema,
            youtubeFileUri: undefined,
            useSchema: true,
            thinkingMode,
            configuredThinkingLevel,
            fetchImpl,
          });
          rememberWorkingModel(candidate);
          warnings?.push(
            '해당 YouTube 영상은 비공개·일부공개·연령/국가 제한 또는 일일 영상 분석 한도로 인해 직접 오디오 청취가 제한되어 곡 정보·길이 기반 추정 모드로 전환해 생성했습니다.'
          );
          return { ...textOnly, usedYouTubeAudio: false };
        } catch (fallbackErr) {
          lastError = fallbackErr;
        }
      }

      // If inline audio payload caused HTTP 400 (e.g. unsupported codec/container), retry text+DSP analysis only
      if (httpStatus === 400 && audioBase64) {
        try {
          const textOnly = await callSingleGeminiModel({
            apiKey,
            model: candidate,
            prompt,
            schema,
            audioBase64: undefined,
            audioMimeType: undefined,
            useSchema: true,
            thinkingMode,
            configuredThinkingLevel,
            fetchImpl,
          });
          rememberWorkingModel(candidate);
          warnings?.push(
            '원본 오디오 인라인 전송이 지원되지 않아 정밀 오디오 분석 데이터(BPM/온셋/구간) 기반으로 생성했습니다.'
          );
          return { ...textOnly, usedYouTubeAudio: false };
        } catch (fallbackErr) {
          lastError = fallbackErr;
        }
      }

      throw err;
    }
  }

  throw lastError || new Error('사용 가능한 Gemini 모델을 찾을 수 없습니다.');
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Verifies GEMINI_API_KEY and actual generateContent capability (catching deprecated models).
 */
export async function verifyGeminiKeyAndModel(config, fetchImpl = fetch) {
  const apiKey = config.geminiApiKey;
  const configuredModel = config.geminiModel || DEFAULT_GEMINI_MODEL;

  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      status: 503,
      code: 'GEMINI_NOT_CONFIGURED',
      message: '서버 환경변수에 GEMINI_API_KEY가 설정되지 않았습니다.',
    };
  }

  const queue = buildCandidateModels(configuredModel);
  const tried = new Set();
  let lastStatus = 502;
  let lastMessage = 'Gemini API 연결 확인 실패';

  while (queue.length > 0) {
    const candidate = queue.shift();
    if (!candidate || tried.has(candidate)) continue;
    tried.add(candidate);

    try {
      const probeThinking = resolveGeminiThinkingConfig(candidate, { mode: 'probe' });
      const probeGenConfig = { maxOutputTokens: 64 };
      if (probeThinking) {
        probeGenConfig.thinkingConfig = probeThinking;
      }
      const res = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          candidate
        )}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: 'Reply with ok.' }] }],
            generationConfig: probeGenConfig,
          }),
        }
      );

      if (res.ok) {
        cachedWorkingModel = candidate;
        const switchedNote =
          configuredModel && candidate !== configuredModel
            ? ` (기존 ${configuredModel} 지원 종료로 자동 전환됨)`
            : '';
        return {
          ok: true,
          configured: true,
          status: 200,
          model: candidate,
          message: `Gemini API 연결 정상 (${candidate})${switchedNote}`,
        };
      }

      const errText = await res.text().catch(() => '');
      lastStatus = res.status;
      if (isModelUnavailableError(res.status, errText)) {
        const suggested = extractSuggestedModelFromError(errText, candidate);
        if (suggested && !tried.has(suggested)) {
          queue.unshift(suggested);
        }
        lastMessage = `모델 ${candidate}이(가) 지원 종료되었습니다.`;
        continue;
      }

      if (res.status === 400 || res.status === 401 || res.status === 403) {
        return {
          ok: false,
          configured: true,
          status: 502,
          message: `Gemini API 키가 유효하지 않거나 권한이 없습니다 (HTTP ${res.status}). Google AI Studio에서 키를 확인해 주세요.`,
        };
      }
      if (res.status === 429) {
        return {
          ok: false,
          configured: true,
          status: 429,
          message: 'Gemini API 호출 한도(쿼터)에 도달했습니다. 잠시 후 다시 시도해 주세요.',
        };
      }

      lastMessage = `Gemini API 키 확인 실패 (HTTP ${res.status}): ${errText.slice(0, 140)}`;
      break;
    } catch (err) {
      lastMessage = err instanceof Error ? err.message : '네트워크 오류';
      break;
    }
  }

  return {
    ok: false,
    configured: true,
    status: lastStatus === 429 ? 429 : 502,
    message: lastMessage,
  };
}

export async function generateChartWithGemini(reqBody, config, fetchImpl = fetch) {
  const apiKey = config.geminiApiKey;
  const configuredModel = resolveEffectiveChartModel({
    geminiModel: config.geminiModel,
    geminiChartModel: config.geminiChartModel,
  });
  const configuredThinkingLevel = config.geminiThinkingLevel || '';

  if (!apiKey) {
    const err = new Error(
      '서버에 GEMINI_API_KEY가 설정되지 않았습니다. .env 파일에 GEMINI_API_KEY를 추가하고 서버를 재시작해 주세요.'
    );
    err.status = 503;
    err.code = 'GEMINI_NOT_CONFIGURED';
    throw err;
  }

  const { title, artist, keyCount, difficulty, analysis, audioBase64, audioMimeType } = reqBody;
  const warnings = [];
  let retried = false;
  let activeModel = configuredModel;
  const chunks = planSongChunks(analysis, difficulty);
  const chunkTemp = (chunk) => (isChunkMusicallyRepetitive(analysis, chunk) ? 0.62 : 0.78);

  // Step 1: Generate first chunk (with metadata & musicalAnalysis + optional inline audio)
  let primaryParsed = null;
  let primaryNotes = [];
  let previousErrors = [];

  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) retried = true;
    const prompt = buildChunkPrompt({
      title,
      artist,
      keyCount,
      difficulty,
      analysis,
      chunk: chunks[0],
      includeMetadata: true,
      previousErrors,
    });

    try {
      const { parsed, modelUsed } = await callGeminiWithFallback({
        apiKey,
        configuredModel: activeModel,
        stage: 'chart',
        prompt,
        schema: RESPONSE_SCHEMA,
        audioBase64: attempt === 0 ? audioBase64 : undefined,
        audioMimeType: attempt === 0 ? audioMimeType : undefined,
        warnings,
        temperature: chunkTemp(chunks[0]),
        thinkingMode: 'chart',
        configuredThinkingLevel,
        fetchImpl,
      });
      activeModel = modelUsed;
      primaryParsed = parsed;

      const rawNotes = Array.isArray(parsed?.notes) ? parsed.notes : [];
      const inRange = rawNotes.filter(
        (n) => Number.isFinite(Number(n?.timeMs)) && Number(n.timeMs) <= chunks[0].endMs + 400
      );
      primaryNotes = inRange;

      // For single-chunk short songs, run strict validation to decide whether to retry
      if (chunks.length === 1) {
        const strictCheck = validateAndRepairChart(
          rawNotes,
          {
            keyCount,
            durationMs: analysis.durationMs,
            bpm: parsed?.metadata?.bpm || analysis.estimatedBpm,
            difficulty,
          },
          false
        );
        if (strictCheck.report.valid && strictCheck.report.score >= 72) {
          break;
        }
        previousErrors = [
          ...strictCheck.report.errors.map((e) => `[ERROR] ${e.message}`),
          ...strictCheck.report.warnings.map((w) => `[WARN] ${w.message}`),
        ];
      } else {
        break;
      }
    } catch (err) {
      const httpStatus = Number(err?.httpStatus || err?.status || 0);
      if (
        attempt === 1 ||
        httpStatus === 401 ||
        httpStatus === 403 ||
        httpStatus === 429 ||
        isInvalidApiKeyError(httpStatus, err?.rawBody || err?.message)
      ) {
        throw err;
      }
      previousErrors = [`[JSON/API ERROR] ${err.message}`];
      warnings.push('1차 AI 응답 오류로 재요청을 수행했습니다.');
    }
  }

  if (!primaryParsed) {
    throw new Error('AI 채보 생성에 실패했습니다. 잠시 후 다시 시도하거나 수동 편집기를 이용해 주세요.');
  }

  // Step 2: For full-length songs (>50s), generate remaining chunks in parallel (concurrency 4 on fast chart model)
  let combinedNotes = [...primaryNotes];
  if (chunks.length > 1) {
    const restChunks = chunks.slice(1);
    let failedChunkCount = 0;

    const restResults = await runWithConcurrency(restChunks, 4, async (chunk) => {
      const prompt = buildChunkPrompt({
        title,
        artist,
        keyCount,
        difficulty,
        analysis,
        chunk,
        includeMetadata: false,
      });

      try {
        const { parsed, modelUsed } = await callGeminiWithFallback({
          apiKey,
          configuredModel: activeModel,
          stage: 'chart',
          prompt,
          schema: CHUNK_NOTES_SCHEMA,
          warnings,
          temperature: chunkTemp(chunk),
          thinkingMode: 'chart',
          configuredThinkingLevel,
          fetchImpl,
        });
        activeModel = modelUsed;
        const notes = Array.isArray(parsed?.notes) ? parsed.notes : [];
        return notes.filter((n) => {
          const t = Number(n?.timeMs);
          return Number.isFinite(t) && t >= chunk.startMs - 150 && t <= chunk.endMs + 150;
        });
      } catch {
        failedChunkCount += 1;
        return [];
      }
    });

    for (const chunkNotes of restResults) {
      combinedNotes.push(...chunkNotes);
    }

    if (failedChunkCount > 0) {
      warnings.push(
        `긴 곡 분할 생성 중 ${failedChunkCount}개 구간이 지연되어 오디오 비트 분석으로 자동 보완했습니다.`
      );
    }
  }

  // Step 3: Guarantee full-song temporal coverage from start to finish (never end early!)
  const covered = ensureFullSongCoverage(combinedNotes, {
    analysis,
    keyCount,
    difficulty,
  });
  if (covered.filledGaps > 0) {
    warnings.push(
      `원곡 끝까지 끊김 없이 플레이할 수 있도록 ${covered.filledGaps}개 빈 구간(${covered.addedCount}개 노트)을 비트에 맞춰 보강했습니다.`
    );
  }

  // Step 3.5: Tighter spacing & density floor ONLY for Hard & Expert
  const densified = densifySparseHighDifficultyChart(covered.notes, {
    analysis,
    keyCount,
    difficulty,
  });
  if (densified.addedCount > 0) {
    warnings.push(
      `${difficulty === 'expert' ? '전문가' : '어려움'} 난이도 밸런스에 맞춰 ${densified.addedCount}개의 밀집 노트를 추가 배치했습니다.`
    );
  }

  // Step 3.6: Gently de-clump overly dense highlight bursts on Hard only (keeps Hard fun & readable)
  const declumped = relieveHardClimaxClumps(densified.notes, {
    bpm: Number(primaryParsed?.metadata?.bpm) || analysis.estimatedBpm,
    difficulty,
    keyCount,
  });
  if (declumped.relievedCount > 0) {
    warnings.push(
      `어려움 난이도 하이라이트 구간의 과도한 노트 뭉침(${declumped.relievedCount}개)을 자연스럽게 풀어 가독성을 높였습니다.`
    );
  }

  // Step 3.8: Break overly repetitive lane loops outside genuinely repetitive music regions
  const diversified = diversifyRepetitivePatterns(declumped.notes, {
    keyCount,
    difficulty,
    repeatRegions: analysis.repeatRegions || [],
    isRepetitiveTrack: Boolean(analysis.isRepetitiveTrack),
  });
  if (diversified.mutatedCount > 0) {
    warnings.push(
      `반복되는 패턴 구간을 감지해 ${diversified.mutatedCount}개 노트의 레인 배치를 다양화했습니다.`
    );
  }

  // Step 4: Final guaranteed auto-repair pass over full song
  const repaired = validateAndRepairChart(
    diversified.notes,
    {
      keyCount,
      durationMs: analysis.durationMs,
      bpm: Number(primaryParsed?.metadata?.bpm) || analysis.estimatedBpm,
      difficulty,
    },
    true
  );

  if (repaired.report.repairedCount > 0) {
    warnings.push(
      `채보 검증 과정에서 ${repaired.report.repairedCount}개의 문제가 자동 보정되었습니다.`
    );
  }

  return {
    provider: 'gemini',
    model: activeModel,
    listeningMode: 'inline_audio_dsp',
    metadata: {
      title: String(primaryParsed?.metadata?.title || title),
      artist: String(primaryParsed?.metadata?.artist || artist),
      bpm: Number(primaryParsed?.metadata?.bpm) || analysis.estimatedBpm,
      durationSec: Number(analysis.durationSec) || Number(primaryParsed?.metadata?.durationSec) || 60,
      difficulty,
      timeSignature: String(primaryParsed?.metadata?.timeSignature || analysis.timeSignature || '4/4'),
      styleSummary: String(
        primaryParsed?.metadata?.styleSummary ||
          `AI 전체 구간(${chunks.length}파트) 분석 기반 맞춤형 채보`
      ),
    },
    musicalAnalysis: {
      mood: String(primaryParsed?.musicalAnalysis?.mood || '역동적'),
      drumCharacter: String(primaryParsed?.musicalAnalysis?.drumCharacter || '킥/스네어 중심 리듬'),
      melodyShiftSummary: String(
        primaryParsed?.musicalAnalysis?.melodyShiftSummary || '곡 전체 구간 에너지 변화 반영'
      ),
      climaxRangeMs:
        Array.isArray(primaryParsed?.musicalAnalysis?.climaxRangeMs) &&
        primaryParsed.musicalAnalysis.climaxRangeMs.length === 2
          ? primaryParsed.musicalAnalysis.climaxRangeMs
          : [Math.round(analysis.durationMs * 0.45), Math.round(analysis.durationMs * 0.72)],
      breakRangeMs:
        Array.isArray(primaryParsed?.musicalAnalysis?.breakRangeMs) &&
        primaryParsed.musicalAnalysis.breakRangeMs.length === 2
          ? primaryParsed.musicalAnalysis.breakRangeMs
          : null,
    },
    notes: repaired.notes,
    validation: repaired.report,
    retried,
    warnings: [...new Set(warnings)],
  };
}

const YOUTUBE_BLUEPRINT_SCHEMA = {
  type: 'OBJECT',
  required: [
    'bpm',
    'timeSignature',
    'firstBeatSec',
    'musicEndSec',
    'mood',
    'drumCharacter',
    'melodyShiftSummary',
    'styleSummary',
    'sections',
  ],
  properties: {
    bpm: { type: 'NUMBER' },
    bpmConfidence: { type: 'NUMBER' },
    detectedDurationSec: { type: 'NUMBER' },
    firstBeatSec: { type: 'NUMBER' },
    musicEndSec: { type: 'NUMBER' },
    timeSignature: { type: 'STRING' },
    mood: { type: 'STRING' },
    drumCharacter: { type: 'STRING' },
    melodyShiftSummary: { type: 'STRING' },
    styleSummary: { type: 'STRING' },
    isRepetitiveTrack: { type: 'BOOLEAN' },
    repetitiveRanges: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['startSec', 'endSec'],
        properties: {
          startSec: { type: 'NUMBER' },
          endSec: { type: 'NUMBER' },
          reason: { type: 'STRING' },
        },
      },
    },
    sections: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['name', 'startSec', 'endSec', 'energy', 'mood'],
        properties: {
          name: { type: 'STRING', enum: ['intro', 'verse', 'build', 'break', 'climax', 'outro'] },
          startSec: { type: 'NUMBER' },
          endSec: { type: 'NUMBER' },
          energy: { type: 'NUMBER' },
          rhythmDensity: {
            type: 'STRING',
            enum: ['sparse', 'steady', 'driving', 'explosive', 'sustained_hold'],
          },
          mood: { type: 'STRING' },
        },
      },
    },
    keyMoments: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['timeSec', 'kind', 'intensity'],
        properties: {
          timeSec: { type: 'NUMBER' },
          kind: {
            type: 'STRING',
            enum: ['drop', 'accent_hit', 'drum_fill', 'break_stop', 'hold_swell'],
          },
          intensity: { type: 'NUMBER' },
        },
      },
    },
  },
};

export function buildSyntheticAnalysisFromBlueprint({
  title,
  durationSec,
  bpm,
  bpmConfidence,
  firstBeatSec,
  musicEndSec,
  firstBeatOffsetMs = 0,
  timeSignature,
  sections,
  keyMoments,
  isRepetitiveTrack = false,
  repetitiveRanges = [],
  directAudioListened = false,
}) {
  const safeDurSec = Math.max(15, Math.min(600, Math.round(Number(durationSec) || 180)));
  const durationMs = safeDurSec * 1000;
  const safeBpm = Math.max(55, Math.min(240, Math.round(Number(bpm) || 124)));
  const beatMs = 60000 / safeBpm;

  // Respect heard MV music entry (`firstBeatSec`) & music end (`musicEndSec`) so silent MV intros/end-cards have no phantom notes
  const defaultStartMs = Math.min(1800, Math.round(beatMs * 2));
  const maxAllowedIntroMs = Math.min(45000, Math.round(durationMs * 0.35));
  const rawFirstBeatMs =
    Number.isFinite(Number(firstBeatSec)) && Number(firstBeatSec) >= 0
      ? Math.round(Number(firstBeatSec) * 1000)
      : defaultStartMs;
  const musicStartMs = Math.max(
    250,
    Math.min(maxAllowedIntroMs, rawFirstBeatMs + Math.round(Number(firstBeatOffsetMs) || 0))
  );

  const minAllowedEndMs = Math.max(musicStartMs + 5000, Math.round(durationMs * 0.62));
  const rawEndMs =
    Number.isFinite(Number(musicEndSec)) && Number(musicEndSec) > 0
      ? Math.round(Number(musicEndSec) * 1000)
      : durationMs - 600;
  const musicEndMs = Math.max(minAllowedEndMs, Math.min(durationMs - 350, rawEndMs));

  // Normalize sections across [0, durationMs]
  const validDensity = new Set(['sparse', 'steady', 'driving', 'explosive', 'sustained_hold']);
  let normSections = Array.isArray(sections)
    ? sections
        .map((s) => ({
          name: ['intro', 'verse', 'build', 'break', 'climax', 'outro'].includes(s?.name)
            ? s.name
            : 'verse',
          startMs: Math.max(0, Math.min(durationMs, Math.round(Number(s?.startSec || 0) * 1000))),
          endMs: Math.max(0, Math.min(durationMs, Math.round(Number(s?.endSec || 0) * 1000))),
          energy: Math.max(0.15, Math.min(1, Number(s?.energy) || 0.6)),
          rhythmDensity: validDensity.has(s?.rhythmDensity) ? s.rhythmDensity : null,
          mood: String(s?.mood || '리드미컬').slice(0, 60),
        }))
        .filter((s) => s.endMs > s.startMs + 1000)
        .sort((a, b) => a.startMs - b.startMs)
    : [];

  if (normSections.length < 2) {
    normSections = [
      {
        name: 'intro',
        startMs: 0,
        endMs: Math.round(durationMs * 0.12),
        energy: 0.42,
        rhythmDensity: 'sparse',
        mood: '도입부',
      },
      {
        name: 'verse',
        startMs: Math.round(durationMs * 0.12),
        endMs: Math.round(durationMs * 0.34),
        energy: 0.62,
        rhythmDensity: 'steady',
        mood: '벌스',
      },
      {
        name: 'climax',
        startMs: Math.round(durationMs * 0.34),
        endMs: Math.round(durationMs * 0.56),
        energy: 0.9,
        rhythmDensity: 'explosive',
        mood: '코러스/클라이맥스',
      },
      {
        name: 'break',
        startMs: Math.round(durationMs * 0.56),
        endMs: Math.round(durationMs * 0.68),
        energy: 0.45,
        rhythmDensity: 'sustained_hold',
        mood: '브릿지/브레이크',
      },
      {
        name: 'climax',
        startMs: Math.round(durationMs * 0.68),
        endMs: Math.round(durationMs * 0.9),
        energy: 0.94,
        rhythmDensity: 'explosive',
        mood: '파이널 클라이맥스',
      },
      {
        name: 'outro',
        startMs: Math.round(durationMs * 0.9),
        endMs: durationMs,
        energy: 0.45,
        rhythmDensity: 'sparse',
        mood: '아웃트로',
      },
    ];
  }

  // Normalize heard keyMoments (drops, accent hits, drum fills, break stops, hold swells)
  const validMomentKinds = new Set([
    'drop',
    'accent_hit',
    'drum_fill',
    'break_stop',
    'hold_swell',
  ]);
  const normMoments = Array.isArray(keyMoments)
    ? keyMoments
        .map((m) => ({
          timeMs: Math.round(Number(m?.timeSec || 0) * 1000),
          kind: validMomentKinds.has(m?.kind) ? m.kind : 'accent_hit',
          intensity: Math.max(0.3, Math.min(1, Number(m?.intensity) || 0.8)),
        }))
        .filter((m) => m.timeMs >= musicStartMs && m.timeMs <= musicEndMs)
        .sort((a, b) => a.timeMs - b.timeMs)
        .slice(0, 48)
    : [];

  const beatTimesMs = [];
  const strongBeatsMs = [];
  const weakBeatsMs = [];
  const onsets = [];

  let idx = 0;
  for (let t = musicStartMs; t < musicEndMs - 150; t += beatMs) {
    const rt = Math.round(t);
    beatTimesMs.push(rt);
    if (idx % 4 === 0 || idx % 4 === 2) strongBeatsMs.push(rt);
    else weakBeatsMs.push(rt);

    const sec = normSections.find((s) => rt >= s.startMs && rt <= s.endMs) || {
      name: 'verse',
      energy: 0.6,
      rhythmDensity: 'steady',
    };
    const nearbyStop = normMoments.find(
      (m) => m.kind === 'break_stop' && rt > m.timeMs && rt <= m.timeMs + beatMs * 1.6
    );
    if (nearbyStop) {
      idx += 1;
      continue;
    }

    const nearbyDropOrHit = normMoments.find(
      (m) =>
        (m.kind === 'drop' || m.kind === 'accent_hit') && Math.abs(m.timeMs - rt) <= beatMs * 0.6
    );
    const nearbyFill = normMoments.find(
      (m) => m.kind === 'drum_fill' && Math.abs(m.timeMs - rt) <= beatMs * 1.25
    );
    const nearbySwell = normMoments.find(
      (m) => m.kind === 'hold_swell' && Math.abs(m.timeMs - rt) <= beatMs * 0.85
    );

    const isDown = idx % 4 === 0;
    const isSnare = idx % 4 === 2;
    const baseStrength = nearbyDropOrHit
      ? Math.max(0.92, nearbyDropOrHit.intensity)
      : Math.min(1, Number((sec.energy * (isDown ? 1 : 0.86)).toFixed(2)));

    onsets.push({
      timeMs: rt,
      strength: baseStrength,
      band: nearbySwell ? 'melody' : isSnare ? 'snare' : isDown ? 'kick' : 'melody',
    });

    const density = sec.rhythmDensity;
    const wantsOffbeatEighth =
      density === 'driving' ||
      density === 'explosive' ||
      sec.energy >= 0.7 ||
      Boolean(nearbyFill);

    if (
      wantsOffbeatEighth &&
      density !== 'sparse' &&
      density !== 'sustained_hold' &&
      rt + beatMs * 0.5 < musicEndMs - 150
    ) {
      onsets.push({
        timeMs: Math.round(rt + beatMs * 0.5),
        strength: Number(Math.min(1, (nearbyFill ? 0.88 : sec.energy * 0.74)).toFixed(2)),
        band: nearbyFill ? 'snare' : 'hihat',
      });
    }

    // Add 16th percussive burst on heard drum fills or explosive climax peaks
    if (
      (nearbyFill || (density === 'explosive' && sec.energy >= 0.88 && idx % 4 === 3)) &&
      rt + beatMs * 0.75 < musicEndMs - 150
    ) {
      onsets.push({
        timeMs: Math.round(rt + beatMs * 0.25),
        strength: 0.78,
        band: 'hihat',
      });
      onsets.push({
        timeMs: Math.round(rt + beatMs * 0.75),
        strength: 0.84,
        band: 'snare',
      });
    }

    idx += 1;
  }

  onsets.sort((a, b) => a.timeMs - b.timeMs);

  const energyEnvelope = Array.from({ length: 60 }, (_, b) => {
    const t = (b / 60) * durationMs;
    if (t < musicStartMs || t > musicEndMs) return 0.14;
    const sec = normSections.find((s) => t >= s.startMs && t <= s.endMs);
    const momentBoost = normMoments.some((m) => Math.abs(m.timeMs - t) <= durationMs / 90)
      ? 0.1
      : 0;
    return Math.min(1, Number(((sec ? sec.energy : 0.55) + momentBoost).toFixed(2)));
  });

  const cleanSections = normSections.map(({ name, startMs, endMs, energy, mood }) => ({
    name,
    startMs,
    endMs,
    energy,
    mood,
  }));

  const repeatRegions = Array.isArray(repetitiveRanges)
    ? repetitiveRanges
        .map((r) => ({
          startMs: Math.max(0, Math.min(durationMs, Math.round(Number(r?.startSec || 0) * 1000))),
          endMs: Math.max(0, Math.min(durationMs, Math.round(Number(r?.endSec || 0) * 1000))),
          label: String(r?.reason || '반복 루프 구간').slice(0, 60),
        }))
        .filter((r) => r.endMs > r.startMs + 2000)
        .slice(0, 16)
    : [];

  return {
    fileName: `${title || 'youtube_track'}.youtube`,
    durationSec: safeDurSec,
    durationMs,
    sampleRate: 44100,
    estimatedBpm: safeBpm,
    bpmConfidence: Number.isFinite(Number(bpmConfidence))
      ? Math.max(0.4, Math.min(0.99, Number(bpmConfidence)))
      : directAudioListened
        ? 0.9
        : 0.76,
    timeSignature: String(timeSignature || '4/4'),
    musicStartMs,
    musicEndMs,
    averageEnergy: Number(
      (
        energyEnvelope.reduce((acc, v) => acc + v, 0) / Math.max(1, energyEnvelope.length)
      ).toFixed(2)
    ),
    peakEnergy: Math.max(...energyEnvelope, 0.85),
    beatTimesMs,
    strongBeatsMs,
    weakBeatsMs,
    onsets: onsets.slice(0, 1950),
    sections: cleanSections,
    energyEnvelope,
    isRepetitiveTrack: Boolean(isRepetitiveTrack),
    repeatRegions,
    keyMomentsCount: normMoments.length,
    keyMoments: normMoments,
  };
}

/**
 * Generates a full-length Gemini AI chart directly from a YouTube link without requiring an MP3 upload.
 * Stage 1 passes the canonical public YouTube URL via Gemini's native `fileData` multimodal stream so
 * Gemini listens directly to the real audio track (BPM, first beat after MV intro, music end, sections,
 * drops & drum fills), gracefully falling back to metadata blueprint if the video is restricted.
 */
export async function generateChartFromYouTubeWithGemini(reqBody, config, fetchImpl = fetch) {
  const apiKey = config.geminiApiKey;
  const configuredAnalysisModel = config.geminiModel || DEFAULT_GEMINI_MODEL;
  const configuredChartModel = resolveEffectiveChartModel({
    geminiModel: configuredAnalysisModel,
    geminiChartModel: config.geminiChartModel,
  });
  const configuredThinkingLevel = config.geminiThinkingLevel || '';

  if (!apiKey) {
    const err = new Error(
      '서버에 GEMINI_API_KEY가 설정되지 않았습니다. 환경변수에 GEMINI_API_KEY를 설정해 주세요.'
    );
    err.status = 503;
    err.code = 'GEMINI_NOT_CONFIGURED';
    throw err;
  }

  const {
    title,
    artist,
    youtubeUrl,
    youtubeId,
    durationSec,
    durationKnown,
    firstBeatOffsetMs = 0,
    bpm: userBpm,
    keyCount,
    difficulty,
  } = reqBody;
  const initialDurSec = Math.max(15, Math.min(600, Math.round(Number(durationSec) || 180)));
  const canonicalYouTubeUri = normalizeYouTubeWatchUri(youtubeId || youtubeUrl);
  const warnings = [];
  let analysisModelUsed = configuredAnalysisModel;
  let usedDirectYouTubeAudio = false;

  const directListeningPrompt = [
    '당신은 절대음감과 정밀한 리듬 분석 능력을 갖춘 리듬게임 사운드 디렉터입니다.',
    '첨부된 YouTube 영상의 실제 오디오 트랙을 처음부터 끝까지 직접 듣고 음악 구조를 정밀 분석해 JSON 스키마로 응답하세요.',
    `- 곡 제목(참고): ${title}`,
    `- 아티스트/채널(참고): ${artist}`,
    `- 플레이어 감지 길이(참고): ${initialDurSec}초`,
    '',
    '[오디오 직접 청취 필수 지침]',
    userBpm
      ? `1. BPM: 사용자가 지정한 ${userBpm} BPM을 그대로 사용하세요.`
      : '1. BPM: 드럼 킥/스네어 또는 일정한 메인 펄스를 20초 이상 카운트해 실제 음악의 정확한 BPM(70~210 사이)과 bpmConfidence(0~1)를 측정하세요.',
    '2. firstBeatSec: 뮤직비디오 무음 로고나 대사/연기 인트로가 있다면 그 구간을 제외하고, 실제 음악(첫 악기/보컬/비트)이 시작되는 정확한 초(sec, 소수점 첫째 자리까지)를 기록하세요.',
    '3. musicEndSec: 노래가 실제로 끝나는 초(sec)를 기록하세요. 영상 마지막에 무음 구독 화면이나 크레딧이 있다면 제외하세요.',
    '4. detectedDurationSec: 영상 전체 재생 길이(초)를 기록하세요.',
    '5. sections: 실제 음악의 흐름에 맞춰 intro / verse / build / climax / break / outro 5~10개 구간으로 나누고, 각 구간의 startSec, endSec, energy(0.15~1.0), rhythmDensity(sparse / steady / driving / explosive / sustained_hold), mood를 기록하세요.',
    '6. keyMoments: 곡에서 실제로 들리는 핵심 타격·전환 포인트(강렬한 드랍 drop, 브레이크 정지 break_stop, 코러스 직전 드럼 필인 drum_fill, 강한 악센트 accent_hit, 길게 뻗는 보컬/신스 hold_swell)를 10~32개 찾아 정확한 timeSec와 intensity(0.3~1.0)로 기록하세요.',
    '7. isRepetitiveTrack / repetitiveRanges: 이 곡이 테크노·하우스·루프 힙합처럼 비트 자체가 의도적으로 똑같이 반복되는 곡일 때만 isRepetitiveTrack: true로 설정하고, 일반 곡은 false로 설정하세요. 후렴이나 루프가 실제로 동일하게 반복되는 시간대만 repetitiveRanges에 기록하세요.',
  ].join('\n');

  const metadataFallbackPrompt = [
    '당신은 전문 음악 분석가이자 리듬게임 채보 프로듀서입니다.',
    '아래 YouTube 곡 정보와 정확한 길이를 바탕으로 곡의 실제 원곡 BPM, 박자표, 첫 비트 진입 시점(firstBeatSec), 음악 종료 시점(musicEndSec), 구간별 에너지(sections) 및 주요 전개 포인트(keyMoments)를 JSON 스키마로 설계하세요.',
    `- 곡 제목: ${title}`,
    `- 아티스트/채널: ${artist}`,
    `- YouTube URL: ${canonicalYouTubeUri || youtubeUrl}`,
    `- 정확한 영상 길이: ${initialDurSec}초`,
    userBpm
      ? `- 사용자가 지정한 BPM: ${userBpm} (반드시 이 BPM을 그대로 사용하세요)`
      : '- BPM: 이 곡의 실제 알려진 원곡 템포(또는 장르에 가장 자연스러운 BPM, 70~195 사이)를 정확히 추정하세요.',
    `- sections는 0초부터 ${initialDurSec}초까지 빈 구간 없이 5~8개 구간으로 나누고, 코러스/클라이맥스에는 energy 0.85~0.98(rhythmDensity: explosive/driving), 조용한 인트로/브레이크에는 0.3~0.55(sparse/sustained_hold)를 부여하세요.`,
  ].join('\n');

  let blueprint = null;
  try {
    const { parsed, modelUsed, usedYouTubeAudio } = await callGeminiWithFallback({
      apiKey,
      configuredModel: analysisModelUsed,
      stage: 'analysis',
      prompt: canonicalYouTubeUri ? directListeningPrompt : metadataFallbackPrompt,
      fallbackPromptWithoutYouTube: metadataFallbackPrompt,
      youtubeFileUri: canonicalYouTubeUri || undefined,
      schema: YOUTUBE_BLUEPRINT_SCHEMA,
      warnings,
      thinkingMode: 'blueprint',
      configuredThinkingLevel,
      fetchImpl,
    });
    analysisModelUsed = modelUsed;
    blueprint = parsed;
    usedDirectYouTubeAudio = Boolean(usedYouTubeAudio);
  } catch (err) {
    const httpStatus = Number(err?.httpStatus || err?.status || 0);
    if (
      httpStatus === 401 ||
      httpStatus === 403 ||
      httpStatus === 429 ||
      isInvalidApiKeyError(httpStatus, err?.rawBody || err?.message)
    ) {
      throw err;
    }
    warnings.push('곡 구조 사전 분석이 지연되어 기본 리듬 템플릿으로 채보 생성을 진행했습니다.');
  }

  // If the client iframe hadn't detected the video duration yet (`durationKnown === false`),
  // prefer Gemini's detected video duration when valid!
  const safeDurSec =
    !durationKnown &&
    usedDirectYouTubeAudio &&
    Number.isFinite(Number(blueprint?.detectedDurationSec)) &&
    Number(blueprint.detectedDurationSec) >= 15 &&
    Number(blueprint.detectedDurationSec) <= 600
      ? Math.round(Number(blueprint.detectedDurationSec))
      : initialDurSec;

  const resolvedBpm = userBpm
    ? Math.max(55, Math.min(240, Math.round(Number(userBpm))))
    : Math.max(55, Math.min(240, Math.round(Number(blueprint?.bpm) || 126)));

  const syntheticAnalysis = buildSyntheticAnalysisFromBlueprint({
    title,
    durationSec: safeDurSec,
    bpm: resolvedBpm,
    bpmConfidence: blueprint?.bpmConfidence,
    firstBeatSec: blueprint?.firstBeatSec,
    musicEndSec: blueprint?.musicEndSec,
    firstBeatOffsetMs,
    timeSignature: blueprint?.timeSignature || '4/4',
    sections: blueprint?.sections,
    keyMoments: blueprint?.keyMoments,
    isRepetitiveTrack: Boolean(blueprint?.isRepetitiveTrack),
    repetitiveRanges: blueprint?.repetitiveRanges,
    directAudioListened: usedDirectYouTubeAudio,
  });

  // Stage 2: Fast parallel note chunk generation using the dedicated fast chart model (Hybrid Mode!)
  const result = await generateChartWithGemini(
    {
      title,
      artist,
      youtubeUrl: canonicalYouTubeUri || youtubeUrl,
      keyCount,
      difficulty,
      analysis: syntheticAnalysis,
    },
    {
      geminiApiKey: apiKey,
      geminiModel: configuredAnalysisModel,
      geminiChartModel: configuredChartModel,
      geminiThinkingLevel: configuredThinkingLevel,
    },
    fetchImpl
  );

  const chartModelUsed = result.model || configuredChartModel;
  result.analysisModel = analysisModelUsed;
  result.chartModel = chartModelUsed;
  result.model =
    analysisModelUsed && chartModelUsed && analysisModelUsed !== chartModelUsed
      ? `${analysisModelUsed} + ${chartModelUsed}`
      : chartModelUsed;

  const firstBeatResolvedSec = Number((syntheticAnalysis.musicStartMs / 1000).toFixed(2));
  const musicEndResolvedSec = Number((syntheticAnalysis.musicEndMs / 1000).toFixed(2));

  result.listeningMode = usedDirectYouTubeAudio ? 'youtube_direct_audio' : 'metadata_fallback';
  result.firstBeatSec = firstBeatResolvedSec;
  result.musicEndSec = musicEndResolvedSec;
  result.energyEnvelope = syntheticAnalysis.energyEnvelope;
  result.sections = syntheticAnalysis.sections;
  result.keyMomentsCount = syntheticAnalysis.keyMomentsCount;

  result.metadata.bpm = resolvedBpm;
  result.metadata.durationSec = safeDurSec;
  if (blueprint?.styleSummary) result.metadata.styleSummary = String(blueprint.styleSummary);
  if (blueprint?.mood) result.musicalAnalysis.mood = String(blueprint.mood);
  if (blueprint?.drumCharacter) result.musicalAnalysis.drumCharacter = String(blueprint.drumCharacter);
  if (blueprint?.melodyShiftSummary) {
    result.musicalAnalysis.melodyShiftSummary = String(blueprint.melodyShiftSummary);
  }

  const modeNotice = usedDirectYouTubeAudio
    ? `Gemini AI가 YouTube 오디오 스트림을 직접 청취해 BPM(${resolvedBpm})·첫 비트(${firstBeatResolvedSec}초)·구간 전개를 분석했습니다. 시작 박자 위상이 미세하게 다를 경우 아래 [싱크 미세 조절]로 즉시 맞출 수 있습니다.`
    : 'YouTube 영상 직접 오디오 접근이 제한되어 곡 정보·길이 기반 추정 모드로 생성되었습니다. 정밀 파형 분석은 [오디오 파일 정밀 분석] 탭을 이용해 주세요.';

  result.warnings = [...new Set([...warnings, modeNotice, ...result.warnings])];

  return result;
}
