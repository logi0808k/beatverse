import { extractYouTubeId } from './youtube';

export interface LocalMediaAsset {
  objectUrl: string;
  file?: File | Blob | null;
  posterBlob?: Blob | null;
  posterDataUrl?: string | null;
  fileName: string;
  mimeType: string;
  hasVideo: boolean;
  durationSec: number;
  isRemote?: boolean;
}

export const LOCAL_MEDIA_ACCEPT =
  'audio/*,video/mp4,video/webm,.mp3,.wav,.ogg,.m4a,.flac,.aac,.opus,.mp4,.webm,.m4v,.mov';

const VIDEO_EXT_RE = /\.(mp4|webm|m4v|mov|ogv)(\?|#|$)/i;
const DIRECT_MEDIA_EXT_RE = /\.(mp3|wav|ogg|m4a|flac|aac|opus|mp4|webm|m4v|mov|ogv)(\?|#|$)/i;

/**
 * Heuristic check for whether an uploaded file or URL might contain a video track
 * (final confirmation also checks videoWidth/videoHeight when metadata loads).
 */
export function isLikelyVideoFile(fileName: string, mimeType = ''): boolean {
  const mime = String(mimeType || '').trim().toLowerCase();
  if (mime.startsWith('video/')) return true;
  if (mime.startsWith('audio/')) return false;
  return VIDEO_EXT_RE.test(String(fileName || '').trim());
}

/**
 * Encodes a persistent audio/video storage URL with a `#bv_video=1` / `#bv_audio=1` hint
 * so clients immediately know whether to mount a visual video layer vs audio-only player
 * without waiting for remote metadata probe (HTTP servers & browsers ignore URL hash fragments).
 */
export function encodeDirectMediaUrl(rawUrl: string, hasVideo: boolean): string {
  const clean = String(rawUrl || '').trim().split('#')[0];
  if (!clean) return '';
  return `${clean}#${hasVideo ? 'bv_video=1' : 'bv_audio=1'}`;
}

/**
 * Returns true if the URL points to an uploaded direct audio/video media file
 * (e.g. Supabase Storage `chart-media` bucket or direct MP3/WAV/MP4/WebM URL),
 * and strictly false for YouTube links.
 */
export function isDirectMediaUrl(raw?: string | null): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed || !/^https?:\/\/.+/i.test(trimmed)) return false;
  if (extractYouTubeId(trimmed)) return false;
  if (/#bv_(video|audio)=1$/i.test(trimmed)) return true;
  if (/\/storage\/v1\/object\/public\/chart-media\//i.test(trimmed)) return true;
  return DIRECT_MEDIA_EXT_RE.test(trimmed);
}

export interface ParsedDirectMediaUrl {
  url: string;
  encodedUrl: string;
  hasVideo: boolean;
  fileName: string;
  mimeType: string;
}

/**
 * Parses a persisted direct media URL (optionally carrying `#bv_video=1` or `#bv_audio=1`)
 * into a clean streamable URL plus accurate `hasVideo` and filename metadata.
 */
export function parseDirectMediaUrl(raw?: string | null): ParsedDirectMediaUrl | null {
  const trimmed = String(raw || '').trim();
  if (!isDirectMediaUrl(trimmed)) return null;

  const hashIdx = trimmed.indexOf('#');
  const url = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const hash = hashIdx >= 0 ? trimmed.slice(hashIdx + 1).toLowerCase() : '';

  let hasVideo: boolean;
  if (hash.includes('bv_video=1')) hasVideo = true;
  else if (hash.includes('bv_audio=1')) hasVideo = false;
  else hasVideo = VIDEO_EXT_RE.test(url);

  let fileName = 'media';
  try {
    const pathname = new URL(url).pathname;
    const seg = pathname.split('/').filter(Boolean).pop();
    if (seg) fileName = decodeURIComponent(seg);
  } catch {
    // keep default fileName
  }

  const ext = fileName.toLowerCase().match(/\.([a-z0-9]{2,5})$/)?.[1] || '';
  const mimeMap: Record<string, string> = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    flac: 'audio/flac',
    opus: 'audio/opus',
    mp4: hasVideo ? 'video/mp4' : 'audio/mp4',
    webm: hasVideo ? 'video/webm' : 'audio/webm',
    mov: 'video/quicktime',
    ogv: 'video/ogg',
  };

  return {
    url,
    encodedUrl: encodeDirectMediaUrl(url, hasVideo),
    hasVideo,
    fileName,
    mimeType: mimeMap[ext] || (hasVideo ? 'video/mp4' : 'audio/mpeg'),
  };
}

/**
 * Resolves a playable `LocalMediaAsset` from a published/draft Chart's persisted `mediaUrl`
 * (or legacy `youtubeUrl` when it stores a direct `chart-media` URL).
 */
export function resolveChartMediaAsset(
  chart?: {
    title?: string;
    startTimeSec?: number;
    endTimeSec?: number;
    mediaUrl?: string;
    mediaHasVideo?: boolean;
    youtubeUrl?: string;
    song?: {
      title?: string;
      mediaUrl?: string;
      mediaHasVideo?: boolean;
      youtubeUrl?: string;
    };
  } | null
): LocalMediaAsset | null {
  if (!chart) return null;
  const candidate =
    chart.mediaUrl ||
    chart.song?.mediaUrl ||
    (isDirectMediaUrl(chart.youtubeUrl) ? chart.youtubeUrl : undefined) ||
    (isDirectMediaUrl(chart.song?.youtubeUrl) ? chart.song?.youtubeUrl : undefined);
  if (!candidate) return null;

  const parsed = parseDirectMediaUrl(candidate);
  if (!parsed) return null;

  const explicitHasVideo = chart.mediaHasVideo ?? chart.song?.mediaHasVideo;
  const hasVideo = typeof explicitHasVideo === 'boolean' ? explicitHasVideo : parsed.hasVideo;
  const dur = Math.max(
    0,
    Number(chart.endTimeSec ?? 0) - Number(chart.startTimeSec ?? 0)
  );

  return {
    objectUrl: parsed.url,
    fileName: chart.song?.title || chart.title || parsed.fileName,
    mimeType: parsed.mimeType,
    hasVideo,
    durationSec: dur,
    isRemote: true,
  };
}

/**
 * Probes a local object URL via an offscreen HTMLVideoElement to reliably detect:
 * - exact media duration (even for large MP4s or codecs Web Audio cannot decode)
 * - whether the file truly contains visual video frames (`videoWidth > 0 && videoHeight > 0`)
 */
export function probeLocalMediaElement(
  objectUrl: string,
  fileName: string,
  mimeType = ''
): Promise<{
  durationSec: number;
  hasVideo: boolean;
  videoWidth: number;
  videoHeight: number;
}> {
  const fallbackHasVideo = isLikelyVideoFile(fileName, mimeType);
  if (typeof document === 'undefined') {
    return Promise.resolve({
      durationSec: 0,
      hasVideo: fallbackHasVideo,
      videoWidth: 0,
      videoHeight: 0,
    });
  }

  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    let settled = false;
    const finish = (res: {
      durationSec: number;
      hasVideo: boolean;
      videoWidth: number;
      videoHeight: number;
    }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      try {
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore cleanup error
      }
      resolve(res);
    };

    const timer = window.setTimeout(() => {
      finish({
        durationSec: 0,
        hasVideo: fallbackHasVideo,
        videoWidth: 0,
        videoHeight: 0,
      });
    }, 6000);

    video.onloadedmetadata = () => {
      const rawDur = Number(video.duration);
      const durationSec =
        Number.isFinite(rawDur) && rawDur > 0 && rawDur < 36000
          ? Math.round(rawDur * 100) / 100
          : 0;
      const vw = Number(video.videoWidth) || 0;
      const vh = Number(video.videoHeight) || 0;
      finish({
        durationSec,
        hasVideo: vw > 0 && vh > 0,
        videoWidth: vw,
        videoHeight: vh,
      });
    };

    video.onerror = () => {
      finish({
        durationSec: 0,
        hasVideo: fallbackHasVideo,
        videoWidth: 0,
        videoHeight: 0,
      });
    };

    video.src = objectUrl;
    video.load();
  });
}

/**
 * Extracts a crisp JPEG poster frame from an uploaded MP4/WebM video file
 * so cards, SongDetail, and Pre-Start backgrounds display real artwork after publishing.
 */
export function captureVideoPoster(
  objectUrl: string
): Promise<{ blob: Blob; dataUrl: string } | null> {
  if (typeof document === 'undefined') return Promise.resolve(null);

  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;

    let settled = false;
    const finish = (res: { blob: Blob; dataUrl: string } | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      try {
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore cleanup error
      }
      resolve(res);
    };

    const timer = window.setTimeout(() => finish(null), 5000);

    const snapFrame = () => {
      const vw = Number(video.videoWidth) || 0;
      const vh = Number(video.videoHeight) || 0;
      if (vw <= 0 || vh <= 0) {
        finish(null);
        return;
      }
      const maxW = 960;
      const scale = vw > maxW ? maxW / vw : 1;
      const cw = Math.max(160, Math.round(vw * scale));
      const ch = Math.max(90, Math.round(vh * scale));
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        finish(null);
        return;
      }
      try {
        ctx.drawImage(video, 0, 0, cw, ch);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        canvas.toBlob(
          (blob) => {
            if (blob && blob.size > 0) finish({ blob, dataUrl });
            else finish(null);
          },
          'image/jpeg',
          0.82
        );
      } catch {
        finish(null);
      }
    };

    video.onloadeddata = () => {
      const dur = Number(video.duration);
      const targetSec =
        Number.isFinite(dur) && dur > 2 ? Math.min(2.0, dur * 0.12) : 0;
      if (targetSec > 0.1) {
        video.onseeked = snapFrame;
        try {
          video.currentTime = targetSec;
        } catch {
          snapFrame();
        }
      } else {
        snapFrame();
      }
    };

    video.onerror = () => finish(null);
    video.src = objectUrl;
    video.load();
  });
}
