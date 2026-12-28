import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Gamepad2, Pause, Play, Volume2, VolumeX, X } from 'lucide-react';
import { usePreviewPlayer } from '../../contexts/PreviewPlayerContext';
import { useSettings } from '../../contexts/SettingsContext';
import { formatTime } from '../../lib/utils';
import type { Chart } from '../../types/game';
import { YouTubeBackground } from '../game/YouTubeBackground';
import { ChartArtwork } from '../ui/ChartArtwork';

export function GlobalMiniPlayer({
  onLaunchGame,
   onOpenDetail,
}: {
  onLaunchGame: (chart: Chart) => void;
  onOpenDetail: (chart: Chart) => void;
}) {
  const {
    currentChart,
    isPlaying,
    elapsedSec,
    durationSec,
    youtubeVideoId,
    ytHandleRef,
    pausePreview,
    resumePreview,
    stopPreview,
    seekPreview,
    notifyYtReady,
    notifyYtState,
  } = usePreviewPlayer();
  const { settings, updateSettings } = useSettings();
  const prefersReducedMotion = useReducedMotion();

  return (
    <AnimatePresence>
      {currentChart && (
        <motion.div
          key="bv-global-mini-player"
          initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 }}
          animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 20 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-x-3 bottom-[4.5rem] z-40 mx-auto max-w-4xl md:bottom-4"
        >
          <div className="bv-glass relative overflow-hidden rounded-2xl border border-[var(--bv-border-strong)] px-3.5 py-2.5 shadow-2xl">
            {/* Scrubber bar along top edge */}
            <div className="mb-2 flex items-center gap-2.5 text-[10px] text-[var(--bv-text-subtle)] bv-tabular">
              <span>{formatTime(elapsedSec)}</span>
              <input
                type="range"
                aria-label="미리듣기 재생 위치"
                min={0}
                max={Math.max(1, Math.round(durationSec))}
                value={Math.min(Math.round(durationSec), Math.round(elapsedSec))}
                onChange={(e) => seekPreview(Number(e.target.value))}
                className="h-1 flex-1 accent-[var(--bv-primary)]"
              />
              <span>{formatTime(durationSec)}</span>
            </div>

            <div className="flex items-center justify-between gap-3">
              {/* Left Artwork / Compliant Mini YT Frame + Song Info */}
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className="relative h-11 w-16 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-black">
                  <ChartArtwork chart={currentChart} className="h-full w-full" />
                  {youtubeVideoId && (
                    <div className="absolute inset-0">
                      <YouTubeBackground
                        ref={ytHandleRef}
                        videoId={youtubeVideoId}
                        startSec={currentChart.startTimeSec}
                        endSec={currentChart.endTimeSec}
                        volume={settings.musicVolume * 100}
                        muted={settings.musicVolume === 0}
                        visible={true}
                        dim={0.15}
                        onReady={notifyYtReady}
                        onStateChange={notifyYtState}
                      />
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onOpenDetail(currentChart)}
                  className="min-w-0 text-left focus:outline-none"
                >
                  <div className="truncate text-xs font-bold text-[var(--bv-text)] hover:text-[var(--bv-primary)] sm:text-sm">
                    {currentChart.title}
                  </div>
                  <div className="truncate text-[11px] text-[var(--bv-text-muted)]">
                    {currentChart.song?.artist || currentChart.creatorName} · {currentChart.keyCount}K ·{' '}
                    {currentChart.bpm} BPM
                  </div>
                </button>
              </div>

              {/* Center/Right Controls */}
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => (isPlaying ? pausePreview() : resumePreview())}
                  aria-label={isPlaying ? '일시정지' : '재생'}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--bv-primary)] text-[#090A0D] transition hover:brightness-110"
                >
                  {isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-4 w-4 fill-current" />
                  )}
                </button>

                {/* Volume control (desktop) */}
                <div className="hidden items-center gap-1.5 sm:flex">
                  <button
                    type="button"
                    aria-label="음소거 전환"
                    onClick={() =>
                      updateSettings({ musicVolume: settings.musicVolume > 0 ? 0 : 0.72 })
                    }
                    className="rounded-lg p-1.5 text-[var(--bv-text-muted)] hover:bg-white/[0.06] hover:text-[var(--bv-text)]"
                  >
                    {settings.musicVolume === 0 ? (
                      <VolumeX className="h-4 w-4" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </button>
                  <input
                    type="range"
                    aria-label="미리듣기 볼륨"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.musicVolume}
                    onChange={(e) => updateSettings({ musicVolume: Number(e.target.value) })}
                    className="h-1 w-16 accent-[var(--bv-primary)]"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const target = currentChart;
                    stopPreview();
                    onLaunchGame(target);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--bv-border-strong)] bg-[var(--bv-primary-soft)] px-3 text-xs font-bold text-[var(--bv-text)] transition hover:bg-[var(--bv-primary)] hover:text-[#090A0D]"
                >
                  <Gamepad2 className="h-3.5 w-3.5" />
                  <span className="hidden xs:inline">플레이</span>
                </button>

                <button
                  type="button"
                  onClick={stopPreview}
                  aria-label="미리듣기 닫기"
                  className="rounded-lg p-1.5 text-[var(--bv-text-subtle)] transition hover:bg-white/[0.08] hover:text-[var(--bv-text)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
