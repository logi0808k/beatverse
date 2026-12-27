import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Bug,
  Crown,
  Eye,
  EyeOff,
  Flame,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Shuffle,
  Swords,
  Target,
  Volume2,
  X,
} from 'lucide-react';
import { useSettings } from '../../contexts/SettingsContext';
import { useToast } from '../../contexts/ToastContext';
import { BeatverseAudioEngine, sharedAudioEngine } from '../../lib/audioSynth';
import { applyLaneEffector, getEffectiveJudgementWindows } from '../../lib/effectors';
import { RhythmEngine } from '../../engine/RhythmEngine';
import {
  CRITICAL_HEALTH_THRESHOLD,
  INITIAL_HEALTH,
  LOW_HEALTH_WARNING_THRESHOLD,
} from '../../engine/scoring';
import type { HudSnapshot } from '../../engine/types';
import { formatNumber, formatTime } from '../../lib/utils';
import { extractYouTubeId } from '../../lib/youtube';
import type { Chart, GaugeMode, LaneEffector } from '../../types/game';
import type {
  PvpJudgeMode,
  PvpPlayerProgress,
  PvpPlayerState,
  PvpRoomMode,
} from '../../types/pvp';
import { Button } from '../ui/Button';
import { DifficultyBadge, SourceBadge } from '../ui/Badge';
import { PvpVsIntroOverlay } from '../pvp/PvpVsIntroOverlay';
import { AutoCalibrationModal } from './AutoCalibrationModal';
import { YouTubeBackground, type YouTubePlayerHandle } from './YouTubeBackground';

const YT_STATE_LABELS: Record<number, string> = {
  [-1]: 'UNSTARTED',
  0: 'ENDED',
  1: 'PLAYING',
  2: 'PAUSED',
  3: 'BUFFERING',
  5: 'CUED',
};

export interface GamePvpConfig {
  mode?: PvpRoomMode;
  judgeMode?: PvpJudgeMode;
  rouletteWinner?: 'host' | 'guest' | null;
  meState?: PvpPlayerState;
  opponentState?: PvpPlayerState;
  allLoaded?: boolean;
  myName: string;
  opponentName: string;
  opponentProgress: PvpPlayerProgress;
  opponentConnected: boolean;
  opponentFinished: boolean;
  waitingForOpponentResult?: boolean;
  onMediaLoaded?: () => void;
  onProgressPush: (progress: PvpPlayerProgress) => void;
  onForfeit: () => void;
}

export interface ActiveMissionBanner {
  id: string;
  title: string;
  objectiveText: string;
  gaugeMode?: GaugeMode;
  hardJudge?: boolean;
}

export function GamePlayView({
  chart,
  customAudioBuffer,
  pvpConfig,
  missionBanner,
  initialAutoPlay = false,
  onExit,
  onComplete,
}: {
  chart: Chart;
  customAudioBuffer?: AudioBuffer | null;
  pvpConfig?: GamePvpConfig | null;
  missionBanner?: ActiveMissionBanner | null;
  initialAutoPlay?: boolean;
  onExit: () => void;
  onComplete: (snap: HudSnapshot, durationPlayedSec: number) => void;
}) {
  const { settings, updateSettings } = useSettings();
  const { pushToast } = useToast();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<RhythmEngine | null>(null);
  const audioRef = useRef<BeatverseAudioEngine | null>(null);
  const ytRef = useRef<YouTubePlayerHandle | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const ytBufferTimerRef = useRef<number | null>(null);

  // Drift-corrected monotonic clock for YouTube / silent charts
  const monoClockRef = useRef({
    running: false,
    anchorPerfMs: 0,
    anchorTrackMs: 0,
    lastDriftMs: 0,
    lastYtTrackMs: 0,
  });
  const sessionActiveRef = useRef(false);
  const pausedRef = useRef(false);
  const bufferingRef = useRef(false);

  const resolvedYoutubeId =
    chart.youtubeId ||
    chart.song?.youtubeId ||
    (chart.youtubeUrl ? extractYouTubeId(chart.youtubeUrl) : null) ||
    (chart.song?.youtubeUrl ? extractYouTubeId(chart.song.youtubeUrl) : null) ||
    undefined;
  const hasYouTube = Boolean(resolvedYoutubeId);
  const hasBuffer = Boolean(customAudioBuffer);
  const hasSynth = Boolean(chart.song?.synthSpec && !hasBuffer && !hasYouTube);
  const muteYouTubeForVisualOnly = hasBuffer && hasYouTube;
  const activeSourceLabel = hasBuffer
    ? hasYouTube
      ? 'Web Audio + YouTube MV(음소거 배경)'
      : 'Web Audio (AudioBuffer)'
    : hasSynth
      ? 'Web Audio (Synth)'
      : hasYouTube
        ? 'YouTube IFrame API'
        : 'Monotonic Timer';

  const [ytReady, setYtReady] = useState(!hasYouTube);
  const [ytState, setYtState] = useState(-1);
  const [ytBuffering, setYtBuffering] = useState(false);
  const [started, setStarted] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);
  const [showSyncDebug, setShowSyncDebug] = useState(false);
  const [debugMetrics, setDebugMetrics] = useState({ driftMs: 0, ytMs: 0 });
  const [forfeitPromptOpen, setForfeitPromptOpen] = useState(false);
  const [calibModalOpen, setCalibModalOpen] = useState(false);
  const [autoPlayMode, setAutoPlayMode] = useState(initialAutoPlay);
  const [effectorSeed] = useState(() => Date.now());
  const lastPvpPushAtRef = useRef(0);
  const pvpPushRef = useRef(pvpConfig?.onProgressPush);
  pvpPushRef.current = pvpConfig?.onProgressPush;
  const pvpAutoStartedRef = useRef(false);
  const pvpLoadedNotifiedRef = useRef(false);

  const activeEffector: LaneEffector = settings.laneEffector ?? 'none';
  const activeGauge: GaugeMode = missionBanner?.gaugeMode ?? settings.gaugeMode ?? 'standard';
  const isHardJudge = Boolean(
    pvpConfig?.judgeMode === 'hard' || missionBanner?.hardJudge
  );

  const effectiveChart = useMemo<Chart>(() => {
    if (activeEffector === 'none') return chart;
    const { notes } = applyLaneEffector(chart.notes, chart.keyCount, activeEffector, effectorSeed);
    return { ...chart, notes };
  }, [activeEffector, chart, effectorSeed]);

  const effectiveWindows = useMemo(
    () => getEffectiveJudgementWindows(settings.judgementWindows, isHardJudge),
    [isHardJudge, settings.judgementWindows]
  );

  const [hud, setHud] = useState<HudSnapshot>({
    timeMs: 0,
    durationMs: Math.max(10000, (chart.endTimeSec - chart.startTimeSec) * 1000),
    score: 0,
    accuracy: 100,
    combo: 0,
    maxCombo: 0,
    lastJudgement: null,
    lastJudgementSeq: 0,
    counts: { PERFECT: 0, GOOD: 0, OFFBEAT: 0, MISS: 0 },
    paused: false,
    ended: false,
    failed: false,
    health: INITIAL_HEALTH,
    damageSeq: 0,
    progressRatio: 0,
    milestone: null,
    fps: 60,
    lastDeltaMs: null,
    avgAbsErrorMs: 0,
    meanSignedErrorMs: 0,
    fastCount: 0,
    lateCount: 0,
    visibleNotes: 0,
    totalNotes: chart.notes.length,
    activeHoldCount: 0,
  });

  // Always read latest chart-relative elapsed ms (fixes startTimeSec > 0 bug for synth/buffer!)
  const getActiveTimeMs = useCallback(() => {
    if ((hasSynth || hasBuffer) && audioRef.current) {
      return Math.max(0, (audioRef.current.getCurrentTimeSec() - chart.startTimeSec) * 1000);
    }

    const mc = monoClockRef.current;
    let est = mc.running
      ? mc.anchorTrackMs + (performance.now() - mc.anchorPerfMs)
      : mc.anchorTrackMs;

    // Smooth PLL drift correction against YouTube IFrame Player clock
    if (hasYouTube && ytRef.current?.isReady() && mc.running && !bufferingRef.current) {
      const state = ytRef.current.getPlayerState();
      if (state === 1) {
        const ytTrackMs = Math.max(0, (ytRef.current.getCurrentTime() - chart.startTimeSec) * 1000);
        const drift = ytTrackMs - est;
        mc.lastYtTrackMs = ytTrackMs;
        mc.lastDriftMs = drift;

        if (Math.abs(drift) > 55) {
          // Hard snap on large jump (initial load lag, tab switch, seek)
          mc.anchorTrackMs = ytTrackMs;
          mc.anchorPerfMs = performance.now();
          est = ytTrackMs;
        } else if (Math.abs(drift) > 8) {
          // Gentle PLL pull for zero visual stutter
          mc.anchorTrackMs += drift * 0.1;
        }
      }
    }
    return Math.max(0, est);
  }, [chart.startTimeSec, hasBuffer, hasSynth, hasYouTube]);

  const clearCountdown = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (ytBufferTimerRef.current !== null) {
      window.clearTimeout(ytBufferTimerRef.current);
      ytBufferTimerRef.current = null;
    }
  }, []);

  const stopAllMedia = useCallback(() => {
    clearCountdown();
    sessionActiveRef.current = false;
    bufferingRef.current = false;
    setYtBuffering(false);
    monoClockRef.current.running = false;
    if (audioRef.current) {
      audioRef.current.dispose(); // Close previous AudioContext to prevent Chrome context limit!
      audioRef.current = null;
    }
    ytRef.current?.pause();
    engineRef.current?.dispose();
    engineRef.current = null;
  }, [clearCountdown]);

  const startPlaybackSession = useCallback(
    (overrideAutoPlay?: boolean) => {
      if (!canvasRef.current) return;
      stopAllMedia();
      const useAuto = overrideAutoPlay ?? autoPlayMode;
      setAutoPlayMode(useAuto);

      // Unlock shared SFX context on explicit user gesture
      sharedAudioEngine.setVolumes(settings.musicVolume, settings.sfxVolume);
      sharedAudioEngine.ensureContext();

      const audio = new BeatverseAudioEngine();
      audio.setVolumes(settings.musicVolume, settings.sfxVolume);
      audioRef.current = audio;

      monoClockRef.current = {
        running: false,
        anchorPerfMs: performance.now(),
        anchorTrackMs: 0,
        lastDriftMs: 0,
        lastYtTrackMs: 0,
      };

      const keyBindings = settings.keyBindings[effectiveChart.keyCount];
      const enableFail = !pvpConfig && !useAuto && activeGauge !== 'no_fail';
      const hardGauge = !pvpConfig && activeGauge === 'hard';

      const engine = new RhythmEngine(canvasRef.current, {
        chart: effectiveChart,
        audioOffsetMs: settings.audioOffsetMs,
        judgeOffsetMs: settings.judgeOffsetMs,
        noteSpeed: settings.noteSpeed,
        scrollDirection: settings.scrollDirection,
        judgeLinePos: settings.judgeLinePos,
        noteScale: settings.noteScale,
        keyBindings,
        effectsEnabled: settings.effectsEnabled,
        enableFail,
        hardGauge,
        autoPlay: useAuto,
        showFastLate: settings.showFastLate !== false,
        showSyncDebug,
        windows: effectiveWindows,
        skins: settings.equippedSkins,
        getExternalTimeMs: getActiveTimeMs,
        onHudUpdate: (snap) => {
          setHud(snap);
          if (hasYouTube) {
            setDebugMetrics({
              driftMs: Math.round(monoClockRef.current.lastDriftMs),
              ytMs: Math.round(monoClockRef.current.lastYtTrackMs),
            });
          }
          if (pvpPushRef.current && !snap.ended) {
            const now = performance.now();
            if (now - lastPvpPushAtRef.current >= 110) {
              lastPvpPushAtRef.current = now;
              pvpPushRef.current({
                score: snap.score,
                accuracy: snap.accuracy,
                combo: snap.combo,
                maxCombo: snap.maxCombo,
                progressRatio: snap.progressRatio,
                lastJudgement: snap.lastJudgement,
                counts: snap.counts,
                fullComboAlive: snap.counts.MISS === 0 && snap.counts.OFFBEAT === 0,
              });
            }
          }
        },
        onJudgementSfx: (j) => sharedAudioEngine.playHitSfx(j),
        onFailSfx: () => sharedAudioEngine.playFailSfx(),
        onFinish: (finalSnap) => {
          sessionActiveRef.current = false;
          audio.dispose();
          audioRef.current = null;
          ytRef.current?.pause();
          monoClockRef.current.running = false;
          if (useAuto) {
            pushToast(
              'info',
              'AUTO DJ 관전 시연 종료',
              '자동 연주 모드는 경험치·랭킹 기록에 반영되지 않습니다.'
            );
            onExit();
            return;
          }
          onComplete(finalSnap, Math.max(1, finalSnap.timeMs / 1000));
        },
      });
    engineRef.current = engine;
    pausedRef.current = false;
    setHud((prev) => ({ ...prev, health: INITIAL_HEALTH, failed: false, damageSeq: 0 }));
    setStarted(true);
    setPaused(false);
    setCountdown(3);
    sharedAudioEngine.playClickSfx(false);

    // Keep YouTube strictly paused & muted during 3-2-1 countdown (seekTo auto-plays YT, so do NOT seek yet!)
    if (hasYouTube && ytRef.current?.isReady()) {
      ytRef.current.pause();
      ytRef.current.setMuted(true);
    }

    let step = 3;
    countdownTimerRef.current = window.setInterval(() => {
      step -= 1;
      if (step <= 0) {
        clearCountdown();
        if (!engineRef.current) return; // guard if exited mid-countdown
        setCountdown(null);
        sharedAudioEngine.playClickSfx(true);
        sessionActiveRef.current = true;
        monoClockRef.current = {
          running: true,
          anchorPerfMs: performance.now(),
          anchorTrackMs: 0,
          lastDriftMs: 0,
          lastYtTrackMs: 0,
        };
        if (hasBuffer && customAudioBuffer) {
          audio.startAudioBuffer(customAudioBuffer, chart.startTimeSec);
          // Also play YouTube MV strictly MUTED in sync so background video shows without double audio!
          if (hasYouTube && ytRef.current?.isReady()) {
            ytRef.current.setMuted(true);
            ytRef.current.seekTo(chart.startTimeSec);
            ytRef.current.play();
          }
        } else if (hasSynth && chart.song?.synthSpec) {
          audio.startSynth(chart.song.synthSpec, chart.startTimeSec);
        } else if (hasYouTube && ytRef.current?.isReady()) {
          ytRef.current.setMuted(false);
          ytRef.current.seekTo(chart.startTimeSec);
          ytRef.current.setVolume(settings.musicVolume * 100);
          ytRef.current.play();
          // Brief initial buffering hold until YouTube fires PLAYING (falls back after 2.2s if blocked)
          if (!ytError) {
            bufferingRef.current = true;
            setYtBuffering(true);
            monoClockRef.current.running = false;
            engine.setPaused(true);
            ytBufferTimerRef.current = window.setTimeout(() => {
              ytBufferTimerRef.current = null;
              if (bufferingRef.current && sessionActiveRef.current && !pausedRef.current) {
                bufferingRef.current = false;
                setYtBuffering(false);
                monoClockRef.current.anchorPerfMs = performance.now();
                monoClockRef.current.running = true;
                engineRef.current?.setPaused(false);
              }
            }, 2200);
          }
        }
        engine.start();
      } else {
        setCountdown(step);
        sharedAudioEngine.playClickSfx(false);
      }
    }, 750);
  }, [
    activeGauge,
    autoPlayMode,
    chart,
    clearCountdown,
    customAudioBuffer,
    effectiveChart,
    effectiveWindows,
    getActiveTimeMs,
    hasBuffer,
    hasSynth,
    hasYouTube,
    onComplete,
    onExit,
    pushToast,
    pvpConfig,
    settings,
    showSyncDebug,
    stopAllMedia,
    ytError,
  ]);

  // Handle YouTube player state transitions accurately
  const handleYtStateChange = useCallback(
    (state: number) => {
      setYtState(state);
      if (!sessionActiveRef.current || !engineRef.current) return;
      // When local AudioBuffer is driving audio & YouTube is muted visual-only background,
      // never let YouTube buffering/pause/end hijack the AudioBuffer timing!
      if (muteYouTubeForVisualOnly) {
        if (state === 1) ytRef.current?.setMuted(true);
        return;
      }

      if (state === 3) {
        // BUFFERING: freeze clock so notes don't fall while video stalls
        if (!pausedRef.current) {
          monoClockRef.current.anchorTrackMs = getActiveTimeMs();
          monoClockRef.current.running = false;
          bufferingRef.current = true;
          setYtBuffering(true);
          engineRef.current.setPaused(true);
        }
      } else if (state === 1) {
        // PLAYING: snap clock directly to YouTube current time and unfreeze
        if (!pausedRef.current) {
          const ytTrackMs = ytRef.current
            ? Math.max(0, (ytRef.current.getCurrentTime() - chart.startTimeSec) * 1000)
            : monoClockRef.current.anchorTrackMs;
          monoClockRef.current.anchorTrackMs = ytTrackMs;
          monoClockRef.current.anchorPerfMs = performance.now();
          monoClockRef.current.lastYtTrackMs = ytTrackMs;
          monoClockRef.current.lastDriftMs = 0;
          monoClockRef.current.running = true;
          bufferingRef.current = false;
          setYtBuffering(false);
          engineRef.current.setPaused(false);
        }
      } else if (state === 2) {
        // PAUSED from native YouTube control
        if (!pausedRef.current && !bufferingRef.current) {
          monoClockRef.current.anchorTrackMs = getActiveTimeMs();
          monoClockRef.current.running = false;
          pausedRef.current = true;
          setPaused(true);
          engineRef.current.setPaused(true);
        }
      } else if (state === 0) {
        // ENDED
        engineRef.current.finishNow();
      }
    },
    [chart.startTimeSec, getActiveTimeMs]
  );

  const togglePause = useCallback(() => {
    if (!started || countdown !== null) return;
    setPaused((prev) => {
      const next = !prev;
      pausedRef.current = next;
      if (next) {
        monoClockRef.current.anchorTrackMs = getActiveTimeMs();
        monoClockRef.current.running = false;
        audioRef.current?.pause();
        ytRef.current?.pause();
        engineRef.current?.setPaused(true);
      } else {
        monoClockRef.current.anchorPerfMs = performance.now();
        monoClockRef.current.running = !bufferingRef.current;
        audioRef.current?.resume();
        if (hasYouTube && ytRef.current?.isReady()) {
          if (muteYouTubeForVisualOnly) {
            ytRef.current.setMuted(true);
            const curSec = chart.startTimeSec + getActiveTimeMs() / 1000;
            ytRef.current.seekTo(curSec);
          } else {
            ytRef.current.setMuted(false);
            ytRef.current.setVolume(settings.musicVolume * 100);
          }
          ytRef.current.play();
        }
        engineRef.current?.setPaused(bufferingRef.current);
      }
      return next;
    });
  }, [chart.startTimeSec, countdown, getActiveTimeMs, hasYouTube, muteYouTubeForVisualOnly, settings.musicVolume, started]);

  // Keep engine visual & calibration settings live-synced
  useEffect(() => {
    audioRef.current?.setVolumes(settings.musicVolume, settings.sfxVolume);
    sharedAudioEngine.setVolumes(settings.musicVolume, settings.sfxVolume);
    engineRef.current?.updateVisualConfig({
      noteSpeed: settings.noteSpeed,
      scrollDirection: settings.scrollDirection,
      judgeLinePos: settings.judgeLinePos,
      noteScale: settings.noteScale,
      effectsEnabled: settings.effectsEnabled,
      showSyncDebug,
      keyBindings: settings.keyBindings[effectiveChart.keyCount],
      windows: effectiveWindows,
      showFastLate: settings.showFastLate !== false,
      skins: settings.equippedSkins,
      audioOffsetMs: settings.audioOffsetMs,
      judgeOffsetMs: settings.judgeOffsetMs,
    });
  }, [effectiveChart.keyCount, effectiveWindows, settings, showSyncDebug]);

  // Notify PvP server as soon as our chart & media are ready, then start together when allLoaded fires!
  useEffect(() => {
    if (pvpConfig && ytReady && !pvpLoadedNotifiedRef.current) {
      pvpLoadedNotifiedRef.current = true;
      pvpConfig.onMediaLoaded?.();
    }
  }, [pvpConfig, ytReady]);

  useEffect(() => {
    const canLaunchPvp = Boolean(
      pvpConfig && ytReady && (pvpConfig.allLoaded ?? true) && !started && !pvpAutoStartedRef.current
    );
    if (canLaunchPvp) {
      pvpAutoStartedRef.current = true;
      startPlaybackSession(false);
    }
  }, [pvpConfig, started, startPlaybackSession, ytReady]);

  // Shortcuts: Escape pause (or forfeit prompt in PvP), F3 sync debug, visibilitychange auto-pause
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (calibModalOpen) return;
      if (e.code === 'F3') {
        e.preventDefault();
        setShowSyncDebug((v) => !v);
      } else if (e.code === 'Escape' && started && countdown === null) {
        e.preventDefault();
        if (pvpConfig) {
          setForfeitPromptOpen((v) => !v);
        } else {
          togglePause();
        }
      }
    };
    const onVis = () => {
      if (document.hidden && started && !pausedRef.current && countdown === null && !pvpConfig) {
        togglePause();
        pushToast('info', '자동 일시정지', '탭이 비활성화되어 싱크 보호를 위해 게임을 멈췄습니다.');
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [calibModalOpen, countdown, pushToast, pvpConfig, started, togglePause]);

  // Guaranteed unmount cleanup
  useEffect(() => {
    return () => {
      stopAllMedia();
    };
  }, [stopAllMedia]);

  const remainingSec = Math.max(0, (hud.durationMs - hud.timeMs) / 1000);
  const hpDangerRatio =
    started && !paused && hud.health <= LOW_HEALTH_WARNING_THRESHOLD
      ? Math.max(0, Math.min(1, (LOW_HEALTH_WARNING_THRESHOLD - hud.health) / LOW_HEALTH_WARNING_THRESHOLD))
      : 0;
  const isCriticalHp = started && !paused && hud.health <= CRITICAL_HEALTH_THRESHOLD;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-[#0B0B12] select-none">
      {/* Background layer */}
      {hasYouTube && resolvedYoutubeId ? (
        <YouTubeBackground
          ref={ytRef}
          videoId={resolvedYoutubeId}
          startSec={chart.startTimeSec}
          endSec={chart.endTimeSec}
          volume={muteYouTubeForVisualOnly ? 0 : settings.musicVolume * 100}
          muted={muteYouTubeForVisualOnly}
          visible={settings.showVideo}
          dim={settings.videoDim}
          scale={settings.videoScale}
          offsetY={settings.videoOffsetY}
          onReady={() => setYtReady(true)}
          onStateChange={handleYtStateChange}
          onError={(msg) => {
            setYtError(msg);
            setYtReady(true);
            if (bufferingRef.current) {
              bufferingRef.current = false;
              setYtBuffering(false);
              monoClockRef.current.anchorPerfMs = performance.now();
              monoClockRef.current.running = true;
              engineRef.current?.setPaused(false);
            }
          }}
        />
      ) : (
        <div className="pointer-events-none absolute inset-0">
          {chart.thumbnailUrl && (
            <img
              src={chart.thumbnailUrl}
              alt=""
              className="h-full w-full scale-105 object-cover opacity-25 blur-2xl"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-b from-[#0B0B12]/70 via-[#0B0B12]/55 to-[#0B0B12]/90" />
        </div>
      )}

      {/* Full-viewport Canvas Stage (stretches edge-to-edge with zero top gap) */}
      <div className="absolute inset-0 z-10 overflow-hidden">
        <canvas ref={canvasRef} className="block h-full w-full" />

        {/* Mobile touch pads */}
        <div
          className="absolute inset-x-0 bottom-0 flex justify-center sm:hidden"
          style={{ height: '18%' }}
        >
          <div className="flex w-[94%] max-w-[680px]">
            {Array.from({ length: chart.keyCount }).map((_, idx) => (
              <button
                key={idx}
                type="button"
                aria-label={`Lane ${idx + 1}`}
                className="flex-1 bg-transparent active:bg-white/10"
                onPointerDown={() => engineRef.current?.triggerPointerLane(idx, true)}
                onPointerUp={() => engineRef.current?.triggerPointerLane(idx, false)}
                onPointerLeave={() => engineRef.current?.triggerPointerLane(idx, false)}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Rhythm Plus V2-style Low-HP Red Danger Vignette (ONLY shown when HP drops below threshold) */}
      {hpDangerRatio > 0 && !pvpConfig && (
        <div
          className={`pointer-events-none absolute inset-0 z-[15] transition-opacity duration-300 ${
            isCriticalHp ? 'bv-danger-vignette-critical' : 'bv-danger-vignette'
          }`}
          style={{
            background: `radial-gradient(ellipse at center, transparent ${Math.round(
              52 - hpDangerRatio * 14
            )}%, rgba(255, 22, 68, ${(0.22 + hpDangerRatio * 0.48).toFixed(3)}) 100%)`,
            boxShadow: `inset 0 0 ${Math.round(70 + hpDangerRatio * 95)}px rgba(255, 20, 65, ${(
              0.32 +
              hpDangerRatio * 0.52
            ).toFixed(3)})`,
          }}
        />
      )}

      {/* Critical HP Warning Banner */}
      {isCriticalHp && !pvpConfig && (
        <div className="pointer-events-none absolute inset-x-0 top-16 z-30 flex justify-center">
          <div className="animate-pulse inline-flex items-center gap-1.5 rounded-full border border-[#FF3B6B]/65 bg-[#FF1E56]/25 px-3.5 py-1 font-display text-[11px] font-extrabold tracking-wider text-[#FF8CA8] shadow-[0_0_24px_rgba(255,30,86,0.45)] backdrop-blur-md">
            <AlertTriangle className="h-3.5 w-3.5 text-[#FF3B6B]" />
            DANGER · HP {Math.ceil(hud.health)}%
          </div>
        </div>
      )}

      {/* Floating Top HUD Overlay (does not push canvas down) */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-[#0B0B12]/80 via-[#0B0B12]/38 to-transparent">
        {/* Top progress bar */}
        <div className="h-1 w-full bg-white/10">
          <div
            className="bv-gradient-bg h-full transition-all duration-100"
            style={{ width: `${Math.min(100, Math.round(hud.progressRatio * 1000) / 10)}%` }}
          />
        </div>

        {/* Minimal Gameplay HUD Header */}
        <div className="flex items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-bold text-white sm:text-base">{chart.title}</h1>
              <DifficultyBadge difficulty={chart.difficulty} rating={chart.levelRating} />
              <span className="hidden rounded-lg border border-white/15 bg-black/40 px-2 py-0.5 font-display text-[11px] font-bold text-[#00D9FF] sm:inline">
                {chart.keyCount}K
              </span>
              <span className="hidden md:inline">
                <SourceBadge source={chart.source} />
              </span>
              {autoPlayMode && (
                <span className="rounded-lg border border-[#FFE066]/45 bg-[#FFE066]/15 px-2 py-0.5 font-display text-[10px] font-black text-[#FFE066]">
                  AUTO DJ SHOWCASE
                </span>
              )}
              {!pvpConfig && activeGauge === 'no_fail' && !autoPlayMode && (
                <span className="rounded-lg border border-[#2DE0A0]/40 bg-[#2DE0A0]/15 px-2 py-0.5 font-display text-[10px] font-bold text-[#2DE0A0]">
                  NO FAIL 연습
                </span>
              )}
              {(!pvpConfig && activeGauge === 'hard') || isHardJudge ? (
                <span className="rounded-lg border border-[#FF3B6B]/45 bg-[#FF1E56]/20 px-2 py-0.5 font-display text-[10px] font-black text-[#FF8CA8]">
                  {isHardJudge ? 'HARD JUDGE' : 'HARD GAUGE'}
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 truncate text-xs text-white/65">
              {chart.song?.artist || chart.creatorName} · {chart.bpm} BPM · 남은 시간{' '}
              <span className="font-display text-white/90">{formatTime(remainingSec)}</span>
            </p>
          </div>

          <div className="pointer-events-auto flex items-center gap-3 sm:gap-5">
            <div className="hidden text-right sm:block">
              <div className="text-[10px] font-semibold tracking-wider text-white/50">SCORE</div>
              <div className="font-display text-lg font-extrabold text-white">
                {formatNumber(hud.score).padStart(7, '0')}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] font-semibold tracking-wider text-white/50">ACCURACY</div>
              <div className="font-display text-lg font-extrabold text-[#00D9FF]">
                {hud.accuracy.toFixed(2)}%
              </div>
            </div>
            <div className="hidden text-right md:block">
              <div className="text-[10px] font-semibold tracking-wider text-white/50">MAX COMBO</div>
              <div className="font-display text-lg font-extrabold text-[#C1A3FF]">
                {hud.maxCombo}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="icon"
                variant={showSyncDebug ? 'primary' : 'ghost'}
                aria-label="싱크 디버그 HUD (F3)"
                title="싱크 디버그 HUD 토글 (F3)"
                onClick={() => setShowSyncDebug((v) => !v)}
              >
                <Bug className="h-4 w-4" />
              </Button>
              {started && !pvpConfig && (
                <Button
                  size="icon"
                  variant="secondary"
                  aria-label="일시정지"
                  onClick={togglePause}
                >
                  {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                </Button>
              )}
              <Button
                size="icon"
                variant="ghost"
                aria-label="게임 나가기"
                onClick={() => {
                  if (pvpConfig) {
                    setForfeitPromptOpen(true);
                  } else {
                    stopAllMedia();
                    onExit();
                  }
                }}
              >
                <X className="h-5 w-5" />
              </Button>
            </div>
          </div>
        </div>

        {/* Active Mission Objective Strip */}
        {missionBanner && !pvpConfig && (
          <div className="mx-auto flex max-w-2xl items-center justify-center gap-2 px-4 pb-2">
            <div className="bv-glass inline-flex items-center gap-2 rounded-full border border-[#FFE066]/40 px-3.5 py-1 text-xs text-white shadow-lg">
              <Target className="h-3.5 w-3.5 text-[#FFE066]" />
              <span className="font-bold text-[#FFE066]">{missionBanner.title}</span>
              <span className="text-white/75">· {missionBanner.objectiveText}</span>
            </div>
          </div>
        )}

        {/* Real-Time 1:1 DJMAX-Style PvP Live Score Tug-of-War & Rank HUD */}
        {pvpConfig && (() => {
          const myScore = hud.score;
          const oppScore = pvpConfig.opponentProgress.score;
          const diff = myScore - oppScore;
          const total = Math.max(1, myScore + oppScore);
          const myPct = myScore === oppScore ? 50 : Math.max(12, Math.min(88, Math.round((myScore / total) * 100)));
          const myFc = hud.counts.MISS === 0 && hud.counts.OFFBEAT === 0;
          const oppFc = pvpConfig.opponentProgress.fullComboAlive !== false;
          return (
            <div className="mx-auto w-full max-w-3xl px-4 pb-2">
              <div className="bv-glass rounded-2xl border border-[#00D9FF]/35 px-4 py-2.5 text-xs shadow-xl">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-display text-[10px] font-black ${
                        diff >= 0
                          ? 'bg-[#FFE066]/20 text-[#FFE066]'
                          : 'bg-white/10 text-white/65'
                      }`}
                    >
                      {diff >= 0 && <Crown className="h-3 w-3" />}
                      {diff >= 0 ? '1ST' : '2ND'}
                    </span>
                    <span className="font-extrabold text-[#C1A3FF]">{pvpConfig.myName}</span>
                    <span className="font-display text-sm font-black text-white">
                      {formatNumber(myScore)}
                    </span>
                    <span className="hidden text-[10px] text-white/65 sm:inline">
                      {hud.accuracy.toFixed(1)}% · {hud.combo}C
                    </span>
                    {myFc && hud.combo >= 10 && (
                      <span title="FULL COMBO 진행 중">
                        <Flame className="h-3.5 w-3.5 text-[#00D9FF]" />
                      </span>
                    )}
                  </div>

                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-display text-[10px] font-black ${
                      diff > 0
                        ? 'bg-[#2DE0A0]/20 text-[#2DE0A0]'
                        : diff < 0
                          ? 'bg-[#FF4F7D]/20 text-[#FF7A9C]'
                          : 'bg-white/10 text-white/80'
                    }`}
                  >
                    <Swords className="h-3 w-3" />
                    {diff > 0 ? `+${formatNumber(diff)}` : diff < 0 ? formatNumber(diff) : 'EVEN'}
                  </span>

                  <div className="flex items-center gap-2 text-right">
                    {pvpConfig.opponentProgress.lastJudgement && (
                      <span
                        className={`hidden rounded px-1.5 py-0.5 font-display text-[9px] font-black md:inline ${
                          pvpConfig.opponentProgress.lastJudgement === 'PERFECT'
                            ? 'bg-[#00D9FF]/20 text-[#00D9FF]'
                            : pvpConfig.opponentProgress.lastJudgement === 'MISS'
                              ? 'bg-[#FF4F7D]/20 text-[#FF8CA8]'
                              : 'bg-[#2DE0A0]/20 text-[#2DE0A0]'
                        }`}
                      >
                        {pvpConfig.opponentProgress.lastJudgement}
                      </span>
                    )}
                    {oppFc && pvpConfig.opponentProgress.combo >= 10 && (
                      <Flame className="h-3.5 w-3.5 text-[#FFE066]" />
                    )}
                    <span className="hidden text-[10px] text-white/65 sm:inline">
                      {pvpConfig.opponentProgress.accuracy.toFixed(1)}% ·{' '}
                      {pvpConfig.opponentProgress.combo}C
                    </span>
                    <span className="font-display text-sm font-black text-[#00D9FF]">
                      {formatNumber(oppScore)}
                    </span>
                    <span className="font-extrabold text-white/95">{pvpConfig.opponentName}</span>
                    {!pvpConfig.opponentConnected && (
                      <span className="rounded bg-[#FF4F7D]/25 px-1.5 py-0.5 text-[9px] text-[#FF88A8]">
                        재연결 대기
                      </span>
                    )}
                    {pvpConfig.opponentFinished && (
                      <span className="rounded bg-[#2DE0A0]/25 px-1.5 py-0.5 text-[9px] text-[#2DE0A0]">
                        완주
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full bg-gradient-to-r from-[#9B6CFF] to-[#C1A3FF] transition-all duration-150"
                    style={{ width: `${myPct}%` }}
                  />
                  <div className="h-full flex-1 bg-gradient-to-r from-[#00D9FF] to-[#2DE0A0]" />
                </div>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Real-time Sync & Performance Debug Panel (F3) */}
      {showSyncDebug && (
        <div
          className={`bv-glass absolute left-4 z-30 w-64 space-y-2 rounded-2xl border border-[#00D9FF]/35 p-3 font-mono text-[11px] text-white/90 shadow-xl ${
            pvpConfig ? 'top-32' : 'top-20'
          }`}
        >
            <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
              <span className="font-display text-[10px] font-bold tracking-wider text-[#00D9FF]">
                SYNC DEBUG (F3)
              </span>
              <span
                className={`font-bold ${
                  hud.fps >= 50 ? 'text-[#2DE0A0]' : hud.fps >= 30 ? 'text-[#FFBE3B]' : 'text-[#FF4F7D]'
                }`}
              >
                {hud.fps} FPS
              </span>
            </div>
            <div className="space-y-1 text-[10px]">
              <div className="flex justify-between">
                <span className="text-white/50">Source</span>
                <span className="truncate max-w-[140px]">{activeSourceLabel}</span>
              </div>
              {hasYouTube && (
                <>
                  <div className="flex justify-between">
                    <span className="text-white/50">YT State</span>
                    <span className="text-[#C1A3FF]">{YT_STATE_LABELS[ytState] ?? ytState}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-white/50">YT / Drift</span>
                    <span
                      className={
                        Math.abs(debugMetrics.driftMs) > 40 ? 'text-[#FFBE3B]' : 'text-[#2DE0A0]'
                      }
                    >
                      {debugMetrics.ytMs}ms ({debugMetrics.driftMs >= 0 ? '+' : ''}
                      {debugMetrics.driftMs}ms)
                    </span>
                  </div>
                </>
              )}
              <div className="flex justify-between">
                <span className="text-white/50">Clock</span>
                <span>{Math.round(hud.timeMs)}ms</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/50">Audio / Judge Offset</span>
                <span>
                  {settings.audioOffsetMs} / {settings.judgeOffsetMs}ms
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/50">Last Hit Δ</span>
                <span className="text-[#00D9FF]">
                  {hud.lastDeltaMs === null
                    ? '—'
                    : `${hud.lastDeltaMs >= 0 ? '+' : ''}${hud.lastDeltaMs}ms`}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/50">Avg |Err|</span>
                <span>{hud.avgAbsErrorMs}ms (F:{hud.fastCount} / L:{hud.lateCount})</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/50">Visible / Total</span>
                <span>
                  {hud.visibleNotes} / {hud.totalNotes}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 border-t border-white/10 pt-2">
              <button
                type="button"
                onClick={() => updateSettings({ audioOffsetMs: settings.audioOffsetMs - 20 })}
                className="flex-1 rounded-lg bg-white/8 py-1 text-[10px] hover:bg-white/15"
              >
                -20ms
              </button>
              <button
                type="button"
                onClick={() => updateSettings({ audioOffsetMs: 0 })}
                className="flex-1 rounded-lg bg-white/8 py-1 text-[10px] hover:bg-white/15"
              >
                0ms
              </button>
              <button
                type="button"
                onClick={() => updateSettings({ audioOffsetMs: settings.audioOffsetMs + 20 })}
                className="flex-1 rounded-lg bg-white/8 py-1 text-[10px] hover:bg-white/15"
              >
                +20ms
              </button>
            </div>
          </div>
        )}

      {/* Buffering badge */}
      {ytBuffering && started && !paused && (
        <div
          className={`pointer-events-none absolute right-4 z-30 flex items-center gap-2 rounded-full border border-[#FFBE3B]/40 bg-black/75 px-3.5 py-1.5 text-xs font-semibold text-[#FFE066] backdrop-blur-md ${
            pvpConfig ? 'top-32' : 'top-20'
          }`}
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          영상 버퍼링 중 — 싱크 자동 대기
        </div>
      )}

      {/* DJMAX-Style Split VS Splash & Sync Barrier during PvP pre-start */}
      {!started && pvpConfig && (
        <PvpVsIntroOverlay
          chart={{
            chartId: chart.id,
            title: chart.title,
            artist: chart.song?.artist || chart.creatorName,
            difficulty: chart.difficulty,
            keyCount: chart.keyCount,
            bpm: chart.bpm,
            noteCount: chart.noteCount,
            thumbnailUrl: chart.thumbnailUrl,
          }}
          mode={pvpConfig.mode || 'open'}
          judgeMode={pvpConfig.judgeMode || 'standard'}
          rouletteWinner={pvpConfig.rouletteWinner}
          me={pvpConfig.meState}
          opponent={pvpConfig.opponentState}
          myLoaded={ytReady}
        />
      )}

      {/* Pre-start overlay for Solo / Mission / Practice (full-screen including top bar) */}
      {!started && !pvpConfig && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#0B0B12]/78 px-4 backdrop-blur-md">
            <div className="bv-glass w-full max-w-lg rounded-3xl border border-[var(--bv-border-strong)] p-6 text-center shadow-2xl sm:p-7">
              <div className="mx-auto mb-3 flex flex-wrap items-center justify-center gap-2">
                <DifficultyBadge difficulty={chart.difficulty} rating={chart.levelRating} />
                <span className="rounded-lg border border-[#00D9FF]/40 bg-[#00D9FF]/15 px-2 py-0.5 font-display text-[11px] font-bold text-[#00D9FF]">
                  {chart.keyCount}K
                </span>
                {missionBanner && (
                  <span className="rounded-lg border border-[#FFE066]/45 bg-[#FFE066]/15 px-2 py-0.5 font-display text-[10px] font-black text-[#FFE066]">
                    MISSION STAGE
                  </span>
                )}
              </div>
              <h2 className="text-2xl font-extrabold text-white">{chart.title}</h2>
              <p className="mt-1 text-sm text-white/65">{chart.song?.artist || chart.creatorName}</p>

              <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl bg-black/35 p-3 text-xs">
                <div>
                  <div className="text-white/45">BPM</div>
                  <div className="mt-0.5 font-display font-bold text-white">{chart.bpm}</div>
                </div>
                <div>
                  <div className="text-white/45">노트 수</div>
                  <div className="mt-0.5 font-display font-bold text-white">{chart.noteCount}</div>
                </div>
                <div>
                  <div className="text-white/45">배속 (SPEED)</div>
                  <div className="mt-0.5 flex items-center justify-center gap-1.5 font-display font-bold text-[#00D9FF]">
                    <button
                      type="button"
                      onClick={() =>
                        updateSettings({
                          noteSpeed: Math.max(1.0, Math.round((settings.noteSpeed - 0.2) * 10) / 10),
                        })
                      }
                      className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white hover:bg-white/20"
                    >
                      -
                    </button>
                    <span>x{settings.noteSpeed.toFixed(1)}</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateSettings({
                          noteSpeed: Math.min(5.0, Math.round((settings.noteSpeed + 0.2) * 10) / 10),
                        })
                      }
                      className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white hover:bg-white/20"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              {/* DJMAX-Style Effector & Gauge Selector */}
              <div className="mt-3 space-y-2 rounded-2xl border border-white/10 bg-black/30 p-3 text-left text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="flex items-center gap-1 font-bold text-white/75">
                    <Shuffle className="h-3.5 w-3.5 text-[#C1A3FF]" /> 레인 이펙터
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        { id: 'none', label: 'NORMAL' },
                        { id: 'mirror', label: 'MIRROR' },
                        { id: 'random', label: 'RANDOM' },
                        { id: 'half_random', label: 'HALF-RND' },
                      ] as const
                    ).map((ef) => (
                      <button
                        key={ef.id}
                        type="button"
                        onClick={() => updateSettings({ laneEffector: ef.id })}
                        className={`rounded-lg px-2 py-0.5 font-display text-[10px] font-bold transition ${
                          activeEffector === ef.id
                            ? 'bg-[#9B6CFF] text-white'
                            : 'bg-white/8 text-white/60 hover:text-white'
                        }`}
                      >
                        {ef.label}
                      </button>
                    ))}
                  </div>
                </div>

                {!missionBanner?.gaugeMode && (
                  <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-white/10 pt-2">
                    <span className="font-bold text-white/75">체력 게이지</span>
                    <div className="flex flex-wrap gap-1">
                      {(
                        [
                          { id: 'standard', label: 'STANDARD' },
                          { id: 'hard', label: 'HARD' },
                          { id: 'no_fail', label: 'NO FAIL (연습)' },
                        ] as const
                      ).map((gm) => (
                        <button
                          key={gm.id}
                          type="button"
                          onClick={() => updateSettings({ gaugeMode: gm.id })}
                          className={`rounded-lg px-2 py-0.5 font-display text-[10px] font-bold transition ${
                            activeGauge === gm.id
                              ? gm.id === 'hard'
                                ? 'bg-[#FF1E56]/80 text-white'
                                : gm.id === 'no_fail'
                                  ? 'bg-[#2DE0A0]/25 text-[#2DE0A0]'
                                  : 'bg-[#00D9FF]/25 text-[#00D9FF]'
                              : 'bg-white/8 text-white/60 hover:text-white'
                          }`}
                        >
                          {gm.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {ytError && (
                <div className="mt-4 rounded-xl border border-[#FFBE3B]/40 bg-[#FFBE3B]/10 p-3 text-left text-xs text-[#FFD166]">
                  {ytError} — 영상 없이도 리듬 타임라인으로 플레이를 테스트할 수 있습니다.
                </div>
              )}

              <p className="mt-4 text-xs text-white/55">
                조작 키:{' '}
                <span className="font-display font-bold text-[#00D9FF]">
                  {settings.keyBindings[chart.keyCount]
                    .map((k) => k.replace('Key', '').replace('Space', 'SPACE').replace('Semicolon', ';'))
                    .join(' · ')}
                </span>{' '}
                · <span className="text-white/40">F3 싱크 디버그</span>
              </p>

              {!pvpConfig && (
                <div className="mt-3 flex items-center justify-between rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-[11px] text-white/75">
                  <span>
                    현재 딜레이 보정:{' '}
                    <strong className="font-display text-[#00D9FF]">
                      {settings.audioOffsetMs + settings.judgeOffsetMs > 0
                        ? `+${settings.audioOffsetMs + settings.judgeOffsetMs}`
                        : settings.audioOffsetMs + settings.judgeOffsetMs}
                      ms
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setCalibModalOpen(true)}
                    className="inline-flex items-center gap-1 font-bold text-[#C1A3FF] transition hover:text-white hover:underline"
                  >
                    <Activity className="h-3.5 w-3.5" />
                    키보드 자동 보정
                  </button>
                </div>
              )}

              <div className="mt-5 flex flex-col gap-2 sm:flex-row">
                <Button
                  size="lg"
                  className="flex-1"
                  disabled={!ytReady}
                  icon={<Play className="h-5 w-5" />}
                  onClick={() => startPlaybackSession(false)}
                >
                  {ytReady ? '플레이 시작' : '영상 로딩 중...'}
                </Button>
                {!missionBanner && (
                  <Button
                    size="lg"
                    variant="outline"
                    disabled={!ytReady}
                    icon={<Bot className="h-4 w-4 text-[#00D9FF]" />}
                    title="자동 연주 관전 (기록/경험치 미반영)"
                    onClick={() => startPlaybackSession(true)}
                  >
                    AUTO 관전
                  </Button>
                )}
                <Button size="lg" variant="secondary" onClick={onExit}>
                  뒤로
                </Button>
              </div>
            </div>
          </div>
        )}

      {/* Countdown overlay */}
      {countdown !== null && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center">
          <div className="font-display text-8xl font-black text-white drop-shadow-[0_0_32px_rgba(155,108,255,0.9)]">
            {countdown}
          </div>
        </div>
      )}

      {/* PvP waiting for opponent finish */}
      {pvpConfig?.waitingForOpponentResult && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#0B0B12]/82 px-4 backdrop-blur-lg">
          <div className="bv-glass flex w-full max-w-sm flex-col items-center gap-3 rounded-3xl border border-[#00D9FF]/40 p-7 text-center">
            <Loader2 className="h-8 w-8 animate-spin text-[#00D9FF]" />
            <h2 className="text-lg font-extrabold text-white">완주 완료!</h2>
            <p className="text-xs text-white/70">
              {pvpConfig.opponentName}님의 최종 결과를 기다리는 중입니다...
            </p>
          </div>
        </div>
      )}

      {/* PvP Forfeit Confirmation */}
      {pvpConfig && forfeitPromptOpen && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#0B0B12]/82 px-4 backdrop-blur-lg">
          <div className="bv-glass w-full max-w-sm space-y-4 rounded-3xl border border-[#FF4F7D]/45 p-6 text-center">
            <h2 className="text-lg font-extrabold text-white">실시간 대전을 기권하시겠습니까?</h2>
            <p className="text-xs text-white/70">
              실시간 PvP 중 나가면 즉시 기권 패배 처리됩니다. (게임은 백그라운드에서 계속 진행 중입니다.)
            </p>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                className="flex-1"
                onClick={() => setForfeitPromptOpen(false)}
              >
                계속 대전
              </Button>
              <Button
                variant="danger"
                className="flex-1"
                onClick={() => {
                  setForfeitPromptOpen(false);
                  stopAllMedia();
                  pvpConfig.onForfeit();
                }}
              >
                기권하고 나가기
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Pause & quick settings overlay (full-screen blur covering top bar & paused video cleanly) */}
      {paused && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#0B0B12]/84 px-4 backdrop-blur-lg">
            <div className="bv-glass w-full max-w-sm space-y-5 rounded-3xl border border-[var(--bv-border-strong)] p-6">
              <div className="text-center">
                <h2 className="font-display text-2xl font-extrabold text-white">PAUSED</h2>
                <p className="mt-1 text-xs text-white/55">{chart.title}</p>
              </div>

              <div className="space-y-3 rounded-2xl bg-black/35 p-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-white/75">
                    {settings.showVideo ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    배경 영상 표시
                  </span>
                  <button
                    type="button"
                    onClick={() => updateSettings({ showVideo: !settings.showVideo })}
                    className={`rounded-lg px-2.5 py-1 font-semibold ${
                      settings.showVideo ? 'bg-[var(--bv-primary)] text-white' : 'bg-white/10 text-white/60'
                    }`}
                  >
                    {settings.showVideo ? 'ON' : 'OFF'}
                  </button>
                </div>

                <label className="block space-y-1">
                  <div className="flex justify-between text-white/70">
                    <span>배경 어둡기</span>
                    <span>{Math.round(settings.videoDim * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={0.95}
                    step={0.05}
                    value={settings.videoDim}
                    onChange={(e) => updateSettings({ videoDim: Number(e.target.value) })}
                    className="w-full accent-[#9B6CFF]"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex justify-between text-white/70">
                    <span className="flex items-center gap-1.5">
                      <Volume2 className="h-3.5 w-3.5" /> 음악 볼륨
                    </span>
                    <span>{Math.round(settings.musicVolume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={settings.musicVolume}
                    onChange={(e) => updateSettings({ musicVolume: Number(e.target.value) })}
                    className="w-full accent-[#00D9FF]"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex justify-between text-white/70">
                    <span>오디오 / 판정 보정</span>
                    <span className="font-display text-[#00D9FF]">
                      {settings.audioOffsetMs}ms / {settings.judgeOffsetMs}ms
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-250}
                    max={250}
                    step={5}
                    value={settings.audioOffsetMs}
                    onChange={(e) => updateSettings({ audioOffsetMs: Number(e.target.value) })}
                    className="w-full accent-[#00D9FF]"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => setCalibModalOpen(true)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#00D9FF]/35 bg-[#00D9FF]/12 py-2 text-xs font-bold text-[#00D9FF] transition hover:bg-[#00D9FF]/20"
                >
                  <Activity className="h-3.5 w-3.5" />
                  키보드 타이밍 자동 보정 열기
                </button>
              </div>

              <div className="flex flex-col gap-2">
                <Button size="lg" icon={<Play className="h-4 w-4" />} onClick={togglePause}>
                  계속 플레이
                </Button>
                <Button
                  variant="secondary"
                  icon={<RotateCcw className="h-4 w-4" />}
                  onClick={() => startPlaybackSession()}
                >
                  처음부터 다시
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    stopAllMedia();
                    onExit();
                  }}
                >
                  허브로 나가기
                </Button>
              </div>
            </div>
          </div>
        )}

      <AutoCalibrationModal open={calibModalOpen} onClose={() => setCalibModalOpen(false)} />
    </div>
  );
}
