/**
 * Shared deterministic chart validator and auto-repair module (ESM).
 * Validates:
 * 1. Notes outside music duration
 * 2. Overlapping notes in same lane (tap+tap, hold overlap)
 * 3. Invalid negative/NaN timestamps or out-of-range lanes
 * 4. Hold note min/max duration
 * 5. Impossible jack/stream/hand-span patterns
 * 6. Density mismatch for chosen difficulty
 * 7. BPM & beat grid alignment ratio
 */

export const DIFFICULTY_DENSITY_BOUNDS = {
  easy: { min: 1.0, max: 5.0, maxChord: 2, minSameLaneGapMs: 140, maxHoldMs: 5500 },
  normal: { min: 2.0, max: 7.8, maxChord: 3, minSameLaneGapMs: 95, maxHoldMs: 6000 },
  hard: { min: 4.2, max: 13.0, maxChord: 3, minSameLaneGapMs: 64, maxHoldMs: 6500 },
  expert: { min: 6.5, max: 18.0, maxChord: 4, minSameLaneGapMs: 48, maxHoldMs: 7000 },
};

/**
 * Validates and optionally auto-repairs a chart note list.
 * @param {Array} inputNotes
 * @param {{ keyCount: number, durationMs: number, bpm: number, difficulty: string }} opts
 * @param {boolean} repair
 */
export function validateAndRepairChart(inputNotes, opts, repair = true) {
  const keyCount = Math.max(4, Math.min(8, Number(opts.keyCount) || 4));
  const durationMs = Math.max(5000, Number(opts.durationMs) || 60000);
  const bpm = Math.max(40, Math.min(300, Number(opts.bpm) || 120));
  const difficulty = DIFFICULTY_DENSITY_BOUNDS[opts.difficulty] ? opts.difficulty : 'normal';
  const bounds = DIFFICULTY_DENSITY_BOUNDS[difficulty];

  const errors = [];
  const warnings = [];
  let repairedCount = 0;

  // Step 1: Clone & sanitize basic fields
  let working = [];
  for (let i = 0; i < (Array.isArray(inputNotes) ? inputNotes.length : 0); i++) {
    const raw = inputNotes[i];
    if (!raw || typeof raw !== 'object') {
      errors.push({ code: 'INVALID_OBJECT', severity: 'error', message: `잘못된 노트 항목 (#${i})` });
      if (repair) repairedCount++;
      continue;
    }

    let timeMs = Number(raw.timeMs);
    let lane = Number(raw.lane);
    let duration = Math.max(0, Number(raw.durationMs) || 0);
    let type = raw.type === 'hold' && duration > 0 ? 'hold' : 'tap';
    const id = typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : `n_${i}_${Math.round(timeMs || 0)}`;

    if (!Number.isFinite(timeMs) || timeMs < 0) {
      errors.push({
        code: 'INVALID_TIME',
        severity: 'error',
        message: `잘못된 입력 시간 (${raw.timeMs}ms)`,
        noteId: id,
      });
      if (repair) {
        repairedCount++;
        continue;
      }
    }

    if (timeMs > durationMs - 150) {
      errors.push({
        code: 'OUT_OF_BOUNDS',
        severity: 'error',
        message: `곡 길이를 벗어난 노트 (${Math.round(timeMs)}ms > ${Math.round(durationMs)}ms)`,
        noteId: id,
        timeMs,
      });
      if (repair) {
        repairedCount++;
        continue;
      }
    }

    if (!Number.isInteger(lane) || lane < 0 || lane >= keyCount) {
      errors.push({
        code: 'INVALID_LANE',
        severity: 'error',
        message: `유효하지 않은 레인 번호 (${lane}, 허용: 0..${keyCount - 1})`,
        noteId: id,
        timeMs,
      });
      if (repair) {
        lane = Math.max(0, Math.min(keyCount - 1, Math.round(Number.isFinite(lane) ? lane : 0)));
        repairedCount++;
      } else {
        continue;
      }
    }

    if (type === 'hold') {
      if (duration < 120) {
        warnings.push({
          code: 'HOLD_TOO_SHORT',
          severity: 'warning',
          message: `너무 짧은 롱 노트 (${Math.round(duration)}ms) → 일반 노트로 변환 가능`,
          noteId: id,
          timeMs,
        });
        if (repair) {
          type = 'tap';
          duration = 0;
          repairedCount++;
        }
      } else if (duration > bounds.maxHoldMs) {
        warnings.push({
          code: 'HOLD_TOO_LONG',
          severity: 'warning',
          message: `지나치게 긴 롱 노트 (${Math.round(duration)}ms)`,
          noteId: id,
          timeMs,
        });
        if (repair) {
          duration = bounds.maxHoldMs;
          repairedCount++;
        }
      }
      if (timeMs + duration > durationMs - 120) {
        errors.push({
          code: 'HOLD_OUT_OF_BOUNDS',
          severity: 'error',
          message: `곡 종료 후까지 이어지는 롱 노트 (${Math.round(timeMs + duration)}ms)`,
          noteId: id,
          timeMs,
        });
        if (repair) {
          duration = Math.max(0, durationMs - 180 - timeMs);
          if (duration < 120) {
            type = 'tap';
            duration = 0;
          }
          repairedCount++;
        }
      }
    } else {
      duration = 0;
    }

    working.push({
      id,
      lane,
      timeMs: Math.round(timeMs),
      durationMs: Math.round(duration),
      type,
      accent: Boolean(raw.accent),
    });
  }

  // Sort chronologically, then by lane
  working.sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);

  // Step 2: Check overlaps & impossible same-lane jacks
  const cleaned = [];
  const laneLastEnd = new Array(keyCount).fill(-9999);
  const laneLastStart = new Array(keyCount).fill(-9999);
  const laneLastWasHold = new Array(keyCount).fill(false);
  const tapOverlapGapMs = difficulty === 'expert' ? 34 : 45;

  for (const note of working) {
    const requiredEndGap = laneLastWasHold[note.lane] ? 45 : tapOverlapGapMs;
    const overlap = note.timeMs < laneLastEnd[note.lane] + requiredEndGap;
    const tooFastJack = note.timeMs - laneLastStart[note.lane] < bounds.minSameLaneGapMs;

    if (overlap) {
      errors.push({
        code: 'OVERLAPPING_NOTE',
        severity: 'error',
        message: `레인 ${note.lane + 1}에서 ${note.timeMs}ms 노트가 이전 노트와 겹칩니다.`,
        noteId: note.id,
        timeMs: note.timeMs,
      });
      if (repair) {
        repairedCount++;
        continue;
      }
    } else if (tooFastJack) {
      warnings.push({
        code: 'IMPOSSIBLE_JACK',
        severity: 'warning',
        message: `레인 ${note.lane + 1}에서 지나치게 빠른 연타 (${note.timeMs - laneLastStart[note.lane]}ms 간격)`,
        noteId: note.id,
        timeMs: note.timeMs,
      });
      if (repair) {
        // Try shifting to another open lane at same timestamp
        let moved = false;
        for (let alt = 0; alt < keyCount; alt++) {
          const altGap = laneLastWasHold[alt] ? 45 : tapOverlapGapMs;
          if (
            note.timeMs >= laneLastEnd[alt] + altGap &&
            note.timeMs - laneLastStart[alt] >= bounds.minSameLaneGapMs
          ) {
            note.lane = alt;
            moved = true;
            repairedCount++;
            break;
          }
        }
        if (!moved) {
          repairedCount++;
          continue;
        }
      }
    }

    laneLastStart[note.lane] = note.timeMs;
    laneLastEnd[note.lane] = note.timeMs + note.durationMs;
    laneLastWasHold[note.lane] = note.type === 'hold' && note.durationMs > 0;
    cleaned.push(note);
  }

  // Step 3: Check chord density (max simultaneous notes per difficulty & key count)
  const maxChordForKeys =
    difficulty === 'expert' && keyCount >= 6
      ? Math.min(keyCount, 5)
      : difficulty === 'hard' && keyCount === 4
        ? 3
        : Math.min(keyCount, bounds.maxChord);

  const byTime = new Map();
  for (const n of cleaned) {
    const bucket = Math.round(n.timeMs / 25) * 25;
    const arr = byTime.get(bucket) || [];
    arr.push(n);
    byTime.set(bucket, arr);
  }

  const finalNotes = [];
  let chordCount = 0;
  for (const group of byTime.values()) {
    if (group.length > maxChordForKeys) {
      warnings.push({
        code: 'EXCESSIVE_CHORD',
        severity: 'warning',
        message: `${group[0].timeMs}ms에 동시 입력 ${group.length}개 (권장 최대 ${maxChordForKeys}개)`,
        timeMs: group[0].timeMs,
      });
      if (repair) {
        const trimmed = group.slice(0, maxChordForKeys);
        repairedCount += group.length - trimmed.length;
        finalNotes.push(...trimmed);
        if (trimmed.length >= 2) chordCount++;
      } else {
        finalNotes.push(...group);
        if (group.length >= 2) chordCount++;
      }
    } else {
      finalNotes.push(...group);
      if (group.length >= 2) chordCount++;
    }
  }

  finalNotes.sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);

  // Step 4: Density & BPM alignment metrics
  const durationSec = Math.max(1, durationMs / 1000);
  const densityPerSec = finalNotes.length / durationSec;
  if (densityPerSec < bounds.min) {
    warnings.push({
      code: 'DENSITY_LOW',
      severity: 'warning',
      message: `난이도(${difficulty}) 대비 노트 밀도가 낮습니다 (${densityPerSec.toFixed(2)} 노트/초).`,
    });
  } else if (densityPerSec > bounds.max) {
    warnings.push({
      code: 'DENSITY_HIGH',
      severity: 'warning',
      message: `난이도(${difficulty}) 대비 노트 밀도가 높습니다 (${densityPerSec.toFixed(2)} 노트/초).`,
    });
  }

  // Peak density over 3s sliding window
  let peakDensityPerSec = 0;
  let left = 0;
  for (let right = 0; right < finalNotes.length; right++) {
    while (finalNotes[right].timeMs - finalNotes[left].timeMs > 3000) left++;
    peakDensityPerSec = Math.max(peakDensityPerSec, (right - left + 1) / 3);
  }

  // BPM alignment: 1/4 beat for easy/normal; also allow 1/6 (triplet 24th) & 1/8 (32nd) on hard/expert
  const quarterBeatMs = 60000 / bpm / 4;
  const allowFineSubdiv = difficulty === 'hard' || difficulty === 'expert';
  const sixthBeatMs = 60000 / bpm / 6;
  const eighthBeatMs = 60000 / bpm / 8;
  const gridDist = (t, step) => {
    const phase = ((t % step) + step) % step;
    return Math.min(phase, step - phase);
  };
  let aligned = 0;
  for (const n of finalNotes) {
    const isAligned =
      gridDist(n.timeMs, quarterBeatMs) <= 35 ||
      (allowFineSubdiv &&
        (gridDist(n.timeMs, sixthBeatMs) <= 24 || gridDist(n.timeMs, eighthBeatMs) <= 24));
    if (isAligned) aligned++;
  }
  const bpmAlignmentRatio = finalNotes.length > 0 ? aligned / finalNotes.length : 1;

  if (bpmAlignmentRatio < 0.5 && finalNotes.length > 10) {
    warnings.push({
      code: 'LOW_BPM_ALIGNMENT',
      severity: 'warning',
      message: `BPM(${bpm}) 격자와 일치하는 노트 비율이 낮습니다 (${Math.round(bpmAlignmentRatio * 100)}%).`,
    });
  }

  const holdCount = finalNotes.filter((n) => n.type === 'hold' && n.durationMs > 0).length;

  // Check full-song temporal coverage so truncated charts are flagged
  const lastNoteEndMs = finalNotes.reduce((m, n) => Math.max(m, n.timeMs + (n.durationMs || 0)), 0);
  if (durationMs >= 20000 && finalNotes.length > 0 && lastNoteEndMs < durationMs * 0.78) {
    warnings.push({
      code: 'INCOMPLETE_COVERAGE',
      severity: 'warning',
      message: `곡 후반부 채보가 누락되었습니다 (마지막 노트 ${Math.round(lastNoteEndMs / 1000)}초 / 전체 ${Math.round(durationSec)}초).`,
    });
  }

  // Quality score (0..100)
  let score = 100;
  score -= Math.min(45, errors.length * (repair ? 4 : 15));
  score -= Math.min(35, warnings.length * 4);
  if (durationMs >= 20000 && finalNotes.length > 0 && lastNoteEndMs < durationMs * 0.78) {
    score -= 22;
  }
  if (bpmAlignmentRatio < 0.7) score -= 10;
  if (finalNotes.length === 0) score = 0;
  score = Math.max(0, Math.min(100, Math.round(score)));

  return {
    notes: repair ? finalNotes : working,
    report: {
      valid: repair ? finalNotes.length > 0 : errors.length === 0 && finalNotes.length > 0,
      score,
      noteCount: finalNotes.length,
      holdCount,
      chordCount,
      densityPerSec: Math.round(densityPerSec * 100) / 100,
      peakDensityPerSec: Math.round(peakDensityPerSec * 100) / 100,
      bpmAlignmentRatio: Math.round(bpmAlignmentRatio * 1000) / 1000,
      errors,
      warnings,
      repairedCount,
    },
  };
}
