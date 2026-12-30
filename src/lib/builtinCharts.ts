import type { Chart, ChartNote, DifficultyKey, KeyCount, Song, SynthPatternSpec } from '../types/game';
import { validateAndRepairChart } from './chartValidator';
import { generateCoverDataUrl } from './utils';

const NOW = new Date('2026-12-20T09:00:00Z').toISOString();

function buildDeterministicNotes(
  spec: SynthPatternSpec,
  keyCount: KeyCount,
  difficulty: DifficultyKey,
  seed: number
): ChartNote[] {
  const beatMs = 60000 / spec.bpm;
  const startMs = beatMs * 4; // 4-beat lead-in for smooth readiness
  const endMs = spec.durationSec * 1000 - 1200;
  const totalBeats = Math.floor((endMs - startMs) / beatMs);

  let state = seed >>> 0;
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };

  const notes: ChartNote[] = [];
  const laneEnd = new Array<number>(keyCount).fill(-9999);
  let lastLane = Math.floor(keyCount / 2);

  const energyAt = (t: number) => {
    const idx = Math.min(
      spec.energyCurve.length - 1,
      Math.max(0, Math.floor((t / (spec.durationSec * 1000)) * spec.energyCurve.length))
    );
    return spec.energyCurve[idx] ?? 0.6;
  };

  const add = (timeMs: number, lane: number, dur = 0, accent = false) => {
    const l = ((lane % keyCount) + keyCount) % keyCount;
    if (timeMs < startMs || timeMs > endMs) return;
    const minGap = difficulty === 'expert' ? 38 : difficulty === 'hard' ? 52 : 75;
    if (timeMs < laneEnd[l] + minGap) return;
    const isHold = dur >= 180 && timeMs + dur < endMs;
    notes.push({
      id: `bi_${spec.id}_${difficulty}_${keyCount}_${Math.round(timeMs)}_${l}`,
      lane: l,
      timeMs: Math.round(timeMs),
      durationMs: isHold ? Math.round(dur) : 0,
      type: isHold ? 'hold' : 'tap',
      accent,
    });
    laneEnd[l] = timeMs + (isHold ? dur : 0);
    lastLane = l;
  };

  const chordPairs: [number, number][] = [];
  for (let a = 0; a < keyCount; a++) {
    for (let b = a + 1; b < keyCount; b++) chordPairs.push([a, b]);
  }
  let lastPairKey = '';
  let lastArch = -1;
  let barArch = 0;
  const pickChordPair = (idx: number): [number, number] => {
    for (let k = 0; k < chordPairs.length; k++) {
      const p = chordPairs[(idx + k) % chordPairs.length];
      const pk = `${p[0]},${p[1]}`;
      if (pk !== lastPairKey) {
        lastPairKey = pk;
        return p;
      }
    }
    return chordPairs[0] ?? [0, keyCount - 1];
  };

  for (let b = 0; b < totalBeats; b++) {
    const t = startMs + b * beatMs;
    const energy = energyAt(t);
    const barPos = b % 4;

    if (barPos === 0) {
      let nextArch = Math.floor(rand() * 6);
      if (nextArch === lastArch) nextArch = (nextArch + 1 + Math.floor(rand() * 4)) % 6;
      barArch = nextArch;
      lastArch = nextArch;
    }

    if (difficulty === 'easy') {
      // EASY (unchanged): full quarter-beat flow, alternating climbs, climax doubles & 8th pickups
      const dir = b % 8 < 4 ? 1 : -1;
      const lane = (lastLane + dir + keyCount) % keyCount;
      add(t, lane, barPos === 0 && energy < 0.55 ? beatMs * 1.2 : 0, barPos === 0 || barPos === 2);
      if (energy > 0.72 && barPos === 2) {
        add(t, keyCount - 1 - lane, 0, true);
      }
      if (energy > 0.65 && barPos % 2 === 1 && rand() < 0.55) {
        add(t + beatMs * 0.5, (lane + 1) % keyCount, 0, false);
      }
    } else if (difficulty === 'normal') {
      // NORMAL (unchanged): active stairs, syncopated 8ths, frequent 2-chords, climax 16th bursts
      const stair = b % (keyCount * 2 - 2);
      const l = stair < keyCount ? stair : keyCount * 2 - 2 - stair;
      add(t, l, barPos === 0 && energy < 0.58 ? beatMs : 0, barPos === 0);
      if ((barPos === 2 || barPos === 0) && energy > 0.62) {
        add(t, keyCount - 1 - l, 0, true);
      }
      if (energy > 0.38) {
        add(t + beatMs * 0.5, (l + 1 + (b % 2)) % keyCount, 0, false);
      }
      if (energy > 0.8 && barPos === 3) {
        add(t + beatMs * 0.25, (l + 2) % keyCount, 0, false);
        add(t + beatMs * 0.75, (l + 3) % keyCount, 0, false);
      }
    } else if (difficulty === 'hard') {
      // HARD (upgraded): tightly packed 16th jumpstreams, varied bar archetypes, split holds, 2-3 chords & 24th fills
      const anchor = (b + barArch + Math.floor(rand() * keyCount)) % keyCount;

      if (barArch === 4 && barPos === 0 && energy < 0.88) {
        const holdL = b % 8 === 0 ? 0 : keyCount - 1;
        add(t, holdL, beatMs * 0.9, true);
        for (let s = 0; s < 4; s++) {
          const st = t + (beatMs * s) / 4;
          const free = (holdL + 1 + s + (s % 2)) % keyCount;
          if (free !== holdL) add(st, free, 0, s === 0);
        }
        continue;
      }

      const steps = energy > 0.42 || barPos >= 1 ? 4 : 2;
      for (let s = 0; s < steps; s++) {
        const st = t + (beatMs * s) / steps;
        let lane = (anchor + s) % keyCount;
        if (barArch === 1) lane = keyCount - 1 - ((anchor + s) % keyCount);
        else if (barArch === 2) lane = s % 2 === 0 ? anchor : (anchor + 2 + (barPos % 2)) % keyCount;
        else if (barArch === 3) lane = [0, keyCount - 1, 1, Math.max(0, keyCount - 2)][s % 4];
        else if (barArch === 5) lane = (lastLane + (s % 2 === 0 ? 1 : 2)) % keyCount;
        add(st, lane, 0, s === 0 && barPos % 2 === 0);

        if (s === 0 && (barPos % 2 === 0 || energy > 0.62)) {
          const [pA, pB] = pickChordPair(b * 3 + barArch + s);
          const second = pA === lane ? pB : pA;
          add(st, second, 0, true);
          if (energy > 0.8 && barPos === 0 && keyCount >= 4) {
            add(st, (lane + second + 1) % keyCount, 0, true);
          }
        } else if (s === 2 && energy > 0.72 && barPos % 2 === 1) {
          add(st, (lane + 2) % keyCount, 0, true);
        }
      }

      // Close-packed 24th fill burst on bar endings during high energy
      if (barPos === 3 && energy > 0.74 && beatMs / 6 >= 56) {
        for (let k = 1; k <= 2; k++) {
          add(t + beatMs * 0.5 + (beatMs / 6) * k, (lastLane + k) % keyCount, 0, false);
        }
      }
    } else {
      // EXPERT (Master Overdrive): relentless close-packed 16th jump/handstreams, chordjacks, split holds & 24th/32nd rolls
      const anchor = (b * 3 + barArch + Math.floor(rand() * keyCount)) % keyCount;

      if (barArch === 4 && barPos === 0 && energy < 0.94) {
        const holdL = (b + barArch) % keyCount;
        add(t, holdL, beatMs * 0.85, true);
        for (let s = 0; s < 4; s++) {
          const st = t + (beatMs * s) / 4;
          const l1 = (holdL + 1 + s) % keyCount;
          if (l1 !== holdL) add(st, l1, 0, s === 0);
          if ((s === 0 || (energy > 0.7 && s === 2)) && l1 !== holdL) {
            const l2 = (l1 + 2) % keyCount;
            if (l2 !== holdL && l2 !== l1) add(st, l2, 0, true);
          }
        }
        continue;
      }

      const steps = energy < 0.36 && barPos === 0 ? 3 : 4;
      for (let s = 0; s < steps; s++) {
        const st = t + (beatMs * s) / steps;
        let lane = (anchor + s) % keyCount;
        if (barArch === 1) lane = keyCount - 1 - ((anchor + s) % keyCount);
        else if (barArch === 2) {
          lane = s % 2 === 0 ? anchor : (anchor + 1 + ((b + s) % Math.max(1, keyCount - 1))) % keyCount;
        } else if (barArch === 3) {
          lane = [0, keyCount - 1, 1, Math.max(0, keyCount - 2)][s % 4];
        } else if (barArch === 5) {
          lane = (lastLane + (s % 2 === 0 ? 1 : 2)) % keyCount;
        }
        add(st, lane, 0, s === 0 || s === 2);

        const wantsChord =
          s === 0 ||
          (s === 2 && (energy > 0.45 || barArch === 5)) ||
          (barArch === 5 && energy > 0.78 && s === 1 && beatMs / 4 >= 88);

        if (wantsChord) {
          const [pA, pB] = pickChordPair(b * 5 + s * 2 + barArch);
          const second = pA === lane ? pB : pA;
          add(st, second, 0, true);
          if (s === 0 && (energy > 0.65 || barPos % 2 === 0)) {
            const third = (lane + second + 1) % keyCount;
            if (third !== lane && third !== second) add(st, third, 0, true);
          }
          if (s === 0 && energy > 0.88 && barPos === 0 && keyCount >= 6) {
            const fourth = (second + 1) % keyCount;
            if (fourth !== lane && fourth !== second) add(st, fourth, 0, true);
          }
        }
      }

      // Close-packed 24th/32nd burst roll on intense bar transitions
      if (barPos === 3 && energy > 0.56) {
        const fineStep = Math.max(44, beatMs / (energy > 0.86 && beatMs / 8 >= 44 ? 8 : 6));
        const count = Math.min(3, Math.floor(beatMs / fineStep) - 2);
        for (let k = 1; k <= count; k++) {
          const ft = t + beatMs * 0.5 + fineStep * k;
          if (ft < t + beatMs - 38) {
            add(ft, (lastLane + (k % 2 === 0 ? 2 : 1)) % keyCount, 0, false);
          }
        }
      }
    }
  }

  return validateAndRepairChart(
    notes,
    { keyCount, durationMs: spec.durationSec * 1000, bpm: spec.bpm, difficulty },
    true
  ).notes;
}

const SPECS: {
  song: Song;
  spec: SynthPatternSpec;
  ratings: Record<DifficultyKey, number>;
  seed: number;
  featured?: boolean;
  description: string;
}[] = [
  {
    featured: true,
    seed: 101,
    description: 'BEATVERSE 오리지널 신스웨이브 대표곡. 시원한 아르페지오와 안정적인 4비트 킥으로 입문자부터 고수까지 즐길 수 있습니다.',
    ratings: { easy: 6, normal: 10, hard: 15, expert: 19 },
    spec: {
      id: 'neon-horizon',
      bpm: 128,
      durationSec: 68,
      rootMidi: 57, // A3 minor
      scale: 'minor',
      style: 'synthwave',
      energyCurve: [0.35, 0.52, 0.7, 0.92, 0.95, 0.45, 0.78, 1.0, 0.94, 0.42],
    },
    song: {
      id: 'song_neon_horizon',
      title: 'Neon Horizon',
      artist: 'BEATVERSE Sound Lab',
      coverUrl: generateCoverDataUrl('Neon Horizon', '#9B6CFF', '#00D9FF'),
      durationSec: 68,
      bpm: 128,
      tags: ['synthwave', 'original', 'electronic', 'beginner-friendly'],
      isBuiltin: true,
      createdAt: NOW,
    },
  },
  {
    seed: 202,
    description: '감성적인 코드 패드와 경쾌한 하이햇 바운스가 어우러진 퓨처 베이스 트랙입니다.',
    ratings: { easy: 7, normal: 11, hard: 16, expert: 20 },
    spec: {
      id: 'aurora-pulse',
      bpm: 140,
      durationSec: 64,
      rootMidi: 60, // C4 major
      scale: 'major',
      style: 'futurebass',
      energyCurve: [0.38, 0.62, 0.85, 0.96, 0.4, 0.72, 1.0, 0.95, 0.5, 0.3],
    },
    song: {
      id: 'song_aurora_pulse',
      title: 'Aurora Pulse',
      artist: 'Lumina & Synth',
      coverUrl: generateCoverDataUrl('Aurora Pulse', '#00D9FF', '#2DE0A0'),
      durationSec: 64,
      bpm: 140,
      tags: ['futurebass', 'melodic', 'original'],
      isBuiltin: true,
      createdAt: '2026-12-21T09:00:00Z',
    },
  },
  {
    seed: 303,
    description: '강렬한 사이버펑크 베이스와 프리기안 스케일의 어두운 긴장감을 담은 챌린지 트랙입니다.',
    ratings: { easy: 8, normal: 12, hard: 17, expert: 20 },
    spec: {
      id: 'cyber-drift',
      bpm: 150,
      durationSec: 62,
      rootMidi: 55, // G3 phrygian
      scale: 'phrygian',
      style: 'cyberpunk',
      energyCurve: [0.45, 0.75, 0.95, 1.0, 0.5, 0.85, 1.0, 1.0, 0.6, 0.35],
    },
    song: {
      id: 'song_cyber_drift',
      title: 'Cyber Drift',
      artist: 'KAIRO // 09',
      coverUrl: generateCoverDataUrl('Cyber Drift', '#FF4F7D', '#9B6CFF'),
      durationSec: 62,
      bpm: 150,
      tags: ['cyberpunk', 'high-bpm', 'hard', 'original'],
      isBuiltin: true,
      createdAt: '2026-12-22T09:00:00Z',
    },
  },
  {
    seed: 404,
    description: '빠른 브레이크비트와 역동적인 리듬 전환이 매력적인 드럼 앤 베이스 트랙입니다.',
    ratings: { easy: 9, normal: 13, hard: 18, expert: 20 },
    spec: {
      id: 'quantum-rush',
      bpm: 172,
      durationSec: 60,
      rootMidi: 62, // D4 dorian
      scale: 'dorian',
      style: 'dnb',
      energyCurve: [0.4, 0.78, 0.96, 1.0, 0.55, 0.88, 1.0, 0.98, 0.48, 0.32],
    },
    song: {
      id: 'song_quantum_rush',
      title: 'Quantum Rush',
      artist: 'Vortex Engine',
      coverUrl: generateCoverDataUrl('Quantum Rush', '#FFBE3B', '#FF4F7D'),
      durationSec: 60,
      bpm: 172,
      tags: ['dnb', 'expert', 'speed', 'original'],
      isBuiltin: true,
      createdAt: '2026-12-23T09:00:00Z',
    },
  },
];

export const BUILTIN_SONGS: Song[] = SPECS.map((entry) => ({
  ...entry.song,
  synthSpec: entry.spec,
}));

export const BUILTIN_CHARTS: Chart[] = (() => {
  const result: Chart[] = [];
  const diffs: DifficultyKey[] = ['easy', 'normal', 'hard', 'expert'];
  const extraKeys: KeyCount[] = [6, 7, 8];

  for (const entry of SPECS) {
    // Full 4K set for all 4 difficulties
    for (const d of diffs) {
      const notes = buildDeterministicNotes(entry.spec, 4, d, entry.seed + d.length * 13);
      result.push({
        id: `chart_${entry.spec.id}_4k_${d}`,
        songId: entry.song.id,
        song: { ...entry.song, synthSpec: entry.spec },
        creatorId: 'beatverse-official',
        creatorName: 'BEATVERSE Official',
        title: `${entry.song.title}`,
        description: entry.description,
        difficulty: d,
        levelRating: entry.ratings[d],
        keyCount: 4,
        bpm: entry.spec.bpm,
        startTimeSec: 0,
        endTimeSec: entry.spec.durationSec,
        source: 'builtin',
        visibility: 'public',
        version: 1,
        thumbnailUrl: entry.song.coverUrl,
        tags: entry.song.tags,
        notes,
        noteCount: notes.length,
        playCount: 0,
        likeCount: 0,
        favoriteCount: 0,
        commentCount: 0,
        featured: Boolean(entry.featured && d === 'normal'),
        isBuiltin: true,
        createdAt: entry.song.createdAt,
        updatedAt: entry.song.createdAt,
      });
    }

    // Also provide 6K/7K/8K playable normal & hard charts for every built-in song!
    for (const k of extraKeys) {
      const d: DifficultyKey = k === 8 ? 'hard' : 'normal';
      const notes = buildDeterministicNotes(entry.spec, k, d, entry.seed + k * 57);
      result.push({
        id: `chart_${entry.spec.id}_${k}k_${d}`,
        songId: entry.song.id,
        song: { ...entry.song, synthSpec: entry.spec },
        creatorId: 'beatverse-official',
        creatorName: 'BEATVERSE Official',
        title: `${entry.song.title} (${k}K)`,
        description: `${k}키 확장 채보 — ${entry.description}`,
        difficulty: d,
        levelRating: entry.ratings[d] + (k >= 7 ? 2 : 1),
        keyCount: k,
        bpm: entry.spec.bpm,
        startTimeSec: 0,
        endTimeSec: entry.spec.durationSec,
        source: 'builtin',
        visibility: 'public',
        version: 1,
        thumbnailUrl: entry.song.coverUrl,
        tags: [...entry.song.tags, `${k}k`],
        notes,
        noteCount: notes.length,
        playCount: 0,
        likeCount: 0,
        favoriteCount: 0,
        commentCount: 0,
        isBuiltin: true,
        createdAt: entry.song.createdAt,
        updatedAt: entry.song.createdAt,
      });
    }
  }
  return result;
})();

export function getRequiredEasyBuiltinChartIds(): string[] {
  return BUILTIN_CHARTS.filter((c) => c.isBuiltin && c.keyCount === 4 && c.difficulty === 'easy').map(
    (c) => c.id
  );
}
