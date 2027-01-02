import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  Bug,
  CheckCircle2,
  Clock,
  Crown,
  Eye,
  EyeOff,
  Flame,
  Keyboard,
  Loader2,
  LogOut,
  Maximize2,
  Minimize2,
  Minus,
  Music2,
  Palette,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  RotateCcw,
  Settings,
  Shuffle,
  SlidersHorizontal,
  Swords,
  Target,
  Volume2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useSettings } from '../../contexts/SettingsContext';
import { useToast } from '../../contexts/ToastContext';
import { DIFFICULTY_META, formatKeyCode } from '../../data/keyLayouts';
import {
  BeatverseAudioEngine,
  isGlobalAudioUnlocked,
  sharedAudioEngine,
  unlockGlobalMobileAudio,
} from '../../lib/audioSynth';
import { useDeviceMode } from '../../lib/device';
import { applyLaneEffector, getEffectiveJudgementWindows } from '../../lib/effectors';
import { computeHighwayGeometry, RhythmEngine } from '../../engine/RhythmEngine';
import {
  CRITICAL_HEALTH_THRESHOLD,
  INITIAL_HEALTH,
  LOW_HEALTH_WARNING_THRESHOLD,
} from '../../engine/scoring';
import type { HudSnapshot } from '../../engine/types';
import { formatNumber, formatTime } from '../../lib/utils';
import { buildFullEquippedSkins, getSkinById, SKINS } from '../../lib/skins';
import { resolveChartMediaAsset, type LocalMediaAsset } from '../../lib/localMedia';
import { extractYouTubeId } from '../../lib/youtube';
import { isOfficialChart, type Chart, type GaugeMode, type LaneEffector } from '../../types/game';
import type {
  PvpJudgeMode,
  PvpPlayerProgress,
  PvpPlayerState,
  PvpRoomMode,
} from '../../types/pvp';
import { Button } from '../ui/Button';
import { ChartArtwork } from '../ui/ChartArtwork';
import { PvpVsIntroOverlay } from '../pvp/PvpVsIntroOverlay';
import { AutoCalibrationModal } from './AutoCalibrationModal';
import { LocalVideoBackground, type LocalVideoPlayerHandle } from './LocalVideoBackground';
import { YouTubeBackground, type YouTubePlayerHandle } from './YouTubeBackground';

const YT_STATE_LABELS: Record<number, string> = {
  [-1]: 'UNSTARTED',
  0: 'ENDED',
  1: 'PLAYING',
  2: 'PAUSED',
  3: 'BUFFERING',
  5: 'CUED',
};

const PLAYBACK_RATE_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5] as const;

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
  localMedia,
  pvpConfig,
  missionBanner,
  isTestPlay = false,
  initialAutoPlay = false,
  onExit,
  onComplete,
}: {
  chart: Chart;
  customAudioBuffer?: AudioBuffer | null;
  localMedia?: LocalMediaAsset | null;
  pvpConfig?: GamePvpConfig | null;
  missionBanner?: ActiveMissionBanner | null;
  isTestPlay?: boolean;
  initialAutoPlay?: boolean;
  onExit: () => void;
  onComplete: (snap: HudSnapshot, durationPlayedSec: number) => void;
}) {
  const { profile, user, unlockedSkins } = useAuth();
  const { settings, updateSettings, persistToRemote } = useSettings();
  const { pushToast } = useToast();

  const activeUiSkin = useMemo(
    () => getSkinById(settings.equippedSkins.uiTheme),
    [settings.equippedSkins.uiTheme]
  );
  const unlockedSkinList = useMemo(
    () => SKINS.filter((s) => unlockedSkins.includes(s.id) || profile.level >= s.unlockLevel),
    [profile.level, unlockedSkins]
  );
  const applyQuickGearSkin = useCallback(
    (skinId: string) => {
      const nextEquipped = buildFullEquippedSkins(skinId);
      sharedAudioEngine.playClickSfx(false);
      updateSettings({ equippedSkins: nextEquipped });
      if (user) {
        void persistToRemote(user.id, { ...settings, equippedSkins: nextEquipped }).catch(() => {});
      }
    },
    [persistToRemote, settings, updateSettings, user]
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<RhythmEngine | null>(null);
  const previewEngineRef = useRef<RhythmEngine | null>(null);
  const audioRef = useRef<BeatverseAudioEngine | null>(null);
  const ytRef = useRef<YouTubePlayerHandle | null>(null);
  const localVideoRef = useRef<LocalVideoPlayerHandle | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const ytBufferTimerRef = useRef<number | null>(null);
  const audioWatchdogTimerRef = useRef<number | null>(null);

  // Strict PC (desktop) vs Mobile UI mode separation
  const { isMobileUi } = useDeviceMode();

  // Mobile multi-touch lane tracking (pointerId -> laneIdx) + per-lane press refcount
  const activePointersRef = useRef<Map<number, number>>(new Map());
  const laneTouchCountsRef = useRef<number[]>([]);
  const [activeTouchLanes, setActiveTouchLanes] = useState<number[]>([]);
  const [viewportSize, setViewportSize] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  // Mobile autoplay rescue state (covers iOS Safari / Android Chrome / PvP async start)
  const [audioBlockedRescue, setAudioBlockedRescue] = useState(false);
  const audioBlockedRescueRef = useRef(false);
  audioBlockedRescueRef.current = audioBlockedRescue;
  const [pvpAudioPrimed, setPvpAudioPrimed] = useState(() => isGlobalAudioUnlocked());

  useEffect(() => {
    const onResize = () => {
      setViewportSize({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Playback speed multiplier (1.0x standard; <1.0x practice slow-mo; >1.0x speed challenge)
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const playbackRateRef = useRef<number>(1.0);
  playbackRateRef.current = playbackRate;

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

  const resolvedMedia = useMemo(
    () => localMedia ?? resolveChartMediaAsset(chart),
    [chart, localMedia]
  );

  const resolvedYoutubeId =
    chart.youtubeId ||
    chart.song?.youtubeId ||
    (chart.youtubeUrl ? extractYouTubeId(chart.youtubeUrl) : null) ||
    (chart.song?.youtubeUrl ? extractYouTubeId(chart.song.youtubeUrl) : null) ||
    undefined;
  const hasLocalMedia = Boolean(resolvedMedia?.objectUrl);
  const hasLocalVideo = Boolean(resolvedMedia?.objectUrl && resolvedMedia.hasVideo);
  const hasBuffer = Boolean(customAudioBuffer);
  const useLocalMediaAudio = hasLocalMedia && !hasBuffer;
  const muteLocalVideoForVisualOnly = hasLocalVideo && hasBuffer;
  const hasYouTube = Boolean(resolvedYoutubeId) && !hasLocalVideo;
  const hasSynth = Boolean(chart.song?.synthSpec && !hasBuffer && !hasLocalMedia && !hasYouTube);
  const muteYouTubeForVisualOnly = (hasBuffer || useLocalMediaAudio) && hasYouTube;
  const activeSourceLabel = hasBuffer
    ? hasLocalVideo
      ? 'Web Audio + MP4 영상 배경'
      : hasYouTube
        ? 'Web Audio + YouTube MV(음소거 배경)'
        : 'Web Audio (AudioBuffer)'
    : useLocalMediaAudio
      ? hasLocalVideo
        ? resolvedMedia?.isRemote
          ? '클라우드 MP4 영상 · 음원'
          : '로컬 MP4 영상 · 네이티브 오디오'
        : hasYouTube
          ? '업로드 오디오 + YouTube MV(음소거 배경)'
          : resolvedMedia?.isRemote
            ? '클라우드 오디오 (스트리밍)'
            : '로컬 오디오 (네이티브 재생)'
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
  const [countdownPhase, setCountdownPhase] = useState<'start' | 'resume' | null>(null);
  const countdownRef = useRef<number | null>(null);
  const countdownPhaseRef = useRef<'start' | 'resume' | null>(null);
  countdownRef.current = countdown;
  countdownPhaseRef.current = countdownPhase;
  const [paused, setPaused] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);
  const [showSyncDebug, setShowSyncDebug] = useState(false);
  const [debugMetrics, setDebugMetrics] = useState({ driftMs: 0, ytMs: 0 });
  const [forfeitPromptOpen, setForfeitPromptOpen] = useState(false);
  const [calibModalOpen, setCalibModalOpen] = useState(false);
  const [autoPlayMode, setAutoPlayMode] = useState(initialAutoPlay);
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement)
  );

  // Start screen & Pause screen Settings drawer state (Play Mode & Lane Effector live inside Settings)
  const [prestartSettingsOpen, setPrestartSettingsOpen] = useState(false);
  const [pauseOptionsOpen, setPauseOptionsOpen] = useState(false);
  const [posterFallbackUsed, setPosterFallbackUsed] = useState(false);
  const [liveSpeedPill, setLiveSpeedPill] = useState<number | null>(null);
  const speedPillTimerRef = useRef<number | null>(null);

  const nudgeNoteSpeed = useCallback(
    (delta: number) => {
      const next = Math.round(Math.max(1.0, Math.min(5.0, settings.noteSpeed + delta)) * 10) / 10;
      if (next === settings.noteSpeed) return;
      updateSettings({ noteSpeed: next });
      setLiveSpeedPill(next);
      if (speedPillTimerRef.current !== null) {
        window.clearTimeout(speedPillTimerRef.current);
      }
      speedPillTimerRef.current = window.setTimeout(() => {
        speedPillTimerRef.current = null;
        setLiveSpeedPill(null);
      }, 1150);
    },
    [settings.noteSpeed, updateSettings]
  );

  useEffect(() => {
    return () => {
      if (speedPillTimerRef.current !== null) {
        window.clearTimeout(speedPillTimerRef.current);
      }
    };
  }, []);

  const fallbackYtThumb = resolvedYoutubeId
    ? `https://i.ytimg.com/vi/${resolvedYoutubeId}/hqdefault.jpg`
    : undefined;
  const rawThumbIsYtLink = Boolean(
    chart.thumbnailUrl &&
      (chart.thumbnailUrl.includes('youtube.com/watch') || chart.thumbnailUrl.includes('youtu.be/'))
  );
  const resolvedPosterUrl =
    posterFallbackUsed || !chart.thumbnailUrl || rawThumbIsYtLink
      ? fallbackYtThumb || chart.thumbnailUrl
      : chart.thumbnailUrl;

  useEffect(() => {
    setPosterFallbackUsed(false);
  }, [chart.id, chart.thumbnailUrl]);

  const [effectorSeed] = useState(() => Date.now());
  const lastPvpPushAtRef = useRef(0);
  const recentHitLanesRef = useRef<number[]>([]);
  const lastTrackedJudgeSeqRef = useRef(0);
  const pvpPushRef = useRef(pvpConfig?.onProgressPush);
  pvpPushRef.current = pvpConfig?.onProgressPush;
  const pvpAutoStartedRef = useRef(false);
  const pvpLoadedNotifiedRef = useRef(false);

  // Safety watchdog so a stalled YouTube IFrame never blocks Solo or PvP match start forever
  useEffect(() => {
    if (!hasYouTube || ytReady) return;
    const timer = window.setTimeout(() => {
      setYtError((prev) => prev || 'YouTube 플레이어 응답 지연 — 내장 타임라인 싱크로 진행합니다.');
      setYtReady(true);
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [hasYouTube, ytReady]);

  const activeEffector: LaneEffector = settings.laneEffector ?? 'none';
  const activeGauge: GaugeMode = missionBanner?.gaugeMode ?? settings.gaugeMode ?? 'standard';
  const isHardJudge = Boolean(pvpConfig?.judgeMode === 'hard' || missionBanner?.hardJudge);
  const effectiveRate = pvpConfig ? 1.0 : playbackRate;

  const effectiveChart = useMemo<Chart>(() => {
    if (activeEffector === 'none' || pvpConfig) return chart;
    const { notes } = applyLaneEffector(chart.notes, chart.keyCount, activeEffector, effectorSeed);
    return { ...chart, notes };
  }, [activeEffector, chart, effectorSeed, pvpConfig]);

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

  // Smooth rolling score animation for bottom-left Rhythm Plus V2 display
  const [displayScore, setDisplayScore] = useState(0);
  const displayScoreRef = useRef(0);
  useEffect(() => {
    if (hud.score === 0) {
      displayScoreRef.current = 0;
      setDisplayScore(0);
      return;
    }
    let raf = 0;
    const tick = () => {
      const diff = hud.score - displayScoreRef.current;
      if (Math.abs(diff) <= 2) {
        displayScoreRef.current = hud.score;
        setDisplayScore(hud.score);
        return;
      }
      displayScoreRef.current += diff * 0.34;
      setDisplayScore(Math.round(displayScoreRef.current));
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [hud.score]);

  // Track browser fullscreen changes
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  // Cycle background dim / visibility via bottom-left [▣] button
  const cycleBackdropMode = () => {
    sharedAudioEngine.playClickSfx(false);
    if (!settings.showVideo) {
      updateSettings({ showVideo: true, videoDim: 0.48 });
      pushToast('info', '배경 화면: 선명 모드 (어둡기 48%)');
    } else if (settings.videoDim < 0.75) {
      updateSettings({ showVideo: true, videoDim: 0.82 });
      pushToast('info', '배경 화면: 노트 집중 모드 (어둡기 82%)');
    } else {
      updateSettings({ showVideo: false });
      pushToast('info', '배경 화면: 숨김 (최대 가독성)');
    }
  };

  // Render crisp idle Note Highway on the Start Screen (`!started`) so the lane & judgement line are already visible!
  useEffect(() => {
    if (started || !canvasRef.current) {
      previewEngineRef.current?.dispose();
      previewEngineRef.current = null;
      return;
    }
    const preview = new RhythmEngine(canvasRef.current, {
      chart: effectiveChart,
      audioOffsetMs: settings.audioOffsetMs,
      judgeOffsetMs: settings.judgeOffsetMs,
      noteSpeed: settings.noteSpeed,
      scrollDirection: settings.scrollDirection,
      judgeLinePos: settings.judgeLinePos,
      noteScale: settings.noteScale,
      keyBindings: settings.keyBindings[effectiveChart.keyCount],
      effectsEnabled: settings.effectsEnabled,
      enableFail: false,
      windows: effectiveWindows,
      skins: settings.equippedSkins,
      getExternalTimeMs: () => 0,
      onHudUpdate: () => {},
      onJudgementSfx: () => {},
      onFinish: () => {},
    });
    preview.renderPreviewFrame();
    previewEngineRef.current = preview;
    return () => {
      preview.dispose();
      if (previewEngineRef.current === preview) {
        previewEngineRef.current = null;
      }
    };
  }, [
    effectiveChart,
    effectiveWindows,
    settings.audioOffsetMs,
    settings.effectsEnabled,
    settings.equippedSkins,
    settings.judgeLinePos,
    settings.judgeOffsetMs,
    settings.keyBindings,
    settings.noteScale,
    settings.noteSpeed,
    settings.scrollDirection,
    started,
  ]);

  // Always read latest chart-relative elapsed ms (playbackRate-aware)
  const getActiveTimeMs = useCallback(() => {
    if ((hasSynth || hasBuffer) && audioRef.current) {
      const nowMs = Math.max(0, (audioRef.current.getCurrentTimeSec() - chart.startTimeSec) * 1000);
      // Keep muted MP4 background video tightly locked to sample-accurate Web Audio timeline
      if (muteLocalVideoForVisualOnly && localVideoRef.current?.isPlaying()) {
        const expectedSec = chart.startTimeSec + nowMs / 1000;
        const vidSec = localVideoRef.current.getCurrentTime();
        if (Math.abs(vidSec - expectedSec) > 0.16) {
          localVideoRef.current.seekTo(expectedSec);
        }
      }
      return nowMs;
    }

    const rate = pvpConfig ? 1.0 : playbackRateRef.current;
    const mc = monoClockRef.current;
    let est = mc.running
      ? mc.anchorTrackMs + (performance.now() - mc.anchorPerfMs) * rate
      : mc.anchorTrackMs;

    // Smooth PLL drift correction against native local <video>/<audio> element
    if (useLocalMediaAudio && localVideoRef.current && mc.running && !bufferingRef.current) {
      if (localVideoRef.current.isPlaying()) {
        const mediaTrackMs = Math.max(
          0,
          (localVideoRef.current.getCurrentTime() - chart.startTimeSec) * 1000
        );
        const drift = mediaTrackMs - est;
        mc.lastYtTrackMs = mediaTrackMs;
        mc.lastDriftMs = drift;

        if (Math.abs(drift) > 55) {
          mc.anchorTrackMs = mediaTrackMs;
          mc.anchorPerfMs = performance.now();
          est = mediaTrackMs;
        } else if (Math.abs(drift) > 8) {
          mc.anchorTrackMs += drift * 0.12;
        }
      }
    } else if (hasYouTube && ytRef.current?.isReady() && mc.running && !bufferingRef.current) {
      const state = ytRef.current.getPlayerState();
      if (state === 1) {
        const ytTrackMs = Math.max(0, (ytRef.current.getCurrentTime() - chart.startTimeSec) * 1000);
        const drift = ytTrackMs - est;
        mc.lastYtTrackMs = ytTrackMs;
        mc.lastDriftMs = drift;

        if (Math.abs(drift) > 55) {
          mc.anchorTrackMs = ytTrackMs;
          mc.anchorPerfMs = performance.now();
          est = ytTrackMs;
        } else if (Math.abs(drift) > 8) {
          mc.anchorTrackMs += drift * 0.1;
        }
      }
    }
    return Math.max(0, est);
  }, [
    chart.startTimeSec,
    hasBuffer,
    hasSynth,
    hasYouTube,
    muteLocalVideoForVisualOnly,
    pvpConfig,
    useLocalMediaAudio,
  ]);

  const clearCountdown = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (ytBufferTimerRef.current !== null) {
      window.clearTimeout(ytBufferTimerRef.current);
      ytBufferTimerRef.current = null;
    }
    if (audioWatchdogTimerRef.current !== null) {
      window.clearTimeout(audioWatchdogTimerRef.current);
      audioWatchdogTimerRef.current = null;
    }
  }, []);

  const releaseAllTouchLanes = useCallback(() => {
    activePointersRef.current.clear();
    const counts = laneTouchCountsRef.current;
    for (let i = 0; i < counts.length; i++) {
      if (counts[i] > 0) {
        counts[i] = 0;
        engineRef.current?.triggerPointerLane(i, false);
      }
    }
    setActiveTouchLanes([]);
  }, []);

  const stopAllMedia = useCallback(() => {
    clearCountdown();
    releaseAllTouchLanes();
    sessionActiveRef.current = false;
    bufferingRef.current = false;
    countdownRef.current = null;
    countdownPhaseRef.current = null;
    setCountdown(null);
    setCountdownPhase(null);
    setYtBuffering(false);
    setAudioBlockedRescue(false);
    monoClockRef.current.running = false;
    if (audioRef.current) {
      audioRef.current.dispose();
      audioRef.current = null;
    }
    ytRef.current?.pause();
    localVideoRef.current?.pause();
    previewEngineRef.current?.dispose();
    previewEngineRef.current = null;
    engineRef.current?.dispose();
    engineRef.current = null;
  }, [clearCountdown, releaseAllTouchLanes]);

  const handlePrimeAudioFromUserGesture = useCallback(() => {
    unlockGlobalMobileAudio();
    sharedAudioEngine.ensureContext();
    if (hasLocalMedia) {
      localVideoRef.current?.primeForMobilePlayback(chart.startTimeSec);
    }
    if (hasYouTube && !muteYouTubeForVisualOnly && ytRef.current?.isReady()) {
      ytRef.current.primeForMobilePlayback(chart.startTimeSec);
    }
    setPvpAudioPrimed(true);
  }, [chart.startTimeSec, hasLocalMedia, hasYouTube, muteYouTubeForVisualOnly]);

  const handleRescueMobileAudio = useCallback(() => {
    unlockGlobalMobileAudio();
    sharedAudioEngine.ensureContext();
    audioRef.current?.ensureContext();
    const curSec = chart.startTimeSec + getActiveTimeMs() / 1000;
    const rate = pvpConfig ? 1.0 : playbackRateRef.current;
    if (hasLocalMedia && localVideoRef.current) {
      localVideoRef.current.setPlaybackRate(rate);
      if (muteLocalVideoForVisualOnly) {
        localVideoRef.current.setMuted(true);
        localVideoRef.current.seekTo(curSec);
        void localVideoRef.current.play();
      } else if (useLocalMediaAudio) {
        void localVideoRef.current.unmuteAndPlay(curSec, settings.musicVolume * 100);
      }
    }
    if (hasYouTube && ytRef.current?.isReady()) {
      ytRef.current.setPlaybackRate(rate);
      if (muteYouTubeForVisualOnly) {
        ytRef.current.setMuted(true);
        ytRef.current.seekTo(curSec);
        ytRef.current.play();
      } else {
        ytRef.current.unmuteAndPlay(curSec, settings.musicVolume * 100);
      }
    }
    if (bufferingRef.current && sessionActiveRef.current && !pausedRef.current) {
      bufferingRef.current = false;
      setYtBuffering(false);
      monoClockRef.current.anchorPerfMs = performance.now();
      monoClockRef.current.running = true;
      engineRef.current?.setPaused(false);
    }
    setAudioBlockedRescue(false);
    setPvpAudioPrimed(true);
  }, [
    chart.startTimeSec,
    getActiveTimeMs,
    hasLocalMedia,
    hasYouTube,
    muteLocalVideoForVisualOnly,
    muteYouTubeForVisualOnly,
    pvpConfig,
    settings.musicVolume,
    useLocalMediaAudio,
  ]);

  const startPlaybackSession = useCallback(
    (overrideAutoPlay?: boolean) => {
      if (!canvasRef.current) return;
      setPrestartSettingsOpen(false);
      setPauseOptionsOpen(false);
      stopAllMedia();

      const useAuto = overrideAutoPlay ?? autoPlayMode;
      setAutoPlayMode(useAuto);
      const rate = pvpConfig ? 1.0 : playbackRateRef.current;

      unlockGlobalMobileAudio();
      sharedAudioEngine.setVolumes(settings.musicVolume, settings.sfxVolume);
      sharedAudioEngine.ensureContext();

      const audio = new BeatverseAudioEngine();
      audio.setVolumes(settings.musicVolume, settings.sfxVolume);
      audio.ensureContext();
      audioRef.current = audio;
      laneTouchCountsRef.current = new Array(effectiveChart.keyCount).fill(0);

      monoClockRef.current = {
        running: false,
        anchorPerfMs: performance.now(),
        anchorTrackMs: 0,
        lastDriftMs: 0,
        lastYtTrackMs: 0,
      };

      const keyBindings = settings.keyBindings[effectiveChart.keyCount];
      const isSlowPractice = rate < 1.0;
      const enableFail = !pvpConfig && !useAuto && !isSlowPractice && activeGauge !== 'no_fail';
      const hardGauge = !pvpConfig && activeGauge === 'hard';
      recentHitLanesRef.current = [];
      lastTrackedJudgeSeqRef.current = 0;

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
        playbackRate: rate,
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
          const hasNewJudgement = snap.lastJudgementSeq !== lastTrackedJudgeSeqRef.current;
          if (hasNewJudgement) {
            lastTrackedJudgeSeqRef.current = snap.lastJudgementSeq;
            if (
              typeof snap.lastJudgementLane === 'number' &&
              snap.lastJudgementLane >= 0 &&
              !recentHitLanesRef.current.includes(snap.lastJudgementLane)
            ) {
              recentHitLanesRef.current.push(snap.lastJudgementLane);
            }
          }
          if (pvpPushRef.current && !snap.ended) {
            const now = performance.now();
            const minInterval = hasNewJudgement ? 65 : 110;
            if (now - lastPvpPushAtRef.current >= minInterval) {
              lastPvpPushAtRef.current = now;
              const flushedHitLanes = recentHitLanesRef.current.slice(0, 8);
              recentHitLanesRef.current = [];
              pvpPushRef.current({
                score: snap.score,
                accuracy: snap.accuracy,
                combo: snap.combo,
                maxCombo: snap.maxCombo,
                progressRatio: snap.progressRatio,
                lastJudgement: snap.lastJudgement,
                judgementSeq: snap.lastJudgementSeq,
                health: Math.round(snap.health),
                activeLanes: snap.pressedLanes ?? [],
                lastHitLanes: flushedHitLanes,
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
          localVideoRef.current?.pause();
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
          if (isSlowPractice) {
            pushToast(
              'info',
              `${rate}X 저속 연습 완료`,
              `정확도 ${finalSnap.accuracy.toFixed(2)}% · 저속 연습 모드는 공식 기록에 저장되지 않습니다.`
            );
            onExit();
            return;
          }
          onComplete(finalSnap, Math.max(1, finalSnap.timeMs / 1000));
        },
      });

      // Immediately draw the highway rails & judgement line during the 3-step countdown
      engine.renderPreviewFrame();
      engineRef.current = engine;
      pausedRef.current = false;
      setHud((prev) => ({
        ...prev,
        score: 0,
        accuracy: 100,
        combo: 0,
        maxCombo: 0,
        health: INITIAL_HEALTH,
        failed: false,
        damageSeq: 0,
      }));
      setStarted(true);
      setPaused(false);

      // Count 3 -> 2 -> 1 first while music & YouTube/MP4 remain strictly paused, THEN start music!
      countdownPhaseRef.current = 'start';
      countdownRef.current = 3;
      setCountdownPhase('start');
      setCountdown(3);
      sharedAudioEngine.playClickSfx(false);

      if (hasLocalMedia && localVideoRef.current) {
        localVideoRef.current.primeForMobilePlayback(chart.startTimeSec);
      }
      if (hasYouTube && ytRef.current?.isReady()) {
        if (!pvpConfig) {
          // Synchronously prime YouTube inside the user's tap gesture so mobile Safari/Chrome allows audio after 3-2-1!
          ytRef.current.primeForMobilePlayback(chart.startTimeSec);
        } else {
          ytRef.current.pause();
          ytRef.current.setMuted(true);
        }
      }

      let remaining = 3;
      countdownTimerRef.current = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          clearCountdown();
          if (!engineRef.current) return;
          countdownRef.current = null;
          countdownPhaseRef.current = null;
          setCountdown(null);
          setCountdownPhase(null);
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
            audio.startAudioBuffer(customAudioBuffer, chart.startTimeSec, rate);
            if (hasLocalVideo && localVideoRef.current) {
              localVideoRef.current.setMuted(true);
              localVideoRef.current.setPlaybackRate(rate);
              localVideoRef.current.seekTo(chart.startTimeSec);
              void localVideoRef.current.play();
            } else if (hasYouTube && ytRef.current?.isReady()) {
              ytRef.current.setMuted(true);
              ytRef.current.setPlaybackRate(rate);
              ytRef.current.seekTo(chart.startTimeSec);
              ytRef.current.play();
            }
          } else if (useLocalMediaAudio && localVideoRef.current) {
            localVideoRef.current.setPlaybackRate(rate);
            void localVideoRef.current
              .unmuteAndPlay(chart.startTimeSec, settings.musicVolume * 100)
              .then((ok) => {
                if (!ok && sessionActiveRef.current && !pausedRef.current) {
                  setAudioBlockedRescue(true);
                }
              });
            if (muteYouTubeForVisualOnly && ytRef.current?.isReady()) {
              ytRef.current.setMuted(true);
              ytRef.current.setPlaybackRate(rate);
              ytRef.current.seekTo(chart.startTimeSec);
              ytRef.current.play();
            }
          } else if (hasSynth && chart.song?.synthSpec) {
            audio.startSynth(chart.song.synthSpec, chart.startTimeSec, rate);
          } else if (hasYouTube && ytRef.current?.isReady()) {
            ytRef.current.setPlaybackRate(rate);
            ytRef.current.unmuteAndPlay(chart.startTimeSec, settings.musicVolume * 100);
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

          // Mobile autoplay watchdog: if iOS Safari / Android Chrome still blocked audio (e.g. async PvP match_start),
          // surface a one-tap rescue pill AND auto-unlock on the player's first lane tap.
          audioWatchdogTimerRef.current = window.setTimeout(() => {
            audioWatchdogTimerRef.current = null;
            if (!sessionActiveRef.current || pausedRef.current) return;
            const needYtAudio = hasYouTube && !hasBuffer && !hasSynth && !ytError;
            if (needYtAudio && ytRef.current?.isReady()) {
              const st = ytRef.current.getPlayerState();
              if (st !== 1 && st !== 3) {
                setAudioBlockedRescue(true);
                if (bufferingRef.current) {
                  bufferingRef.current = false;
                  setYtBuffering(false);
                  monoClockRef.current.anchorPerfMs = performance.now();
                  monoClockRef.current.running = true;
                  engineRef.current?.setPaused(false);
                }
              }
            } else if (useLocalMediaAudio && localVideoRef.current) {
              if (!localVideoRef.current.isPlaying() && !localVideoRef.current.isEnded()) {
                setAudioBlockedRescue(true);
              }
            } else if ((hasSynth || hasBuffer) && audioRef.current) {
              if (audioRef.current.getContextState() !== 'running') {
                setAudioBlockedRescue(true);
              }
            }
          }, 1350);

          engine.start();
        } else {
          countdownRef.current = remaining;
          setCountdown(remaining);
          sharedAudioEngine.playClickSfx(false);
        }
      }, 720);
    },
    [
      activeGauge,
      autoPlayMode,
      chart,
      clearCountdown,
      customAudioBuffer,
      effectiveChart,
      effectiveWindows,
      getActiveTimeMs,
      hasBuffer,
      hasLocalMedia,
      hasLocalVideo,
      hasSynth,
      hasYouTube,
      onComplete,
      onExit,
      pushToast,
      pvpConfig,
      settings,
      showSyncDebug,
      stopAllMedia,
      useLocalMediaAudio,
      ytError,
    ]
  );

  // Handle YouTube player state transitions accurately
  const handleYtStateChange = useCallback(
    (state: number) => {
      setYtState(state);
      if (!sessionActiveRef.current || !engineRef.current) return;
      if (muteYouTubeForVisualOnly) {
        if (state === 1) ytRef.current?.setMuted(true);
        return;
      }

      if (state === 3) {
        if (!pausedRef.current) {
          monoClockRef.current.anchorTrackMs = getActiveTimeMs();
          monoClockRef.current.running = false;
          bufferingRef.current = true;
          setYtBuffering(true);
          engineRef.current.setPaused(true);
        }
      } else if (state === 1) {
        setAudioBlockedRescue(false);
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
        if (!pausedRef.current && !bufferingRef.current && countdownRef.current === null) {
          monoClockRef.current.anchorTrackMs = getActiveTimeMs();
          monoClockRef.current.running = false;
          pausedRef.current = true;
          setPaused(true);
          engineRef.current.setPaused(true);
        }
      } else if (state === 0) {
        engineRef.current.finishNow();
      }
    },
    [chart.startTimeSec, getActiveTimeMs, muteYouTubeForVisualOnly]
  );

  const cancelCountdownToPrestart = useCallback(() => {
    stopAllMedia();
    pausedRef.current = false;
    setPaused(false);
    setStarted(false);
  }, [stopAllMedia]);

  const cancelResumeCountdownToPause = useCallback(() => {
    clearCountdown();
    countdownRef.current = null;
    countdownPhaseRef.current = null;
    setCountdown(null);
    setCountdownPhase(null);
    pausedRef.current = true;
    setPaused(true);
    engineRef.current?.setPaused(true);
  }, [clearCountdown]);

  const resumePlaybackNow = useCallback(() => {
    if (!engineRef.current || !sessionActiveRef.current) return;
    countdownRef.current = null;
    countdownPhaseRef.current = null;
    setCountdown(null);
    setCountdownPhase(null);
    pausedRef.current = false;
    setPaused(false);
    sharedAudioEngine.playClickSfx(true);

    monoClockRef.current.anchorPerfMs = performance.now();
    monoClockRef.current.running = !bufferingRef.current;
    audioRef.current?.resume();
    const rate = pvpConfig ? 1.0 : playbackRateRef.current;
    const curSec = chart.startTimeSec + getActiveTimeMs() / 1000;
    if (hasLocalMedia && localVideoRef.current) {
      localVideoRef.current.setPlaybackRate(rate);
      if (muteLocalVideoForVisualOnly) {
        localVideoRef.current.setMuted(true);
        localVideoRef.current.seekTo(curSec);
        void localVideoRef.current.play();
      } else if (useLocalMediaAudio) {
        void localVideoRef.current.unmuteAndPlay(curSec, settings.musicVolume * 100);
      }
    }
    if (hasYouTube && ytRef.current?.isReady()) {
      ytRef.current.setPlaybackRate(rate);
      if (muteYouTubeForVisualOnly) {
        ytRef.current.setMuted(true);
        ytRef.current.seekTo(curSec);
        ytRef.current.play();
      } else {
        ytRef.current.unmuteAndPlay(undefined, settings.musicVolume * 100);
      }
    }
    engineRef.current?.setPaused(bufferingRef.current);
  }, [
    chart.startTimeSec,
    getActiveTimeMs,
    hasLocalMedia,
    hasYouTube,
    muteLocalVideoForVisualOnly,
    muteYouTubeForVisualOnly,
    pvpConfig,
    settings.musicVolume,
    useLocalMediaAudio,
  ]);

  const togglePause = useCallback(() => {
    if (!started) return;
    if (countdownRef.current !== null) {
      if (countdownPhaseRef.current === 'resume') {
        cancelResumeCountdownToPause();
      } else if (!pvpConfig) {
        cancelCountdownToPrestart();
      }
      return;
    }
    setPauseOptionsOpen(false);
    if (!pausedRef.current) {
      // Enter Pause immediately
      pausedRef.current = true;
      setPaused(true);
      releaseAllTouchLanes();
      monoClockRef.current.anchorTrackMs = getActiveTimeMs();
      monoClockRef.current.running = false;
      audioRef.current?.pause();
      ytRef.current?.pause();
      localVideoRef.current?.pause();
      engineRef.current?.setPaused(true);
      return;
    }

    // Resume from Pause -> close pause overlay and run a 3 -> 2 -> 1 countdown before unpausing audio/notes!
    unlockGlobalMobileAudio();
    sharedAudioEngine.ensureContext();
    clearCountdown();
    setPaused(false);
    // Keep pausedRef & engine paused while counting down 3 -> 2 -> 1
    pausedRef.current = true;
    engineRef.current?.setPaused(true);

    countdownPhaseRef.current = 'resume';
    countdownRef.current = 3;
    setCountdownPhase('resume');
    setCountdown(3);
    sharedAudioEngine.playClickSfx(false);

    let remaining = 3;
    countdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearCountdown();
        resumePlaybackNow();
      } else {
        countdownRef.current = remaining;
        setCountdown(remaining);
        sharedAudioEngine.playClickSfx(false);
      }
    }, 680);
  }, [
    cancelCountdownToPrestart,
    cancelResumeCountdownToPause,
    clearCountdown,
    getActiveTimeMs,
    pvpConfig,
    releaseAllTouchLanes,
    resumePlaybackNow,
    started,
  ]);

  // Keep engine visual & calibration settings live-synced
  useEffect(() => {
    audioRef.current?.setVolumes(settings.musicVolume, settings.sfxVolume);
    sharedAudioEngine.setVolumes(settings.musicVolume, settings.sfxVolume);
    if (localVideoRef.current) {
      localVideoRef.current.setVolume(settings.musicVolume * 100);
      localVideoRef.current.setMuted(
        muteLocalVideoForVisualOnly || settings.musicVolume === 0
      );
    }
    engineRef.current?.updateVisualConfig({
      noteSpeed: settings.noteSpeed,
      scrollDirection: settings.scrollDirection,
      judgeLinePos: settings.judgeLinePos,
      noteScale: settings.noteScale,
      effectsEnabled: settings.effectsEnabled,
      playbackRate: effectiveRate,
      showSyncDebug,
      keyBindings: settings.keyBindings[effectiveChart.keyCount],
      windows: effectiveWindows,
      showFastLate: settings.showFastLate !== false,
      skins: settings.equippedSkins,
      audioOffsetMs: settings.audioOffsetMs,
      judgeOffsetMs: settings.judgeOffsetMs,
    });
  }, [effectiveChart.keyCount, effectiveRate, effectiveWindows, muteLocalVideoForVisualOnly, settings, showSyncDebug]);

  // Notify PvP server as soon as our chart & media are ready, then start together when allLoaded fires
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

  // Keyboard shortcuts: Space/Enter quick-start on Start Screen, Escape pause/close popover, F3 sync debug
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (calibModalOpen) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inEditable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      const boundKeys = settings.keyBindings[effectiveChart.keyCount] ?? [];

      if (e.code === 'F3') {
        e.preventDefault();
        setShowSyncDebug((v) => !v);
        return;
      }

      // Live Note Speed hotkeys ([ / ] or F1 / F2) during Pre-Start & Active Gameplay
      if (!inEditable && !boundKeys.includes(e.code)) {
        if (e.code === 'BracketLeft' || e.code === 'F1') {
          e.preventDefault();
          nudgeNoteSpeed(-0.1);
          return;
        }
        if (e.code === 'BracketRight' || e.code === 'F2') {
          e.preventDefault();
          nudgeNoteSpeed(0.1);
          return;
        }
        // Instant solo Quick Restart (` / ~) without entering Pause menu
        if (
          e.code === 'Backquote' &&
          started &&
          !pvpConfig &&
          countdownRef.current === null
        ) {
          e.preventDefault();
          startPlaybackSession(autoPlayMode);
          return;
        }
      }

      if (!started && !pvpConfig) {
        if (e.code === 'Escape') {
          e.preventDefault();
          if (prestartSettingsOpen) {
            setPrestartSettingsOpen(false);
          } else {
            stopAllMedia();
            onExit();
          }
          return;
        }
        if ((e.code === 'Space' || e.code === 'Enter') && !prestartSettingsOpen && ytReady) {
          if (!inEditable && tag !== 'BUTTON') {
            e.preventDefault();
            startPlaybackSession(false);
          }
        }
        return;
      }
      if (e.code === 'Escape' && started) {
        e.preventDefault();
        if (countdownRef.current !== null) {
          if (countdownPhaseRef.current === 'resume') {
            cancelResumeCountdownToPause();
          } else if (!pvpConfig) {
            cancelCountdownToPrestart();
          }
          return;
        }
        if (pvpConfig) {
          setForfeitPromptOpen((v) => !v);
        } else if (pausedRef.current && pauseOptionsOpen) {
          setPauseOptionsOpen(false);
        } else {
          togglePause();
        }
        return;
      }
      if (pausedRef.current && !pauseOptionsOpen && !pvpConfig && countdownRef.current === null) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'BUTTON' && tag !== 'SELECT') {
          if (e.code === 'Space') {
            e.preventDefault();
            togglePause();
          } else if (e.code === 'KeyR') {
            e.preventDefault();
            startPlaybackSession();
          }
        }
      }
    };
    const onVis = () => {
      if (document.hidden && started && !pvpConfig) {
        if (countdownRef.current !== null && countdownPhaseRef.current === 'resume') {
          cancelResumeCountdownToPause();
        } else if (!pausedRef.current && countdownRef.current === null) {
          togglePause();
          pushToast('info', '자동 일시정지', '탭이 비활성화되어 싱크 보호를 위해 게임을 멈췄습니다.');
        }
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [
    autoPlayMode,
    calibModalOpen,
    cancelCountdownToPrestart,
    cancelResumeCountdownToPause,
    effectiveChart.keyCount,
    nudgeNoteSpeed,
    onExit,
    pauseOptionsOpen,
    prestartSettingsOpen,
    pushToast,
    pvpConfig,
    settings.keyBindings,
    startPlaybackSession,
    started,
    stopAllMedia,
    togglePause,
    ytReady,
  ]);

  useEffect(() => {
    return () => {
      stopAllMedia();
    };
  }, [stopAllMedia]);

  const songDurationSec = Math.max(1, chart.endTimeSec - chart.startTimeSec);
  const diffMeta = DIFFICULTY_META[chart.difficulty];
  const isNoFailActive = Boolean(
    pvpConfig || autoPlayMode || effectiveRate < 1.0 || activeGauge === 'no_fail'
  );
  const hpDangerRatio =
    started && !paused && countdown === null && !isNoFailActive && hud.health <= LOW_HEALTH_WARNING_THRESHOLD
      ? Math.max(
          0,
          Math.min(1, (LOW_HEALTH_WARNING_THRESHOLD - hud.health) / LOW_HEALTH_WARNING_THRESHOLD)
        )
      : 0;
  const isCriticalHp =
    started && !paused && countdown === null && !isNoFailActive && hud.health <= CRITICAL_HEALTH_THRESHOLD;

  const renderQuickOptionsContent = (onBack?: () => void, includeModeControls = true) => (
    <div className="space-y-4 text-xs">
      <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
        <span className="flex items-center gap-2 text-sm font-bold text-white">
          <SlidersHorizontal className="h-4 w-4 text-[#2DD4BF]" /> 게임 설정
        </span>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[11px] font-semibold text-white/85 transition hover:border-white/25 hover:bg-white/[0.12]"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> 돌아가기
          </button>
        )}
      </div>

      {/* Play Mode & Lane Effector (consolidated cleanly inside Settings) */}
      {includeModeControls && !pvpConfig && (
        <div className="space-y-3 rounded-xl border border-white/[0.08] bg-black/30 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-white/90">
            <Shuffle className="h-3.5 w-3.5 text-[#2DD4BF]" />
            <span>플레이 모드 & 레인 이펙터</span>
          </div>

          <div className="space-y-1.5">
            <span className="text-[11px] text-white/60">레인 배치 이펙터</span>
            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  { id: 'none', label: 'NORMAL' },
                  { id: 'mirror', label: 'MIRROR' },
                  { id: 'random', label: 'RANDOM' },
                  { id: 'half_random', label: 'HALF' },
                ] as const
              ).map((ef) => (
                <button
                  key={ef.id}
                  type="button"
                  onClick={() => updateSettings({ laneEffector: ef.id })}
                  className={`rounded-lg py-1.5 font-display text-[10px] font-bold transition ${
                    activeEffector === ef.id
                      ? 'bg-[#2DD4BF] text-[#081018]'
                      : 'bg-white/[0.06] text-white/70 hover:bg-white/[0.12] hover:text-white'
                  }`}
                >
                  {ef.label}
                </button>
              ))}
            </div>
          </div>

          {!missionBanner?.gaugeMode && (
            <div className="space-y-1.5">
              <span className="text-[11px] text-white/60">체력 게이지</span>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'standard', label: 'STANDARD' },
                    { id: 'hard', label: 'HARD' },
                    { id: 'no_fail', label: 'NO FAIL' },
                  ] as const
                ).map((gm) => (
                  <button
                    key={gm.id}
                    type="button"
                    onClick={() => updateSettings({ gaugeMode: gm.id })}
                    className={`rounded-lg py-1.5 font-display text-[10px] font-bold transition ${
                      activeGauge === gm.id
                        ? gm.id === 'hard'
                          ? 'bg-[#F43F5E] text-white'
                          : gm.id === 'no_fail'
                            ? 'bg-[#34D399]/25 text-[#6EE7B7] ring-1 ring-[#34D399]/50'
                            : 'bg-white text-[#080B12]'
                        : 'bg-white/[0.06] text-white/70 hover:bg-white/[0.12] hover:text-white'
                    }`}
                  >
                    {gm.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!started && !missionBanner && (
            <button
              type="button"
              disabled={!ytReady}
              onClick={() => {
                setPrestartSettingsOpen(false);
                startPlaybackSession(true);
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#EAB308]/40 bg-[#EAB308]/12 py-2 text-[11px] font-bold text-[#FDE047] transition hover:bg-[#EAB308]/22 disabled:opacity-50"
            >
              <Bot className="h-3.5 w-3.5" />
              AUTO DJ 자동 연주 관전 (기록 미반영)
            </button>
          )}
        </div>
      )}

      {/* Quick Gear Skin Switcher (live previews directly onto the highway canvas!) */}
      <div className="space-y-2 rounded-xl border border-white/[0.08] bg-black/30 p-3">
        <div className="flex items-center justify-between text-[11px]">
          <span className="flex items-center gap-1.5 font-bold text-white/90">
            <Palette className="h-3.5 w-3.5 text-[#2DD4BF]" />
            기어 스킨
          </span>
          <span className="text-[10px] font-semibold text-white/55">
            {getSkinById(settings.equippedSkins.laneBg).name}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {unlockedSkinList.map((skin) => {
            const active = settings.equippedSkins.laneBg === skin.id;
            return (
              <button
                key={skin.id}
                type="button"
                onClick={() => applyQuickGearSkin(skin.id)}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-semibold transition ${
                  active
                    ? 'border-white/45 bg-white/14 text-white shadow-sm'
                    : 'border-white/10 bg-white/[0.04] text-white/70 hover:border-white/25 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                <span
                  className="h-3 w-3 shrink-0 rounded-full border border-white/30"
                  style={{
                    background: `linear-gradient(135deg, ${skin.gear.frameAccent}, ${skin.gear.frameAccentAlt})`,
                  }}
                />
                <span className="truncate">{skin.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      <label className="block space-y-1">
        <div className="flex justify-between text-white/75">
          <span>노트 낙하 속도</span>
          <span className="font-display font-bold text-[#2DD4BF] bv-tabular">
            x{settings.noteSpeed.toFixed(1)}
          </span>
        </div>
        <input
          type="range"
          min={1.0}
          max={5.0}
          step={0.1}
          value={settings.noteSpeed}
          onChange={(e) => updateSettings({ noteSpeed: Number(e.target.value) })}
          className="w-full accent-[#2DD4BF]"
        />
      </label>

      <div className="flex items-center justify-between">
        <span className="text-white/75">스크롤 방향</span>
        <div className="flex gap-1 rounded-xl bg-black/40 p-1">
          {(['down', 'up'] as const).map((dir) => (
            <button
              key={dir}
              type="button"
              onClick={() => updateSettings({ scrollDirection: dir })}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                settings.scrollDirection === dir
                  ? 'bg-white text-[#080B12]'
                  : 'text-white/60 hover:text-white'
              }`}
            >
              {dir === 'down' ? '다운스크롤' : '업스크롤'}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-white/75">
          {settings.showVideo ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          배경 영상 표시
        </span>
        <button
          type="button"
          onClick={() => updateSettings({ showVideo: !settings.showVideo })}
          className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
            settings.showVideo ? 'bg-[#2DD4BF]/20 text-[#2DD4BF]' : 'bg-white/10 text-white/55'
          }`}
        >
          {settings.showVideo ? 'ON' : 'OFF'}
        </button>
      </div>

      <label className="block space-y-1">
        <div className="flex justify-between text-white/75">
          <span>배경 어둡기</span>
          <span className="font-display bv-tabular">{Math.round(settings.videoDim * 100)}%</span>
        </div>
        <input
          type="range"
          min={0.1}
          max={0.95}
          step={0.05}
          value={settings.videoDim}
          onChange={(e) => updateSettings({ videoDim: Number(e.target.value) })}
          className="w-full accent-[#2DD4BF]"
        />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1">
          <div className="flex justify-between text-white/75 bv-tabular">
            <span className="flex items-center gap-1">
              <Volume2 className="h-3 w-3" /> 음악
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
            className="w-full accent-[#2DD4BF]"
          />
        </label>

        <label className="block space-y-1">
          <div className="flex justify-between text-white/75 bv-tabular">
            <span>효과음</span>
            <span>{Math.round(settings.sfxVolume * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={settings.sfxVolume}
            onChange={(e) => updateSettings({ sfxVolume: Number(e.target.value) })}
            className="w-full accent-[#2DD4BF]"
          />
        </label>
      </div>

      <label className="block space-y-1">
        <div className="flex justify-between text-white/75 bv-tabular">
          <span>오디오 / 판정 오프셋</span>
          <span className="font-display text-[#2DD4BF]">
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
          className="w-full accent-[#2DD4BF]"
        />
      </label>

      <div className="flex items-center justify-between">
        <span className="text-white/75">FAST/LATE 타이밍 바</span>
        <button
          type="button"
          onClick={() => updateSettings({ showFastLate: settings.showFastLate === false })}
          className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
            settings.showFastLate !== false
              ? 'bg-[#2DD4BF]/20 text-[#2DD4BF]'
              : 'bg-white/10 text-white/55'
          }`}
        >
          {settings.showFastLate !== false ? 'ON' : 'OFF'}
        </button>
      </div>

      <button
        type="button"
        onClick={() => setCalibModalOpen(true)}
        className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] py-2 text-xs font-bold text-white transition hover:border-white/30 hover:bg-white/[0.12]"
      >
        <Activity className="h-3.5 w-3.5 text-[#2DD4BF]" />
        키보드 타이밍 자동 보정
      </button>
    </div>
  );

  const highwayGeom = useMemo(
    () => computeHighwayGeometry(viewportSize.w, viewportSize.h, chart.keyCount),
    [chart.keyCount, viewportSize.h, viewportSize.w]
  );

  const syncActiveTouchLaneState = useCallback(() => {
    const active: number[] = [];
    const counts = laneTouchCountsRef.current;
    for (let i = 0; i < counts.length; i++) {
      if (counts[i] > 0) active.push(i);
    }
    setActiveTouchLanes(active);
  }, []);

  const handleTouchSurfacePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!isMobileUi || !started || paused || countdownRef.current !== null || autoPlayMode) return;
      e.preventDefault();

      // Auto-rescue blocked mobile audio on the very first lane tap!
      if (audioBlockedRescueRef.current) {
        handleRescueMobileAudio();
      } else {
        unlockGlobalMobileAudio();
      }

      const lane = engineRef.current?.getLaneFromClientX(e.clientX) ?? -1;
      if (lane < 0 || lane >= chart.keyCount) return;

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if pointer capture unsupported
      }

      const prevLane = activePointersRef.current.get(e.pointerId);
      if (prevLane === lane) return;
      if (prevLane !== undefined) {
        const prevCount = Math.max(0, (laneTouchCountsRef.current[prevLane] ?? 1) - 1);
        laneTouchCountsRef.current[prevLane] = prevCount;
        if (prevCount === 0) engineRef.current?.triggerPointerLane(prevLane, false);
      }

      activePointersRef.current.set(e.pointerId, lane);
      const nextCount = (laneTouchCountsRef.current[lane] ?? 0) + 1;
      laneTouchCountsRef.current[lane] = nextCount;
      if (nextCount === 1) {
        engineRef.current?.triggerPointerLane(lane, true);
      }
      syncActiveTouchLaneState();
    },
    [
      autoPlayMode,
      chart.keyCount,
      handleRescueMobileAudio,
      isMobileUi,
      paused,
      started,
      syncActiveTouchLaneState,
    ]
  );

  const handleTouchSurfacePointerRelease = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const lane = activePointersRef.current.get(e.pointerId);
      if (lane === undefined) return;
      activePointersRef.current.delete(e.pointerId);
      const nextCount = Math.max(0, (laneTouchCountsRef.current[lane] ?? 1) - 1);
      laneTouchCountsRef.current[lane] = nextCount;
      if (nextCount === 0) {
        engineRef.current?.triggerPointerLane(lane, false);
      }
      syncActiveTouchLaneState();
    },
    [syncActiveTouchLaneState]
  );

  return (
    <div
      data-smooth-scroll-lock="true"
      className={`fixed inset-0 z-50 overflow-hidden bg-[#08080F] select-none ${
        isMobileUi ? 'h-[100dvh] touch-none overscroll-none' : ''
      }`}
    >
      {/* Layer 0: Background Video / Cover Backdrop */}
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
      ) : null}

      {hasLocalMedia && resolvedMedia ? (
        <LocalVideoBackground
          ref={localVideoRef}
          src={resolvedMedia.objectUrl}
          hasVideo={hasLocalVideo}
          startSec={chart.startTimeSec}
          volume={muteLocalVideoForVisualOnly ? 0 : settings.musicVolume * 100}
          muted={muteLocalVideoForVisualOnly || settings.musicVolume === 0}
          visible={settings.showVideo}
          dim={settings.videoDim}
          scale={settings.videoScale}
          offsetY={settings.videoOffsetY}
          onWaiting={() => {
            if (useLocalMediaAudio && sessionActiveRef.current && !pausedRef.current) {
              monoClockRef.current.anchorTrackMs = getActiveTimeMs();
              monoClockRef.current.running = false;
              bufferingRef.current = true;
              setYtBuffering(true);
              engineRef.current?.setPaused(true);
            }
          }}
          onPlaying={() => {
            if (useLocalMediaAudio && sessionActiveRef.current && !pausedRef.current) {
              setAudioBlockedRescue(false);
              const mediaTrackMs = localVideoRef.current
                ? Math.max(0, (localVideoRef.current.getCurrentTime() - chart.startTimeSec) * 1000)
                : monoClockRef.current.anchorTrackMs;
              monoClockRef.current.anchorTrackMs = mediaTrackMs;
              monoClockRef.current.anchorPerfMs = performance.now();
              monoClockRef.current.lastYtTrackMs = mediaTrackMs;
              monoClockRef.current.lastDriftMs = 0;
              monoClockRef.current.running = true;
              bufferingRef.current = false;
              setYtBuffering(false);
              engineRef.current?.setPaused(false);
            }
          }}
          onEnded={() => {
            if (useLocalMediaAudio && sessionActiveRef.current) {
              engineRef.current?.finishNow();
            }
          }}
          onError={(msg) => {
            setYtError(msg);
            if (bufferingRef.current) {
              bufferingRef.current = false;
              setYtBuffering(false);
              monoClockRef.current.anchorPerfMs = performance.now();
              monoClockRef.current.running = true;
              engineRef.current?.setPaused(false);
            }
          }}
        />
      ) : null}

      {/* Rich Atmospheric Poster Cover (opaque on Start, 3-2-1 Start Countdown, & paused YouTube Resume Countdown so YT pause cards never flash, while z-10 highway stays crisp!) */}
      {(() => {
        const hasBackdropVideo = hasYouTube || hasLocalVideo;
        const isStartCountdown = countdown !== null && countdownPhase === 'start';
        const isResumeCountdown = countdown !== null && countdownPhase === 'resume';
        const keepCoverForYtWarmup =
          hasYouTube && settings.showVideo && ytState !== 1 && ytState !== 2 && !ytError;
        const maskPausedYtDuringResume =
          isResumeCountdown && hasYouTube && settings.showVideo && ytState === 2;
        const showPosterCover =
          !started ||
          isStartCountdown ||
          maskPausedYtDuringResume ||
          !hasBackdropVideo ||
          !settings.showVideo ||
          keepCoverForYtWarmup;
        return (
          <div
            className={`pointer-events-none absolute inset-0 z-[5] bg-[#08080F] transition-opacity duration-500 ${
              showPosterCover ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {resolvedPosterUrl && settings.showVideo && (
              <img
                src={resolvedPosterUrl}
                alt=""
                onError={() => {
                  if (!posterFallbackUsed && fallbackYtThumb) {
                    setPosterFallbackUsed(true);
                  }
                }}
                className={`h-full w-full scale-105 object-cover transition-all duration-500 ${
                  !started || isStartCountdown
                    ? 'opacity-78 blur-xl'
                    : 'opacity-38 blur-xl'
                }`}
              />
            )}
            <div
              className="absolute inset-0"
              style={{
                background:
                  !started || isStartCountdown
                    ? 'linear-gradient(180deg, rgba(6,6,12,0.68) 0%, rgba(8,8,15,0.22) 22%, rgba(8,8,15,0.24) 76%, rgba(6,6,12,0.78) 100%)'
                    : 'linear-gradient(180deg, rgba(8,8,15,0.68) 0%, rgba(8,8,15,0.52) 50%, rgba(8,8,15,0.88) 100%)',
              }}
            />
          </div>
        );
      })()}

      {/* Pre-Start / Resume Background Soft Blur (sits BEHIND z-10 highway canvas so rails & upcoming notes stay razor-sharp!) */}
      {(!started || countdown !== null) && !pvpConfig && (
        <div
          className={`pointer-events-none absolute inset-0 z-[8] backdrop-blur-md transition-opacity duration-300 ${
            !started
              ? 'bg-black/22 opacity-100'
              : countdownPhase === 'resume'
                ? 'bg-black/28 opacity-85'
                : 'bg-black/14 opacity-75'
          }`}
        />
      )}

      {/* Layer 1: Full-Viewport Canvas Highway (top-to-bottom 0..H) */}
      <div className="absolute inset-0 z-10 overflow-hidden">
        <canvas ref={canvasRef} className="block h-full w-full" />

        {/* Mobile-ONLY Multi-Touch Surface & Pixel-Aligned Touch Pads (NEVER rendered on Desktop PC) */}
        {isMobileUi && started && !paused && countdown === null && !autoPlayMode && (
          <div
            data-testid="mobile-touch-surface"
            aria-label="모바일 멀티터치 노트 입력 영역"
            onPointerDown={handleTouchSurfacePointerDown}
            onPointerUp={handleTouchSurfacePointerRelease}
            onPointerCancel={handleTouchSurfacePointerRelease}
            onLostPointerCapture={handleTouchSurfacePointerRelease}
            onContextMenu={(e) => e.preventDefault()}
            className="absolute inset-x-0 bottom-0 top-[20%] z-20 touch-none select-none"
          >
            <div
              className="pointer-events-none absolute bottom-8 flex pb-[env(safe-area-inset-bottom)]"
              style={{
                left: `${highwayGeom.boardX}px`,
                width: `${highwayGeom.boardWidth}px`,
                height: '13%',
              }}
            >
              {Array.from({ length: chart.keyCount }).map((_, idx) => {
                const active = activeTouchLanes.includes(idx);
                return (
                  <div
                    key={idx}
                    className={`flex flex-1 flex-col items-center justify-end pb-1.5 transition-colors duration-75 ${
                      idx > 0 ? 'border-l border-white/[0.05]' : ''
                    } ${active ? 'bg-white/14' : 'bg-transparent'}`}
                  >
                    <span
                      className={`h-1 w-6 rounded-full transition-all duration-75 ${
                        active ? 'scale-x-110 bg-[#00E5FF] shadow-[0_0_12px_#00E5FF]' : 'bg-white/20'
                      }`}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Autoplay One-Tap/Click Audio Rescue Banner */}
      {audioBlockedRescue && started && !paused && countdown === null && (
        <div
          className={`pointer-events-none fixed inset-x-0 z-[45] flex justify-center px-3 ${
            isMobileUi ? 'top-14' : 'top-16'
          }`}
        >
          <button
            type="button"
            onClick={handleRescueMobileAudio}
            className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-[#00D9FF]/65 bg-[#09121D]/92 px-4 py-2 text-xs font-extrabold text-[#00D9FF] shadow-[0_8px_28px_rgba(0,217,255,0.35)] backdrop-blur-md transition active:scale-95"
          >
            <Volume2 className="h-4 w-4 animate-pulse" />
            {isMobileUi ? '터치하여 노래 켜기' : '클릭하여 노래 켜기'}
          </button>
        </div>
      )}

      {/* Live Note Speed Hotkey Feedback Pill ([ / ] or F1 / F2 — works on both Pre-Start & Active Play) */}
      <AnimatePresence>
        {liveSpeedPill !== null && (
          <motion.div
            key="live-speed-pill"
            data-testid="live-speed-badge"
            initial={{ opacity: 0, y: -10, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 460, damping: 28 }}
            className="pointer-events-none absolute inset-x-0 top-12 z-40 flex justify-center"
          >
            <div className="inline-flex items-center gap-2 rounded-full border border-white/18 bg-[#0B0F18]/85 px-4 py-1.5 font-display text-xs font-extrabold tracking-wider text-white shadow-xl backdrop-blur-md">
              <span className="text-white/55">SPEED</span>
              <span className="text-[#2DD4BF] tabular-nums">
                x{liveSpeedPill.toFixed(1)}
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Low-HP Red Danger Edge Vignette (ONLY when HP drops below threshold) */}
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

      {isCriticalHp && !pvpConfig && (
        <div className="pointer-events-none absolute inset-x-0 top-12 z-30 flex justify-center">
          <div className="inline-flex animate-pulse items-center gap-1.5 rounded-full border border-[#FF3B6B]/65 bg-[#FF1E56]/25 px-3.5 py-1 font-display text-[11px] font-extrabold tracking-wider text-[#FF8CA8] shadow-[0_0_24px_rgba(255,30,86,0.45)] backdrop-blur-md">
            <AlertTriangle className="h-3.5 w-3.5 text-[#FF3B6B]" />
            DANGER · HP {Math.ceil(hud.health)}%
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SCREEN A: ACTIVE GAMEPLAY CLEAN HUD (Rhythm Plus V2 Minimal Style)    */}
      {/* ===================================================================== */}
      {started && (
        <>
          {/* Ultra-slim 3px Top Edge Song Progress Line (tinted by active UI Theme Skin) */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-30 h-[3px] bg-white/10">
            <div
              className="h-full transition-all duration-100"
              style={{
                width: `${Math.min(100, Math.round(hud.progressRatio * 1000) / 10)}%`,
                background: `linear-gradient(90deg, ${activeUiSkin.gear.frameAccent}, ${activeUiSkin.colors.judgeLine}, ${activeUiSkin.gear.frameAccentAlt})`,
                boxShadow: `0 0 12px ${activeUiSkin.colors.judgeGlow}`,
              }}
            />
          </div>

          {/* Top-Left Minimal Circular Pause Button + Compact Mode Pills */}
          {!paused && (
            <div className="absolute left-3.5 top-3.5 z-30 flex items-center gap-2">
              {!pvpConfig ? (
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.08 }}
                  whileTap={{ scale: 0.94 }}
                  aria-label="일시정지"
                  onClick={togglePause}
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/90 shadow-lg backdrop-blur-md transition hover:bg-black/70"
                >
                  <Pause className="h-4 w-4" />
                </motion.button>
              ) : (
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.06 }}
                  whileTap={{ scale: 0.94 }}
                  aria-label="기권 메뉴"
                  onClick={() => setForfeitPromptOpen(true)}
                  className="flex h-9 items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3 text-xs font-bold text-white/85 backdrop-blur-md hover:bg-black/75"
                >
                  <LogOut className="h-3.5 w-3.5" /> 나가기
                </motion.button>
              )}

              {autoPlayMode && (
                <span className="rounded-full border border-[#FFE066]/45 bg-black/55 px-2.5 py-1 font-display text-[10px] font-black text-[#FFE066] backdrop-blur-md">
                  AUTO DJ
                </span>
              )}
              {effectiveRate !== 1.0 && (
                <span className="rounded-full border border-[#00D9FF]/45 bg-black/55 px-2.5 py-1 font-display text-[10px] font-black text-[#00D9FF] backdrop-blur-md">
                  {effectiveRate}X {effectiveRate < 1 ? '연습' : '배속'}
                </span>
              )}
              {!pvpConfig && activeGauge === 'no_fail' && !autoPlayMode && (
                <span className="rounded-full border border-[#2DE0A0]/40 bg-black/55 px-2.5 py-1 font-display text-[10px] font-bold text-[#2DE0A0] backdrop-blur-md">
                  NO FAIL
                </span>
              )}
              {((!pvpConfig && activeGauge === 'hard') || isHardJudge) && (
                <span className="rounded-full border border-[#FF3B6B]/45 bg-black/55 px-2.5 py-1 font-display text-[10px] font-black text-[#FF8CA8] backdrop-blur-md">
                  {isHardJudge ? 'HARD JUDGE' : 'HARD GAUGE'}
                </span>
              )}
            </div>
          )}

          {/* Active Mission Floating Pill */}
          {missionBanner && !pvpConfig && !paused && (
            <div className="pointer-events-none absolute inset-x-0 top-4 z-[25] flex justify-center px-16">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#FFE066]/40 bg-black/55 px-3.5 py-1 text-[11px] text-white backdrop-blur-md">
                <Target className="h-3.5 w-3.5 text-[#FFE066]" />
                <span className="font-bold text-[#FFE066]">{missionBanner.title}</span>
                <span className="hidden text-white/75 sm:inline">· {missionBanner.objectiveText}</span>
              </div>
            </div>
          )}

          {/* PvP Live Score Tug-of-War HUD (kept active during 1:1 PvP matches) */}
          {pvpConfig && (() => {
            const myScore = hud.score;
            const oppScore = pvpConfig.opponentProgress.score;
            const diff = myScore - oppScore;
            const total = Math.max(1, myScore + oppScore);
            const myPct =
              myScore === oppScore ? 50 : Math.max(12, Math.min(88, Math.round((myScore / total) * 100)));
            const myFc = hud.counts.MISS === 0 && hud.counts.OFFBEAT === 0;
            const oppFc = pvpConfig.opponentProgress.fullComboAlive !== false;
            return (
              <div
                className={
                  isMobileUi
                    ? 'pointer-events-none absolute inset-x-2.5 top-14 z-[25] mx-auto max-w-xl'
                    : 'pointer-events-none absolute inset-x-0 top-3.5 z-[25] mx-auto w-full max-w-xl pl-28 pr-3.5 md:px-4 lg:max-w-2xl'
                }
              >
                <div
                  className={`bv-glass rounded-2xl border border-[#00D9FF]/35 text-xs shadow-xl ${
                    isMobileUi ? 'px-3 py-1.5' : 'px-4 py-2'
                  }`}
                >
                  <div className={`flex items-center justify-between ${isMobileUi ? 'gap-1.5' : 'gap-2'}`}>
                    <div className={`flex min-w-0 items-center ${isMobileUi ? 'gap-1.5' : 'gap-2'}`}>
                      <span
                        className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 font-display font-black ${
                          isMobileUi ? 'text-[9px]' : 'text-[10px]'
                        } ${
                          diff >= 0 ? 'bg-[#FFE066]/20 text-[#FFE066]' : 'bg-white/10 text-white/65'
                        }`}
                      >
                        {diff >= 0 && <Crown className="h-3 w-3" />}
                        {diff >= 0 ? '1ST' : '2ND'}
                      </span>
                      <span
                        className={`truncate font-extrabold text-[#C1A3FF] ${
                          isMobileUi ? 'max-w-[64px]' : 'max-w-[140px]'
                        }`}
                      >
                        {pvpConfig.myName}
                      </span>
                      <span
                        className={`font-display font-black text-white ${
                          isMobileUi ? 'text-xs' : 'text-sm'
                        }`}
                      >
                        {formatNumber(myScore)}
                      </span>
                      {myFc && hud.combo >= 10 && (
                        <span title="FULL COMBO 진행 중">
                          <Flame className="h-3.5 w-3.5 text-[#00D9FF]" />
                        </span>
                      )}
                    </div>

                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full font-display font-black ${
                        isMobileUi ? 'px-2 py-0.5 text-[9px]' : 'px-2.5 py-0.5 text-[10px]'
                      } ${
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

                    <div
                      className={`flex min-w-0 items-center text-right ${
                        isMobileUi ? 'gap-1.5' : 'gap-2'
                      }`}
                    >
                      {oppFc && pvpConfig.opponentProgress.combo >= 10 && (
                        <Flame className="h-3.5 w-3.5 text-[#FFE066]" />
                      )}
                      <span
                        className={`font-display font-black text-[#00D9FF] ${
                          isMobileUi ? 'text-xs' : 'text-sm'
                        }`}
                      >
                        {formatNumber(oppScore)}
                      </span>
                      <span
                        className={`truncate font-extrabold text-white/95 ${
                          isMobileUi ? 'max-w-[64px]' : 'max-w-[140px]'
                        }`}
                      >
                        {pvpConfig.opponentName}
                      </span>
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

          {/* In-Lane Live PvP Score Delta Readout (+19354 / -19349 right above Judgement Zone) */}
          {pvpConfig && !paused && (() => {
            const delta = hud.score - pvpConfig.opponentProgress.score;
            if (hud.score === 0 && pvpConfig.opponentProgress.score === 0) return null;
            return (
              <div
                className="pointer-events-none absolute inset-x-0 z-20 flex justify-center"
                style={{
                  bottom:
                    settings.scrollDirection === 'down'
                      ? `${Math.round((1 - settings.judgeLinePos) * 100 + 13)}%`
                      : undefined,
                  top:
                    settings.scrollDirection === 'up'
                      ? `${Math.round((1 - settings.judgeLinePos) * 100 + 13)}%`
                      : undefined,
                }}
              >
                <span
                  className={`font-display text-sm font-black tracking-wider tabular-nums drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)] ${
                    delta > 0
                      ? 'text-[#FDE68A]'
                      : delta < 0
                        ? 'text-[#FB7185]'
                        : 'text-white/75'
                  }`}
                >
                  {delta > 0 ? `+${formatNumber(delta)}` : delta < 0 ? formatNumber(delta) : '±0'}
                </span>
              </div>
            );
          })()}

          {/* Mobile-ONLY Top-Right Compact Telemetry (unobstructed by thumbs) */}
          {isMobileUi && !paused && !pvpConfig && (
            <div className="pointer-events-none absolute right-3.5 top-3.5 z-20 flex flex-col items-end leading-tight drop-shadow-[0_2px_10px_rgba(0,0,0,0.8)]">
              {isTestPlay ? (
                <span className="rounded-md border border-white/15 bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white/80">
                  TEST PLAY
                </span>
              ) : (
                <span className="font-display text-xl font-light tracking-tight text-white tabular-nums">
                  {hud.score === 0 ? '0' : formatNumber(displayScore)}
                </span>
              )}
              <span className="text-[11px] font-light text-white/80 tabular-nums">
                {hud.accuracy >= 99.995 ? '100%' : `${hud.accuracy.toFixed(2)}%`} · {hud.fps} FPS
              </span>
            </div>
          )}

          {/* Desktop PC-ONLY Bottom-Left Minimal Telemetry Stack (FPS · Accuracy % · Score) */}
          {!isMobileUi && !paused && (
            <div className="pointer-events-none absolute bottom-5 left-5 z-20 flex flex-col items-start leading-tight drop-shadow-[0_2px_10px_rgba(0,0,0,0.75)]">
              <span className="text-sm font-light tracking-wider text-white/60 tabular-nums">
                {hud.fps} FPS
              </span>
              <span className="mt-0.5 text-xl font-light tracking-wide text-white/85 tabular-nums">
                {hud.accuracy >= 99.995 ? '100%' : `${hud.accuracy.toFixed(2)}%`}
              </span>
              {isTestPlay ? (
                <span className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/55 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-white/80">
                  TEST PLAY · 점수 미반영
                </span>
              ) : (
                <span className="mt-0.5 font-display text-4xl font-light tracking-tight text-white/95 tabular-nums">
                  {hud.score === 0 ? '0' : formatNumber(displayScore)}
                </span>
              )}
            </div>
          )}
        </>
      )}

      {/* ===================================================================== */}
      {/* SCREEN B: ORIGINAL BEATVERSE SPLIT DECK PRE-START STAGE (!started)    */}
      {/* ===================================================================== */}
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
          isMobileUi={isMobileUi}
          audioPrimed={pvpAudioPrimed}
          onUnlockAudio={handlePrimeAudioFromUserGesture}
        />
      )}

      <AnimatePresence>
        {!started && !pvpConfig && (
          <motion.div
            key="prestart-stage"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.22 } }}
            className="pointer-events-none absolute inset-0 z-30"
          >
            {/* Top Slim BEATVERSE Command Bar */}
            <div className="pointer-events-auto absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-[#06080E]/88 via-[#06080E]/45 to-transparent px-4 py-3.5 sm:px-6">
              <div className="flex items-center gap-2">
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.96 }}
                  onClick={() => {
                    stopAllMedia();
                    onExit();
                  }}
                  aria-label="홈으로 돌아가기"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/12 bg-[#0D111A]/82 px-3 text-xs font-semibold text-white/90 shadow-lg backdrop-blur-xl transition hover:border-white/25 hover:bg-white/12"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>나가기</span>
                </motion.button>

                {isTestPlay && (
                  <span className="rounded-lg border border-white/15 bg-black/60 px-2.5 py-1 font-display text-[10px] font-bold tracking-wider text-white/85 backdrop-blur-md">
                    TEST PLAY
                  </span>
                )}
                {missionBanner && (
                  <span className="hidden items-center gap-1.5 rounded-lg border border-[#EAB308]/40 bg-[#EAB308]/14 px-2.5 py-1 text-[11px] font-bold text-[#FDE047] backdrop-blur-md sm:inline-flex">
                    <Target className="h-3.5 w-3.5" />
                    {missionBanner.title}
                  </span>
                )}
              </div>

              {/* Compact Segmented Utility Dock */}
              <div className="flex items-center gap-1.5">
                <div className="flex items-center gap-0.5 rounded-xl border border-white/10 bg-[#0D111A]/80 p-1 backdrop-blur-xl">
                  <button
                    type="button"
                    onClick={cycleBackdropMode}
                    title="배경 밝기 / 표시 전환"
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-white/70 transition hover:bg-white/12 hover:text-white"
                  >
                    <PictureInPicture2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalibModalOpen(true)}
                    title="키보드 타이밍 자동 보정"
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-white/70 transition hover:bg-white/12 hover:text-white"
                  >
                    <Keyboard className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSyncDebug((v) => !v)}
                    title="싱크 디버그 HUD (F3)"
                    className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                      showSyncDebug
                        ? 'bg-[#2DD4BF]/25 text-[#2DD4BF]'
                        : 'text-white/70 hover:bg-white/12 hover:text-white'
                    }`}
                  >
                    <Bug className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    title="전체화면 전환"
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-white/70 transition hover:bg-white/12 hover:text-white"
                  >
                    {isFullscreen ? (
                      <Minimize2 className="h-3.5 w-3.5" />
                    ) : (
                      <Maximize2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                {/* Compact Player Badge */}
                <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#0D111A]/80 py-1 pl-1.5 pr-1.5 backdrop-blur-xl sm:pr-3">
                  {profile.avatarUrl ? (
                    <img
                      src={profile.avatarUrl}
                      alt={profile.username}
                      className="h-7 w-7 rounded-lg object-cover"
                    />
                  ) : (
                    <div className="bv-gradient-bg flex h-7 w-7 items-center justify-center rounded-lg text-[11px] font-black text-[#080B12]">
                      {/[가-힣]/.test(profile.username)
                        ? profile.username.slice(0, 1)
                        : profile.username.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="hidden text-left leading-tight sm:block">
                    <div className="max-w-[96px] truncate text-[11px] font-bold text-white">
                      {profile.username}
                    </div>
                    <div className="font-display text-[10px] text-[#EAB308] bv-tabular">
                      Lv.{profile.level}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {ytError && (
              <div className="pointer-events-auto absolute inset-x-0 top-16 z-20 flex justify-center px-4">
                <div className="max-w-sm rounded-xl border border-[#EAB308]/40 bg-[#0B0F18]/88 px-3.5 py-2 text-center text-[11px] text-[#FDE047] backdrop-blur-md">
                  {ytError} (타임라인 모드로 플레이 가능)
                </div>
              </div>
            )}

            {/* DESKTOP PC LAYOUT: Asymmetric Split Stage Deck (Left Track Card | Open Center Highway | Right Launch Console) */}
            {!isMobileUi ? (
              <>
                {/* LEFT DECK: Framed Track Showcase Card */}
                <motion.aside
                  initial={{ opacity: 0, x: -22 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ type: 'spring', stiffness: 320, damping: 28, delay: 0.04 }}
                  className="pointer-events-auto absolute left-6 top-1/2 z-20 w-[min(340px,calc(50vw-215px))] -translate-y-1/2 overflow-hidden rounded-2xl border border-white/12 bg-[#0B0E17]/88 shadow-[0_24px_60px_rgba(0,0,0,0.68)] backdrop-blur-2xl xl:left-10 xl:w-[368px]"
                >
                  {/* 16:9 Artwork Banner */}
                  <div className="relative aspect-[16/9] w-full overflow-hidden bg-black/50">
                    <ChartArtwork
                      chart={chart}
                      alt={chart.title}
                      className="h-full w-full"
                      imgClassName="opacity-90"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0B0E17] via-[#0B0E17]/25 to-black/20" />
                    <div className="absolute left-3 top-3 flex flex-wrap items-center gap-1.5">
                      <span
                        className="rounded-lg border px-2 py-0.5 font-display text-[11px] font-extrabold backdrop-blur-md"
                        style={{
                          borderColor: `${diffMeta.color}66`,
                          backgroundColor: 'rgba(8, 11, 18, 0.78)',
                          color: diffMeta.color,
                        }}
                      >
                        {diffMeta.label} · Lv.{chart.levelRating}
                      </span>
                      <span className="rounded-lg border border-white/15 bg-black/70 px-2 py-0.5 font-display text-[11px] font-bold text-white backdrop-blur-md">
                        {chart.keyCount}K
                      </span>
                    </div>
                  </div>

                  {/* Track Info & Tech Spec Strip */}
                  <div className="space-y-4 p-5">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <h1 className="truncate text-xl font-extrabold tracking-tight text-white">
                          {chart.title}
                        </h1>
                        {isOfficialChart(chart) && (
                          <CheckCircle2
                            aria-label="인증된 공식 오리지널"
                            className="h-4 w-4 shrink-0 fill-[#34D399] text-[#081018]"
                          />
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-white/65">
                        {chart.song?.artist || chart.creatorName}
                      </p>
                    </div>

                    {/* 3-Column Spec Telemetry */}
                    <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/[0.06] bg-black/35 p-2.5 text-center bv-tabular">
                      <div>
                        <div className="text-[10px] font-medium text-white/45">BPM</div>
                        <div className="mt-0.5 font-display text-sm font-extrabold text-white">
                          {chart.bpm}
                        </div>
                      </div>
                      <div className="border-x border-white/[0.07]">
                        <div className="text-[10px] font-medium text-white/45">NOTES</div>
                        <div className="mt-0.5 font-display text-sm font-extrabold text-white">
                          {chart.noteCount}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-medium text-white/45">LENGTH</div>
                        <div className="mt-0.5 font-display text-sm font-extrabold text-white">
                          {formatTime(songDurationSec)}
                        </div>
                      </div>
                    </div>

                    {/* Creator & Description */}
                    <div className="flex items-center gap-2.5 border-t border-white/[0.07] pt-3">
                      {chart.creatorAvatarUrl ? (
                        <img
                          src={chart.creatorAvatarUrl}
                          alt={chart.creatorName}
                          className="h-8 w-8 shrink-0 rounded-lg border border-white/15 object-cover"
                        />
                      ) : (
                        <div className="bv-gradient-bg flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-black text-[#080B12]">
                          {chart.creatorName.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-white/90">
                          {chart.creatorName}
                        </div>
                        <div className="truncate text-[11px] text-white/50">
                          {isTestPlay
                            ? '스튜디오 테스트 · 기록 미반영'
                            : missionBanner
                              ? missionBanner.objectiveText
                              : chart.description || `${chart.source.toUpperCase()} 채보`}
                        </div>
                      </div>
                    </div>
                  </div>
                </motion.aside>

                {/* RIGHT DECK: Launch Console OR Expanded Settings Sheet */}
                <motion.aside
                  initial={{ opacity: 0, x: 22 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ type: 'spring', stiffness: 320, damping: 28, delay: 0.06 }}
                  className="pointer-events-auto absolute right-6 top-1/2 z-20 w-[min(320px,calc(50vw-215px))] max-h-[calc(100vh-7rem)] -translate-y-1/2 overflow-y-auto rounded-2xl border border-white/12 bg-[#0B0E17]/90 p-5 shadow-[0_24px_60px_rgba(0,0,0,0.68)] backdrop-blur-2xl xl:right-10 xl:w-[340px]"
                >
                  <AnimatePresence mode="wait">
                    {prestartSettingsOpen ? (
                      <motion.div
                        key="prestart-settings"
                        initial={{ opacity: 0, x: 14 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: 14 }}
                        transition={{ duration: 0.18 }}
                      >
                        {renderQuickOptionsContent(() => setPrestartSettingsOpen(false), true)}
                      </motion.div>
                    ) : (
                      <motion.div
                        key="prestart-launch"
                        initial={{ opacity: 0, x: -12 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -12 }}
                        transition={{ duration: 0.18 }}
                        className="space-y-4"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-display text-[11px] font-extrabold tracking-widest text-white/55">
                            STAGE READY
                          </span>
                          <div className="flex items-center gap-1.5">
                            {activeEffector !== 'none' && (
                              <span className="rounded-md bg-[#2DD4BF]/18 px-2 py-0.5 font-display text-[10px] font-bold text-[#2DD4BF]">
                                {activeEffector.replace('_', ' ').toUpperCase()}
                              </span>
                            )}
                            {activeGauge !== 'standard' && (
                              <span
                                className={`rounded-md px-2 py-0.5 font-display text-[10px] font-bold ${
                                  activeGauge === 'hard'
                                    ? 'bg-[#F43F5E]/20 text-[#FDA4AF]'
                                    : 'bg-[#34D399]/20 text-[#6EE7B7]'
                                }`}
                              >
                                {activeGauge === 'hard' ? 'HARD' : 'NO FAIL'}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Inline Note Speed Stepper */}
                        <div className="rounded-xl border border-white/[0.07] bg-black/35 p-3">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-medium text-white/60">노트 속도</span>
                            <span className="text-[10px] text-white/40">[ / ] 조절</span>
                          </div>
                          <div className="mt-2 flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => nudgeNoteSpeed(-0.1)}
                              aria-label="노트 속도 감소"
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] text-white transition hover:bg-white/15"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="font-display text-lg font-black text-white bv-tabular">
                              x{settings.noteSpeed.toFixed(1)}
                            </span>
                            <button
                              type="button"
                              onClick={() => nudgeNoteSpeed(0.1)}
                              aria-label="노트 속도 증가"
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] text-white transition hover:bg-white/15"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Inline Playback Speed Rate */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] text-white/60">
                            <span>음악 배속</span>
                            <span className="font-display font-bold text-[#2DD4BF] bv-tabular">
                              {playbackRate.toFixed(2).replace(/\.00$/, '.0')}X
                            </span>
                          </div>
                          <div className="grid grid-cols-5 gap-1">
                            {PLAYBACK_RATE_OPTIONS.map((r) => (
                              <button
                                key={r}
                                type="button"
                                onClick={() => {
                                  sharedAudioEngine.playClickSfx(false);
                                  setPlaybackRate(r);
                                }}
                                className={`rounded-lg py-1.5 font-display text-[11px] font-bold transition ${
                                  playbackRate === r
                                    ? 'bg-white text-[#080B12]'
                                    : 'bg-white/[0.06] text-white/65 hover:bg-white/[0.12] hover:text-white'
                                }`}
                              >
                                {r}X
                              </button>
                            ))}
                          </div>
                          {playbackRate < 1.0 && (
                            <p className="text-[10px] text-[#EAB308]">
                              1.0X 미만 저속 연습 모드는 공식 기록에 저장되지 않습니다.
                            </p>
                          )}
                        </div>

                        {/* Active Key Bindings Preview */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] text-white/55">
                            <span>입력 키 ({chart.keyCount}K)</span>
                            <span>{settings.scrollDirection === 'up' ? '업스크롤' : '다운스크롤'}</span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {(settings.keyBindings[chart.keyCount] ?? []).map((code, idx) => (
                              <span
                                key={`${code}-${idx}`}
                                className="bv-keycap flex-1 py-2.5 text-[11px]"
                              >
                                {formatKeyCode(code)}
                              </span>
                            ))}
                          </div>
                        </div>

                        {/* Primary Launch CTA + Unified Settings Button (includes Play Mode & Effectors) */}
                        <div className="space-y-2 pt-1">
                          <motion.button
                            type="button"
                            disabled={!ytReady}
                            whileHover={ytReady ? { scale: 1.015 } : undefined}
                            whileTap={ytReady ? { scale: 0.975 } : undefined}
                            onClick={() => startPlaybackSession(false)}
                            aria-label="플레이 시작"
                            className="bv-play-trigger flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-white/25 font-display text-sm font-black tracking-wide text-white shadow-xl transition disabled:opacity-55"
                          >
                            {ytReady ? (
                              <>
                                <Play className="h-4 w-4 fill-white" />
                                <span>PLAY START</span>
                                <span className="ml-1 rounded bg-black/25 px-1.5 py-0.5 text-[10px] font-bold text-white/90">
                                  Space
                                </span>
                              </>
                            ) : (
                              <>
                                <Loader2 className="h-4 w-4 animate-spin" />
                                <span>LOADING...</span>
                              </>
                            )}
                          </motion.button>

                          <button
                            type="button"
                            onClick={() => setPrestartSettingsOpen(true)}
                            aria-label="게임 설정 및 플레이 모드"
                            className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/[0.05] text-xs font-semibold text-white/85 transition hover:border-white/25 hover:bg-white/[0.1] hover:text-white"
                          >
                            <Settings className="h-3.5 w-3.5 text-[#2DD4BF]" />
                            <span>설정 · 모드 / 이펙터</span>
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.aside>
              </>
            ) : (
              /* MOBILE LAYOUT: Unified Bottom Launch Sheet (zero scattered corner circles, zero judge-line overlap!) */
              <>
                <AnimatePresence>
                  {prestartSettingsOpen && (
                    <motion.div
                      key="mobile-prestart-settings"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="pointer-events-auto fixed inset-0 z-30 flex items-end justify-center bg-black/65 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md"
                      onClick={() => setPrestartSettingsOpen(false)}
                    >
                      <motion.div
                        initial={{ y: 36, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        exit={{ y: 28, opacity: 0 }}
                        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                        onClick={(e) => e.stopPropagation()}
                        className="max-h-[82dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-white/15 bg-[#0C101A]/96 p-4 shadow-2xl"
                      >
                        {renderQuickOptionsContent(() => setPrestartSettingsOpen(false), true)}
                      </motion.div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <motion.div
                  initial={{ opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ type: 'spring', stiffness: 340, damping: 30 }}
                  className="pointer-events-auto absolute inset-x-3 bottom-3 z-20 rounded-2xl border border-white/12 bg-[#0A0E17]/92 p-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,0.65)] backdrop-blur-2xl"
                >
                  {/* Row 1: Artwork + Song Info */}
                  <div className="flex items-center gap-3">
                    <ChartArtwork
                      chart={chart}
                      alt={chart.title}
                      className="h-14 w-14 shrink-0 rounded-xl border border-white/12"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <h1 className="truncate text-base font-extrabold text-white">
                          {chart.title}
                        </h1>
                        {isOfficialChart(chart) && (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 fill-[#34D399] text-[#081018]" />
                        )}
                      </div>
                      <p className="truncate text-xs text-white/60">
                        {chart.song?.artist || chart.creatorName} · {chart.creatorName}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] bv-tabular">
                        <span
                          className="rounded-md px-1.5 py-0.5 font-bold"
                          style={{
                            backgroundColor: `${diffMeta.color}22`,
                            color: diffMeta.color,
                          }}
                        >
                          {diffMeta.label} Lv.{chart.levelRating}
                        </span>
                        <span className="font-display text-white/75">{chart.keyCount}K</span>
                        <span className="font-display text-white/60">{chart.bpm} BPM</span>
                        <span className="inline-flex items-center gap-0.5 font-display text-white/60">
                          <Music2 className="h-2.5 w-2.5" /> {chart.noteCount}
                        </span>
                        <span className="inline-flex items-center gap-0.5 font-display text-white/60">
                          <Clock className="h-2.5 w-2.5" /> {formatTime(songDurationSec)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Row 2: Compact Speed & Playback Controls + Unified Settings Trigger */}
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-black/35 px-2.5 py-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => nudgeNoteSpeed(-0.1)}
                        aria-label="노트 속도 감소"
                        className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-white"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="min-w-[46px] text-center font-display text-xs font-extrabold text-white bv-tabular">
                        x{settings.noteSpeed.toFixed(1)}
                      </span>
                      <button
                        type="button"
                        onClick={() => nudgeNoteSpeed(0.1)}
                        aria-label="노트 속도 증가"
                        className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-white"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          sharedAudioEngine.playClickSfx(false);
                          const idx = PLAYBACK_RATE_OPTIONS.indexOf(
                            playbackRate as (typeof PLAYBACK_RATE_OPTIONS)[number]
                          );
                          const next =
                            PLAYBACK_RATE_OPTIONS[(idx + 1) % PLAYBACK_RATE_OPTIONS.length];
                          setPlaybackRate(next);
                        }}
                        className={`h-7 rounded-lg px-2 font-display text-[11px] font-bold ${
                          playbackRate !== 1
                            ? 'bg-[#2DD4BF]/20 text-[#2DD4BF]'
                            : 'bg-white/10 text-white/80'
                        }`}
                      >
                        {playbackRate === 1 ? '1.0X' : `${playbackRate}X`}
                      </button>

                      <button
                        type="button"
                        onClick={() => setPrestartSettingsOpen(true)}
                        aria-label="게임 설정 및 플레이 모드"
                        className={`inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold ${
                          activeEffector !== 'none' || activeGauge !== 'standard'
                            ? 'bg-[#2DD4BF]/20 text-[#2DD4BF]'
                            : 'bg-white/10 text-white/85'
                        }`}
                      >
                        <Settings className="h-3 w-3" />
                        <span>설정</span>
                      </button>
                    </div>
                  </div>

                  {/* Row 3: Full-Width Tactile Launch Button */}
                  <motion.button
                    type="button"
                    disabled={!ytReady}
                    whileTap={ytReady ? { scale: 0.975 } : undefined}
                    onClick={() => startPlaybackSession(false)}
                    aria-label="플레이 시작"
                    className="bv-play-trigger mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-white/25 font-display text-sm font-black tracking-wide text-white shadow-lg disabled:opacity-55"
                  >
                    {ytReady ? (
                      <>
                        <Play className="h-4 w-4 fill-white" />
                        <span>PLAY START</span>
                      </>
                    ) : (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>LOADING...</span>
                      </>
                    )}
                  </motion.button>
                </motion.div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ===================================================================== */}
      {/* 3 -> 2 -> 1 ANIMATED START / RESUME COUNTDOWN IN CENTER OF HIGHWAY    */}
      {/* ===================================================================== */}
      {countdown !== null && (
        <div
          key={`cnt-${countdownPhase ?? 'start'}-${countdown}`}
          data-testid="gameplay-countdown"
          data-countdown-phase={countdownPhase ?? 'start'}
          data-countdown-value={String(countdown)}
          className="bv-countdown-pop pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center gap-3"
        >
          <div className="relative flex items-center justify-center">
            <span className="absolute h-28 w-28 rounded-full border border-[#00D9FF]/45 bg-[#00D9FF]/10 blur-[1px]" />
            <span className="font-display text-7xl font-black text-white drop-shadow-[0_0_32px_rgba(0,217,255,0.85)] sm:text-8xl">
              {countdown}
            </span>
          </div>
          {countdownPhase === 'resume' && (
            <span className="rounded-full border border-white/15 bg-black/55 px-3 py-1 text-[11px] font-semibold tracking-wider text-white/85 backdrop-blur-md">
              재개 준비
            </span>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SCREEN C: ORIGINAL BEATVERSE PAUSE CONSOLE                            */}
      {/* ===================================================================== */}
      <AnimatePresence>
        {paused && (
          <motion.div
            key="pause-screen"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="absolute inset-0 z-40 flex items-center justify-center bg-[#06080F]/72 px-4 backdrop-blur-2xl"
          >
            <motion.div
              initial={{ opacity: 0, y: 14, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 360, damping: 30 }}
              className="w-full max-w-[440px] max-h-[88dvh] overflow-y-auto rounded-2xl border border-white/12 bg-[#0B0F19]/94 p-5 shadow-[0_28px_80px_rgba(0,0,0,0.82)] sm:p-6"
            >
              <AnimatePresence mode="wait">
                {!pauseOptionsOpen ? (
                  <motion.div
                    key="pause-main"
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    transition={{ duration: 0.16 }}
                    className="space-y-5"
                  >
                    {/* Header: Song Artwork + Title + PAUSED Tag */}
                    <div className="flex items-center gap-3.5 border-b border-white/[0.08] pb-4">
                      <ChartArtwork
                        chart={chart}
                        alt={chart.title}
                        className="h-14 w-14 shrink-0 rounded-xl border border-white/12"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="rounded-md bg-white/[0.08] px-2 py-0.5 font-display text-[10px] font-extrabold tracking-widest text-[#2DD4BF]">
                            PAUSED
                          </span>
                          <span
                            className="font-display text-[11px] font-bold"
                            style={{ color: diffMeta.color }}
                          >
                            {diffMeta.label} · {chart.keyCount}K
                          </span>
                        </div>
                        <h2 className="mt-1 truncate text-lg font-extrabold text-white">
                          {chart.title}
                        </h2>
                        <p className="truncate text-xs text-white/55">
                          {chart.song?.artist || chart.creatorName}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={togglePause}
                        aria-label="일시정지 닫기"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white/50 transition hover:bg-white/10 hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    {/* Live Run Progress & Telemetry */}
                    <div className="space-y-2.5 rounded-xl border border-white/[0.06] bg-black/35 p-3.5">
                      <div className="flex items-center justify-between text-[11px] bv-tabular">
                        <span className="text-white/55">진행 상태</span>
                        <span className="font-display font-bold text-white/85">
                          {Math.round(hud.progressRatio * 100)}% ·{' '}
                          {formatTime(Math.floor(hud.timeMs / 1000))} / {formatTime(songDurationSec)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#2DD4BF] to-[#EAB308]"
                          style={{ width: `${Math.min(100, Math.round(hud.progressRatio * 100))}%` }}
                        />
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-1 text-center bv-tabular">
                        <div>
                          <div className="text-[10px] text-white/45">SCORE</div>
                          <div className="font-display text-sm font-extrabold text-white">
                            {isTestPlay ? 'TEST' : formatNumber(hud.score)}
                          </div>
                        </div>
                        <div className="border-x border-white/[0.07]">
                          <div className="text-[10px] text-white/45">ACCURACY</div>
                          <div className="font-display text-sm font-extrabold text-[#2DD4BF]">
                            {hud.accuracy.toFixed(2)}%
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-white/45">MAX COMBO</div>
                          <div className="font-display text-sm font-extrabold text-[#EAB308]">
                            {hud.maxCombo}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Primary Resume Hero Action + 2-Column Secondary Actions */}
                    <div className="space-y-2.5">
                      <motion.button
                        type="button"
                        whileHover={{ scale: 1.015 }}
                        whileTap={{ scale: 0.975 }}
                        onClick={togglePause}
                        className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-white font-bold text-[#080B12] shadow-lg transition hover:bg-white/92"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        <span className="text-sm">계속하기</span>
                        {!isMobileUi && (
                          <span className="ml-1 rounded bg-black/12 px-1.5 py-0.5 font-display text-[10px] font-bold text-[#080B12]/70">
                            Space
                          </span>
                        )}
                      </motion.button>

                      <div className="grid grid-cols-2 gap-2.5">
                        <motion.button
                          type="button"
                          whileHover={{ scale: 1.015 }}
                          whileTap={{ scale: 0.975 }}
                          onClick={() => startPlaybackSession()}
                          className="flex h-11 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.06] text-xs font-semibold text-white transition hover:border-white/25 hover:bg-white/[0.12]"
                        >
                          <RotateCcw className="h-3.5 w-3.5 text-white/80" />
                          <span>다시 시작</span>
                          {!isMobileUi && <span className="bv-keycap">R</span>}
                        </motion.button>

                        <motion.button
                          type="button"
                          whileHover={{ scale: 1.015 }}
                          whileTap={{ scale: 0.975 }}
                          onClick={() => setPauseOptionsOpen(true)}
                          className="flex h-11 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.06] text-xs font-semibold text-white transition hover:border-white/25 hover:bg-white/[0.12]"
                        >
                          <Settings className="h-3.5 w-3.5 text-[#2DD4BF]" />
                          <span>설정 · 모드</span>
                        </motion.button>
                      </div>
                    </div>

                    {/* Footer Utilities & Exit */}
                    <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] pt-3.5">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={cycleBackdropMode}
                          title="배경 밝기 / 표시 전환"
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-[11px] font-medium text-white/70 transition hover:border-white/20 hover:text-white"
                        >
                          <PictureInPicture2 className="h-3.5 w-3.5" />
                          <span>배경</span>
                        </button>
                        <button
                          type="button"
                          onClick={toggleFullscreen}
                          title="전체화면 전환"
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-[11px] font-medium text-white/70 transition hover:border-white/20 hover:text-white"
                        >
                          {isFullscreen ? (
                            <Minimize2 className="h-3.5 w-3.5" />
                          ) : (
                            <Maximize2 className="h-3.5 w-3.5" />
                          )}
                          <span>화면</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          stopAllMedia();
                          onExit();
                        }}
                        aria-label="나가기"
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#F43F5E]/30 bg-[#F43F5E]/12 px-3 text-[11px] font-bold text-[#FDA4AF] transition hover:border-[#F43F5E]/55 hover:bg-[#F43F5E]/22"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>곡 나가기</span>
                      </button>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="pause-options"
                    initial={{ opacity: 0, x: 14 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 14 }}
                    transition={{ duration: 0.16 }}
                  >
                    {renderQuickOptionsContent(() => setPauseOptionsOpen(false), true)}
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Real-time Sync & Performance Debug Panel (F3) */}
      {showSyncDebug && (
        <div
          className={`bv-glass absolute left-4 z-30 w-64 space-y-2 rounded-2xl border border-white/15 p-3 font-mono text-[11px] text-white/90 shadow-xl ${
            pvpConfig ? 'top-20' : 'top-16'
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
              <span className="max-w-[140px] truncate">{activeSourceLabel}</span>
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
              <span>
                {hud.avgAbsErrorMs}ms (F:{hud.fastCount} / L:{hud.lateCount})
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Buffering badge */}
      {ytBuffering && started && !paused && (
        <div className="pointer-events-none absolute right-4 top-5 z-30 flex items-center gap-2 rounded-full border border-[#FFBE3B]/40 bg-black/75 px-3.5 py-1.5 text-xs font-semibold text-[#FFE066] backdrop-blur-md">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          영상 버퍼링 중 — 싱크 자동 대기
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

      <AutoCalibrationModal open={calibModalOpen} onClose={() => setCalibModalOpen(false)} />
    </div>
  );
}
