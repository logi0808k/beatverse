import { isOfficialChart, type Chart, type DifficultyKey, type KeyCount, type PlayResult } from '../types/game';
import { extractHangulChosung, scoreChartSearchRelevance } from './searchEngine';
import { resolveSongGroupMainTitle } from './songTitle';

export { extractHangulChosung };
export const scoreSearchRelevance = scoreChartSearchRelevance;

export type SourceScope = 'all' | 'official' | 'community' | 'ai';

export type PlayCatalogTab =
  | 'recommend'
  | 'all'
  | 'popular'
  | 'favorites'
  | 'following'
  | 'playlists';

export type PopularPeriod = 'realtime' | 'today' | 'week' | 'month' | 'rising';

export interface PlaySearchIntent {
  id: number;
  tab?: PlayCatalogTab;
  query?: string;
  sourceScope?: SourceScope;
  seedChartId?: string;
  tag?: string;
  category?: 'all' | 'songs' | 'charts' | 'creators';
}

export interface RecommendationScoreBreakdown {
  contentSimilarity: number;
  preferenceMatch: number;
  difficultyMatch: number;
  qualitySignal: number;
  freshness: number;
  diversityAdjustment: number;
}

export interface RecommendedChartItem {
  chart: Chart;
  rawScore: number;
  matchPercent: number;
  primaryReason: string;
  reasons: string[];
  seedTitle?: string;
  breakdown: RecommendationScoreBreakdown;
}

export interface TasteProfileSummary {
  personalizationEnabled: boolean;
  hasRecentHistory: boolean;
  analyzedPlayCount: number;
  seedTitles: string[];
  focusedSeedTitle: string | null;
  targetBpm: number;
  targetLevelMin: number;
  targetLevelMax: number;
  preferredKeyCount: KeyCount;
  topTags: string[];
  averageRecentAccuracy: number;
  skillDirectiveLabel: string;
  dismissedCount: number;
}

export interface RecommendationBundle {
  profile: TasteProfileSummary;
  items: RecommendedChartItem[];
  byChartId: Map<string, RecommendedChartItem>;
}

export interface SongGroupItem {
  groupId: string;
  representative: Chart;
  charts: Chart[];
  title: string;
  artist: string;
  creatorId: string;
  creatorName: string;
  isOfficial: boolean;
  isBuiltin: boolean;
  durationSec: number;
  keyCounts: KeyCount[];
  minLevel: number;
  maxLevel: number;
  minNps: number;
  maxNps: number;
  totalPlays: number;
  totalLikes: number;
  latestCreatedAt: string;
  relevanceScore: number;
  recommendation?: RecommendedChartItem;
}

export function computeChartNps(chart: Chart): number {
  const dur = Math.max(8, chart.endTimeSec - chart.startTimeSec);
  return Math.round((chart.noteCount / dur) * 10) / 10;
}

function computeHoldRatio(chart: Chart): number {
  if (!chart.notes || chart.notes.length === 0) return 0.15;
  let holds = 0;
  for (const n of chart.notes) {
    if (n.type === 'hold' && n.durationMs > 0) holds += 1;
  }
  return holds / chart.notes.length;
}

export function matchesSourceScope(chart: Chart, scope: SourceScope): boolean {
  if (scope === 'all') return true;
  const official = isOfficialChart(chart);
  if (scope === 'official') return official;
  if (scope === 'ai') return chart.source === 'ai' || chart.source === 'dsp';
  if (scope === 'community') return !official;
  return true;
}

function extractChartFeatureTags(chart: Chart): string[] {
  const raw = new Set<string>();
  for (const t of chart.tags ?? []) {
    const clean = t.trim().toLowerCase();
    if (clean) raw.add(clean);
  }
  for (const t of chart.song?.tags ?? []) {
    const clean = t.trim().toLowerCase();
    if (clean) raw.add(clean);
  }
  if (chart.song?.synthSpec?.style) {
    raw.add(chart.song.synthSpec.style.toLowerCase());
  }
  if (chart.source === 'ai' || chart.source === 'dsp') raw.add('ai');
  if (isOfficialChart(chart)) raw.add('official');
  else raw.add('community');
  return Array.from(raw);
}

function harmonicBpmDistance(bpmA: number, bpmB: number): number {
  const direct = Math.abs(bpmA - bpmB);
  const half = Math.abs(bpmA * 2 - bpmB);
  const dbl = Math.abs(bpmA - bpmB * 2);
  return Math.min(direct, half * 0.85 + 6, dbl * 0.85 + 6);
}

/**
 * Minimum quality gate so empty/broken 1-note uploads aren't blindly boosted purely for being new.
 */
function passesQualityGate(chart: Chart): boolean {
  const dur = Math.max(5, chart.endTimeSec - chart.startTimeSec);
  return chart.noteCount >= 10 && dur >= 12;
}

/**
 * Greedy diversity re-ranker:
 * - Prevents duplicate songId crowding in the top recommendations
 * - Caps consecutive/excess exposure from a single creatorId
 * - Encourages genre/tag variety so the feed doesn't show 10 identical-tag tracks in a row
 */
export function applyRecommendationDiversity(
  candidates: RecommendedChartItem[]
): RecommendedChartItem[] {
  if (candidates.length <= 2) return candidates;

  const remaining = [...candidates];
  const selected: RecommendedChartItem[] = [];
  const songCounts = new Map<string, number>();
  const creatorCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();

  const maxGreedySteps = Math.min(24, remaining.length);

  for (let step = 0; step < maxGreedySteps; step++) {
    let bestIdx = 0;
    let bestAdjusted = -Infinity;
    let bestPenalty = 0;

    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      const c = cand.chart;
      const sCount = songCounts.get(c.songId) ?? 0;
      const crCount = creatorCounts.get(c.creatorId) ?? 0;
      const primaryTag = (c.tags?.[0] || c.song?.tags?.[0] || '').toLowerCase();
      const tCount = primaryTag ? (tagCounts.get(primaryTag) ?? 0) : 0;

      let penalty = 0;
      const isOff = isOfficialChart(c);
      if (sCount >= 1) penalty += 28 * sCount; // Keep distinct songs in top slots
      if (!isOff && crCount >= 2) penalty += 14 * (crCount - 1); // Prevent single-creator monopoly
      if (isOff && crCount >= 3) penalty += 8 * (crCount - 2);
      if (tCount >= 3) penalty += 5 * (tCount - 2); // Gentle genre variety nudge

      const adjusted = cand.rawScore - penalty;
      if (adjusted > bestAdjusted) {
        bestAdjusted = adjusted;
        bestIdx = i;
        bestPenalty = -penalty;
      }
    }

    const [picked] = remaining.splice(bestIdx, 1);
    songCounts.set(picked.chart.songId, (songCounts.get(picked.chart.songId) ?? 0) + 1);
    creatorCounts.set(
      picked.chart.creatorId,
      (creatorCounts.get(picked.chart.creatorId) ?? 0) + 1
    );
    const pTag = (picked.chart.tags?.[0] || picked.chart.song?.tags?.[0] || '').toLowerCase();
    if (pTag) tagCounts.set(pTag, (tagCounts.get(pTag) ?? 0) + 1);

    selected.push({
      ...picked,
      rawScore: Math.round(bestAdjusted * 100) / 100,
      breakdown: {
        ...picked.breakdown,
        diversityAdjustment: Math.round(bestPenalty * 10) / 10,
      },
    });
  }

  return [...selected, ...remaining];
}

/**
 * V4 Explainable & Controllable Rhythm Recommendation Engine.
 * Strictly separated from keyword Search.
 */
export function buildPersonalizedRecommendations(opts: {
  charts: Chart[];
  recentRecords: PlayResult[];
  likedIds?: string[];
  favoriteIds?: string[];
  followedCreatorIds?: string[];
  dismissedChartIds?: string[];
  mutedCreatorIds?: string[];
  personalizationEnabled?: boolean;
  preferredKeyCount?: KeyCount;
  playerLevel?: number;
  focusSeedChartId?: string | null;
  jitterSeed?: number;
}): RecommendationBundle {
  const {
    charts,
    recentRecords,
    likedIds = [],
    favoriteIds = [],
    followedCreatorIds = [],
    dismissedChartIds = [],
    mutedCreatorIds = [],
    personalizationEnabled = true,
    preferredKeyCount = 4,
    playerLevel = 1,
    focusSeedChartId = null,
    jitterSeed = 0,
  } = opts;

  const dismissedSet = new Set(dismissedChartIds);
  const mutedCreatorSet = new Set(mutedCreatorIds);

  // Filter out charts/creators explicitly hidden by the user
  const eligibleCharts = charts.filter(
    (c) => !dismissedSet.has(c.id) && !mutedCreatorSet.has(c.creatorId)
  );

  const chartById = new Map<string, Chart>();
  for (const c of charts) chartById.set(c.id, c);

  const likedSet = new Set(likedIds);
  const favSet = new Set(favoriteIds);
  const followedSet = new Set(followedCreatorIds);

  interface WeightedSeed {
    chart: Chart;
    record?: PlayResult;
    weight: number;
  }

  const seeds: WeightedSeed[] = [];
  const recentlyPlayedChartIds = new Set<string>();
  const veryRecentChartIds = new Set<string>();
  const playedSongIds = new Set<string>();

  const validRecords = personalizationEnabled ? recentRecords.slice(0, 14) : [];
  validRecords.forEach((rec, idx) => {
    recentlyPlayedChartIds.add(rec.chartId);
    if (idx < 2) veryRecentChartIds.add(rec.chartId);
    if (rec.songId) playedSongIds.add(rec.songId);

    const matched = chartById.get(rec.chartId);
    if (!matched) return;
    if (focusSeedChartId && matched.id !== focusSeedChartId) return;

    let weight = Math.pow(0.84, idx);
    if (rec.cleared && rec.accuracy >= 94) weight *= 1.28;
    else if (!rec.cleared || rec.failed) weight *= 0.88;
    if (likedSet.has(matched.id) || favSet.has(matched.id)) weight *= 1.3;
    seeds.push({ chart: matched, record: rec, weight });
  });

  if (focusSeedChartId && seeds.length === 0) {
    const directSeed = chartById.get(focusSeedChartId);
    if (directSeed) {
      seeds.push({ chart: directSeed, weight: 1.5 });
    }
  }

  const hasRecentHistory = personalizationEnabled && validRecords.length > 0 && seeds.length > 0;
  if (personalizationEnabled && seeds.length === 0) {
    const fallbackFavs = [...favoriteIds, ...likedIds]
      .map((id) => chartById.get(id))
      .filter((c): c is Chart => Boolean(c))
      .slice(0, 5);
    fallbackFavs.forEach((c, idx) => {
      seeds.push({ chart: c, weight: Math.pow(0.88, idx) });
    });
  }

  let totalWeight = 0;
  let weightedBpm = 0;
  let weightedLevel = 0;
  let weightedNps = 0;
  let weightedHoldRatio = 0;
  let accSum = 0;
  let accWeight = 0;
  let clearRateSum = 0;

  const tagAffinity = new Map<string, number>();
  const keyAffinity = new Map<KeyCount, number>();
  const artistAffinity = new Map<string, { weight: number; seedTitle: string }>();
  const creatorAffinity = new Map<string, { weight: number; creatorName: string }>();

  for (const s of seeds) {
    totalWeight += s.weight;
    weightedBpm += s.chart.bpm * s.weight;
    weightedLevel += s.chart.levelRating * s.weight;
    weightedNps += computeChartNps(s.chart) * s.weight;
    weightedHoldRatio += computeHoldRatio(s.chart) * s.weight;

    keyAffinity.set(s.chart.keyCount, (keyAffinity.get(s.chart.keyCount) ?? 0) + s.weight);

    const artistKey = (s.chart.song?.artist || '').trim().toLowerCase();
    if (artistKey) {
      const prev = artistAffinity.get(artistKey);
      artistAffinity.set(artistKey, {
        weight: (prev?.weight ?? 0) + s.weight,
        seedTitle: prev?.seedTitle ?? s.chart.title,
      });
    }

    if (s.chart.creatorId) {
      const prev = creatorAffinity.get(s.chart.creatorId);
      creatorAffinity.set(s.chart.creatorId, {
        weight: (prev?.weight ?? 0) + s.weight,
        creatorName: s.chart.creatorName,
      });
    }

    for (const tag of extractChartFeatureTags(s.chart)) {
      if (tag === 'official' || tag === 'community') continue;
      tagAffinity.set(tag, (tagAffinity.get(tag) ?? 0) + s.weight);
    }

    if (s.record) {
      accSum += s.record.accuracy * s.weight;
      clearRateSum += (s.record.cleared && !s.record.failed ? 1 : 0) * s.weight;
      accWeight += s.weight;
    }
  }

  const avgBpm = totalWeight > 0 ? Math.round(weightedBpm / totalWeight) : 132;
  const baseLevel =
    totalWeight > 0
      ? weightedLevel / totalWeight
      : Math.max(4, Math.min(15, 4 + Math.floor(playerLevel * 0.85)));
  const avgNps = totalWeight > 0 ? weightedNps / totalWeight : 2.8;
  const avgHoldRatio = totalWeight > 0 ? weightedHoldRatio / totalWeight : 0.16;
  const avgAcc = accWeight > 0 ? accSum / accWeight : 91;
  const clearRate = accWeight > 0 ? clearRateSum / accWeight : 0.85;

  let levelShift = 0;
  let skillDirectiveLabel = '적정 난이도 밸런스 매칭';
  if (!personalizationEnabled) {
    skillDirectiveLabel = '개인화 꺼짐 · 품질 및 최신 다양성 기준 추천';
  } else if (accWeight > 0) {
    if (avgAcc >= 96.2 && clearRate >= 0.9) {
      levelShift = 1.6;
      skillDirectiveLabel = '고정확도 달성 · 한 단계 상위 채보 추천';
    } else if (avgAcc >= 92 && clearRate >= 0.75) {
      levelShift = 0.5;
      skillDirectiveLabel = '안정권 실력 · 유사 레벨 & 패턴 확장';
    } else if (clearRate < 0.5 || avgAcc < 80) {
      levelShift = -1.6;
      skillDirectiveLabel = '콤보 안정화 · 부담 없는 빌드업 추천';
    }
  } else {
    skillDirectiveLabel = '레벨 맞춤 입문 & 인기 채보 추천';
  }

  const targetLevel = Math.max(2, Math.min(20, baseLevel + levelShift));
  const dominantKey: KeyCount =
    totalWeight > 0
      ? (Array.from(keyAffinity.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? preferredKeyCount)
      : preferredKeyCount;

  const sortedTopTags = Array.from(tagAffinity.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([t]) => t);

  const uniqueSeedTitles = Array.from(new Set(seeds.map((s) => s.chart.title))).slice(0, 3);
  const focusedSeedTitle =
    focusSeedChartId && chartById.get(focusSeedChartId)
      ? chartById.get(focusSeedChartId)!.title
      : null;

  const maxTagWeight = Math.max(0.001, ...Array.from(tagAffinity.values()));

  const prelimItems: RecommendedChartItem[] = eligibleCharts.map((chart, index) => {
    const reasons: Array<{ weight: number; text: string; seedTitle?: string }> = [];

    let closestSeed: WeightedSeed | null = null;
    let bestPairSim = -1;
    for (const s of seeds) {
      if (s.chart.id === chart.id) continue;
      const bpmDist = harmonicBpmDistance(chart.bpm, s.chart.bpm);
      const bpmSim = Math.exp(-(bpmDist * bpmDist) / (2 * 24 * 24));
      const sTags = new Set(extractChartFeatureTags(s.chart));
      const cTags = extractChartFeatureTags(chart).filter(
        (t) => t !== 'official' && t !== 'community'
      );
      const sharedCount = cTags.filter((t) => sTags.has(t)).length;
      const pairSim = (bpmSim * 0.55 + Math.min(1, sharedCount / 2) * 0.45) * s.weight;
      if (pairSim > bestPairSim) {
        bestPairSim = pairSim;
        closestSeed = s;
      }
    }

    // A. Content Similarity (BPM + NPS/Hold Pattern, 0..34)
    const bpmDist = closestSeed
      ? Math.min(
          harmonicBpmDistance(chart.bpm, avgBpm),
          harmonicBpmDistance(chart.bpm, closestSeed.chart.bpm)
        )
      : harmonicBpmDistance(chart.bpm, avgBpm);
    const bpmScore = personalizationEnabled
      ? 22 * Math.exp(-(bpmDist * bpmDist) / (2 * 22 * 22))
      : 10;

    if (personalizationEnabled && bpmScore >= 16) {
      reasons.push({
        weight: bpmScore,
        text: closestSeed
          ? `최근 플레이한 「${closestSeed.chart.title}」과 비슷한 템포 (${chart.bpm} BPM)`
          : `선호 템포와 비슷해요 (${chart.bpm} BPM)`,
        seedTitle: closestSeed?.chart.title,
      });
    }

    const chartNps = computeChartNps(chart);
    const npsDist = Math.abs(chartNps - avgNps);
    const holdDist = Math.abs(computeHoldRatio(chart) - avgHoldRatio);
    const patternScore = personalizationEnabled
      ? 8 * Math.exp(-(npsDist * npsDist) / (2 * 1.6 * 1.6)) +
        4 * Math.exp(-(holdDist * holdDist) / (2 * 0.22 * 0.22))
      : 6;

    if (personalizationEnabled && patternScore >= 9.4) {
      reasons.push({
        weight: patternScore + 3,
        text: `비슷한 노트 밀도의 채보예요 (${chartNps.toFixed(1)} NPS)`,
      });
    }

    const contentSimilarity = Math.round((bpmScore + patternScore) * 10) / 10;

    // B. User Preference Match (Tags + Key Mode + Artist/Creator/Follow, 0..42)
    const chartTags = extractChartFeatureTags(chart).filter(
      (t) => t !== 'official' && t !== 'community'
    );
    let tagScoreRaw = 0;
    const matchedTags: string[] = [];
    for (const t of chartTags) {
      const w = tagAffinity.get(t) ?? 0;
      if (w > 0) {
        tagScoreRaw += w / maxTagWeight;
        matchedTags.push(t);
      }
    }
    const tagScore =
      personalizationEnabled && tagAffinity.size > 0
        ? Math.min(22, tagScoreRaw * 14)
        : Math.min(10, chartTags.length * 2.5);

    if (personalizationEnabled && matchedTags.length > 0) {
      reasons.push({
        weight: tagScore + 4,
        text: `즐겨 플레이한 장르와 관련 있어요 (#${matchedTags.slice(0, 2).join(' · #')})`,
      });
    }

    const keyScore =
      chart.keyCount === dominantKey
        ? 11
        : (keyAffinity.get(chart.keyCount) ?? 0) > 0
          ? 6
          : 2.5;

    let creatorArtistScore = 0;
    if (personalizationEnabled) {
      const artistKey = (chart.song?.artist || '').trim().toLowerCase();
      if (artistKey && artistAffinity.has(artistKey) && closestSeed?.chart.songId !== chart.songId) {
        creatorArtistScore += 5;
        reasons.push({
          weight: 19,
          text: `최근 플레이한 ${chart.song?.artist}의 다른 트랙이에요`,
        });
      }
      if (creatorAffinity.has(chart.creatorId) && !isOfficialChart(chart)) {
        creatorArtistScore += 4.5;
        reasons.push({
          weight: 18,
          text: `플레이했던 제작자 ${chart.creatorName}의 채보예요`,
        });
      }
      if (followedSet.has(chart.creatorId)) {
        creatorArtistScore += 6;
        reasons.push({
          weight: 22,
          text: `팔로우 중인 제작자 ${chart.creatorName}의 채보예요`,
        });
      }
    }
    const preferenceMatch = Math.round((tagScore + keyScore + Math.min(9, creatorArtistScore)) * 10) / 10;

    // C. Difficulty Match (0..20)
    const levelDist = Math.abs(chart.levelRating - targetLevel);
    const difficultyMatch =
      Math.round(20 * Math.exp(-(levelDist * levelDist) / (2 * 3.1 * 3.1)) * 10) / 10;

    if (difficultyMatch >= 15) {
      reasons.push({
        weight: difficultyMatch,
        text:
          levelShift > 1
            ? `현재 실력에서 한 단계 도전하기 좋은 Lv.${chart.levelRating} 채보예요`
            : `비슷한 난이도의 추천 채보예요 (Lv.${chart.levelRating})`,
      });
    }

    // D. Quality Signal (damped log engagement + note completeness gate, 0..10)
    const qualityPass = passesQualityGate(chart);
    const engagementLog = Math.min(
      7,
      Math.log1p(chart.playCount * 0.35 + chart.likeCount * 2.4 + chart.favoriteCount * 2.2) * 1.25
    );
    const qualitySignal = Math.round(((qualityPass ? 3 : -6) + engagementLog) * 10) / 10;

    // E. Freshness & Unplayed Discovery (prevents old popular monopoly, -28..+14)
    const ageDays = Math.max(
      0,
      (Date.now() - new Date(chart.createdAt).getTime()) / (1000 * 60 * 60 * 24)
    );
    let freshness = 0;
    if (qualityPass && ageDays <= 14) {
      freshness += Math.round((7 * Math.exp(-ageDays / 10)) * 10) / 10;
      if (ageDays <= 7) {
        reasons.push({
          weight: 16.5,
          text: isOfficialChart(chart)
            ? '새롭게 등록된 공식 오리지널 채보예요'
            : '새롭게 등록된 검증 채보예요',
        });
      }
    }

    if (focusSeedChartId === chart.id) {
      freshness -= 35;
    } else if (veryRecentChartIds.has(chart.id)) {
      freshness -= 20;
    } else if (recentlyPlayedChartIds.has(chart.id)) {
      freshness -= 9;
    } else if (playedSongIds.has(chart.songId)) {
      freshness += 4;
      reasons.push({
        weight: 17,
        text: '최근 즐긴 곡의 아직 안 해본 난이도예요',
      });
    } else if (qualityPass) {
      freshness += 8;
    }

    const jitter =
      jitterSeed === 0
        ? 0
        : (((Math.sin((index + 1) * 12.9898 + jitterSeed * 78.233) * 43758.5453) % 1) + 1) %
            1 *
          4;

    const rawScore =
      contentSimilarity + preferenceMatch + difficultyMatch + qualitySignal + freshness + jitter;
    const matchPercent = Math.max(64, Math.min(99, Math.round(51 + rawScore * 0.43)));

    reasons.sort((a, b) => b.weight - a.weight);
    const orderedReasonTexts = Array.from(new Set(reasons.map((r) => r.text)));
    const fallbackReason = !personalizationEnabled
      ? isOfficialChart(chart)
        ? '인증된 공식 오리지널 추천 채보예요'
        : `${chart.creatorName} 제작자의 추천 채보예요`
      : hasRecentHistory && closestSeed
        ? `최근 플레이한 「${closestSeed.chart.title}」과 비슷해요`
        : `${dominantKey}K · Lv.${chart.levelRating} 추천 채보예요`;

    return {
      chart,
      rawScore: Math.round(rawScore * 100) / 100,
      matchPercent,
      primaryReason: orderedReasonTexts[0] ?? fallbackReason,
      reasons: orderedReasonTexts.length > 0 ? orderedReasonTexts.slice(0, 3) : [fallbackReason],
      seedTitle: closestSeed?.chart.title,
      breakdown: {
        contentSimilarity,
        preferenceMatch,
        difficultyMatch,
        qualitySignal,
        freshness: Math.round(freshness * 10) / 10,
        diversityAdjustment: 0,
      },
    };
  });

  prelimItems.sort((a, b) => b.rawScore - a.rawScore);

  // Apply diversity & anti-monopoly re-ranking
  const items = applyRecommendationDiversity(prelimItems);

  const byChartId = new Map<string, RecommendedChartItem>();
  for (const item of items) {
    byChartId.set(item.chart.id, item);
  }

  return {
    profile: {
      personalizationEnabled,
      hasRecentHistory,
      analyzedPlayCount: validRecords.length,
      seedTitles: uniqueSeedTitles,
      focusedSeedTitle,
      targetBpm: avgBpm,
      targetLevelMin: Math.max(1, Math.round(targetLevel - 2)),
      targetLevelMax: Math.min(20, Math.round(targetLevel + 2)),
      preferredKeyCount: dominantKey,
      topTags: sortedTopTags,
      averageRecentAccuracy: Math.round(avgAcc * 10) / 10,
      skillDirectiveLabel,
      dismissedCount: dismissedSet.size + mutedCreatorSet.size,
    },
    items,
    byChartId,
  };
}

/**
 * Song Detail Page: Similar Songs (distinct songId) based on content features.
 */
export function getSimilarSongsForDetail(
  target: Chart,
  allCharts: Chart[],
  limit = 4
): RecommendedChartItem[] {
  const bundle = buildPersonalizedRecommendations({
    charts: allCharts.filter((c) => c.songId !== target.songId),
    recentRecords: [],
    likedIds: [target.id],
    preferredKeyCount: target.keyCount,
    focusSeedChartId: target.id,
  });

  // Ensure target itself is used as seed even though filtered from output
  const targetTags = new Set(extractChartFeatureTags(target));
  const targetNps = computeChartNps(target);

  const scored = allCharts
    .filter((c) => c.songId !== target.songId && passesQualityGate(c))
    .map((c) => {
      const bpmDist = harmonicBpmDistance(c.bpm, target.bpm);
      const bpmSim = 26 * Math.exp(-(bpmDist * bpmDist) / (2 * 22 * 22));
      const cTags = extractChartFeatureTags(c).filter((t) => t !== 'official' && t !== 'community');
      const shared = cTags.filter((t) => targetTags.has(t));
      const tagSim = Math.min(24, shared.length * 10);
      const lvlSim = 18 * Math.exp(-Math.pow(c.levelRating - target.levelRating, 2) / 18);
      const keySim = c.keyCount === target.keyCount ? 12 : 4;
      const npsSim = 10 * Math.exp(-Math.pow(computeChartNps(c) - targetNps, 2) / 4);
      const raw = bpmSim + tagSim + lvlSim + keySim + npsSim;
      const reasons: string[] = [];
      if (bpmDist <= 14) reasons.push(`비슷한 템포 (${c.bpm} BPM)`);
      if (shared.length > 0) reasons.push(`공통 태그 #${shared.slice(0, 2).join(' · #')}`);
      if (Math.abs(c.levelRating - target.levelRating) <= 2) {
        reasons.push(`유사 난이도 (Lv.${c.levelRating})`);
      }
      const primaryReason = reasons[0] ?? `${c.keyCount}K · ${c.bpm} BPM 추천 곡`;
      return {
        chart: c,
        rawScore: raw,
        matchPercent: Math.max(66, Math.min(99, Math.round(52 + raw * 0.5))),
        primaryReason,
        reasons: reasons.length > 0 ? reasons : [primaryReason],
        breakdown: {
          contentSimilarity: Math.round((bpmSim + npsSim) * 10) / 10,
          preferenceMatch: tagSim + keySim,
          difficultyMatch: Math.round(lvlSim * 10) / 10,
          qualitySignal: 5,
          freshness: 0,
          diversityAdjustment: 0,
        },
      };
    })
    .sort((a, b) => b.rawScore - a.rawScore);

  const diversified = applyRecommendationDiversity(scored);
  return (diversified.length > 0 ? diversified : bundle.items).slice(0, limit);
}

/**
 * Song Detail Page: Picks the single best sibling difficulty for the user's current skill level.
 */
export function getRecommendedSiblingChartId(
  siblingCharts: Chart[],
  recentRecords: PlayResult[],
  playerLevel: number
): string | null {
  if (siblingCharts.length <= 1) return null;
  const recentSample = recentRecords.slice(0, 10);
  let targetRating = Math.max(4, Math.min(16, 4 + Math.floor(playerLevel * 0.9)));
  if (recentSample.length > 0) {
    const avgAcc = recentSample.reduce((s, r) => s + r.accuracy, 0) / recentSample.length;
    const avgDiff =
      recentSample.reduce((s, r) => {
        const base =
          r.difficulty === 'easy' ? 5 : r.difficulty === 'normal' ? 9 : r.difficulty === 'hard' ? 14 : 18;
        return s + base;
      }, 0) / recentSample.length;
    targetRating = avgAcc >= 95 ? avgDiff + 1.5 : avgAcc < 78 ? avgDiff - 1.5 : avgDiff;
  }

  let best = siblingCharts[0];
  let bestDist = Infinity;
  for (const ch of siblingCharts) {
    const d = Math.abs(ch.levelRating - targetRating);
    if (d < bestDist) {
      bestDist = d;
      best = ch;
    }
  }
  return best?.id ?? null;
}

/**
 * Result Screen: Next Challenge & Similar Difficulty Picks based on just-finished PlayResult.
 */
export function getPostPlayRecommendations(opts: {
  result: PlayResult;
  allCharts: Chart[];
  dismissedChartIds?: string[];
  limit?: number;
}): Array<{ chart: Chart; badge: string; reason: string }> {
  const { result, allCharts, dismissedChartIds = [], limit = 3 } = opts;
  const dismissed = new Set(dismissedChartIds);
  const current = allCharts.find((c) => c.id === result.chartId);
  const curLevel =
    current?.levelRating ??
    (result.difficulty === 'easy'
      ? 5
      : result.difficulty === 'normal'
        ? 9
        : result.difficulty === 'hard'
          ? 14
          : 18);
  const curBpm = current?.bpm ?? 132;

  const targetDelta =
    result.cleared && !result.failed && result.accuracy >= 95
      ? 2
      : result.cleared && !result.failed && result.accuracy >= 86
        ? 0
        : -2;
  const desiredLevel = Math.max(2, Math.min(20, curLevel + targetDelta));

  const candidates = allCharts
    .filter((c) => c.id !== result.chartId && !dismissed.has(c.id) && passesQualityGate(c))
    .map((c) => {
      const levelDist = Math.abs(c.levelRating - desiredLevel);
      const bpmDist = harmonicBpmDistance(c.bpm, curBpm);
      const sameKeyBonus = c.keyCount === result.keyCount ? 14 : 0;
      const diffSongBonus = c.songId !== result.songId ? 6 : 2;
      const score =
        28 * Math.exp(-(levelDist * levelDist) / 9) +
        18 * Math.exp(-(bpmDist * bpmDist) / (2 * 26 * 26)) +
        sameKeyBonus +
        diffSongBonus;

      const badge =
        c.levelRating > curLevel
          ? '다음 단계 도전'
          : c.levelRating < curLevel
            ? '안정권 빌드업'
            : '비슷한 난이도';
      const reason =
        c.songId === result.songId
          ? `같은 곡의 ${c.keyCount}K · Lv.${c.levelRating} 채보`
          : `${c.keyCount}K · Lv.${c.levelRating} · ${c.bpm} BPM`;
      return { chart: c, score, badge, reason };
    })
    .sort((a, b) => b.score - a.score);

  const out: Array<{ chart: Chart; badge: string; reason: string }> = [];
  const usedSongs = new Set<string>();
  for (const cand of candidates) {
    if (usedSongs.has(cand.chart.songId) && candidates.length > limit * 2) continue;
    usedSongs.add(cand.chart.songId);
    out.push({ chart: cand.chart, badge: cand.badge, reason: cand.reason });
    if (out.length >= limit) break;
  }
  return out;
}

const DIFF_ORDER: Record<DifficultyKey, number> = {
  easy: 0,
  normal: 1,
  hard: 2,
  expert: 3,
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getSongGroupKey(c: Chart): string {
  if (isOfficialChart(c)) {
    return `official::${c.songId || c.youtubeId || c.title.trim().toLowerCase()}`;
  }
  const songPart = UUID_RE.test(c.songId)
    ? `song:${c.songId}`
    : c.youtubeId || c.songId || c.title.trim().toLowerCase();
  return `creator::${c.creatorId}::${songPart}`;
}

export function groupChartsIntoSongSets(opts: {
  charts: Chart[];
  recommendationMap?: Map<string, RecommendedChartItem>;
  relevanceMap?: Map<string, number>;
}): SongGroupItem[] {
  const { charts, recommendationMap, relevanceMap } = opts;
  const groups = new Map<string, Chart[]>();

  for (const c of charts) {
    const groupKey = getSongGroupKey(c);
    const bucket = groups.get(groupKey);
    if (bucket) bucket.push(c);
    else groups.set(groupKey, [c]);
  }

  const result: SongGroupItem[] = [];
  for (const [groupId, list] of groups.entries()) {
    const sortedCharts = [...list].sort(
      (a, b) =>
        a.keyCount - b.keyCount ||
        DIFF_ORDER[a.difficulty] - DIFF_ORDER[b.difficulty] ||
        a.levelRating - b.levelRating
    );

    let representative = sortedCharts[Math.floor((sortedCharts.length - 1) / 2)] ?? sortedCharts[0];
    let bestRec: RecommendedChartItem | undefined;
    let bestRel = 0;

    for (const c of sortedCharts) {
      const rec = recommendationMap?.get(c.id);
      if (rec && (!bestRec || rec.rawScore > bestRec.rawScore)) {
        bestRec = rec;
        representative = c;
      }
      const rel = relevanceMap?.get(c.id) ?? 0;
      if (rel > bestRel) {
        bestRel = rel;
        if (!bestRec) representative = c;
      }
    }

    const npsValues = sortedCharts.map(computeChartNps);
    const levels = sortedCharts.map((c) => c.levelRating);
    const keyCounts = Array.from(new Set(sortedCharts.map((c) => c.keyCount))).sort(
      (a, b) => a - b
    ) as KeyCount[];

    let totalPlays = 0;
    let totalLikes = 0;
    let latestMs = 0;
    let latestCreatedAt = representative.createdAt;
    for (const c of sortedCharts) {
      totalPlays += c.playCount;
      totalLikes += c.likeCount;
      const ms = new Date(c.createdAt).getTime();
      if (Number.isFinite(ms) && ms >= latestMs) {
        latestMs = ms;
        latestCreatedAt = c.createdAt;
      }
    }

    result.push({
      groupId,
      representative,
      charts: sortedCharts,
      title: resolveSongGroupMainTitle(sortedCharts),
      artist: representative.song?.artist || representative.creatorName,
      creatorId: representative.creatorId,
      creatorName: representative.creatorName,
      isOfficial: isOfficialChart(representative),
      isBuiltin: isOfficialChart(representative),
      durationSec: Math.max(1, representative.endTimeSec - representative.startTimeSec),
      keyCounts,
      minLevel: Math.min(...levels),
      maxLevel: Math.max(...levels),
      minNps: Math.min(...npsValues),
      maxNps: Math.max(...npsValues),
      totalPlays,
      totalLikes,
      latestCreatedAt,
      relevanceScore: bestRel,
      recommendation: bestRec,
    });
  }

  return result;
}

/**
 * Bayesian-damped, quality-gated, time-decayed Trending scorer (separates Trending from raw cumulative plays).
 */
export function scorePopularGroup(group: SongGroupItem, period: PopularPeriod): number {
  const ageHours = Math.max(
    1,
    (Date.now() - new Date(group.latestCreatedAt).getTime()) / (1000 * 60 * 60)
  );
  const qualityGate = group.representative.noteCount >= 10 ? 1.0 : 0.25;
  const rawInteractions = group.totalPlays + group.totalLikes * 3;
  // Confidence damping so 1 play + 1 like has lower statistical confidence than sustained activity
  const confidence = rawInteractions / (rawInteractions + 5);
  const baseEngagement =
    (group.totalPlays * 1.15 + group.totalLikes * 4.2 + (group.isBuiltin ? 4 : 8)) *
    (0.42 + 0.58 * confidence) *
    qualityGate;

  if (period === 'realtime') {
    return baseEngagement / Math.pow(ageHours + 6, 0.36);
  }
  if (period === 'today') {
    const recencyBoost = ageHours <= 36 ? 2.15 : ageHours <= 96 ? 1.35 : 0.82;
    return (baseEngagement * recencyBoost) / Math.pow(ageHours + 12, 0.18);
  }
  if (period === 'week') {
    const weekBoost = ageHours <= 24 * 7 ? 1.65 : 0.92;
    return baseEngagement * weekBoost + group.totalLikes * 1.8;
  }
  if (period === 'month') {
    return (group.totalPlays * 1.3 + group.totalLikes * 4.5) * qualityGate;
  }
  // 'rising' (급상승): strongly favors high engagement velocity relative to age
  const likeVelocity = (group.totalLikes + 1.5) / Math.max(4, group.totalPlays + 4);
  return (baseEngagement * (1 + likeVelocity * 2.4)) / Math.pow(ageHours + 4, 0.52);
}
