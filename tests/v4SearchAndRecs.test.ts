import { describe, expect, it } from 'vitest';
import {
  buildCreatorSearchResults,
  buildSearchAutocomplete,
  decomposeHangulJamo,
  normalizeSearchText,
  parsePlayHashUrl,
  scoreChartSearchRelevance,
  serializePlayHashUrl,
} from '../src/lib/searchEngine';
import {
  applyRecommendationDiversity,
  buildPersonalizedRecommendations,
  getPostPlayRecommendations,
  getSimilarSongsForDetail,
} from '../src/lib/recommendations';
import { computeTrendingScore } from '../server/recommendationService.js';
import { scoreServerChartRelevance } from '../server/searchService.js';
import { BUG_STATUSES } from '../server/betaService.js';
import type { Chart, PlayResult } from '../src/types/game';

function buildChart(overrides: Partial<Chart> & { id: string; title: string }): Chart {
  const now = '2026-12-28T04:00:00.000Z';
  return {
    id: overrides.id,
    songId: overrides.songId ?? `song_${overrides.id}`,
    song: overrides.song ?? {
      id: overrides.songId ?? `song_${overrides.id}`,
      title: overrides.title,
      artist: overrides.creatorName ?? 'BEATVERSE',
      coverUrl: '',
      durationSec: 130,
      bpm: overrides.bpm ?? 140,
      tags: overrides.tags ?? ['electronic'],
      createdAt: now,
    },
    creatorId: overrides.creatorId ?? 'cr_default',
    creatorName: overrides.creatorName ?? 'DJNova',
    title: overrides.title,
    description: overrides.description ?? '',
    difficulty: overrides.difficulty ?? 'normal',
    levelRating: overrides.levelRating ?? 9,
    keyCount: overrides.keyCount ?? 4,
    bpm: overrides.bpm ?? 140,
    startTimeSec: 0,
    endTimeSec: 130,
    source: overrides.source ?? 'manual',
    visibility: 'public',
    version: 1,
    thumbnailUrl: '',
    tags: overrides.tags ?? ['electronic'],
    notes: [],
    noteCount: overrides.noteCount ?? 360,
    playCount: overrides.playCount ?? 20,
    likeCount: overrides.likeCount ?? 5,
    favoriteCount: overrides.favoriteCount ?? 2,
    commentCount: 0,
    isBuiltin: overrides.isBuiltin ?? false,
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

describe('V4 Separated Search Engine (Section 4)', () => {
  const exactLowPlay = buildChart({
    id: 'c_exact',
    title: 'Dynamite',
    playCount: 2,
    likeCount: 0,
    creatorName: 'Mel',
  });
  const partialMegaPopular = buildChart({
    id: 'c_popular',
    title: 'Super Dynamite Remix Extended Festival',
    playCount: 95000,
    likeCount: 15000,
    creatorName: 'TopCreator',
  });
  const koreanGhost = buildChart({
    id: 'c_ghost',
    title: '유령열차 (Ghost Train)',
    creatorName: 'Haechan',
    tags: ['rock', 'korean'],
  });

  it('returns 0 for empty search queries (never computes relevance on blank query)', () => {
    expect(scoreChartSearchRelevance(exactLowPlay, '')).toBe(0);
    expect(scoreChartSearchRelevance(exactLowPlay, '   ')).toBe(0);
  });

  it('ranks exact title matches strictly above wildly popular partial matches', () => {
    const exactScore = scoreChartSearchRelevance(exactLowPlay, 'dynamite');
    const popularPartialScore = scoreChartSearchRelevance(partialMegaPopular, 'dynamite');
    expect(exactScore).toBeGreaterThan(popularPartialScore);
  });

  it('handles typos, spacing/case/special-character differences, and Hangul Jamo/Chosung', () => {
    expect(normalizeSearchText('  DYNAMITE!! (Remix_v2) ')).toBe('dynamite remix v2');
    // Typo tolerance: "dinamite" -> "Dynamite"
    expect(scoreChartSearchRelevance(exactLowPlay, 'dinamite')).toBeGreaterThan(30);
    // Hangul Jamo partial typing: "유령열ㅊ" -> "유령열차"
    expect(decomposeHangulJamo('유령')).toContain('ㅇㅠ');
    expect(scoreChartSearchRelevance(koreanGhost, '유령열ㅊ')).toBeGreaterThan(60);
    // Mixed Korean/English & space-collapsed search
    expect(scoreChartSearchRelevance(koreanGhost, 'ghosttrain')).toBeGreaterThan(50);
  });

  it('matches server search relevance, autocomplete, creator search, and safe URL hash encoding', () => {
    expect(
      scoreServerChartRelevance(
        { title: 'Quantum Rush', artist: 'Vortex', creatorName: 'Official', tags: ['dnb'] },
        'quantm'
      )
    ).toBeGreaterThan(0);

    const auto = buildSearchAutocomplete({
      query: 'dyna',
      charts: [exactLowPlay, koreanGhost],
      recentQueries: ['dynamite'],
    });
    expect(auto.length).toBeGreaterThanOrEqual(2);

    const creators = buildCreatorSearchResults([exactLowPlay, koreanGhost], 'Mel');
    expect(creators[0]?.creatorName).toBe('Mel');

    const encoded = serializePlayHashUrl({
      query: '유령열차 #rock & roll',
      tab: 'recommend',
      category: 'songs',
      sourceScope: 'community',
      difficulty: 'hard',
      keyCount: 6,
      sortBy: 'likes',
    });
    const decoded = parsePlayHashUrl(encoded);
    expect(decoded.query).toBe('유령열차 #rock & roll');
    expect(decoded.tab).toBe('recommend');
    expect(decoded.category).toBe('songs');
    expect(decoded.sourceScope).toBe('community');
    expect(decoded.difficulty).toBe('hard');
    expect(decoded.keyCount).toBe(6);
    expect(decoded.sortBy).toBe('likes');
  });
});

describe('V4 Recommendation Diversity, User Controls & Server Trending (Sections 5, 6, 18)', () => {
  const c1 = buildChart({ id: '1', songId: 'same_song', creatorId: 'same_cr', title: 'Track A Easy', levelRating: 6 });
  const c2 = buildChart({ id: '2', songId: 'same_song', creatorId: 'same_cr', title: 'Track A Hard', levelRating: 12 });
  const c3 = buildChart({ id: '3', songId: 'other_song', creatorId: 'other_cr', title: 'Track B Fresh', levelRating: 9 });

  it('respects dismissedChartIds ("관심 없음"), mutedCreatorIds, and personalizationEnabled=false', () => {
    const recOff = buildPersonalizedRecommendations({
      charts: [c1, c2, c3],
      recentRecords: [],
      dismissedChartIds: ['1'],
      mutedCreatorIds: ['other_cr'],
      personalizationEnabled: false,
    });
    expect(recOff.profile.personalizationEnabled).toBe(false);
    expect(recOff.items.map((x) => x.chart.id)).toEqual(['2']);
  });

  it('diversifies top recommendations so duplicate songIds do not monopolize top slots', () => {
    const bundle = buildPersonalizedRecommendations({
      charts: [c1, c2, c3],
      recentRecords: [],
      personalizationEnabled: false,
    });
    const diversified = applyRecommendationDiversity(bundle.items);
    const topTwoSongIds = diversified.slice(0, 2).map((x) => x.chart.songId);
    expect(new Set(topTwoSongIds).size).toBe(2);
  });

  it('provides Similar Songs on Song Detail and Next Challenge picks on Result screen', () => {
    const detailSims = getSimilarSongsForDetail(c1, [c1, c2, c3], 4);
    expect(detailSims.every((s) => s.chart.songId !== c1.songId)).toBe(true);

    const mockResult: PlayResult = {
      id: 'r1',
      chartId: '1',
      songId: 'same_song',
      chartTitle: 'Track A Easy',
      artist: 'DJNova',
      difficulty: 'normal',
      keyCount: 4,
      score: 982000,
      maxScore: 1000000,
      accuracy: 98.2,
      grade: 'S+',
      maxCombo: 350,
      totalJudgements: 350,
      counts: { PERFECT: 345, GOOD: 5, OFFBEAT: 0, MISS: 0 },
      cleared: true,
      fullCombo: true,
      allPerfect: false,
      durationPlayedSec: 120,
      source: 'manual',
      xpEarned: 150,
      xpBreakdown: [],
      previousBestScore: null,
      isNewBest: true,
      levelBefore: 4,
      levelAfter: 4,
      unlockedSkins: [],
      unlockedAchievements: [],
      verifiedByServer: true,
      playedAt: new Date().toISOString(),
    };
    const postPicks = getPostPlayRecommendations({ result: mockResult, allCharts: [c1, c2, c3] });
    expect(postPicks.length).toBeGreaterThan(0);
  });

  it('applies Bayesian confidence & quality gating in server Trending and supports 6 bug statuses', () => {
    const freshQuality = computeTrendingScore(
      { noteCount: 280, durationSec: 120, playCount: 18, likeCount: 9, favoriteCount: 4, createdAt: new Date().toISOString() },
      'rising'
    );
    const emptySpam = computeTrendingScore(
      { noteCount: 2, durationSec: 5, playCount: 18, likeCount: 9, favoriteCount: 4, createdAt: new Date().toISOString() },
      'rising'
    );
    expect(freshQuality).toBeGreaterThan(emptySpam * 3);
    expect(BUG_STATUSES).toEqual([
      'received',
      'investigating',
      'fixing',
      'resolved',
      'cannot_reproduce',
      'deferred',
    ]);
  });
});
