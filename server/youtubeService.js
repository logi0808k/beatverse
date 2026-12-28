const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

export function extractYouTubeId(input) {
  const trimmed = String(input || '').trim();
  if (!trimmed) return null;
  if (YOUTUBE_ID_REGEX.test(trimmed)) return trimmed;

  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      return id && YOUTUBE_ID_REGEX.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
      const v = url.searchParams.get('v');
      if (v && YOUTUBE_ID_REGEX.test(v)) return v;
      const segs = url.pathname.split('/').filter(Boolean);
      const idx = segs.findIndex((s) => ['embed', 'shorts', 'live', 'v'].includes(s));
      if (idx >= 0 && segs[idx + 1] && YOUTUBE_ID_REGEX.test(segs[idx + 1])) {
        return segs[idx + 1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function fetchYouTubeOEmbed(rawUrl) {
  const videoId = extractYouTubeId(rawUrl);
  if (!videoId) {
    const err = new Error('유효한 YouTube URL 또는 영상 ID가 아닙니다.');
    err.status = 400;
    err.code = 'INVALID_YOUTUBE_URL';
    throw err;
  }

  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    const res = await fetch(oembedUrl, { signal: controller.signal });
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
      thumbnailUrl: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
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
