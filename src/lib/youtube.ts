const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

/**
 * Extracts a valid 11-character YouTube video ID from common URL formats or a bare ID.
 */
export function extractYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (YOUTUBE_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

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

      const segments = url.pathname.split('/').filter(Boolean);
      const markerIdx = segments.findIndex((s) => ['embed', 'shorts', 'live', 'v'].includes(s));
      if (markerIdx >= 0 && segments[markerIdx + 1]) {
        const id = segments[markerIdx + 1];
        return YOUTUBE_ID_REGEX.test(id) ? id : null;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function getYouTubeThumbnailUrl(videoId: string, quality: 'hq' | 'mq' | 'max' = 'hq'): string {
  const map = {
    mq: 'mqdefault.jpg',
    hq: 'hqdefault.jpg',
    max: 'maxresdefault.jpg',
  };
  return `https://i.ytimg.com/vi/${videoId}/${map[quality]}`;
}

/**
 * Normalizes a thumbnail URL. If the user pasted a YouTube watch/short/embed link
 * instead of an image URL, automatically converts it into the real YouTube thumbnail image URL.
 */
export function resolveThumbnailUrl(
  rawUrl?: string | null,
  youtubeUrlOrId?: string | null
): string {
  const trimmed = String(rawUrl || '').trim();
  if (trimmed) {
    const ytFromThumb = extractYouTubeId(trimmed);
    if (ytFromThumb) {
      return getYouTubeThumbnailUrl(ytFromThumb, 'hq');
    }
    if (
      /^https?:\/\/.+/i.test(trimmed) ||
      trimmed.startsWith('data:image/') ||
      trimmed.startsWith('/')
    ) {
      return trimmed;
    }
  }

  const ytFallback = youtubeUrlOrId ? extractYouTubeId(String(youtubeUrlOrId)) : null;
  if (ytFallback) {
    return getYouTubeThumbnailUrl(ytFallback, 'hq');
  }
  return '';
}

export function buildYouTubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export interface YouTubeMetadata {
  videoId: string;
  title: string;
  authorName: string;
  thumbnailUrl: string;
  watchUrl: string;
}

/**
 * Fetches YouTube title/author/thumbnail via backend proxy first (avoids CORS issues),
 * falling back to direct YouTube oEmbed endpoint.
 */
export async function fetchYouTubeMetadata(urlOrId: string): Promise<YouTubeMetadata> {
  const videoId = extractYouTubeId(urlOrId);
  if (!videoId) {
    throw new Error('올바른 YouTube URL 또는 11자리 영상 ID를 입력해 주세요.');
  }

  const watchUrl = buildYouTubeWatchUrl(videoId);
  const fallback: YouTubeMetadata = {
    videoId,
    title: `YouTube Video (${videoId})`,
    authorName: 'Unknown Channel',
    thumbnailUrl: getYouTubeThumbnailUrl(videoId, 'hq'),
    watchUrl,
  };

  // Try backend proxy first
  try {
    const apiBase = import.meta.env.VITE_API_BASE_URL || '';
    const res = await fetch(`${apiBase}/api/youtube/oembed?url=${encodeURIComponent(watchUrl)}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.title) {
        return {
          videoId,
          title: data.title,
          authorName: data.authorName || 'Unknown Channel',
          thumbnailUrl: data.thumbnailUrl || getYouTubeThumbnailUrl(videoId, 'hq'),
          watchUrl,
        };
      }
    }
  } catch {
    // fallback below
  }

  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`
    );
    if (res.ok) {
      const data = await res.json();
      return {
        videoId,
        title: data.title || fallback.title,
        authorName: data.author_name || fallback.authorName,
        thumbnailUrl: data.thumbnail_url || fallback.thumbnailUrl,
        watchUrl,
      };
    }
  } catch {
    // ignore network error and return fallback thumbnail/id
  }

  return fallback;
}

// Singleton loader for YouTube IFrame Player API
let ytApiPromise: Promise<void> | null = null;

export function loadYouTubeIframeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  const win = window as unknown as {
    YT?: { Player?: unknown };
    onYouTubeIframeAPIReady?: () => void;
  };
  if (win.YT?.Player) {
    return Promise.resolve();
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      ytApiPromise = null;
      reject(new Error('YouTube Player API 로딩 시간이 초과되었습니다. 네트워크 상태를 확인해 주세요.'));
    }, 15000);

    const prev = win.onYouTubeIframeAPIReady;
    win.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      if (typeof prev === 'function') prev();
      resolve();
    };

    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        ytApiPromise = null;
        reject(new Error('YouTube IFrame API 스크립트를 불러오지 못했습니다.'));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}
