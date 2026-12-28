import type { Chart, KeyCount, PlayResult } from '../types/game';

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
}

export interface RecommendedChartItem {
  chart: Chart;
  rawScore: number;
  matchPercent: number;
  primaryReason: string;
  reasons: string[];
  seedTitle?: string;
}

export interface TasteProfileSummary {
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

const CHOSUNG_LIST = [
  'ㄱ',
  'ㄲ',
  'ㄴ',
  'ㄷ',
  'ㄸ',
  'ㄹ',
  'ㅁ',
  'ㅂ',
  'ㅃ',
  'ㅅ',
  'ㅆ',
  'ㅇ',
  'ㅈ',
  'ㅉ',
  'ㅊ',
  'ㅋ',
  'ㅌ',
  'ㅍ',
  'ㅎ',
] as const;

/**
 * Extracts Hangul initial consonants (초성) so Korean users can search e.g. "ㅂㅂㅂ" or "ㅇㄹ".
 */
export function extractHangulChosung(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i) - 0xac00;
    if (code >= 0 && code < 11172) {
      const chosungIdx = Math.floor(code / 588);
      out += CHOSUNG_LIST[chosungIdx] ?? text[i];
    } else {
      out += text[i].toLowerCase();
    }
  }
  return out;
}

function isChosungOnlyQuery(token: string): boolean {
  return /^[ㄱ-ㅎ]+$/.test(token);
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
  if (scope === 'official') return Boolean(chart.isBuiltin || chart.source === 'builtin');
  if (scope === 'ai') return chart.source === 'ai' || chart.source === 'dsp';
  if (scope === 'community') return !chart.isBuiltin && chart.source !== 'builtin';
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
  if (chart.isBuiltin || chart.source === 'builtin') raw.add('official');
  else raw.add('community');
  return Array.from(raw);
}

/**
 * Multi-signal search relevance scorer supporting title, artist, creator, tags,
 * Hangul Chosung (초성), BPM numbers, key mode ("4k", "6k"), and source keywords.
 * Returns 0 when the chart does not match the query.
 */
export function scoreSearchRelevance(chart: Chart, rawQuery: string): number {
  const trimmed = rawQuery.trim().toLowerCase();
  if (!trimmed) return 1;

  const title = chart.title.toLowerCase();
  const artist = (chart.song?.artist || '').toLowerCase();
  const creator = chart.creatorName.toLowerCase();
  const desc = (chart.description || '').toLowerCase();
  const tags = extractChartFeatureTags(chart);
  const titleChosung = extractHangulChosung(chart.title);
  const artistChosung = extractHangulChosung(chart.song?.artist || '');

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  let totalScore = 0;

  // Full phrase bonuses
  if (title === trimmed) totalScore += 150;
  else if (title.startsWith(trimmed)) totalScore += 95;
  else if (title.includes(trimmed)) totalScore += 60;

  if (artist === trimmed) totalScore += 110;
  else if (artist.startsWith(trimmed)) totalScore += 75;
  else if (artist.includes(trimmed)) totalScore += 48;

  if (creator === trimmed) totalScore += 95;
  else if (creator.includes(trimmed)) totalScore += 45;

  for (const token of tokens) {
    let tokenScore = 0;

    if (isChosungOnlyQuery(token)) {
      if (titleChosung.startsWith(token)) tokenScore = Math.max(tokenScore, 82);
      else if (titleChosung.includes(token)) tokenScore = Math.max(tokenScore, 56);
      if (artistChosung.includes(token)) tokenScore = Math.max(tokenScore, 46);
    }

    if (title === token) tokenScore = Math.max(tokenScore, 100);
    else if (title.startsWith(token)) tokenScore = Math.max(tokenScore, 78);
    else if (
      title
        .split(/[\s\-_()[\]/]+/)
        .some((word) => word.startsWith(token))
    ) {
      tokenScore = Math.max(tokenScore, 66);
    } else if (title.includes(token)) {
      tokenScore = Math.max(tokenScore, 48);
    }

    if (artist.startsWith(token)) tokenScore = Math.max(tokenScore, 64);
    else if (artist.includes(token)) tokenScore = Math.max(tokenScore, 44);

    if (creator.startsWith(token)) tokenScore = Math.max(tokenScore, 58);
    else if (creator.includes(token)) tokenScore = Math.max(tokenScore, 40);

    const cleanTagToken = token.replace(/^#/, '');
    if (cleanTagToken) {
      if (tags.some((t) => t === cleanTagToken)) tokenScore = Math.max(tokenScore, 62);
      else if (tags.some((t) => t.includes(cleanTagToken))) tokenScore = Math.max(tokenScore, 38);
    }

    if (desc.includes(token)) tokenScore = Math.max(tokenScore, 22);

    // Key mode token ("4k", "6k", "7k", "8k", "4키")
    const keyMatch = token.match(/^([4678])(?:k|key|키)$/);
    if (keyMatch && Number(keyMatch[1]) === chart.keyCount) {
      tokenScore = Math.max(tokenScore, 55);
    }

    // BPM token ("172", "172bpm")
    const bpmMatch = token.match(/^(\d{2,3})(?:bpm)?$/);
    if (bpmMatch) {
      const targetBpm = Number(bpmMatch[1]);
      if (Math.abs(chart.bpm - targetBpm) <= 3) {
        tokenScore = Math.max(tokenScore, 52);
      }
    }

    // Source / difficulty Korean & English aliases
    if (
      (['오리지널', '공식', 'official', 'builtin'].includes(token) &&
        (chart.isBuiltin || chart.source === 'builtin')) ||
      (['커뮤니티', '유저', '플레이어', 'community', 'custom'].includes(token) &&
        !chart.isBuiltin &&
        chart.source !== 'builtin') ||
      (['ai', '제미나이', 'gemini'].includes(token) &&
        (chart.source === 'ai' || chart.source === 'dsp'))
    ) {
      tokenScore = Math.max(tokenScore, 45);
    }

    if (
      (['쉬움', 'easy'].includes(token) && chart.difficulty === 'easy') ||
      (['보통', 'normal'].includes(token) && chart.difficulty === 'normal') ||
      (['어려움', 'hard'].includes(token) && chart.difficulty === 'hard') ||
      (['전문가', '익스퍼트', 'expert'].includes(token) && chart.difficulty === 'expert')
    ) {
      tokenScore = Math.max(tokenScore, 45);
    }

    // Multi-token queries behave as AND: every token must match at least one field
    if (tokenScore === 0) {
      return 0;
    }
    totalScore += tokenScore;
  }

  return totalScore;
}

function harmonicBpmDistance(bpmA: number, bpmB: number): number {
  const direct = Math.abs(bpmA - bpmB);
  const half = Math.abs(bpmA * 2 - bpmB);
  const dbl = Math.abs(bpmA - bpmB * 2);
  return Math.min(direct, half * 0.85 + 6, dbl * 0.85 + 6);
}

/**
 * 8-Factor Personalized Rhythm Game Recommendation Engine.
 * Analyzes the user's recently played songs (BPM, genre tags, key mode, note density,
 * recent accuracy/clear performance, artist/creator affinity, and discovery freshness)
 * to recommend similar Official & Player-Created charts with transparent explanations.
 */
export function buildPersonalizedRecommendations(opts: {
  charts: Chart[];
  recentRecords: PlayResult[];
  likedIds?: string[];
  favoriteIds?: string[];
  followedCreatorIds?: string[];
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
    preferredKeyCount = 4,
    playerLevel = 1,
    focusSeedChartId = null,
    jitterSeed = 0,
  } = opts;

  const chartById = new Map<string, Chart>();
  for (const c of charts) chartById.set(c.id, c);

  const likedSet = new Set(likedIds);
  const favSet = new Set(favoriteIds);
  const followedSet = new Set(followedCreatorIds);

  // Build weighted seed records from recent play history
  interface WeightedSeed {
    chart: Chart;
    record?: PlayResult;
    weight: number;
  }

  const seeds: WeightedSeed[] = [];
  const recentlyPlayedChartIds = new Set<string>();
  const veryRecentChartIds = new Set<string>();
  const playedSongIds = new Set<string>();

  const validRecords = recentRecords.slice(0, 14);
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

  // If focusSeedChartId wasn't in validRecords (e.g. selected directly), still allow it as seed
  if (focusSeedChartId && seeds.length === 0) {
    const directSeed = chartById.get(focusSeedChartId);
    if (directSeed) {
      seeds.push({ chart: directSeed, weight: 1.5 });
    }
  }

  // Cold-start fallback if user has no matching recent records yet: infer from favorites/likes
  const hasRecentHistory = validRecords.length > 0 && seeds.length > 0;
  if (seeds.length === 0) {
    const fallbackFavs = [...favoriteIds, ...likedIds]
      .map((id) => chartById.get(id))
      .filter((c): c is Chart => Boolean(c))
      .slice(0, 5);
    fallbackFavs.forEach((c, idx) => {
      seeds.push({ chart: c, weight: Math.pow(0.88, idx) });
    });
  }

  // Aggregate Player Taste DNA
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

  // Adaptive skill shift based on recent accuracy & clear rate
  let levelShift = 0;
  let skillDirectiveLabel = '적정 난이도 밸런스 매칭';
  if (accWeight > 0) {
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

  // Score every candidate chart
  const items: RecommendedChartItem[] = charts.map((chart, index) => {
    const reasons: Array<{ weight: number; text: string; seedTitle?: string }> = [];

    // Find closest individual seed song for personalized explanation ("「X」와 비슷한...")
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

    // 1. BPM Tempo Proximity (0..24)
    const bpmDist = closestSeed
      ? Math.min(
          harmonicBpmDistance(chart.bpm, avgBpm),
          harmonicBpmDistance(chart.bpm, closestSeed.chart.bpm)
        )
      : harmonicBpmDistance(chart.bpm, avgBpm);
    const bpmScore = 24 * Math.exp(-(bpmDist * bpmDist) / (2 * 22 * 22));
    if (bpmScore >= 17.5) {
      reasons.push({
        weight: bpmScore,
        text: closestSeed
          ? `「${closestSeed.chart.title}」과 유사한 템포 (${chart.bpm} BPM)`
          : `선호 템포 일치 (${chart.bpm} BPM)`,
        seedTitle: closestSeed?.chart.title,
      });
    }

    // 2. Genre / Tag / Synth Style Overlap (0..26)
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
      tagAffinity.size > 0 ? Math.min(26, tagScoreRaw * 16) : Math.min(12, chartTags.length * 3);
    if (matchedTags.length > 0) {
      reasons.push({
        weight: tagScore + 3,
        text: `선호 스타일 #${matchedTags.slice(0, 2).join(' · #')}`,
        seedTitle: closestSeed?.chart.title,
      });
    }

    // 3. Adaptive Skill & Level Fit (0..22)
    const levelDist = Math.abs(chart.levelRating - targetLevel);
    const skillScore = 22 * Math.exp(-(levelDist * levelDist) / (2 * 3.1 * 3.1));
    if (skillScore >= 16) {
      reasons.push({
        weight: skillScore,
        text:
          levelShift > 1
            ? `실력 상승 도전 (Lv.${chart.levelRating})`
            : `적정 난이도 매칭 (Lv.${chart.levelRating})`,
      });
    }

    // 4. Key Mode Affinity (0..14)
    const keyScore =
      chart.keyCount === dominantKey
        ? 14
        : (keyAffinity.get(chart.keyCount) ?? 0) > 0
          ? 8
          : 3;

    // 5. Note Density (NPS) & Hold Character Similarity (0..12)
    const chartNps = computeChartNps(chart);
    const npsDist = Math.abs(chartNps - avgNps);
    const holdDist = Math.abs(computeHoldRatio(chart) - avgHoldRatio);
    const patternScore =
      8 * Math.exp(-(npsDist * npsDist) / (2 * 1.6 * 1.6)) +
      4 * Math.exp(-(holdDist * holdDist) / (2 * 0.22 * 0.22));
    if (patternScore >= 9.5) {
      reasons.push({
        weight: patternScore + 4,
        text: `비슷한 노트 밀도 (${chartNps.toFixed(1)} NPS)`,
      });
    }

    // 6. Artist & Creator & Following Affinity (0..12)
    let creatorArtistScore = 0;
    const artistKey = (chart.song?.artist || '').trim().toLowerCase();
    const artistHit = artistKey ? artistAffinity.get(artistKey) : undefined;
    if (artistHit && closestSeed?.chart.songId !== chart.songId) {
      creatorArtistScore += 7;
      reasons.push({
        weight: 21,
        text: `최근 플레이한 ${chart.song?.artist}의 다른 트랙`,
      });
    }
    const creatorHit = creatorAffinity.get(chart.creatorId);
    if (creatorHit && !chart.isBuiltin) {
      creatorArtistScore += 6;
      reasons.push({
        weight: 20,
        text: `플레이했던 제작자 ${chart.creatorName}의 채보`,
      });
    }
    if (followedSet.has(chart.creatorId)) {
      creatorArtistScore += 6;
      reasons.push({
        weight: 22,
        text: `팔로우 중인 제작자 ${chart.creatorName}`,
      });
    }
    creatorArtistScore = Math.min(12, creatorArtistScore);

    // 7. Discovery & Freshness Adjustment
    let discoveryDelta = 0;
    const isFocusSelf = focusSeedChartId === chart.id;
    if (isFocusSelf) {
      discoveryDelta = -35;
    } else if (veryRecentChartIds.has(chart.id)) {
      discoveryDelta = -20;
    } else if (recentlyPlayedChartIds.has(chart.id)) {
      discoveryDelta = -9;
    } else if (playedSongIds.has(chart.songId)) {
      // Unplayed difficulty of a song the user already enjoyed!
      discoveryDelta = 5;
      reasons.push({
        weight: 18,
        text: '최근 즐긴 곡의 미플레이 난이도 도전',
      });
    } else {
      // Brand-new song discovery bonus
      discoveryDelta = 11;
    }

    // 8. Community Quality & Engagement Prior (0..6)
    const popularityPrior = Math.min(
      6,
      Math.log1p(chart.playCount * 0.4 + chart.likeCount * 2.2 + chart.favoriteCount * 2) * 1.15
    );

    // Deterministic micro-jitter when user clicks Refresh (↻) so recommendations breathe naturally
    const jitter =
      jitterSeed === 0
        ? 0
        : (((Math.sin((index + 1) * 12.9898 + jitterSeed * 78.233) * 43758.5453) % 1) + 1) %
            1 *
          4.5;

    const rawScore =
      bpmScore +
      tagScore +
      skillScore +
      keyScore +
      patternScore +
      creatorArtistScore +
      discoveryDelta +
      popularityPrior +
      jitter;

    // Normalize into intuitive 64..99% match badge
    const normalized = Math.max(64, Math.min(99, Math.round(52 + rawScore * 0.44)));

    reasons.sort((a, b) => b.weight - a.weight);
    const orderedReasonTexts = Array.from(new Set(reasons.map((r) => r.text)));
    const fallbackReason = hasRecentHistory
      ? closestSeed
        ? `「${closestSeed.chart.title}」 플레이 취향 기반 추천`
        : `${dominantKey}K · Lv.${chart.levelRating} 맞춤 추천`
      : chart.isBuiltin
        ? 'BEATVERSE 공식 추천 오리지널 트랙'
        : `커뮤니티 추천 채보 (by ${chart.creatorName})`;

    const primaryReason = orderedReasonTexts[0] ?? fallbackReason;

    return {
      chart,
      rawScore,
      matchPercent: normalized,
      primaryReason,
      reasons: orderedReasonTexts.length > 0 ? orderedReasonTexts.slice(0, 3) : [fallbackReason],
      seedTitle: closestSeed?.chart.title,
    };
  });

  items.sort((a, b) => b.rawScore - a.rawScore);

  const byChartId = new Map<string, RecommendedChartItem>();
  for (const item of items) {
    byChartId.set(item.chart.id, item);
  }

  return {
    profile: {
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
    },
    items,
    byChartId,
  };
}

/**
 * Groups sibling difficulties of the same song (by same creator for community maps,
 * or by songId for builtin official tracks) into Rhythm Plus V2-style Song Rows.
 */
export function groupChartsIntoSongSets(opts: {
  charts: Chart[];
  recommendationMap?: Map<string, RecommendedChartItem>;
  relevanceMap?: Map<string, number>;
}): SongGroupItem[] {
  const { charts, recommendationMap, relevanceMap } = opts;
  const groups = new Map<string, Chart[]>();

  for (const c of charts) {
    const groupKey =
      c.isBuiltin || c.source === 'builtin'
        ? `official::${c.songId}`
        : `creator::${c.creatorId}::${c.youtubeId || c.songId || c.title.trim().toLowerCase()}`;
    const bucket = groups.get(groupKey);
    if (bucket) bucket.push(c);
    else groups.set(groupKey, [c]);
  }

  const result: SongGroupItem[] = [];
  for (const [groupId, list] of groups.entries()) {
    const sortedCharts = [...list].sort(
      (a, b) => a.keyCount - b.keyCount || a.levelRating - b.levelRating
    );

    // Pick best representative chart (highest recommendation or relevance, else normal/mid difficulty)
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
      title: representative.song?.title || representative.title,
      artist: representative.song?.artist || representative.creatorName,
      creatorId: representative.creatorId,
      creatorName: representative.creatorName,
      isBuiltin: Boolean(representative.isBuiltin || representative.source === 'builtin'),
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
 * Scores trending / popularity rank by selected time period for the "인기곡" tab.
 */
export function scorePopularGroup(group: SongGroupItem, period: PopularPeriod): number {
  const ageHours = Math.max(
    1,
    (Date.now() - new Date(group.latestCreatedAt).getTime()) / (1000 * 60 * 60)
  );
  const baseEngagement =
    group.totalPlays * 1.2 + group.totalLikes * 4.5 + (group.isBuiltin ? 6 : 10);

  if (period === 'realtime') {
    return baseEngagement / Math.pow(ageHours + 6, 0.32);
  }
  if (period === 'today') {
    const recencyBoost = ageHours <= 36 ? 2.1 : ageHours <= 96 ? 1.35 : 0.85;
    return baseEngagement * recencyBoost;
  }
  if (period === 'week') {
    const weekBoost = ageHours <= 24 * 7 ? 1.65 : 1.0;
    return baseEngagement * weekBoost + group.totalLikes * 2;
  }
  if (period === 'month') {
    return group.totalPlays * 1.4 + group.totalLikes * 5;
  }
  // 'rising' (급상승): strongly favors newer player-created & high-like-ratio uploads
  const likeRatio = (group.totalLikes + 2) / Math.max(3, group.totalPlays + 3);
  return (baseEngagement * (1 + likeRatio * 2.5)) / Math.pow(ageHours + 4, 0.48);
}
