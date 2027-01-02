const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

const ALLOWED_YT_THUMB_HOSTS = new Set([
  'i.ytimg.com',
  'i1.ytimg.com',
  'i2.ytimg.com',
  'i3.ytimg.com',
  'i4.ytimg.com',
  'i9.ytimg.com',
  'img.youtube.com',
]);

/**
 * Strictly validates a YouTube URL or 11-char video ID against a tight host allowlist
 * (rejects non-YouTube domains, IP literals, credentials, custom ports, and non-HTTP(S) schemes)
 * and always returns the canonical YouTube watch URL to prevent SSRF / open-proxy abuse.
 */
export function validateStrictYouTubeUrl(input) {
  const trimmed = String(input || '').trim();
  if (!trimmed || trimmed.length > 400 || /[\r\n\t\0]/.test(trimmed)) {
    return { valid: false, videoId: null, canonicalUrl: null, reason: '유효한 YouTube URL 또는 11자리 영상 ID를 입력해 주세요.' };
  }

  if (YOUTUBE_ID_REGEX.test(trimmed)) {
    return {
      valid: true,
      videoId: trimmed,
      canonicalUrl: `https://www.youtube.com/watch?v=${trimmed}`,
    };
  }

  let parsed;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return { valid: false, videoId: null, canonicalUrl: null, reason: '올바른 YouTube URL 형식이 아닙니다.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, videoId: null, canonicalUrl: null, reason: 'YouTube HTTPS URL만 허용됩니다.' };
  }

  // Reject userinfo credentials (`user:pass@youtube.com`) and non-standard ports
  if (parsed.username || parsed.password || (parsed.port && parsed.port !== '443' && parsed.port !== '80')) {
    return { valid: false, videoId: null, canonicalUrl: null, reason: '허용되지 않는 URL 형식입니다.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return { valid: false, videoId: null, canonicalUrl: null, reason: '공식 YouTube 도메인(youtube.com, youtu.be)만 허용됩니다.' };
  }

  let videoId = null;
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const id = parsed.pathname.split('/').filter(Boolean)[0];
    if (id && YOUTUBE_ID_REGEX.test(id)) videoId = id;
  } else {
    const v = parsed.searchParams.get('v');
    if (v && YOUTUBE_ID_REGEX.test(v)) {
      videoId = v;
    } else {
      const segs = parsed.pathname.split('/').filter(Boolean);
      const idx = segs.findIndex((s) => ['embed', 'shorts', 'live', 'v'].includes(s));
      if (idx >= 0 && segs[idx + 1] && YOUTUBE_ID_REGEX.test(segs[idx + 1])) {
        videoId = segs[idx + 1];
      }
    }
  }

  if (!videoId) {
    return { valid: false, videoId: null, canonicalUrl: null, reason: 'YouTube 영상 ID를 추출할 수 없습니다.' };
  }

  return {
    valid: true,
    videoId,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

export function extractYouTubeId(input) {
  return validateStrictYouTubeUrl(input).videoId;
}

function sanitizeYouTubeThumbnailUrl(rawThumb, videoId) {
  const fallback = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  if (typeof rawThumb !== 'string' || !rawThumb.trim()) return fallback;
  try {
    const parsed = new URL(rawThumb.trim());
    if (parsed.protocol === 'https:' && ALLOWED_YT_THUMB_HOSTS.has(parsed.hostname.toLowerCase())) {
      return parsed.toString();
    }
  } catch {
    // ignore invalid URL
  }
  return fallback;
}

export async function fetchYouTubeOEmbed(rawUrl, fetchImpl = fetch) {
  const check = validateStrictYouTubeUrl(rawUrl);
  if (!check.valid || !check.videoId || !check.canonicalUrl) {
    const err = new Error(check.reason || '유효한 YouTube URL 또는 영상 ID가 아닙니다.');
    err.status = 400;
    err.code = 'INVALID_YOUTUBE_URL';
    throw err;
  }

  const videoId = check.videoId;
  const watchUrl = check.canonicalUrl;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    // Strict SSRF defense: fixed allowlisted YouTube oEmbed endpoint + redirect disabled
    const res = await fetchImpl(oembedUrl, {
      signal: controller.signal,
      redirect: 'error',
    });
    if (!res.ok) {
      return {
        videoId,
        title: `YouTube Video (${videoId})`,
        authorName: 'Unknown Channel',
        thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        watchUrl,
        fetched: false,
      };
    }
    const rawText = await res.text();
    if (rawText.length > 65536) {
      throw new Error('Upstream oEmbed payload exceeded safe size limit');
    }
    const data = JSON.parse(rawText);
    return {
      videoId,
      title: String(data.title || `YouTube Video (${videoId})`).slice(0, 180),
      authorName: String(data.author_name || 'Unknown Channel').slice(0, 120),
      thumbnailUrl: sanitizeYouTubeThumbnailUrl(data.thumbnail_url, videoId),
      watchUrl,
      fetched: true,
    };
  } catch {
    return {
      videoId,
      title: `YouTube Video (${videoId})`,
      authorName: 'Unknown Channel',
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      watchUrl,
      fetched: false,
    };
  } finally {
    clearTimeout(timer);
  }
}
