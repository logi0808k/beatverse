export interface LocalMediaAsset {
  objectUrl: string;
  fileName: string;
  mimeType: string;
  hasVideo: boolean;
  durationSec: number;
}

export const LOCAL_MEDIA_ACCEPT =
  'audio/*,video/mp4,video/webm,.mp3,.wav,.ogg,.m4a,.flac,.aac,.opus,.mp4,.webm,.m4v,.mov';

const VIDEO_EXT_RE = /\.(mp4|webm|m4v|mov|ogv)$/i;

/**
 * Heuristic check for whether an uploaded file might contain a video track
 * (final confirmation also checks videoWidth/videoHeight when metadata loads).
 */
export function isLikelyVideoFile(fileName: string, mimeType = ''): boolean {
  const mime = String(mimeType || '').trim().toLowerCase();
  if (mime.startsWith('video/')) return true;
  if (mime.startsWith('audio/')) return false;
  return VIDEO_EXT_RE.test(String(fileName || '').trim());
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
