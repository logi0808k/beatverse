import type { Chart, DifficultyKey, KeyCount } from '../types/game';
import type { PlayCatalogTab, SourceScope } from './recommendations';

export type SearchResultCategory = 'all' | 'songs' | 'charts' | 'creators';

export type SearchSortMode =
  | 'relevance'
  | 'plays'
  | 'likes'
  | 'latest'
  | 'updated'
  | 'popular'
  | 'bpm';

export type SearchUiStatus =
  | 'initial'
  | 'typing'
  | 'suggesting'
  | 'loading'
  | 'success'
  | 'empty'
  | 'error'
  | 'offline'
  | 'rate_limited';

export interface SearchFilterState {
  query: string;
  tab: PlayCatalogTab;
  category: SearchResultCategory;
  sourceScope: SourceScope;
  difficulty: DifficultyKey | 'all';
  keyCount: KeyCount | 'all';
  bpmMin?: number | null;
  bpmMax?: number | null;
  verifiedOnly?: boolean;
  sortBy: SearchSortMode;
}

export interface SearchAutocompleteItem {
  id: string;
  kind: 'recent' | 'song' | 'artist' | 'creator' | 'tag';
  label: string;
  sublabel?: string;
  queryValue: string;
  chartId?: string;
  creatorId?: string;
}

export interface CreatorSearchSummary {
  creatorId: string;
  creatorName: string;
  avatarUrl?: string;
  bio?: string;
  chartCount: number;
  totalPlays: number;
  totalLikes: number;
  latestCreatedAt: string;
  isOfficial: boolean;
  relevanceScore: number;
}

const CHOSUNG = [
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

const JUNGSUNG = [
  'ㅏ',
  'ㅐ',
  'ㅑ',
  'ㅒ',
  'ㅓ',
  'ㅔ',
  'ㅕ',
  'ㅖ',
  'ㅗ',
  'ㅘ',
  'ㅙ',
  'ㅚ',
  'ㅛ',
  'ㅜ',
  'ㅝ',
  'ㅞ',
  'ㅟ',
  'ㅠ',
  'ㅡ',
  'ㅢ',
  'ㅣ',
] as const;

const JONGSUNG = [
  '',
  'ㄱ',
  'ㄲ',
  'ㄳ',
  'ㄴ',
  'ㄵ',
  'ㄶ',
  'ㄷ',
  'ㄹ',
  'ㄺ',
  'ㄻ',
  'ㄼ',
  'ㄽ',
  'ㄾ',
  'ㄿ',
  'ㅀ',
  'ㅁ',
  'ㅂ',
  'ㅄ',
  'ㅅ',
  'ㅆ',
  'ㅇ',
  'ㅈ',
  'ㅊ',
  'ㅋ',
  'ㅌ',
  'ㅍ',
  'ㅎ',
] as const;

/**
 * Normalizes text exclusively inside the search layer without mutating source data.
 */
export function normalizeSearchText(input: string): string {
  return String(input || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[_\-./\\|()[\]{}<>'"`~!@#$%^&*+=?,:;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function compactSearchText(input: string): string {
  return normalizeSearchText(input).replace(/\s+/g, '');
}

/**
 * Extracts Hangul initial consonants (초성) for fast Korean initial search (e.g. "ㅂㅂㅂ").
 */
export function extractHangulChosung(text: string): string {
  let out = '';
  const src = String(text || '');
  for (let i = 0; i < src.length; i++) {
    const code = src.charCodeAt(i) - 0xac00;
    if (code >= 0 && code < 11172) {
      out += CHOSUNG[Math.floor(code / 588)] ?? src[i];
    } else {
      out += src[i].toLowerCase();
    }
  }
  return out;
}

/**
 * Decomposes Hangul syllables into full Jamo sequence so partial Korean typing
 * (e.g. "유령열ㅊ" -> "유령열차") and minor Korean typos match smoothly.
 */
export function decomposeHangulJamo(text: string): string {
  let out = '';
  const src = normalizeSearchText(text);
  for (let i = 0; i < src.length; i++) {
    const code = src.charCodeAt(i) - 0xac00;
    if (code >= 0 && code < 11172) {
      const cho = Math.floor(code / 588);
      const jung = Math.floor((code % 588) / 28);
      const jong = code % 28;
      out += (CHOSUNG[cho] ?? '') + (JUNGSUNG[jung] ?? '') + (JONGSUNG[jong] ?? '');
    } else {
      out += src[i];
    }
  }
  return out;
}

function isChosungOnly(token: string): boolean {
  return /^[ㄱ-ㅎ]+$/.test(token);
}

/**
 * Bounded Damerau-Levenshtein distance for typo-tolerant search ("dinamite" -> "dynamite").
 */
export function boundedEditDistance(a: string, b: string, maxDist = 2): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;

  let prevPrev = new Array<number>(lb + 1).fill(0);
  let prev = Array.from({ length: lb + 1 }, (_, idx) => idx);
  let curr = new Array<number>(lb + 1).fill(0);

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, prevPrev[j - 2] + 1);
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

/**
 * Computes fuzzy similarity (0..1) between a query token and target words.
 */
export function scoreFuzzyWordMatch(token: string, words: string[]): number {
  if (token.length < 3) return 0;
  const maxAllowed = token.length >= 6 ? 2 : 1;
  let best = 0;

  for (const w of words) {
    if (!w || w.length < 2) continue;
    // Compare against full word or same-length prefix of longer words
    const slice = w.length > token.length + 1 ? w.slice(0, token.length) : w;
    const dist = boundedEditDistance(token, slice, maxAllowed);
    if (dist <= maxAllowed) {
      const sim = 1 - dist / Math.max(token.length, slice.length);
      if (sim > best) best = sim;
    }
  }
  return best;
}

/**
 * Pure Search Relevance Scoring (Strictly decoupled from personal recommendations).
 * Returns 0 when rawQuery is empty or when the chart does not match the user's intent.
 * Exact title matches always outrank unrelated popular items.
 */
export function scoreChartSearchRelevance(chart: Chart, rawQuery: string): number {
  const rawTrimmed = String(rawQuery || '').trim();
  if (!rawTrimmed) return 0;

  const normQuery = normalizeSearchText(rawTrimmed);
  const compactQuery = compactSearchText(rawTrimmed);
  if (!normQuery && !compactQuery) return 0;

  const songTitleRaw = chart.song?.title || chart.title;
  const chartTitleNorm = normalizeSearchText(chart.title);
  const songTitleNorm = normalizeSearchText(songTitleRaw);
  const compactTitle = compactSearchText(chart.title);
  const compactSongTitle = compactSearchText(songTitleRaw);

  const artistNorm = normalizeSearchText(chart.song?.artist || '');
  const compactArtist = compactSearchText(chart.song?.artist || '');
  const creatorNorm = normalizeSearchText(chart.creatorName);
  const descNorm = normalizeSearchText(chart.description || '');

  const tags = Array.from(
    new Set([
      ...(chart.tags ?? []).map(normalizeSearchText),
      ...(chart.song?.tags ?? []).map(normalizeSearchText),
      ...(chart.song?.synthSpec?.style ? [normalizeSearchText(chart.song.synthSpec.style)] : []),
    ])
  ).filter(Boolean);

  const titleWords = Array.from(
    new Set([...chartTitleNorm.split(' '), ...songTitleNorm.split(' ')].filter(Boolean))
  );
  const artistWords = artistNorm.split(' ').filter(Boolean);
  const creatorWords = creatorNorm.split(' ').filter(Boolean);

  const titleChosung = extractHangulChosung(chart.title).replace(/\s+/g, '');
  const artistChosung = extractHangulChosung(chart.song?.artist || '').replace(/\s+/g, '');
  const titleJamo = decomposeHangulJamo(chart.title).replace(/\s+/g, '');
  const artistJamo = decomposeHangulJamo(chart.song?.artist || '').replace(/\s+/g, '');

  let phraseBonus = 0;
  // 1. Exact & Prefix phrase hierarchy (dominates popularity)
  if (chartTitleNorm === normQuery || songTitleNorm === normQuery || compactTitle === compactQuery) {
    phraseBonus += 260;
  } else if (
    chartTitleNorm.startsWith(normQuery) ||
    songTitleNorm.startsWith(normQuery) ||
    (compactQuery.length >= 2 &&
      (compactTitle.startsWith(compactQuery) || compactSongTitle.startsWith(compactQuery)))
  ) {
    phraseBonus += 155;
  } else if (
    chartTitleNorm.includes(normQuery) ||
    (compactQuery.length >= 2 && compactTitle.includes(compactQuery))
  ) {
    phraseBonus += 95;
  }

  if (artistNorm && (artistNorm === normQuery || compactArtist === compactQuery)) {
    phraseBonus += 175;
  } else if (artistNorm && (artistNorm.startsWith(normQuery) || compactArtist.startsWith(compactQuery))) {
    phraseBonus += 110;
  } else if (artistNorm && artistNorm.includes(normQuery)) {
    phraseBonus += 72;
  }

  if (creatorNorm === normQuery) {
    phraseBonus += 150;
  } else if (creatorNorm.startsWith(normQuery)) {
    phraseBonus += 95;
  } else if (creatorNorm.includes(normQuery)) {
    phraseBonus += 62;
  }

  const rawTokens = rawTrimmed.toLowerCase().split(/\s+/).filter(Boolean);
  let tokenSum = 0;

  for (const rawTok of rawTokens) {
    const cleanTag = normalizeSearchText(rawTok.replace(/^#/, ''));
    const tok = normalizeSearchText(rawTok) || rawTok;
    let tokScore = 0;

    // Hangul Chosung match ("ㅂㅂㅂ")
    if (isChosungOnly(rawTok)) {
      if (titleChosung.startsWith(rawTok)) tokScore = Math.max(tokScore, 110);
      else if (titleChosung.includes(rawTok)) tokScore = Math.max(tokScore, 78);
      if (artistChosung.includes(rawTok)) tokScore = Math.max(tokScore, 64);
    }

    // Hangul Jamo partial syllable match ("유령열ㅊ")
    const tokJamo = decomposeHangulJamo(tok).replace(/\s+/g, '');
    if (tokJamo.length >= 2 && /[ㄱ-ㅎㅏ-ㅣ]/.test(rawTok) && !isChosungOnly(rawTok)) {
      if (titleJamo.includes(tokJamo)) tokScore = Math.max(tokScore, 84);
      else if (artistJamo.includes(tokJamo)) tokScore = Math.max(tokScore, 66);
    }

    // Exact / Word-start / Substring title match
    if (chartTitleNorm === tok || songTitleNorm === tok) {
      tokScore = Math.max(tokScore, 130);
    } else if (titleWords.some((w) => w === tok)) {
      tokScore = Math.max(tokScore, 108);
    } else if (titleWords.some((w) => w.startsWith(tok))) {
      tokScore = Math.max(tokScore, 90);
    } else if (chartTitleNorm.includes(tok) || compactTitle.includes(tok)) {
      tokScore = Math.max(tokScore, 68);
    }

    // Artist & Creator match
    if (artistWords.some((w) => w === tok)) tokScore = Math.max(tokScore, 96);
    else if (artistWords.some((w) => w.startsWith(tok))) tokScore = Math.max(tokScore, 80);
    else if (artistNorm.includes(tok) || compactArtist.includes(tok)) tokScore = Math.max(tokScore, 58);

    if (creatorWords.some((w) => w === tok)) tokScore = Math.max(tokScore, 88);
    else if (creatorNorm.startsWith(tok)) tokScore = Math.max(tokScore, 74);
    else if (creatorNorm.includes(tok)) tokScore = Math.max(tokScore, 52);

    // Tag match
    if (cleanTag) {
      if (tags.some((t) => t === cleanTag)) tokScore = Math.max(tokScore, 86);
      else if (tags.some((t) => t.startsWith(cleanTag))) tokScore = Math.max(tokScore, 64);
      else if (tags.some((t) => t.includes(cleanTag))) tokScore = Math.max(tokScore, 46);
    }

    // Description match
    if (tok.length >= 2 && descNorm.includes(tok)) {
      tokScore = Math.max(tokScore, 28);
    }

    // Key count token ("4k", "6k", "7k", "8k", "4키")
    const keyMatch = rawTok.match(/^([4678])(?:k|key|키)$/i);
    if (keyMatch && Number(keyMatch[1]) === chart.keyCount) {
      tokScore = Math.max(tokScore, 70);
    }

    // BPM token ("172", "172bpm")
    const bpmMatch = rawTok.match(/^(\d{2,3})(?:bpm)?$/i);
    if (bpmMatch) {
      const targetBpm = Number(bpmMatch[1]);
      const diff = Math.abs(chart.bpm - targetBpm);
      if (diff === 0) tokScore = Math.max(tokScore, 74);
      else if (diff <= 3) tokScore = Math.max(tokScore, 56);
    }

    // Source & Difficulty aliases
    if (
      (['오리지널', '공식', 'official', 'builtin'].includes(tok) &&
        (chart.isBuiltin || chart.source === 'builtin')) ||
      (['커뮤니티', '유저', '플레이어', 'community', 'custom'].includes(tok) &&
        !chart.isBuiltin &&
        chart.source !== 'builtin') ||
      (['ai', '제미나이', 'gemini', 'dsp'].includes(tok) &&
        (chart.source === 'ai' || chart.source === 'dsp'))
    ) {
      tokScore = Math.max(tokScore, 62);
    }

    if (
      (['쉬움', 'easy'].includes(tok) && chart.difficulty === 'easy') ||
      (['보통', 'normal'].includes(tok) && chart.difficulty === 'normal') ||
      (['어려움', 'hard'].includes(tok) && chart.difficulty === 'hard') ||
      (['전문가', '익스퍼트', 'expert'].includes(tok) && chart.difficulty === 'expert')
    ) {
      tokScore = Math.max(tokScore, 62);
    }

    // Typo-tolerant Fuzzy fallback ("dinamite" -> "dynamite", "quantm" -> "quantum")
    if (tokScore === 0 && tok.length >= 3) {
      const fuzzySim = Math.max(
        scoreFuzzyWordMatch(tok, titleWords),
        scoreFuzzyWordMatch(tok, artistWords) * 0.92,
        scoreFuzzyWordMatch(tok, creatorWords) * 0.88,
        scoreFuzzyWordMatch(tok, tags) * 0.85
      );
      if (fuzzySim >= 0.66) {
        tokScore = Math.round(fuzzySim * 54);
      }
    }

    if (tokScore === 0) {
      return 0;
    }
    tokenSum += tokScore;
  }

  // Tiny tie-breaker (< 6 pts) so popularity NEVER outranks an exact/strong text match
  const tieBreaker = Math.min(5.5, Math.log1p(chart.playCount * 0.25 + chart.likeCount) * 0.9);
  return Math.round((phraseBonus + tokenSum + tieBreaker) * 10) / 10;
}

/**
 * Aggregates matching creators from charts for the "Creators / Users" search category tab.
 */
export function buildCreatorSearchResults(
  charts: Chart[],
  rawQuery: string
): CreatorSearchSummary[] {
  const map = new Map<string, CreatorSearchSummary>();
  const q = rawQuery.trim();

  for (const c of charts) {
    const bucketKey = `${c.creatorId}::${c.creatorName.trim().toLowerCase()}`;
    const existing = map.get(bucketKey);
    const nextPlays = (existing?.totalPlays ?? 0) + c.playCount;
    const nextLikes = (existing?.totalLikes ?? 0) + c.likeCount;
    const nextCount = (existing?.chartCount ?? 0) + 1;
    const latestCreatedAt =
      !existing || new Date(c.createdAt).getTime() > new Date(existing.latestCreatedAt).getTime()
        ? c.createdAt
        : existing.latestCreatedAt;

    map.set(bucketKey, {
      creatorId: c.creatorId,
      creatorName: c.creatorName,
      avatarUrl: existing?.avatarUrl || c.creatorAvatarUrl,
      chartCount: nextCount,
      totalPlays: nextPlays,
      totalLikes: nextLikes,
      latestCreatedAt,
      isOfficial: Boolean(c.isBuiltin || c.source === 'builtin'),
      relevanceScore: 0,
    });
  }

  const results: CreatorSearchSummary[] = [];
  const normQ = normalizeSearchText(q);
  const choQ = q.replace(/\s+/g, '');

  for (const cr of map.values()) {
    if (!q) {
      results.push({ ...cr, relevanceScore: cr.totalLikes * 3 + cr.totalPlays + cr.chartCount * 5 });
      continue;
    }
    const nameNorm = normalizeSearchText(cr.creatorName);
    const nameWords = nameNorm.split(' ').filter(Boolean);
    const nameCho = extractHangulChosung(cr.creatorName).replace(/\s+/g, '');

    let rel = 0;
    if (nameNorm === normQ) rel = 220;
    else if (nameNorm.startsWith(normQ)) rel = 150;
    else if (nameNorm.includes(normQ)) rel = 95;
    else if (isChosungOnly(choQ) && nameCho.includes(choQ)) rel = 88;
    else if (normQ.length >= 3) {
      const fuzzy = scoreFuzzyWordMatch(normQ, nameWords);
      if (fuzzy >= 0.66) rel = Math.round(fuzzy * 65);
    }

    // Also include creators whose charts match the query
    if (rel === 0) {
      const creatorCharts = charts.filter((c) => c.creatorId === cr.creatorId);
      const bestChartRel = creatorCharts.reduce(
        (m, c) => Math.max(m, scoreChartSearchRelevance(c, q)),
        0
      );
      if (bestChartRel >= 70) {
        rel = Math.round(bestChartRel * 0.35);
      }
    }

    if (rel > 0) {
      results.push({ ...cr, relevanceScore: rel });
    }
  }

  return results.sort(
    (a, b) =>
      b.relevanceScore - a.relevanceScore ||
      b.totalLikes - a.totalLikes ||
      b.chartCount - a.chartCount
  );
}

/**
 * Builds fast keyboard-navigable autocomplete suggestions from real songs, artists, creators, tags, and history.
 */
export function buildSearchAutocomplete(opts: {
  query: string;
  charts: Chart[];
  recentQueries: string[];
  limit?: number;
}): SearchAutocompleteItem[] {
  const { query, charts, recentQueries, limit = 8 } = opts;
  const trimmed = query.trim();
  const items: SearchAutocompleteItem[] = [];
  const seenLabels = new Set<string>();

  if (!trimmed) {
    for (const rq of recentQueries.slice(0, 5)) {
      const key = `recent:${rq.toLowerCase()}`;
      if (seenLabels.has(key)) continue;
      seenLabels.add(key);
      items.push({
        id: key,
        kind: 'recent',
        label: rq,
        sublabel: '최근 검색어',
        queryValue: rq,
      });
    }

    // Popular real tags / top songs as popular queries
    const topSongs = [...charts]
      .sort((a, b) => b.playCount + b.likeCount * 3 - (a.playCount + a.likeCount * 3))
      .slice(0, 4);
    for (const s of topSongs) {
      const key = `pop:${s.title.toLowerCase()}`;
      if (seenLabels.has(key) || items.length >= limit) continue;
      seenLabels.add(key);
      items.push({
        id: key,
        kind: 'song',
        label: s.title,
        sublabel: `${s.song?.artist || s.creatorName} · 인기 검색`,
        queryValue: s.title,
        chartId: s.id,
      });
    }
    return items.slice(0, limit);
  }

  const normQ = normalizeSearchText(trimmed);

  // 1. Matching recent queries
  for (const rq of recentQueries) {
    if (normalizeSearchText(rq).includes(normQ)) {
      const key = `recent:${rq.toLowerCase()}`;
      if (!seenLabels.has(key)) {
        seenLabels.add(key);
        items.push({
          id: key,
          kind: 'recent',
          label: rq,
          sublabel: '최근 검색어',
          queryValue: rq,
        });
      }
    }
    if (items.length >= 2) break;
  }

  // 2. Top matching songs
  const scoredSongs = charts
    .map((c) => ({ chart: c, rel: scoreChartSearchRelevance(c, trimmed) }))
    .filter((x) => x.rel > 0)
    .sort((a, b) => b.rel - a.rel);

  for (const { chart } of scoredSongs) {
    if (items.length >= limit - 2) break;
    const titleKey = `song:${chart.title.toLowerCase()}`;
    if (!seenLabels.has(titleKey)) {
      seenLabels.add(titleKey);
      items.push({
        id: `song:${chart.id}`,
        kind: 'song',
        label: chart.title,
        sublabel: `${chart.song?.artist || chart.creatorName} · ${chart.keyCount}K · ${chart.bpm} BPM`,
        queryValue: chart.title,
        chartId: chart.id,
      });
    }
  }

  // 3. Matching creators & tags
  for (const c of charts) {
    if (items.length >= limit) break;
    if (normalizeSearchText(c.creatorName).includes(normQ)) {
      const crKey = `creator:${c.creatorName.toLowerCase()}`;
      if (!seenLabels.has(crKey)) {
        seenLabels.add(crKey);
        items.push({
          id: crKey,
          kind: 'creator',
          label: c.creatorName,
          sublabel: '채보 제작자',
          queryValue: c.creatorName,
          creatorId: c.creatorId,
        });
      }
    }
    for (const t of c.tags) {
      if (items.length >= limit) break;
      if (normalizeSearchText(t).includes(normQ.replace(/^#/, ''))) {
        const tKey = `tag:${t.toLowerCase()}`;
        if (!seenLabels.has(tKey)) {
          seenLabels.add(tKey);
          items.push({
            id: tKey,
            kind: 'tag',
            label: `#${t}`,
            sublabel: '태그 검색',
            queryValue: `#${t}`,
          });
        }
      }
    }
  }

  return items.slice(0, limit);
}

/**
 * Safely encodes & parses search/filter state into hash query parameters (#/play?q=...)
 * without storing any personal or sensitive values.
 */
export function serializePlayHashUrl(state: Partial<SearchFilterState>): string {
  const params = new URLSearchParams();
  if (state.query && state.query.trim()) params.set('q', state.query.trim().slice(0, 80));
  if (state.tab && state.tab !== 'all') params.set('tab', state.tab);
  if (state.category && state.category !== 'all') params.set('cat', state.category);
  if (state.sourceScope && state.sourceScope !== 'all') params.set('scope', state.sourceScope);
  if (state.difficulty && state.difficulty !== 'all') params.set('diff', state.difficulty);
  if (state.keyCount && state.keyCount !== 'all') params.set('key', String(state.keyCount));
  if (state.sortBy && state.sortBy !== 'latest' && state.sortBy !== 'relevance') {
    params.set('sort', state.sortBy);
  }
  const qs = params.toString();
  return qs ? `#/play?${qs}` : '#/play';
}

export function parsePlayHashUrl(hash: string): Partial<SearchFilterState> {
  const qIdx = hash.indexOf('?');
  if (qIdx === -1) return {};
  const params = new URLSearchParams(hash.slice(qIdx + 1));
  const out: Partial<SearchFilterState> = {};

  const q = params.get('q');
  if (q !== null) out.query = q.slice(0, 80);

  const tab = params.get('tab');
  if (
    tab &&
    ['recommend', 'all', 'popular', 'favorites', 'following', 'playlists'].includes(tab)
  ) {
    out.tab = tab as PlayCatalogTab;
  }

  const cat = params.get('cat');
  if (cat && ['all', 'songs', 'charts', 'creators'].includes(cat)) {
    out.category = cat as SearchResultCategory;
  }

  const scope = params.get('scope');
  if (scope && ['all', 'official', 'community', 'ai'].includes(scope)) {
    out.sourceScope = scope as SourceScope;
  }

  const diff = params.get('diff');
  if (diff && ['easy', 'normal', 'hard', 'expert'].includes(diff)) {
    out.difficulty = diff as DifficultyKey;
  }

  const key = Number(params.get('key'));
  if ([4, 6, 7, 8].includes(key)) {
    out.keyCount = key as KeyCount;
  }

  const sort = params.get('sort');
  if (
    sort &&
    ['relevance', 'plays', 'likes', 'latest', 'updated', 'popular', 'bpm'].includes(sort)
  ) {
    out.sortBy = sort as SearchSortMode;
  }

  return out;
}
