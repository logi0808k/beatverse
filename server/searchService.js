import { resolveSupabaseServerUrl } from './profileService.js';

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
];

function normalizeText(input) {
  return String(input || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[_\-./\\|()[\]{}<>'"`~!@#$%^&*+=?,:;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractChosung(text) {
  let out = '';
  const src = String(text || '');
  for (let i = 0; i < src.length; i++) {
    const code = src.charCodeAt(i) - 0xac00;
    if (code >= 0 && code < 11172) {
      out += CHOSUNG[Math.floor(code / 588)] || src[i];
    } else {
      out += src[i].toLowerCase();
    }
  }
  return out;
}

function boundedEditDistance(a, b, maxDist = 2) {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  let prev = Array.from({ length: lb + 1 }, (_, i) => i);
  let curr = new Array(lb + 1).fill(0);
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

export function scoreServerChartRelevance(row, rawQuery) {
  const q = String(rawQuery || '').trim();
  if (!q) return 0;

  const normQ = normalizeText(q);
  const titleNorm = normalizeText(row.title);
  const artistNorm = normalizeText(row.artist);
  const creatorNorm = normalizeText(row.creatorName);
  const tags = (Array.isArray(row.tags) ? row.tags : []).map(normalizeText);
  const titleCho = extractChosung(row.title).replace(/\s+/g, '');

  let score = 0;
  if (titleNorm === normQ) score += 260;
  else if (titleNorm.startsWith(normQ)) score += 155;
  else if (titleNorm.includes(normQ)) score += 95;

  if (artistNorm === normQ) score += 175;
  else if (artistNorm.includes(normQ)) score += 72;

  if (creatorNorm === normQ) score += 150;
  else if (creatorNorm.includes(normQ)) score += 62;

  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  const titleWords = titleNorm.split(' ').filter(Boolean);

  for (const rawTok of tokens) {
    const tok = normalizeText(rawTok) || rawTok;
    let tokScore = 0;
    if (/^[ㄱ-ㅎ]+$/.test(rawTok) && titleCho.includes(rawTok)) {
      tokScore = 85;
    }
    if (titleWords.some((w) => w === tok)) tokScore = Math.max(tokScore, 110);
    else if (titleWords.some((w) => w.startsWith(tok))) tokScore = Math.max(tokScore, 88);
    else if (titleNorm.includes(tok)) tokScore = Math.max(tokScore, 65);

    if (artistNorm.includes(tok)) tokScore = Math.max(tokScore, 58);
    if (creatorNorm.includes(tok)) tokScore = Math.max(tokScore, 52);
    const cleanTag = tok.replace(/^#/, '');
    if (cleanTag && tags.some((t) => t.includes(cleanTag))) {
      tokScore = Math.max(tokScore, 64);
    }

    if (tokScore === 0 && tok.length >= 3) {
      const maxDist = tok.length >= 6 ? 2 : 1;
      for (const w of titleWords) {
        const slice = w.length > tok.length + 1 ? w.slice(0, tok.length) : w;
        const d = boundedEditDistance(tok, slice, maxDist);
        if (d <= maxDist) {
          tokScore = Math.max(tokScore, 42);
        }
      }
    }
    if (tokScore === 0) return 0;
    score += tokScore;
  }

  return score;
}

/**
 * Server-side paginated catalog search over public Supabase charts & creators.
 * Includes short TTL cache (12s) to protect PostgreSQL from burst typing queries.
 */
let cachedPublicCatalog = { fetchedAt: 0, rows: [] };
const CACHE_TTL_MS = 12_000;

export function invalidateSearchCatalogCache() {
  cachedPublicCatalog = { fetchedAt: 0, rows: [] };
}

export async function fetchPublicCatalogFromSupabase() {
  const now = Date.now();
  if (now - cachedPublicCatalog.fetchedAt < CACHE_TTL_MS && cachedPublicCatalog.rows.length > 0) {
    return { rows: cachedPublicCatalog.rows, connected: true };
  }

  const url = resolveSupabaseServerUrl();
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  )
    .trim()
    .replace(/^['"]+|['"]+$/g, '');

  if (!url || !key) {
    return { rows: [], connected: false };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const endpoint = `${url}/rest/v1/charts?select=id,song_id,creator_id,title,description,difficulty,level_rating,key_count,bpm,start_time_sec,end_time_sec,source,visibility,version,thumbnail_url,youtube_url,youtube_id,tags,note_count,play_count,like_count,favorite_count,comment_count,created_at,updated_at,songs!charts_song_id_fkey(title,artist,tags,duration_sec),profiles!charts_creator_id_fkey(username,avatar_url,bio)&visibility=eq.public&is_hidden=eq.false&order=created_at.desc&limit=300`;
    const res = await fetch(endpoint, {
      signal: controller.signal,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
    });
    if (!res.ok) {
      return { rows: [], connected: false };
    }
    const raw = await res.json();
    const mapped = (Array.isArray(raw) ? raw : []).map((r) => {
      const song = Array.isArray(r.songs) ? r.songs[0] : r.songs || {};
      const prof = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles || {};
      return {
        id: String(r.id),
        songId: String(r.song_id),
        creatorId: String(r.creator_id),
        creatorName: String(prof.username || 'Creator'),
        creatorAvatarUrl: prof.avatar_url || null,
        creatorBio: prof.bio || '',
        title: String(r.title || song.title || 'Untitled'),
        artist: String(song.artist || 'Unknown'),
        description: String(r.description || ''),
        difficulty: r.difficulty || 'normal',
        levelRating: Number(r.level_rating || 6),
        keyCount: Number(r.key_count || 4),
        bpm: Number(r.bpm || 120),
        durationSec: Math.max(5, Number(r.end_time_sec || 60) - Number(r.start_time_sec || 0)),
        source: r.source || 'manual',
        version: Number(r.version || 1),
        thumbnailUrl: r.thumbnail_url || '',
        youtubeId: r.youtube_id || null,
        tags: Array.from(new Set([...(r.tags || []), ...(song.tags || [])])),
        noteCount: Number(r.note_count || 0),
        playCount: Number(r.play_count || 0),
        likeCount: Number(r.like_count || 0),
        favoriteCount: Number(r.favorite_count || 0),
        createdAt: String(r.created_at || new Date().toISOString()),
        updatedAt: String(r.updated_at || r.created_at || new Date().toISOString()),
      };
    });
    cachedPublicCatalog = { fetchedAt: now, rows: mapped };
    return { rows: mapped, connected: true };
  } catch {
    return { rows: [], connected: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function executeServerSearch(params = {}) {
  const query = String(params.q || '').trim().slice(0, 100);
  const difficulty = String(params.difficulty || 'all');
  const keyCount = Number(params.keyCount) || 0;
  const sortBy = String(params.sort || (query ? 'relevance' : 'latest'));
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(params.limit) || 20));

  const { rows, connected } = await fetchPublicCatalogFromSupabase();

  const filtered = [];
  for (const row of rows) {
    if (difficulty !== 'all' && row.difficulty !== difficulty) continue;
    if ([4, 6, 7, 8].includes(keyCount) && row.keyCount !== keyCount) continue;

    let relevance = 0;
    if (query) {
      relevance = scoreServerChartRelevance(row, query);
      if (relevance <= 0) continue;
    }
    filtered.push({ ...row, relevance });
  }

  filtered.sort((a, b) => {
    if (query && sortBy === 'relevance') {
      return b.relevance - a.relevance || b.likeCount - a.likeCount;
    }
    if (sortBy === 'plays') return b.playCount - a.playCount;
    if (sortBy === 'likes') return b.likeCount - a.likeCount;
    if (sortBy === 'updated') {
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    }
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  const total = filtered.length;
  const offset = (page - 1) * limit;
  const items = filtered.slice(offset, offset + limit);

  return {
    connected,
    query,
    page,
    limit,
    total,
    hasMore: offset + items.length < total,
    items,
  };
}
