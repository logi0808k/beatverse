import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';

export interface LocalVideoPlayerHandle {
  play: () => Promise<boolean>;
  pause: () => void;
  seekTo: (sec: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  isPlaying: () => boolean;
  isEnded: () => boolean;
  setVolume: (vol0to100: number) => void;
  setMuted: (muted: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  primeForMobilePlayback: (sec?: number) => void;
  unmuteAndPlay: (sec?: number, vol0to100?: number) => Promise<boolean>;
  isReady: () => boolean;
}

/**
 * Full-bleed local MP4/WebM video (or hidden audio fallback) background player for GamePlayView.
 * Mirrors YouTubeBackground's visual framing, dim overlay, scale/offsetY, and sync handle
 * so uploaded MP4 videos render seamlessly behind the rhythm highway.
 */
export const LocalVideoBackground = forwardRef<
  LocalVideoPlayerHandle,
  {
    src: string;
    hasVideo: boolean;
    startSec?: number;
    volume?: number;
    muted?: boolean;
    visible?: boolean;
    dim?: number;
    scale?: number;
    offsetY?: number;
    onReady?: (durationSec: number) => void;
    onWaiting?: () => void;
    onPlaying?: () => void;
    onEnded?: () => void;
    onError?: (message: string) => void;
  }
>(function LocalVideoBackground(
  {
    src,
    hasVideo,
    startSec = 0,
    volume = 72,
    muted = false,
    visible = true,
    dim = 0.58,
    scale = 1,
    offsetY = 0,
    onReady,
    onWaiting,
    onPlaying,
    onEnded,
    onError,
  },
  ref
) {
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const readyRef = useRef(false);
  const primingRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cbRef = useRef({ onReady, onWaiting, onPlaying, onEnded, onError });
  cbRef.current = { onReady, onWaiting, onPlaying, onEnded, onError };

  useEffect(() => {
    readyRef.current = false;
    primingRef.current = false;
    setErrorMsg(null);
    const el = mediaRef.current;
    if (!el) return;
    el.muted = muted;
    el.volume = Math.max(0, Math.min(1, volume / 100));
    if (el.readyState >= 1) {
      readyRef.current = true;
      try {
        if (startSec > 0) el.currentTime = startSec;
      } catch {
        // ignore seek before ready
      }
      cbRef.current.onReady?.(Number.isFinite(el.duration) ? el.duration : 0);
    }
  }, [src]);

  useEffect(() => {
    const el = mediaRef.current;
    if (!el) return;
    el.muted = muted;
    el.volume = Math.max(0, Math.min(1, volume / 100));
  }, [muted, volume]);

  useImperativeHandle(ref, () => ({
    play: async () => {
      primingRef.current = false;
      const el = mediaRef.current;
      if (!el) return false;
      try {
        await el.play();
        return true;
      } catch {
        return false;
      }
    },
    pause: () => {
      primingRef.current = false;
      const el = mediaRef.current;
      if (!el) return;
      try {
        el.pause();
      } catch {
        // ignore
      }
    },
    seekTo: (sec: number) => {
      const el = mediaRef.current;
      if (!el) return;
      const safeSec = Math.max(0, Number.isFinite(sec) ? sec : 0);
      try {
        if (Number.isFinite(el.duration) && el.duration > 0) {
          el.currentTime = Math.min(safeSec, Math.max(0, el.duration - 0.05));
        } else {
          el.currentTime = safeSec;
        }
      } catch {
        // ignore seek failure before metadata
      }
    },
    getCurrentTime: () => {
      const el = mediaRef.current;
      return el && Number.isFinite(el.currentTime) ? el.currentTime : 0;
    },
    getDuration: () => {
      const el = mediaRef.current;
      return el && Number.isFinite(el.duration) ? el.duration : 0;
    },
    isPlaying: () => {
      const el = mediaRef.current;
      return Boolean(el && !el.paused && !el.ended && el.readyState >= 2);
    },
    isEnded: () => {
      const el = mediaRef.current;
      return Boolean(el && el.ended);
    },
    setVolume: (vol0to100: number) => {
      const el = mediaRef.current;
      if (!el) return;
      el.volume = Math.max(0, Math.min(1, vol0to100 / 100));
    },
    setMuted: (m: boolean) => {
      const el = mediaRef.current;
      if (!el) return;
      el.muted = m;
    },
    setPlaybackRate: (rate: number) => {
      const el = mediaRef.current;
      if (!el) return;
      const safe = Math.max(0.25, Math.min(2, Number(rate) || 1));
      try {
        el.playbackRate = safe;
      } catch {
        // ignore
      }
    },
    primeForMobilePlayback: (sec?: number) => {
      const el = mediaRef.current;
      if (!el) return;
      primingRef.current = true;
      try {
        el.muted = true;
        if (typeof sec === 'number' && Number.isFinite(sec)) {
          el.currentTime = Math.max(0, sec);
        }
        const p = el.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (!primingRef.current) return;
            primingRef.current = false;
            el.pause();
            if (typeof sec === 'number' && Number.isFinite(sec)) {
              el.currentTime = Math.max(0, sec);
            }
          }).catch(() => {
            primingRef.current = false;
          });
        }
      } catch {
        primingRef.current = false;
      }
    },
    unmuteAndPlay: async (sec?: number, vol0to100?: number) => {
      primingRef.current = false;
      const el = mediaRef.current;
      if (!el) return false;
      try {
        if (typeof sec === 'number' && Number.isFinite(sec)) {
          el.currentTime = Math.max(0, sec);
        }
        if (typeof vol0to100 === 'number') {
          el.volume = Math.max(0, Math.min(1, vol0to100 / 100));
        }
        el.muted = false;
        await el.play();
        return true;
      } catch {
        return false;
      }
    },
    isReady: () => readyRef.current,
  }));

  if (!hasVideo) {
    // Native <audio> element for uploaded MP3/WAV/OGG/M4A/FLAC (reliable on Desktop, iOS Safari & Android Chrome)
    return (
      <audio
        ref={(node) => {
          mediaRef.current = node;
        }}
        src={src}
        preload="auto"
        muted={muted}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          readyRef.current = true;
          el.muted = muted;
          el.volume = Math.max(0, Math.min(1, volume / 100));
          if (startSec > 0) {
            try {
              el.currentTime = startSec;
            } catch {
              // ignore
            }
          }
          cbRef.current.onReady?.(Number.isFinite(el.duration) ? el.duration : 0);
        }}
        onWaiting={() => {
          if (!primingRef.current) cbRef.current.onWaiting?.();
        }}
        onPlaying={() => {
          if (!primingRef.current) cbRef.current.onPlaying?.();
        }}
        onEnded={() => cbRef.current.onEnded?.()}
        onError={() => {
          const msg = '오디오 파일을 재생하지 못했습니다. 네트워크 상태 또는 오디오 형식을 확인해 주세요.';
          setErrorMsg(msg);
          cbRef.current.onError?.(msg);
        }}
        className="pointer-events-none fixed h-0 w-0 opacity-0"
      />
    );
  }

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden bg-[#07070D]">
      <div
        className="absolute inset-0 flex items-center justify-center transition-all duration-300"
        style={{
          visibility: visible ? 'visible' : 'hidden',
          opacity: visible ? 1 : 0,
          transform: `translateY(${offsetY}px) scale(${scale})`,
        }}
      >
        <video
          ref={(node) => {
            mediaRef.current = node;
          }}
          src={src}
          preload="auto"
          playsInline
          muted={muted}
          disablePictureInPicture
          controlsList="nodownload noplaybackrate"
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            readyRef.current = true;
            el.muted = muted;
            el.volume = Math.max(0, Math.min(1, volume / 100));
            if (startSec > 0) {
              try {
                el.currentTime = startSec;
              } catch {
                // ignore
              }
            }
            cbRef.current.onReady?.(Number.isFinite(el.duration) ? el.duration : 0);
          }}
          onWaiting={() => {
            if (!primingRef.current) cbRef.current.onWaiting?.();
          }}
          onPlaying={() => {
            if (!primingRef.current) cbRef.current.onPlaying?.();
          }}
          onEnded={() => cbRef.current.onEnded?.()}
          onError={() => {
            const msg = 'MP4 배경 영상을 재생하지 못했습니다. 코덱(H.264/AAC) 또는 네트워크 상태를 확인해 주세요.';
            setErrorMsg(msg);
            cbRef.current.onError?.(msg);
          }}
          className="h-full w-full object-cover"
        />
      </div>

      {/* Dim overlay to preserve crisp note readability over bright MP4 scenes */}
      <div
        className="pointer-events-none absolute inset-0 transition-opacity duration-200"
        style={{
          backgroundColor: '#07070D',
          opacity: visible ? Math.max(0.1, Math.min(0.95, dim)) : 0.96,
        }}
      />

      {errorMsg && (
        <div className="pointer-events-auto absolute bottom-5 left-5 z-20 max-w-sm rounded-xl border border-[#FF4F7D]/45 bg-[#151521]/95 p-3.5 text-xs text-[#FF88A8] shadow-xl backdrop-blur">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="leading-relaxed">{errorMsg}</p>
          </div>
        </div>
      )}
    </div>
  );
});
