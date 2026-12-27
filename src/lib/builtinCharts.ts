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
    const minGap = difficulty === 'expert' ? 54 : difficulty === 'hard' ? 68 : 75;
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

  for (let b = 0; b < totalBeats; b++) {
    const t = startMs + b * beatMs;
    const energy = energyAt(t);
    const barPos = b % 4;

    if (difficulty === 'easy') {
      // EASY (elevated to former NORMAL): full quarter-beat flow, alternating climbs, climax doubles & 8th pickups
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
      // NORMAL (elevated to former HARD): active stairs, syncopated 8ths, frequent 2-chords, climax 16th bursts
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
      // HARD (elevated to former EXPERT): fast 8th/16th streams, alternating trills, frequent 2-3 chords
      const steps = energy > 0.72 ? 4 : 2;
      const baseL = Math.floor(rand() * keyCount);
      for (let s = 0; s < steps; s++) {
        const st = t + (beatMs * s) / steps;
        const lane = s % 2 === 0 ? (baseL + s) % keyCount : keyCount - 1 - ((baseL + s) % keyCount);
        add(st, lane, 0, s === 0 && barPos % 2 === 0);
        if (s === 0 && barPos % 2 === 0 && energy > 0.6) {
          add(st, keyCount - 1 - lane, 0, true);
        }
        if (s === 2 && energy > 0.85 && barPos === 2) {
          add(st, (lane + 2) % keyCount, 0, true);
        }
      }
    } else {
      // EXPERT (Master Overdrive): relentless 16th streams, mirror trills, jack-chords, 2-4 simultaneous hits
      const steps = energy > 0.48 ? 4 : 2;
      const baseL = (b + Math.floor(rand() * keyCount)) % keyCount;
      for (let s = 0; s < steps; s++) {
        const st = t + (beatMs * s) / steps;
        const wave = b % 2 === 0 ? (baseL + s) % keyCount : keyCount - 1 - ((baseL + s) % keyCount);
        add(st, wave, 0, s === 0);

        // Downbeat & offbeat heavy chord hits
        if (s === 0 && energy > 0.45) {
          const opp = keyCount - 1 - wave;
          add(st, opp, 0, true);
          if (energy > 0.82 && barPos % 2 === 0) {
            add(st, (wave + 1) % keyCount, 0, true);
          }
          if (energy > 0.92 && barPos === 0 && keyCount >= 6) {
            add(st, (opp + 1) % keyCount, 0, true);
          }
        } else if (s === 2 && energy > 0.72) {
          add(st, (wave + 2) % keyCount, 0, barPos === 2);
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
    ratings: { easy: 6, normal: 10, hard: 14, expert: 18 },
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
    ratings: { easy: 7, normal: 11, hard: 15, expert: 19 },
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
    ratings: { easy: 8, normal: 12, hard: 16, expert: 20 },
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
    ratings: { easy: 9, normal: 13, hard: 17, expert: 20 },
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
