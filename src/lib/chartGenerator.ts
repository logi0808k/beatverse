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

  const minLaneGap = difficulty === 'expert' ? 40 : difficulty === 'hard' ? 54 : 60;
  const pickFreeLane = (preferred: number, timeMs: number, avoid = -1): number => {
    const norm = ((preferred % keyCount) + keyCount) % keyCount;
    if (norm !== avoid && timeMs >= lastEndByLane[norm] + minLaneGap) return norm;
    for (let offset = 1; offset < keyCount; offset++) {
      const alt = (norm + offset) % keyCount;
      if (alt !== avoid && timeMs >= lastEndByLane[alt] + minLaneGap) return alt;
    }
    return -1;
  };

  const placeNote = (timeMs: number, lane: number, durationMs = 0, accent = false) => {
    if (lane < 0 || lane >= keyCount) return;
    if (timeMs < analysis.musicStartMs || timeMs > analysis.durationMs - 300) return;
    if (timeMs < lastEndByLane[lane] + minLaneGap) return;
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

  const chordPairs: [number, number][] = [];
  for (let a = 0; a < keyCount; a++) {
    for (let b = a + 1; b < keyCount; b++) chordPairs.push([a, b]);
  }
  let lastPairKey = '';
  let lastBarArch = -1;
  let barArch = 0;
  const pickChordPair = (seedIdx: number): [number, number] => {
    for (let k = 0; k < chordPairs.length; k++) {
      const pair = chordPairs[(seedIdx + k) % chordPairs.length];
      const pk = `${pair[0]},${pair[1]}`;
      if (pk !== lastPairKey) {
        lastPairKey = pk;
        return pair;
      }
    }
    return chordPairs[0] ?? [0, keyCount - 1];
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
    // HARD (upgraded): tightly packed 16th jumpstreams, varied bar archetypes, split holds, 2-3 chords & 24th fills
    for (let b = 0; b < totalBeats; b++) {
      const t = startBeat + b * beatMs;
      const { energy, name } = getSectionEnergy(t);
      const isClimax = name === 'climax' || energy >= 0.72;
      const isBreak = name === 'break';
      const barPos = b % 4;

      if (barPos === 0) {
        let nextArch = Math.floor(rand() * 6);
        if (nextArch === lastBarArch) nextArch = (nextArch + 1 + Math.floor(rand() * 4)) % 6;
        barArch = nextArch;
        lastBarArch = nextArch;
      }

      if (barArch === 4 && barPos === 0 && !isClimax) {
        const holdL = pickFreeLane(b % 8 === 0 ? 0 : keyCount - 1, t);
        placeNote(t, holdL, beatMs * 0.9, true);
        for (let s = 0; s < 4; s++) {
          const st = t + (beatMs * s) / 4;
          placeNote(st, pickFreeLane((holdL + 1 + s + (s % 2)) % keyCount, st, holdL), 0, s === 0);
        }
        continue;
      }

      const subdiv = isBreak ? 2 : isClimax || energy > 0.42 || barPos >= 1 ? 4 : 2;
      const anchor = (b + barArch + Math.floor(rand() * keyCount)) % keyCount;
      for (let s = 0; s < subdiv; s++) {
        const st = t + (beatMs * s) / subdiv;
        let pref = (anchor + s) % keyCount;
        if (barArch === 1) pref = keyCount - 1 - ((anchor + s) % keyCount);
        else if (barArch === 2) pref = s % 2 === 0 ? anchor : (anchor + 2 + (barPos % 2)) % keyCount;
        else if (barArch === 3) pref = [0, keyCount - 1, 1, Math.max(0, keyCount - 2)][s % 4];
        else if (barArch === 5) pref = (prevLane + (s % 2 === 0 ? 1 : 2)) % keyCount;

        const lane = pickFreeLane(pref, st);
        placeNote(st, lane, 0, s === 0 && (barPos % 2 === 0 || isClimax));

        if (s === 0 && (barPos % 2 === 0 || isClimax || snareNear(st))) {
          const [pA, pB] = pickChordPair(b * 3 + barArch + s);
          const pair = pickFreeLane(pA === lane ? pB : pA, st, lane);
          if (pair >= 0) placeNote(st, pair, 0, true);
          if (isClimax && barPos === 0 && keyCount >= 4) {
            const third = pickFreeLane((lane + pair + 1) % keyCount, st, lane);
            if (third >= 0 && third !== pair) placeNote(st, third, 0, true);
          }
        } else if (s === 2 && isClimax && barPos % 2 === 1) {
          const offPair = pickFreeLane((lane + 2) % keyCount, st, lane);
          if (offPair >= 0) placeNote(st, offPair, 0, true);
        }
      }

      if (isClimax && barPos === 3 && beatMs / 6 >= 56) {
        for (let k = 1; k <= 2; k++) {
          const ft = t + beatMs * 0.5 + (beatMs / 6) * k;
          placeNote(ft, pickFreeLane(prevLane + k, ft), 0, false);
        }
      }
    }
  } else {
    // EXPERT (Master Overdrive): relentless close-packed 16th jump/handstreams, chordjacks, split holds & 24th/32nd rolls
    for (let b = 0; b < totalBeats; b++) {
      const t = startBeat + b * beatMs;
      const { energy, name } = getSectionEnergy(t);
      const isClimax = name === 'climax' || energy >= 0.72;
      const isBreak = name === 'break';
      const barPos = b % 4;

      if (barPos === 0) {
        let nextArch = Math.floor(rand() * 6);
        if (nextArch === lastBarArch) nextArch = (nextArch + 1 + Math.floor(rand() * 4)) % 6;
        barArch = nextArch;
        lastBarArch = nextArch;
      }

      if (barArch === 4 && barPos === 0 && !isBreak) {
        const holdL = pickFreeLane((b + barArch) % keyCount, t);
        placeNote(t, holdL, beatMs * 0.85, true);
        for (let s = 0; s < 4; s++) {
          const st = t + (beatMs * s) / 4;
          const l1 = pickFreeLane((holdL + 1 + s) % keyCount, st, holdL);
          placeNote(st, l1, 0, s === 0);
          if (s === 0 || (isClimax && s === 2)) {
            const l2 = pickFreeLane((l1 + 2) % keyCount, st, holdL);
            if (l2 >= 0 && l2 !== l1) placeNote(st, l2, 0, true);
          }
        }
        continue;
      }

      const subdiv = isBreak && energy < 0.36 ? 3 : 4;
      const anchor = (b * 3 + barArch + Math.floor(rand() * keyCount)) % keyCount;
      for (let s = 0; s < subdiv; s++) {
        const st = t + (beatMs * s) / subdiv;
        let pref = (anchor + s) % keyCount;
        if (barArch === 1) pref = keyCount - 1 - ((anchor + s) % keyCount);
        else if (barArch === 2) {
          pref = s % 2 === 0 ? anchor : (anchor + 1 + ((b + s) % Math.max(1, keyCount - 1))) % keyCount;
        } else if (barArch === 3) {
          pref = [0, keyCount - 1, 1, Math.max(0, keyCount - 2)][s % 4];
        } else if (barArch === 5) {
          pref = (prevLane + (s % 2 === 0 ? 1 : 2)) % keyCount;
        }
        const lane = pickFreeLane(pref, st);
        placeNote(st, lane, 0, s === 0 || s === 2);

        const wantsChord =
          s === 0 ||
          (s === 2 && (isClimax || barArch === 5 || !isBreak)) ||
          (isClimax && barArch === 5 && s === 1 && beatMs / 4 >= 88);

        if (wantsChord) {
          const [pA, pB] = pickChordPair(b * 5 + s * 2 + barArch);
          const second = pickFreeLane(pA === lane ? pB : pA, st, lane);
          if (second >= 0) placeNote(st, second, 0, true);
          if (s === 0 && (isClimax || barPos % 2 === 0)) {
            const third = pickFreeLane((lane + Math.max(0, second) + 1) % keyCount, st, lane);
            if (third >= 0 && third !== second) placeNote(st, third, 0, true);
          }
          if (s === 0 && isClimax && barPos === 0 && keyCount >= 6) {
            const fourth = pickFreeLane((Math.max(0, second) + 1) % keyCount, st, lane);
            if (fourth >= 0 && fourth !== second) placeNote(st, fourth, 0, true);
          }
        }
      }

      if (barPos === 3 && (isClimax || energy > 0.56)) {
        const fineStep = Math.max(44, beatMs / (isClimax && beatMs / 8 >= 44 ? 8 : 6));
        const count = Math.min(3, Math.floor(beatMs / fineStep) - 2);
        for (let k = 1; k <= count; k++) {
          const ft = t + beatMs * 0.5 + fineStep * k;
          if (ft < t + beatMs - 38) {
            placeNote(ft, pickFreeLane((prevLane + (k % 2 === 0 ? 2 : 1)) % keyCount, ft), 0, false);
          }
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
