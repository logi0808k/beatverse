import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { loadYouTubeIframeApi } from '../../lib/youtube';

export interface YouTubePlayerHandle {
  play: () => void;
  pause: () => void;
  seekTo: (sec: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number; // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
  setVolume: (vol0to100: number) => void;
  setMuted: (muted: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  isReady: () => boolean;
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration?: () => number;
  getPlayerState: () => number;
  setVolume: (volume: number) => void;
  setPlaybackRate?: (suggestedRate: number) => void;
  mute?: () => void;
  unMute?: () => void;
  unloadModule?: (moduleName: string) => void;
  setOption?: (moduleName: string, option: string, value: unknown) => void;
  destroy: () => void;
}

function disableYouTubeCaptions(player: YTPlayerInstance | null) {
  if (!player) return;
  try {
    player.unloadModule?.('captions');
  } catch {
    // ignore
  }
  try {
    player.unloadModule?.('cc');
  } catch {
    // ignore
  }
  try {
    player.setOption?.('captions', 'track', {});
  } catch {
    // ignore
  }
}

export const YouTubeBackground = forwardRef<
  YouTubePlayerHandle,
  {
    videoId: string;
    startSec?: number;
    endSec?: number;
    volume?: number;
    muted?: boolean;
    visible?: boolean;
    dim?: number;
    scale?: number;
    offsetY?: number;
    interactive?: boolean;
    onReady?: () => void;
    onStateChange?: (state: number) => void;
    onError?: (message: string) => void;
  }
>(function YouTubeBackground(
  {
    videoId,
    startSec = 0,
    endSec,
    volume = 72,
    muted = false,
    visible = true,
    dim = 0.58,
    scale = 1,
    offsetY = 0,
    interactive = false,
    onReady,
    onStateChange,
    onError,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const readyRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  // Store latest callbacks in refs so YT event handlers never capture stale closures
  const cbRef = useRef({ onReady, onStateChange, onError });
  cbRef.current = { onReady, onStateChange, onError };

  useImperativeHandle(ref, () => ({
    play: () => {
      if (readyRef.current && playerRef.current) playerRef.current.playVideo();
    },
    pause: () => {
      if (readyRef.current && playerRef.current) playerRef.current.pauseVideo();
    },
    seekTo: (sec: number) => {
      if (readyRef.current && playerRef.current) playerRef.current.seekTo(Math.max(0, sec), true);
    },
    getCurrentTime: () => {
      if (readyRef.current && playerRef.current) {
        try {
          return Number(playerRef.current.getCurrentTime()) || 0;
        } catch {
          return 0;
        }
      }
      return 0;
    },
    getDuration: () => {
      if (readyRef.current && playerRef.current) {
        try {
          return Number(playerRef.current.getDuration?.()) || 0;
        } catch {
          return 0;
        }
      }
      return 0;
    },
    getPlayerState: () => {
      if (readyRef.current && playerRef.current) {
        try {
          return Number(playerRef.current.getPlayerState());
        } catch {
          return -1;
        }
      }
      return -1;
    },
    setVolume: (vol: number) => {
      if (readyRef.current && playerRef.current) {
        playerRef.current.setVolume(Math.max(0, Math.min(100, Math.round(vol))));
      }
    },
    setMuted: (shouldMute: boolean) => {
      if (readyRef.current && playerRef.current) {
        if (shouldMute) {
          playerRef.current.mute?.();
          playerRef.current.setVolume(0);
        } else {
          playerRef.current.unMute?.();
        }
      }
    },
    setPlaybackRate: (rate: number) => {
      if (readyRef.current && playerRef.current) {
        try {
          playerRef.current.setPlaybackRate?.(rate);
        } catch {
          // ignore if rate unsupported by embed
        }
      }
    },
    isReady: () => readyRef.current,
  }));

  useEffect(() => {
    let active = true;
    setErrorMsg(null);
    readyRef.current = false;

    const mountId = `bv-yt-${videoId}-${retryKey}-${Math.random().toString(36).slice(2, 7)}`;

    loadYouTubeIframeApi()
      .then(() => {
        if (!active || !containerRef.current) return;
        containerRef.current.innerHTML = '';
        const target = document.createElement('div');
        target.id = mountId;
        target.style.width = '100%';
        target.style.height = '100%';
        containerRef.current.appendChild(target);

        const YT = (window as unknown as {
          YT: {
            Player: new (el: HTMLElement | string, opts: Record<string, unknown>) => YTPlayerInstance;
          };
        }).YT;

        playerRef.current = new YT.Player(target, {
          width: '100%',
          height: '100%',
          videoId,
          playerVars: {
            autoplay: 0,
            controls: 0, // Official YouTube param: hides pause/resume title chrome while keeping YouTube branding visible
            cc_load_policy: 0, // Disable closed captions during gameplay
            iv_load_policy: 3, // Disable annotations
            disablekb: 1, // Keep keyboard focus strictly on rhythm game
            fs: 0,
            rel: 0,
            playsinline: 1,
            start: Math.max(0, Math.floor(startSec)),
            ...(endSec && endSec > startSec ? { end: Math.ceil(endSec) } : {}),
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              if (!active) return;
              readyRef.current = true;
              if (muted) {
                playerRef.current?.mute?.();
                playerRef.current?.setVolume(0);
              } else {
                playerRef.current?.unMute?.();
                playerRef.current?.setVolume(Math.max(0, Math.min(100, Math.round(volume))));
              }
              disableYouTubeCaptions(playerRef.current);
              cbRef.current.onReady?.();
            },
            onApiChange: () => {
              if (!active) return;
              disableYouTubeCaptions(playerRef.current);
            },
            onStateChange: (ev: { data: number }) => {
              if (!active) return;
              if (ev.data === 1) {
                disableYouTubeCaptions(playerRef.current);
              }
              cbRef.current.onStateChange?.(ev.data);
            },
            onError: (ev: { data: number }) => {
              if (!active) return;
              const code = ev.data;
              const msg =
                code === 101 || code === 150
                  ? '이 YouTube 영상은 업로더 설정으로 외부 임베드 재생이 차단되어 있습니다.'
                  : code === 100
                    ? 'YouTube 영상을 찾을 수 없거나 비공개 상태입니다.'
                    : code === 5
                      ? '브라우저 HTML5 플레이어에서 이 영상을 재생할 수 없습니다.'
                      : `YouTube 영상 로드 오류 (코드: ${code})`;
              setErrorMsg(msg);
              cbRef.current.onError?.(msg);
            },
          },
        });
      })
      .catch((err) => {
        if (!active) return;
        const msg = err instanceof Error ? err.message : 'YouTube API 로드 실패';
        setErrorMsg(msg);
        cbRef.current.onError?.(msg);
      });

    return () => {
      active = false;
      readyRef.current = false;
      try {
        playerRef.current?.destroy();
      } catch {
        // ignore
      }
      playerRef.current = null;
    };
    // Re-init only when videoId or retryKey changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId, retryKey]);

  useEffect(() => {
    if (readyRef.current && playerRef.current) {
      if (muted) {
        playerRef.current.mute?.();
        playerRef.current.setVolume(0);
      } else {
        playerRef.current.unMute?.();
        playerRef.current.setVolume(Math.max(0, Math.min(100, Math.round(volume))));
      }
    }
  }, [muted, volume]);

  return (
    <div className="absolute inset-0 overflow-hidden bg-[#07090F]">
      {/* Visible compliant YouTube player scaled/positioned inside background viewport */}
      <div
        className={`absolute inset-0 flex items-center justify-center transition-transform duration-200 ${
          interactive && visible ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
        style={{
          transform: `translateY(${offsetY}%) scale(${scale})`,
        }}
      >
        <div ref={containerRef} className="aspect-video h-full w-full max-w-none" />
      </div>

      {/* Adjustable dimming layer (opaque dark stage cover when video display is toggled OFF so audio still loads & plays!) */}
      <div
        className="pointer-events-none absolute inset-0 transition-opacity duration-200"
        style={{
          background: !visible
            ? '#07090F'
            : `radial-gradient(circle at 50% 45%, rgba(11,11,18,${Math.max(0.18, dim * 0.72)}) 0%, rgba(11,11,18,${Math.min(0.95, dim)}) 100%)`,
        }}
      />

      {errorMsg && (
        <div className="pointer-events-auto absolute left-4 top-20 z-30 flex max-w-md items-start gap-2.5 rounded-xl border border-[#FF4F7D]/45 bg-[#151521]/95 p-3 text-xs text-[#FF88A8] shadow-xl">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="flex-1 space-y-2">
            <p>{errorMsg}</p>
            <button
              type="button"
              onClick={() => setRetryKey((k) => k + 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-white/15"
            >
              <RefreshCw className="h-3 w-3" /> 영상 다시 불러오기
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
