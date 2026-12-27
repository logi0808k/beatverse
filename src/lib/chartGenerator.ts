import type { AudioAnalysisSummary } from '../types/ai';
import type { ChartNote, DifficultyKey, KeyCount } from '../types/game';
import { validateAndRepairChart } from './chartValidator';
import { uid } from './utils';

/**
 * Generates an independent chart for the selected difficulty from real audio analysis features.
 * Each difficulty uses its OWN rhythmic language and lane choreography (NOT simply pruning a harder chart).
 */
export function generateChartFromAnalysis(
  analysis: AudioAnalysisSummary,
  keyCount: KeyCount,
  difficulty: DifficultyKey,
  seed = 1
): { notes: ChartNote[]; validation: ReturnType<typeof validateAndRepairChart>['report'] } {
  const bpm = analysis.estimatedBpm;
  const beatMs = 60000 / bpm;
  const rawNotes: ChartNote[] = [];

  // Deterministic PRNG for reproducible patterns
  let state = (seed * 2654435761 + difficulty.charCodeAt(0) * 97 + keyCount * 31) >>> 0;
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };

  const getSectionEnergy = (timeMs: number): { energy: number; name: string } => {
    const sec = analysis.sections.find((s) => timeMs >= s.startMs && timeMs < s.endMs);
    return sec ? { energy: sec.energy, name: sec.name } : { energy: 0.5, name: 'verse' };
  };

  const kickNear = (t: number, tol = 75) =>
    analysis.onsets.some((o) => o.band === 'kick' && Math.abs(o.timeMs - t) <= tol);
  const snareNear = (t: number, tol = 75) =>
    analysis.onsets.some((o) => o.band === 'snare' && Math.abs(o.timeMs - t) <= tol);

  let prevLane = Math.floor(keyCount / 2);
  let patternDir = 1;
  const lastEndByLane = new Array<number>(keyCount).fill(-9999);

  const pickFreeLane = (preferred: number, timeMs: number): number => {
    const norm = ((preferred % keyCount) + keyCount) % keyCount;
    if (timeMs >= lastEndByLane[norm] + 60) return norm;
    for (let offset = 1; offset < keyCount; offset++) {
      const alt = (norm + offset) % keyCount;
      if (timeMs >= lastEndByLane[alt] + 60) return alt;
    }
    return -1;
  };

  const placeNote = (timeMs: number, lane: number, durationMs = 0, accent = false) => {
    if (lane < 0 || lane >= keyCount) return;
    if (timeMs < analysis.musicStartMs || timeMs > analysis.durationMs - 300) return;
    if (timeMs < lastEndByLane[lane] + 60) return;
    const isHold = durationMs >= 160 && timeMs + durationMs < analysis.durationMs - 220;
    rawNotes.push({
      id: uid('dsp'),
      lane,
      timeMs: Math.round(timeMs),
      durationMs: isHold ? Math.round(durationMs) : 0,
      type: isHold ? 'hold' : 'tap',
      accent,
    });
    lastEndByLane[lane] = timeMs + (isHold ? durationMs : 0);
    prevLane = lane;
  };

  // Start beat grid aligned to analysis beats
  const startBeat = analysis.beatTimesMs[0] ?? Math.max(800, analysis.musicStartMs);
  const totalBeats = Math.floor((analysis.musicEndMs - startBeat) / beatMs);

  if (difficulty === 'easy') {
    // EASY (elevated to former NORMAL): full quarter-beat rhythm, selective 8th pickups, climax doubles
    for (let b = 0; b < totalBeats; b++) {
      const t = startBeat + b * beatMs;
      const { energy, name } = getSectionEnergy(t);
      const hasKick = kickNear(t);
      const hasSnare = snareNear(t);

      if (name === 'break') {
        if (b % 2 === 0) {
          const lane = pickFreeLane((prevLane + 1) % keyCount, t);
          placeNote(t, lane, beatMs * 1.2, b % 4 === 0);
        }
        continue;
      }

      const step = rand() < 0.25 ? 2 : 1;
      let lane = prevLane + patternDir * step;
      if (lane < 0 || lane >= keyCount) {
        patternDir *= -1;
        lane = prevLane + patternDir;
      }
      lane = pickFreeLane(lane, t);
      placeNote(t, lane, b % 8 === 0 && energy < 0.72 ? beatMs * 1.3 : 0, hasKick || b % 4 === 0);

      if (name === 'climax' && (hasSnare || b % 4 === 2) && rand() < 0.48) {
        const opp = pickFreeLane(keyCount - 1 - lane, t);
        if (opp !== lane) placeNote(t, opp, 0, true);
      }

      if ((name === 'climax' || name === 'build' || energy > 0.6) && b % 2 === 1 && rand() < 0.55) {
        const halfT = t + beatMs * 0.5;
        const nextLane = pickFreeLane(prevLane + patternDir, halfT);
        placeNote(halfT, nextLane, 0, false);
      }
    }
  } else if (difficulty === 'normal') {
    // NORMAL (elevated to former HARD): active stair runs, syncopated 8th notes, frequent 2-chords, climax 16th bursts
    for (let b = 0; b < totalBeats; b++) {
      const t = startBeat + b * beatMs;
      const { energy, name } = getSectionEnergy(t);
      const hasSnare = snareNear(t);

      if (name === 'break') {
        const lane = pickFreeLane(b % keyCount, t);
        placeNote(t, lane, b % 2 === 0 ? beatMs * 0.75 : 0, b % 4 === 0);
        if (b % 4 === 2) {
          placeNote(t + beatMs * 0.5, pickFreeLane(keyCount - 1 - lane, t + beatMs * 0.5), 0, false);
        }
        continue;
      }

      const stairPos = b % (keyCount * 2 - 2);
      const stairLane = stairPos < keyCount ? stairPos : keyCount * 2 - 2 - stairPos;
      const mainLane = pickFreeLane(rand() < 0.65 ? stairLane : prevLane + patternDir, t);
      const holdDur = name === 'intro' || (b % 8 === 0 && energy < 0.75) ? beatMs * 0.75 : 0;
      placeNote(t, mainLane, holdDur, b % 4 === 0 || hasSnare);

      if ((name === 'climax' && b % 2 === 0) || (hasSnare && rand() < 0.58)) {
        const mirror = pickFreeLane(keyCount - 1 - mainLane, t);
        if (mirror !== mainLane) placeNote(t, mirror, 0, true);
      }

      const halfT = t + beatMs * 0.5;
      if (energy > 0.42 || name === 'climax' || name === 'build') {
        const halfLane = pickFreeLane((mainLane + 1 + (b % 2)) % keyCount, halfT);
        placeNote(halfT, halfLane, 0, false);
      }

      if (name === 'climax' && b % 4 === 3 && rand() < 0.65) {
        const q1 = t + beatMs * 0.25;
        const q3 = t + beatMs * 0.75;
        placeNote(q1, pickFreeLane((mainLane + 1) % keyCount, q1), 0, false);
        placeNote(q3, pickFreeLane((mainLane + 2) % keyCount, q3), 0, false);
      }
    }
  } else if (difficulty === 'hard') {
    // HARD (elevated to former EXPERT): dense streams, alternating trills, 2-3 note chords, rapid transitions
    for (let b = 0; b < totalBeats; b++) {
      const t = startBeat + b * beatMs;
      const { energy, name } = getSectionEnergy(t);
      const isClimax = name === 'climax';

      if (name === 'break') {
        const l1 = pickFreeLane((b * 2) % keyCount, t);
        const l2 = pickFreeLane((b * 2 + 1) % keyCount, t + beatMs * 0.5);
        placeNote(t, l1, b % 4 === 0 ? beatMs * 0.5 : 0, b % 4 === 0);
        placeNote(t + beatMs * 0.5, l2, 0, false);
        continue;
      }

      const subdiv = isClimax || energy > 0.7 ? 4 : 2;
      const startL = Math.floor(rand() * keyCount);
      for (let s = 0; s < subdiv; s++) {
        const st = t + (beatMs * s) / subdiv;
        const seqLane =
          s % 2 === 0
            ? (startL + s) % keyCount
            : (keyCount - 1 - ((startL + s) % keyCount));
        const lane = pickFreeLane(seqLane, st);
        const accent = s === 0 && (b % 2 === 0 || isClimax);
        placeNote(st, lane, 0, accent);

        if (s === 0 && (b % 2 === 0 || isClimax)) {
          const opp = pickFreeLane(keyCount - 1 - lane, st);
          if (opp !== lane) placeNote(st, opp, 0, true);
          if (isClimax && b % 4 === 0 && keyCount >= 6) {
            const mid = pickFreeLane(Math.floor(keyCount / 2), st);
            if (mid !== lane && mid !== opp) placeNote(st, mid, 0, true);
          }
        }
      }
    }
  } else {
    // EXPERT (Master Overdrive): relentless 16th streams, complex mirror trills, heavy 2-4 chords even outside climax
    for (let b = 0; b < totalBeats; b++) {
      const t = startBeat + b * beatMs;
      const { energy, name } = getSectionEnergy(t);
      const isClimax = name === 'climax';
      const isBreak = name === 'break';

      if (isBreak) {
        // High-intensity 8th/16th arpeggio during breaks
        for (let s = 0; s < 2; s++) {
          const st = t + beatMs * s * 0.5;
          const lane = pickFreeLane((b * 2 + s) % keyCount, st);
          placeNote(st, lane, 0, s === 0);
          if (s === 0 && b % 2 === 0) {
            const opp = pickFreeLane(keyCount - 1 - lane, st);
            if (opp !== lane) placeNote(st, opp, 0, true);
          }
        }
        continue;
      }

      const subdiv = isClimax || energy > 0.52 || b % 2 === 0 ? 4 : 2;
      const startL = (b + Math.floor(rand() * keyCount)) % keyCount;
      for (let s = 0; s < subdiv; s++) {
        const st = t + (beatMs * s) / subdiv;
        const seqLane =
          b % 2 === 0
            ? (startL + s) % keyCount
            : keyCount - 1 - ((startL + s) % keyCount);
        const lane = pickFreeLane(seqLane, st);
        placeNote(st, lane, 0, s === 0);

        if (s === 0) {
          const opp = pickFreeLane(keyCount - 1 - lane, st);
          if (opp !== lane) placeNote(st, opp, 0, true);
          if (isClimax && b % 2 === 0) {
            const third = pickFreeLane((lane + 1) % keyCount, st);
            if (third !== lane && third !== opp) placeNote(st, third, 0, true);
          }
          if (isClimax && b % 4 === 0 && keyCount >= 6) {
            const fourth = pickFreeLane((opp + 1) % keyCount, st);
            if (fourth !== lane && fourth !== opp) placeNote(st, fourth, 0, true);
          }
        } else if (s === 2 && (isClimax || energy > 0.72)) {
          const pair = pickFreeLane((lane + 2) % keyCount, st);
          if (pair !== lane) placeNote(st, pair, 0, true);
        }
      }
    }
  }

  const { notes, report } = validateAndRepairChart(
    rawNotes,
    { keyCount, durationMs: analysis.durationMs, bpm, difficulty },
    true
  );

  return { notes, validation: report };
}
