import type { Chart, ChartNote, DifficultyKey, KeyCount } from '../types/game';
import { generateCoverDataUrl, uid } from './utils';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isLinkedNewDifficultyDraft(chart: Pick<Chart, 'id' | 'songId'>): boolean {
  return !UUID_RE.test(chart.id) && UUID_RE.test(chart.songId);
}

/**
 * Splits saved local drafts into drafts attached to an existing published song group
 * (`draft.songId === group.songId`) vs standalone drafts.
 */
export function partitionDraftsForStudioGroups(
  groups: StudioSongGroup[],
  drafts: Chart[]
): {
  draftsBySongId: Record<string, Chart[]>;
  standaloneDrafts: Chart[];
} {
  const groupSongIds = new Set(groups.map((g) => g.songId));
  const draftsBySongId: Record<string, Chart[]> = {};
  const standaloneDrafts: Chart[] = [];

  for (const d of drafts) {
    if (d.songId && groupSongIds.has(d.songId) && !UUID_RE.test(d.id)) {
      if (!draftsBySongId[d.songId]) draftsBySongId[d.songId] = [];
      draftsBySongId[d.songId].push(d);
    } else {
      standaloneDrafts.push(d);
    }
  }

  for (const songId of Object.keys(draftsBySongId)) {
    draftsBySongId[songId].sort(
      (a, b) =>
        DIFFICULTY_SORT_ORDER[a.difficulty] - DIFFICULTY_SORT_ORDER[b.difficulty] ||
        a.keyCount - b.keyCount ||
        new Date(b.updatedAt || b.createdAt).getTime() -
          new Date(a.updatedAt || a.createdAt).getTime()
    );
  }

  return { draftsBySongId, standaloneDrafts };
}

export const DIFFICULTY_SORT_ORDER: Record<DifficultyKey, number> = {
  easy: 0,
  normal: 1,
  hard: 2,
  expert: 3,
};

export const EDITOR_SNAP_DIVISORS = [1, 2, 3, 4, 6, 8, 12, 16] as const;
export const EDITOR_PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25] as const;

export interface StudioSongGroup {
  songId: string;
  title: string;
  artist: string;
  coverUrl: string;
  youtubeUrl?: string;
  youtubeId?: string;
  bpm: number;
  durationSec: number;
  totalPlays: number;
  totalLikes: number;
  latestUpdatedAt: string;
  sheets: Chart[];
}

/**
 * Snaps a raw timeline position (ms) to the nearest beat subdivision grid line,
 * taking `gridOffsetMs` (beat 1 offset) into account.
 */
export function snapTimeMs(
  rawMs: number,
  bpm: number,
  snapDiv: number,
  gridOffsetMs = 0,
  maxMs = 600_000
): number {
  const safeBpm = Math.max(40, Math.min(300, Number(bpm) || 120));
  const safeDiv = Math.max(1, Math.min(32, Math.round(snapDiv || 4)));
  const beatMs = 60000 / safeBpm;
  const stepMs = beatMs / safeDiv;
  const shifted = rawMs - gridOffsetMs;
  const snapped = Math.round(shifted / stepMs) * stepMs + gridOffsetMs;
  return Math.max(0, Math.min(Math.max(0, maxMs), Math.round(snapped)));
}

/**
 * Quantizes selected notes (or all notes if `selectedIds` is empty) onto the active
 * beat subdivision grid, deduplicating exact lane+time collisions cleanly.
 */
export function quantizeNotesToGrid(
  notes: ChartNote[],
  selectedIds: string[],
  bpm: number,
  snapDiv: number,
  gridOffsetMs: number,
  durationMs: number
): { notes: ChartNote[]; changedCount: number } {
  if (notes.length === 0) return { notes: [], changedCount: 0 };
  const targetAll = selectedIds.length === 0;
  const sel = new Set(selectedIds);
  const maxEndMs = Math.max(500, durationMs - 60);
  const beatMs = 60000 / Math.max(40, Math.min(300, Number(bpm) || 120));
  const minHoldMs = Math.max(120, Math.round(beatMs / Math.max(1, snapDiv)));

  let changedCount = 0;
  const mapped: ChartNote[] = notes.map((n) => {
    if (!targetAll && !sel.has(n.id)) return n;
    const nextTime = snapTimeMs(n.timeMs, bpm, snapDiv, gridOffsetMs, maxEndMs - 20);
    let nextDur = n.durationMs;
    let nextType = n.type;
    if (n.type === 'hold' && n.durationMs > 0) {
      const snappedEnd = snapTimeMs(
        n.timeMs + n.durationMs,
        bpm,
        snapDiv,
        gridOffsetMs,
        maxEndMs
      );
      const rawDur = snappedEnd - nextTime;
      if (rawDur >= minHoldMs) {
        nextDur = Math.round(rawDur);
        nextType = 'hold';
      } else {
        nextDur = 0;
        nextType = 'tap';
      }
    }
    if (nextTime !== n.timeMs || nextDur !== n.durationMs || nextType !== n.type) {
      changedCount += 1;
    }
    return { ...n, timeMs: nextTime, durationMs: nextDur, type: nextType };
  });

  mapped.sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);

  // Deduplicate exact same-lane + same-timestamp collisions caused by snapping
  const deduped: ChartNote[] = [];
  for (const n of mapped) {
    const prevSameLane = [...deduped].reverse().find((p) => p.lane === n.lane);
    if (prevSameLane && Math.abs(prevSameLane.timeMs - n.timeMs) < 18) {
      continue;
    }
    deduped.push(n);
  }

  return { notes: deduped, changedCount };
}

/**
 * Builds a temporary playtest chart starting right near `fromMs` (with a short lead-in)
 * so creators can test the exact section they are mapping, just like Rhythm Plus V2.
 */
export function buildPlaytestChartFromPosition(
  chart: Chart,
  fromMs: number,
  leadInMs = 1200
): Chart {
  const safeFromMs = Math.max(0, Math.round(fromMs));
  if (safeFromMs <= 500) {
    return {
      ...structuredClone(chart),
      noteCount: chart.notes.length,
    };
  }

  const cutMs = Math.max(0, safeFromMs - Math.max(0, leadInMs));
  const cutSec = cutMs / 1000;
  const nextStartSec = Math.round((chart.startTimeSec + cutSec) * 100) / 100;
  const nextEndSec = Math.max(nextStartSec + 5, chart.endTimeSec);

  const shiftedNotes: ChartNote[] = [];
  for (const n of chart.notes) {
    const endMs = n.timeMs + (n.type === 'hold' ? n.durationMs : 0);
    if (endMs < cutMs + 120) continue;

    if (n.timeMs >= cutMs) {
      shiftedNotes.push({
        ...n,
        timeMs: Math.round(n.timeMs - cutMs),
      });
    } else if (n.type === 'hold' && endMs - cutMs >= 220) {
      // Trim hold note that starts slightly before cutMs so player catches the remaining body cleanly
      const startOffset = 150;
      const remaining = Math.round(endMs - cutMs - startOffset);
      if (remaining >= 160) {
        shiftedNotes.push({
          ...n,
          timeMs: startOffset,
          durationMs: remaining,
          type: 'hold',
        });
      }
    }
  }

  shiftedNotes.sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);

  return {
    ...structuredClone(chart),
    startTimeSec: nextStartSec,
    endTimeSec: nextEndSec,
    notes: shiftedNotes,
    noteCount: shiftedNotes.length,
  };
}

/**
 * Groups a creator's charts by `songId` into Rhythm Plus V2's Song -> Sheets hierarchy.
 */
export function groupChartsBySong(charts: Chart[]): StudioSongGroup[] {
  const map = new Map<string, StudioSongGroup>();

  for (const c of charts) {
    const key = c.songId || c.id;
    let group = map.get(key);
    if (!group) {
      const songTitle = c.song?.title || c.title;
      const artist = c.song?.artist || c.creatorName || 'Unknown Artist';
      group = {
        songId: key,
        title: songTitle,
        artist,
        coverUrl:
          c.thumbnailUrl ||
          c.song?.coverUrl ||
          generateCoverDataUrl(songTitle, '#38BDF8', '#A78BFA'),
        youtubeUrl: c.youtubeUrl || c.song?.youtubeUrl,
        youtubeId: c.youtubeId || c.song?.youtubeId,
        bpm: c.bpm,
        durationSec: Math.max(5, Math.round(c.endTimeSec - c.startTimeSec)),
        totalPlays: 0,
        totalLikes: 0,
        latestUpdatedAt: c.updatedAt || c.createdAt,
        sheets: [],
      };
      map.set(key, group);
    }

    group.sheets.push(c);
    group.totalPlays += c.playCount || 0;
    group.totalLikes += c.likeCount || 0;
    if (
      new Date(c.updatedAt || c.createdAt).getTime() >
      new Date(group.latestUpdatedAt).getTime()
    ) {
      group.latestUpdatedAt = c.updatedAt || c.createdAt;
    }
    if (!group.youtubeId && (c.youtubeId || c.song?.youtubeId)) {
      group.youtubeId = c.youtubeId || c.song?.youtubeId;
      group.youtubeUrl = c.youtubeUrl || c.song?.youtubeUrl;
    }
  }

  const groups = Array.from(map.values());
  for (const g of groups) {
    g.sheets.sort(
      (a, b) =>
        DIFFICULTY_SORT_ORDER[a.difficulty] - DIFFICULTY_SORT_ORDER[b.difficulty] ||
        a.keyCount - b.keyCount ||
        a.levelRating - b.levelRating
    );
  }
  groups.sort(
    (a, b) => new Date(b.latestUpdatedAt).getTime() - new Date(a.latestUpdatedAt).getTime()
  );
  return groups;
}

/**
 * Creates a brand-new difficulty sheet draft linked to an existing song (`songId` preserved),
 * optionally cloning & lane-mapping notes from an existing sheet of the same song.
 */
export function prepareNewDifficultyDraft(
  parentChart: Chart,
  opts: {
    title?: string;
    difficulty: DifficultyKey;
    levelRating: number;
    keyCount: KeyCount;
    cloneNotesFrom?: Chart | null;
  }
): Chart {
  const now = new Date().toISOString();
  const clonedNotes: ChartNote[] = (opts.cloneNotesFrom?.notes ?? []).map((n) => ({
    ...n,
    id: uid('n'),
    lane: Math.max(0, Math.min(opts.keyCount - 1, n.lane % opts.keyCount)),
  }));
  clonedNotes.sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);

  return {
    ...structuredClone(parentChart),
    id: uid('draft'), // Non-UUID so publish creates a NEW sheet under the SAME songId!
    songId: parentChart.songId,
    title: (opts.title || parentChart.song?.title || parentChart.title).trim(),
    difficulty: opts.difficulty,
    levelRating: Math.max(1, Math.min(20, Math.round(opts.levelRating || 8))),
    keyCount: opts.keyCount,
    source: 'manual',
    version: 1,
    notes: clonedNotes,
    noteCount: clonedNotes.length,
    playCount: 0,
    likeCount: 0,
    favoriteCount: 0,
    commentCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Downsamples an AudioBuffer into normalized peak amplitudes (0..1) for fast
 * vertical waveform rendering behind the editor highway.
 */
export function extractWaveformPeaks(buffer: AudioBuffer | null, bucketCount = 360): number[] {
  if (!buffer || buffer.length === 0 || bucketCount <= 0) return [];
  const ch = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(ch.length / bucketCount));
  const peaks: number[] = new Array(bucketCount).fill(0);
  let maxPeak = 0.001;

  for (let b = 0; b < bucketCount; b++) {
    const start = b * step;
    const end = Math.min(ch.length, start + step);
    let peak = 0;
    const stride = Math.max(1, Math.floor((end - start) / 48));
    for (let i = start; i < end; i += stride) {
      const v = Math.abs(ch[i]);
      if (v > peak) peak = v;
    }
    peaks[b] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }

  return peaks.map((p) => Math.round((p / maxPeak) * 1000) / 1000);
}
