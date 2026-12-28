import { fetchPublicCatalogFromSupabase } from './searchService.js';

/**
 * Server-side Trending & Recommendation computation with Bayesian confidence damping
 * and creator/song diversity enforcement (SECTION 5 & SECTION 6).
 */
export function computeTrendingScore(row, period = 'today') {
  const ageHours = Math.max(
    1,
    (Date.now() - new Date(row.createdAt || Date.now()).getTime()) / (1000 * 60 * 60)
  );
  const qualityGate = Number(row.noteCount || 0) >= 10 && Number(row.durationSec || 0) >= 12 ? 1.0 : 0.2;
  const plays = Math.max(0, Number(row.playCount || 0));
  const likes = Math.max(0, Number(row.likeCount || 0));
  const favs = Math.max(0, Number(row.favoriteCount || 0));

  const interactions = plays + likes * 3 + favs * 3;
  const confidence = interactions / (interactions + 5);

  const weightedSignal =
    (plays * 1.1 + likes * 4.2 + favs * 3.6 + 3) * (0.4 + 0.6 * confidence) * qualityGate;

  let score = weightedSignal;
  if (period === 'realtime') {
    score = weightedSignal / Math.pow(ageHours + 6, 0.38);
  } else if (period === 'today') {
    const windowMult = ageHours <= 36 ? 2.2 : ageHours <= 96 ? 1.35 : 0.8;
    score = (weightedSignal * windowMult) / Math.pow(ageHours + 10, 0.2);
  } else if (period === 'week') {
    const weekMult = ageHours <= 24 * 7 ? 1.65 : 0.9;
    score = weightedSignal * weekMult;
  } else if (period === 'rising') {
    const ratio = (likes + favs + 1) / Math.max(4, plays + 4);
    score = (weightedSignal * (1 + ratio * 2.5)) / Math.pow(ageHours + 4, 0.55);
  }

  return Math.round(score * 100) / 100;
}

export async function getServerTrendingCharts(params = {}) {
  const period = ['realtime', 'today', 'week', 'month', 'rising'].includes(String(params.period))
    ? String(params.period)
    : 'today';
  const limit = Math.min(40, Math.max(1, Number(params.limit) || 20));

  const { rows, connected } = await fetchPublicCatalogFromSupabase();

  const scored = rows
    .map((r) => ({
      ...r,
      trendingScore: computeTrendingScore(r, period),
    }))
    .sort((a, b) => b.trendingScore - a.trendingScore);

  // Enforce creator & song diversity in top trending feed
  const songSeen = new Map();
  const creatorSeen = new Map();
  const diversified = [];

  for (const item of scored) {
    const sCnt = songSeen.get(item.songId) || 0;
    const cCnt = creatorSeen.get(item.creatorId) || 0;
    if (sCnt >= 2 || cCnt >= 3) continue;
    songSeen.set(item.songId, sCnt + 1);
    creatorSeen.set(item.creatorId, cCnt + 1);
    diversified.push(item);
    if (diversified.length >= limit) break;
  }

  return {
    connected,
    period,
    items: diversified,
  };
}

export async function getServerRecommendations(params = {}) {
  const targetBpm = Math.max(50, Math.min(260, Number(params.targetBpm) || 132));
  const targetLevel = Math.max(1, Math.min(20, Number(params.targetLevel) || 8));
  const preferredKey = [4, 6, 7, 8].includes(Number(params.keyCount)) ? Number(params.keyCount) : 4;
  const preferredTags = Array.isArray(params.tags)
    ? params.tags.map((t) => String(t).toLowerCase().trim()).filter(Boolean)
    : [];
  const excludeIds = new Set(Array.isArray(params.excludeIds) ? params.excludeIds.map(String) : []);
  const personalized = params.personalized !== false;
  const limit = Math.min(30, Math.max(1, Number(params.limit) || 16));

  const { rows, connected } = await fetchPublicCatalogFromSupabase();
  const tagSet = new Set(preferredTags);

  const prelim = rows
    .filter((r) => !excludeIds.has(r.id))
    .map((r) => {
      const bpmDist = Math.abs(Number(r.bpm || 120) - targetBpm);
      const contentSim = personalized ? 22 * Math.exp(-(bpmDist * bpmDist) / (2 * 24 * 24)) : 10;

      const sharedTags = (r.tags || []).filter((t) => tagSet.has(String(t).toLowerCase()));
      const prefMatch = personalized
        ? Math.min(20, sharedTags.length * 9) + (r.keyCount === preferredKey ? 10 : 3)
        : r.keyCount === preferredKey
          ? 8
          : 4;

      const lvlDist = Math.abs(Number(r.levelRating || 6) - targetLevel);
      const diffMatch = 18 * Math.exp(-(lvlDist * lvlDist) / 11);

      const qualityPass = Number(r.noteCount || 0) >= 10 && Number(r.durationSec || 0) >= 12;
      const qualitySignal =
        (qualityPass ? 3 : -6) +
        Math.min(7, Math.log1p(r.playCount * 0.35 + r.likeCount * 2.4 + r.favoriteCount * 2) * 1.2);

      const ageDays = Math.max(
        0,
        (Date.now() - new Date(r.createdAt || Date.now()).getTime()) / (1000 * 60 * 60 * 24)
      );
      const freshness = qualityPass && ageDays <= 14 ? 7 * Math.exp(-ageDays / 10) : 0;

      const totalScore =
        Math.round((contentSim + prefMatch + diffMatch + qualitySignal + freshness) * 100) / 100;

      const reason = !personalized
        ? '품질 및 최신 다양성 기준 추천'
        : sharedTags.length > 0
          ? `선호 태그 #${sharedTags[0]} 일치`
          : bpmDist <= 14
            ? `선호 템포 (${r.bpm} BPM) 유사`
            : `적정 난이도 (Lv.${r.levelRating}) 추천`;

      return {
        ...r,
        recommendationScore: totalScore,
        reason,
        breakdown: {
          contentSimilarity: Math.round(contentSim * 10) / 10,
          preferenceMatch: Math.round(prefMatch * 10) / 10,
          difficultyMatch: Math.round(diffMatch * 10) / 10,
          qualitySignal: Math.round(qualitySignal * 10) / 10,
          freshness: Math.round(freshness * 10) / 10,
        },
      };
    })
    .sort((a, b) => b.recommendationScore - a.recommendationScore);

  const songSeen = new Map();
  const creatorSeen = new Map();
  const items = [];
  for (const cand of prelim) {
    const sc = songSeen.get(cand.songId) || 0;
    const cc = creatorSeen.get(cand.creatorId) || 0;
    if (sc >= 1 || cc >= 2) continue;
    songSeen.set(cand.songId, sc + 1);
    creatorSeen.set(cand.creatorId, cc + 1);
    items.push(cand);
    if (items.length >= limit) break;
  }

  return {
    connected,
    personalized,
    items,
  };
}
