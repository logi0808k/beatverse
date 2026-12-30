import { describe, expect, it } from 'vitest';
import {
  buildPlaytestChartFromPosition,
  extractWaveformPeaks,
  groupChartsBySong,
  isLinkedNewDifficultyDraft,
  partitionDraftsForStudioGroups,
  prepareNewDifficultyDraft,
  quantizeNotesToGrid,
  snapTimeMs,
} from '../src/lib/studioEditor';
import { recordPlayResult } from '../src/services/repository';
import type { Chart, ChartNote } from '../src/types/game';

function makeSampleChart(overrides: Partial<Chart> = {}): Chart {
  const now = '2026-12-30T00:00:00.000Z';
  return {
    id: '11111111-1111-4111-8111-111111111111',
    songId: '22222222-2222-4222-8222-222222222222',
    song: {
      id: '22222222-2222-4222-8222-222222222222',
      title: 'Starlight Drive',
      artist: 'DJ Nova',
      coverUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      youtubeId: 'dQw4w9WgXcQ',
      youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      durationSec: 120,
      bpm: 120,
      tags: ['synth'],
      createdAt: now,
    },
    creatorId: '33333333-3333-4333-8333-333333333333',
    creatorName: 'Creator',
    title: 'Starlight Drive',
    description: 'Main chart',
    difficulty: 'normal',
    levelRating: 8,
    keyCount: 4,
    bpm: 120,
    startTimeSec: 0,
    endTimeSec: 120,
    source: 'manual',
    visibility: 'public',
    version: 2,
    thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
    youtubeId: 'dQw4w9WgXcQ',
    youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    tags: ['synth'],
    notes: [
      { id: 'n1', lane: 0, timeMs: 1000, durationMs: 0, type: 'tap' },
      { id: 'n2', lane: 1, timeMs: 10_000, durationMs: 1500, type: 'hold' },
      { id: 'n3', lane: 2, timeMs: 12_500, durationMs: 0, type: 'tap' },
    ],
    noteCount: 3,
    playCount: 42,
    likeCount: 11,
    favoriteCount: 3,
    commentCount: 2,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('studioEditor helpers (Rhythm Plus V2 Studio & Editor)', () => {
  it('snaps timestamps accurately with BPM, subdivision, and beat grid offset', () => {
    // 120 BPM => 500ms/beat => 1/4 step = 125ms
    expect(snapTimeMs(130, 120, 4, 0, 60_000)).toBe(125);
    expect(snapTimeMs(240, 120, 4, 0, 60_000)).toBe(250);
    // With +40ms first-beat offset: 40 + 125 = 165
    expect(snapTimeMs(170, 120, 4, 40, 60_000)).toBe(165);
    // Clamps to [0, maxMs]
    expect(snapTimeMs(-50, 120, 4, 0, 10_000)).toBe(0);
    expect(snapTimeMs(99_999, 120, 4, 0, 10_000)).toBe(10_000);
  });

  it('quantizes selected notes onto grid and deduplicates snapped collisions', () => {
    const raw: ChartNote[] = [
      { id: 'a', lane: 0, timeMs: 514, durationMs: 0, type: 'tap' },
      { id: 'b', lane: 0, timeMs: 492, durationMs: 0, type: 'tap' }, // snaps to same 500ms as 'a'
      { id: 'c', lane: 2, timeMs: 1018, durationMs: 488, type: 'hold' }, // snaps to 1000..1500
    ];

    const res = quantizeNotesToGrid(raw, [], 120, 4, 0, 60_000);
    expect(res.changedCount).toBe(3);
    expect(res.notes.length).toBe(2); // collision on lane 0 @ 500ms deduplicated cleanly
    expect(res.notes[0].timeMs).toBe(500);
    expect(res.notes[1].timeMs).toBe(1000);
    expect(res.notes[1].durationMs).toBe(500);
    expect(res.notes[1].type).toBe('hold');
  });

  it('builds playtest chart from current playhead position with lead-in and trimmed holds', () => {
    const chart = makeSampleChart();
    const sliced = buildPlaytestChartFromPosition(chart, 11_000, 1200);

    // Cut point = 11000 - 1200 = 9800ms => startTimeSec shifts to 9.8
    expect(sliced.startTimeSec).toBe(9.8);
    // Note n1 (1000ms) is dropped; n2 (10000ms) shifts to 200ms; n3 (12500ms) shifts to 2700ms
    expect(sliced.notes.map((n) => n.id)).toEqual(['n2', 'n3']);
    expect(sliced.notes[0].timeMs).toBe(200);
    expect(sliced.notes[1].timeMs).toBe(2700);
    expect(sliced.noteCount).toBe(2);

    // Starting mid-hold trims remaining hold body cleanly
    const midHold = buildPlaytestChartFromPosition(chart, 11_500, 1000); // cutMs = 10500 (n2 ends at 11500)
    expect(midHold.notes[0].id).toBe('n2');
    expect(midHold.notes[0].type).toBe('hold');
    expect(midHold.notes[0].timeMs).toBe(150);
    expect(midHold.notes[0].durationMs).toBe(850);
  });

  it('groups creator charts by songId and sorts sheets from easy to expert', () => {
    const expert = makeSampleChart({
      id: 'aaaa1111-1111-4111-8111-111111111111',
      difficulty: 'expert',
      levelRating: 18,
      playCount: 100,
      likeCount: 25,
    });
    const easy = makeSampleChart({
      id: 'bbbb1111-1111-4111-8111-111111111111',
      difficulty: 'easy',
      levelRating: 4,
      playCount: 20,
      likeCount: 5,
    });
    const otherSong = makeSampleChart({
      id: 'cccc1111-1111-4111-8111-111111111111',
      songId: '44444444-4444-4444-8444-444444444444',
      title: 'Night Pulse',
      song: {
        id: '44444444-4444-4444-8444-444444444444',
        title: 'Night Pulse',
        artist: 'Kira',
        coverUrl: '',
        durationSec: 95,
        bpm: 140,
        tags: [],
        createdAt: '2026-12-30T01:00:00.000Z',
      },
      updatedAt: '2026-12-30T02:00:00.000Z',
    });

    const groups = groupChartsBySong([expert, otherSong, easy]);
    expect(groups).toHaveLength(2);
    // Most recently updated song appears first
    expect(groups[0].title).toBe('Night Pulse');
    // Same song sheets grouped together & sorted easy -> expert
    expect(groups[1].sheets.map((s) => s.difficulty)).toEqual(['easy', 'expert']);
    expect(groups[1].totalPlays).toBe(120);
    expect(groups[1].totalLikes).toBe(30);
  });

  it('prepares a new difficulty sheet preserving songId with fresh draft id and optional cloned notes', () => {
    const parent = makeSampleChart({ keyCount: 6 });
    parent.notes.push({ id: 'n5', lane: 5, timeMs: 14_000, durationMs: 0, type: 'tap' });

    const cloned4k = prepareNewDifficultyDraft(parent, {
      title: 'Starlight Drive [HARD]',
      difficulty: 'hard',
      levelRating: 14,
      keyCount: 4,
      cloneNotesFrom: parent,
    });

    expect(cloned4k.songId).toBe(parent.songId);
    expect(cloned4k.id).not.toBe(parent.id);
    expect(cloned4k.version).toBe(1);
    expect(cloned4k.difficulty).toBe('hard');
    expect(cloned4k.keyCount).toBe(4);
    expect(cloned4k.notes).toHaveLength(parent.notes.length);
    // Lane 5 remapped safely within 0..3
    expect(cloned4k.notes.every((n) => n.lane >= 0 && n.lane < 4)).toBe(true);

    const blankDraft = prepareNewDifficultyDraft(parent, {
      difficulty: 'expert',
      levelRating: 18,
      keyCount: 6,
      cloneNotesFrom: null,
    });
    expect(blankDraft.notes).toHaveLength(0);
    expect(blankDraft.songId).toBe(parent.songId);
  });

  it('extracts normalized waveform peaks safely from AudioBuffer-like data', () => {
    const samples = new Float32Array(1000);
    samples[100] = 0.25;
    samples[500] = -0.5;
    const mockBuf = {
      length: samples.length,
      getChannelData: () => samples,
    } as unknown as AudioBuffer;

    const peaks = extractWaveformPeaks(mockBuf, 10);
    expect(peaks).toHaveLength(10);
    expect(Math.max(...peaks)).toBeCloseTo(1, 3);
    expect(peaks[1]).toBeCloseTo(0.5, 2);
    expect(peaks[5]).toBeCloseTo(1, 2);
    expect(extractWaveformPeaks(null, 10)).toEqual([]);
  });

  it('identifies linked new-difficulty drafts and partitions them into their parent song groups', () => {
    const published = makeSampleChart();
    const groups = groupChartsBySong([published]);

    const linkedHardDraft = prepareNewDifficultyDraft(published, {
      title: 'Starlight Drive [HARD]',
      difficulty: 'hard',
      levelRating: 15,
      keyCount: 4,
      cloneNotesFrom: null,
    });
    const linkedEasyDraft = prepareNewDifficultyDraft(published, {
      title: 'Starlight Drive [EASY]',
      difficulty: 'easy',
      levelRating: 4,
      keyCount: 4,
      cloneNotesFrom: null,
    });
    const standaloneDraft = makeSampleChart({
      id: 'draft_standalone_1',
      songId: 'song_local_1',
      title: 'Brand New Song',
    });

    expect(isLinkedNewDifficultyDraft(published)).toBe(false);
    expect(isLinkedNewDifficultyDraft(linkedHardDraft)).toBe(true);
    expect(isLinkedNewDifficultyDraft(standaloneDraft)).toBe(false);

    const partitioned = partitionDraftsForStudioGroups(groups, [
      linkedHardDraft,
      standaloneDraft,
      linkedEasyDraft,
    ]);

    expect(partitioned.draftsBySongId[published.songId].map((d) => d.difficulty)).toEqual([
      'easy',
      'hard',
    ]);
    expect(partitioned.standaloneDrafts.map((d) => d.id)).toEqual(['draft_standalone_1']);
  });

  it('awards zero score, zero XP, zero unlocks and skips persistence on Studio test play', async () => {
    const chart = makeSampleChart();
    const res = await recordPlayResult({
      chart,
      counts: { PERFECT: 3, GOOD: 0, OFFBEAT: 0, MISS: 0 },
      maxCombo: 3,
      durationPlayedSec: 15,
      userId: '33333333-3333-4333-8333-333333333333',
      isTestPlay: true,
    });

    expect(res.result.isTestPlay).toBe(true);
    expect(res.result.score).toBe(0);
    expect(res.result.xpEarned).toBe(0);
    expect(res.result.xpBreakdown).toEqual([]);
    expect(res.result.isNewBest).toBe(false);
    expect(res.result.previousBestScore).toBeNull();
    expect(res.result.verifiedByServer).toBe(false);
    expect(res.result.unlockedSkins).toEqual([]);
    expect(res.result.unlockedAchievements).toEqual([]);
    expect(res.newLocalXp).toBeUndefined();
    expect(res.newLocalAchievements).toBeUndefined();
    // Playability diagnostics remain intact for creator verification
    expect(res.result.accuracy).toBe(100);
    expect(res.result.maxCombo).toBe(3);
  });
});
