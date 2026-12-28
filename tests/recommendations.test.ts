import { describe, expect, it } from 'vitest';
import {
  buildPersonalizedRecommendations,
  extractHangulChosung,
  groupChartsIntoSongSets,
  matchesSourceScope,
  scorePopularGroup,
  scoreSearchRelevance,
} from '../src/lib/recommendations';
import type { Chart, PlayResult } from '../src/types/game';

function makeChart(overrides: Partial<Chart> & { id: string; title: string }): Chart {
  const now = '2026-12-28T00:00:00.000Z';
  return {
    id: overrides.id,
    songId: overrides.songId ?? `song_${overrides.id}`,
    song: overrides.song ?? {
      id: overrides.songId ?? `song_${overrides.id}`,
      title: overrides.title,
      artist: 'BEATVERSE Artist',
      coverUrl: '',
      durationSec: 120,
      bpm: overrides.bpm ?? 130,
      tags: overrides.tags ?? ['synthwave'],
      createdAt: now,
    },
    creatorId: overrides.creatorId ?? 'creator_1',
    creatorName: overrides.creatorName ?? 'CreatorOne',
    title: overrides.title,
    description: overrides.description ?? '',
    difficulty: overrides.difficulty ?? 'normal',
    levelRating: overrides.levelRating ?? 9,
    keyCount: overrides.keyCount ?? 4,
    bpm: overrides.bpm ?? 130,
    startTimeSec: 0,
    endTimeSec: 120,
    source: overrides.source ?? 'manual',
    visibility: 'public',
    version: 1,
    thumbnailUrl: '',
    tags: overrides.tags ?? ['synthwave'],
    notes: overrides.notes ?? [],
    noteCount: overrides.noteCount ?? 320,
    playCount: overrides.playCount ?? 15,
    likeCount: overrides.likeCount ?? 4,
    favoriteCount: overrides.favoriteCount ?? 2,
    commentCount: 0,
    isBuiltin: overrides.isBuiltin ?? false,
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

function makeRecord(chart: Chart, accuracy = 96.8): PlayResult {
  return {
    id: `rec_${chart.id}`,
    chartId: chart.id,
    songId: chart.songId,
    chartTitle: chart.title,
    artist: chart.song?.artist || chart.creatorName,
    difficulty: chart.difficulty,
    keyCount: chart.keyCount,
    score: 965000,
    maxScore: 1000000,
    accuracy,
    grade: 'S',
    maxCombo: chart.noteCount,
    totalJudgements: chart.noteCount,
    counts: { PERFECT: chart.noteCount - 5, GOOD: 5, OFFBEAT: 0, MISS: 0 },
    cleared: true,
    fullCombo: true,
    allPerfect: false,
    durationPlayedSec: 120,
    source: chart.source,
    xpEarned: 140,
    xpBreakdown: [],
    previousBestScore: null,
    isNewBest: true,
    levelBefore: 5,
    levelAfter: 5,
    unlockedSkins: [],
    unlockedAchievements: [],
    verifiedByServer: false,
    playedAt: '2026-12-28T05:00:00.000Z',
  };
}

describe('Search Relevance & Hangul Chosung Scoring', () => {
  const officialTrack = makeChart({
    id: 'c_off',
    title: 'Quantum Rush',
    bpm: 172,
    keyCount: 4,
    source: 'builtin',
    isBuiltin: true,
    creatorName: 'BEATVERSE Official',
    tags: ['dnb', 'speed'],
  });
  const communityKorean = makeChart({
    id: 'c_kr',
    title: '뱅뱅뱅 (BANG BANG BANG)',
    bpm: 136,
    keyCount: 6,
    source: 'ai',
    isBuiltin: false,
    creatorName: 'DJHaechan',
    tags: ['k-pop', 'party'],
  });

  it('extracts Hangul Chosung and matches Korean initial consonant queries', () => {
    expect(extractHangulChosung('뱅뱅뱅')).toBe('ㅂㅂㅂ');
    expect(scoreSearchRelevance(communityKorean, 'ㅂㅂㅂ')).toBeGreaterThan(50);
    expect(scoreSearchRelevance(officialTrack, 'ㅂㅂㅂ')).toBe(0);
  });

  it('supports multi-token queries across BPM, key count, and official/community scopes', () => {
    expect(scoreSearchRelevance(officialTrack, '172 4k 오리지널')).toBeGreaterThan(100);
    expect(scoreSearchRelevance(communityKorean, '6k 플레이어')).toBeGreaterThan(80);
    expect(matchesSourceScope(officialTrack, 'official')).toBe(true);
    expect(matchesSourceScope(officialTrack, 'community')).toBe(false);
    expect(matchesSourceScope(communityKorean, 'community')).toBe(true);
    expect(matchesSourceScope(communityKorean, 'ai')).toBe(true);
  });
});

describe('8-Factor Recent-Play Personalized Recommendation Engine', () => {
  const playedDnb = makeChart({
    id: 'seed_dnb',
    title: 'Velocity Pulse',
    bpm: 174,
    keyCount: 4,
    levelRating: 11,
    difficulty: 'hard',
    noteCount: 460,
    tags: ['dnb', 'speed', 'cyberpunk'],
  });
  const similarUnplayedDnb = makeChart({
    id: 'cand_similar',
    title: 'Hyperion Breakbeat',
    bpm: 172,
    keyCount: 4,
    levelRating: 12,
    difficulty: 'hard',
    noteCount: 480,
    tags: ['dnb', 'speed'],
  });
  const distantSlow8K = makeChart({
    id: 'cand_distant',
    title: 'Ambient Lullaby',
    bpm: 78,
    keyCount: 8,
    levelRating: 3,
    difficulty: 'easy',
    noteCount: 95,
    tags: ['ambient', 'chill'],
  });

  it('ranks unplayed tracks matching recent BPM, tags, key mode, and adaptive skill above unrelated tracks', () => {
    const bundle = buildPersonalizedRecommendations({
      charts: [playedDnb, similarUnplayedDnb, distantSlow8K],
      recentRecords: [makeRecord(playedDnb, 97.4)],
      preferredKeyCount: 4,
      playerLevel: 7,
    });

    expect(bundle.profile.hasRecentHistory).toBe(true);
    expect(bundle.items[0].chart.id).toBe('cand_similar');
    expect(bundle.items[0].matchPercent).toBeGreaterThan(
      bundle.byChartId.get('cand_distant')!.matchPercent
    );
    expect(bundle.items[0].reasons.length).toBeGreaterThan(0);
  });

  it('handles cold-start users without play history cleanly', () => {
    const bundle = buildPersonalizedRecommendations({
      charts: [similarUnplayedDnb, distantSlow8K],
      recentRecords: [],
      preferredKeyCount: 4,
      playerLevel: 6,
    });
    expect(bundle.profile.hasRecentHistory).toBe(false);
    expect(bundle.items).toHaveLength(2);
  });

  it('groups official sibling difficulties together while keeping separate community creators distinct', () => {
    const offEasy = makeChart({
      id: 'off_1',
      songId: 's_neon',
      title: 'Neon Horizon',
      difficulty: 'easy',
      levelRating: 5,
      source: 'builtin',
      isBuiltin: true,
    });
    const offHard = makeChart({
      id: 'off_2',
      songId: 's_neon',
      title: 'Neon Horizon',
      difficulty: 'hard',
      levelRating: 13,
      source: 'builtin',
      isBuiltin: true,
    });
    const commA = makeChart({
      id: 'comm_a',
      songId: 's_shared',
      title: 'Dynamite',
      creatorId: 'u_mel',
      creatorName: 'Mel',
    });
    const commB = makeChart({
      id: 'comm_b',
      songId: 's_shared',
      title: 'Dynamite',
      creatorId: 'u_tee',
      creatorName: 'TeeHoo',
    });

    const groups = groupChartsIntoSongSets({ charts: [offEasy, offHard, commA, commB] });
    expect(groups).toHaveLength(3);
    const neonGroup = groups.find((g) => g.isBuiltin)!;
    expect(neonGroup.charts).toHaveLength(2);
    expect(neonGroup.minLevel).toBe(5);
    expect(neonGroup.maxLevel).toBe(13);
    expect(scorePopularGroup(neonGroup, 'today')).toBeGreaterThan(0);
  });
});
