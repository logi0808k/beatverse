import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useSettings } from './SettingsContext';
import { BeatverseAudioEngine } from '../lib/audioSynth';
import { resolveChartMediaAsset } from '../lib/localMedia';
import { extractYouTubeId } from '../lib/youtube';
import type { Chart } from '../types/game';
import type { YouTubePlayerHandle } from '../components/game/YouTubeBackground';

interface PreviewPlayerContextValue {
  currentChart: Chart | null;
  isPlaying: boolean;
  elapsedSec: number;
  durationSec: number;
  youtubeVideoId: string | null;
  ytHandleRef: React.MutableRefObject<YouTubePlayerHandle | null>;
  togglePreviewChart: (chart: Chart) => void;
  pausePreview: () => void;
  resumePreview: () => void;
  stopPreview: () => void;
  seekPreview: (sec: number) => void;
  notifyYtReady: () => void;
  notifyYtState: (state: number) => void;
}

const PreviewPlayerContext = createContext<PreviewPlayerContextValue | null>(null);

export function PreviewPlayerProvider({
  suspended = false,
  children,
}: {
  suspended?: boolean;
  children: ReactNode;
}) {
  const { settings } = useSettings();
  const [currentChart, setCurrentChart] = useState<Chart | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [youtubeVideoId, setYoutubeVideoId] = useState<string | null>(null);

  const synthRef = useRef<BeatverseAudioEngine | null>(null);
  const mediaAudioRef = useRef<HTMLAudioElement | null>(null);
  const ytHandleRef = useRef<YouTubePlayerHandle | null>(null);
  const currentChartRef = useRef<Chart | null>(null);
  currentChartRef.current = currentChart;

  const stopMediaAudio = useCallback(() => {
    const el = mediaAudioRef.current;
    if (!el) return;
    try {
      el.pause();
      el.removeAttribute('src');
      el.load();
    } catch {
      // ignore
    }
  }, []);

  const stopPreview = useCallback(() => {
    synthRef.current?.stop();
    stopMediaAudio();
    ytHandleRef.current?.pause();
    setIsPlaying(false);
    setElapsedSec(0);
    setCurrentChart(null);
    setYoutubeVideoId(null);
  }, [stopMediaAudio]);

  // Automatically stop & release preview audio whenever gameplay or studio opens
  useEffect(() => {
    if (suspended) {
      stopPreview();
    }
  }, [stopPreview, suspended]);

  // Keep preview volume synced with user settings
  useEffect(() => {
    synthRef.current?.setVolumes(settings.musicVolume, settings.sfxVolume);
    ytHandleRef.current?.setVolume(settings.musicVolume * 100);
    if (mediaAudioRef.current) {
      mediaAudioRef.current.volume = Math.max(0, Math.min(1, settings.musicVolume));
    }
  }, [settings.musicVolume, settings.sfxVolume]);

  useEffect(() => {
    return () => {
      synthRef.current?.dispose();
      synthRef.current = null;
      stopMediaAudio();
      mediaAudioRef.current = null;
    };
  }, [stopMediaAudio]);

  const pausePreview = useCallback(() => {
    synthRef.current?.pause();
    mediaAudioRef.current?.pause();
    ytHandleRef.current?.pause();
    setIsPlaying(false);
  }, []);

  const resumePreview = useCallback(() => {
    if (!currentChartRef.current) return;
    const directMedia = resolveChartMediaAsset(currentChartRef.current);
    if (currentChartRef.current.song?.synthSpec) {
      synthRef.current?.resume();
      setIsPlaying(true);
    } else if (directMedia && mediaAudioRef.current) {
      mediaAudioRef.current.volume = Math.max(0, Math.min(1, settings.musicVolume));
      mediaAudioRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
    } else if (youtubeVideoId && ytHandleRef.current?.isReady()) {
      ytHandleRef.current.setVolume(settings.musicVolume * 100);
      ytHandleRef.current.play();
      setIsPlaying(true);
    }
  }, [settings.musicVolume, youtubeVideoId]);

  const seekPreview = useCallback(
    (sec: number) => {
      const chart = currentChartRef.current;
      if (!chart) return;
      const clamped = Math.max(0, Math.min(Math.max(5, chart.endTimeSec - chart.startTimeSec), sec));
      const absSec = (chart.startTimeSec || 0) + clamped;
      setElapsedSec(clamped);

      const directMedia = resolveChartMediaAsset(chart);
      if (chart.song?.synthSpec) {
        if (!synthRef.current) synthRef.current = new BeatverseAudioEngine();
        synthRef.current.setVolumes(settings.musicVolume, settings.sfxVolume);
        synthRef.current.startSynth(chart.song.synthSpec, absSec);
        setIsPlaying(true);
      } else if (directMedia && mediaAudioRef.current) {
        try {
          mediaAudioRef.current.currentTime = absSec;
        } catch {
          // ignore
        }
        if (isPlaying) {
          mediaAudioRef.current.play().catch(() => {});
        }
      } else if (youtubeVideoId && ytHandleRef.current?.isReady()) {
        ytHandleRef.current.seekTo(absSec);
        if (isPlaying) ytHandleRef.current.play();
      }
    },
    [isPlaying, settings.musicVolume, settings.sfxVolume, youtubeVideoId]
  );

  const togglePreviewChart = useCallback(
    (chart: Chart) => {
      if (suspended) return;
      if (currentChartRef.current?.id === chart.id) {
        if (isPlaying) pausePreview();
        else resumePreview();
        return;
      }

      synthRef.current?.stop();
      stopMediaAudio();
      ytHandleRef.current?.pause();
      setElapsedSec(0);
      setCurrentChart(chart);

      if (chart.song?.synthSpec) {
        setYoutubeVideoId(null);
        if (!synthRef.current) synthRef.current = new BeatverseAudioEngine();
        synthRef.current.setVolumes(settings.musicVolume, settings.sfxVolume);
        synthRef.current.startSynth(chart.song.synthSpec, chart.startTimeSec || 0);
        setIsPlaying(true);
        return;
      }

      const directMedia = resolveChartMediaAsset(chart);
      if (directMedia) {
        setYoutubeVideoId(null);
        const audio = mediaAudioRef.current ?? new Audio();
        mediaAudioRef.current = audio;
        audio.src = directMedia.objectUrl;
        audio.volume = Math.max(0, Math.min(1, settings.musicVolume));
        audio.onended = () => stopPreview();
        const startAt = Math.max(0, chart.startTimeSec || 0);
        if (startAt > 0) {
          audio.onloadedmetadata = () => {
            try {
              audio.currentTime = startAt;
            } catch {
              // ignore
            }
          };
        } else {
          audio.onloadedmetadata = null;
        }
        audio.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
        return;
      }

      const ytId =
        chart.youtubeId ||
        chart.song?.youtubeId ||
        (chart.youtubeUrl ? extractYouTubeId(chart.youtubeUrl) : null) ||
        (chart.song?.youtubeUrl ? extractYouTubeId(chart.song.youtubeUrl) : null);

      if (ytId) {
        setYoutubeVideoId(ytId);
        setIsPlaying(true);
      } else {
        setYoutubeVideoId(null);
        setIsPlaying(false);
      }
    },
    [isPlaying, pausePreview, resumePreview, settings.musicVolume, settings.sfxVolume, stopMediaAudio, stopPreview, suspended]
  );

  const notifyYtReady = useCallback(() => {
    const chart = currentChartRef.current;
    if (!chart || !ytHandleRef.current) return;
    ytHandleRef.current.seekTo(chart.startTimeSec || 0);
    ytHandleRef.current.setMuted(false);
    ytHandleRef.current.setVolume(settings.musicVolume * 100);
    ytHandleRef.current.play();
    setIsPlaying(true);
  }, [settings.musicVolume]);

  const notifyYtState = useCallback(
    (state: number) => {
      if (state === 0) {
        stopPreview();
      } else if (state === 1) {
        setIsPlaying(true);
      } else if (state === 2) {
        setIsPlaying(false);
      }
    },
    [stopPreview]
  );

  // Poll elapsed preview time lightly (4Hz) while playing
  useEffect(() => {
    if (!isPlaying || !currentChart) return;
    const dur = Math.max(5, currentChart.endTimeSec - currentChart.startTimeSec);
    const timer = window.setInterval(() => {
      let cur = 0;
      if (currentChart.song?.synthSpec && synthRef.current) {
        cur = Math.max(0, synthRef.current.getCurrentTimeSec() - (currentChart.startTimeSec || 0));
      } else if (mediaAudioRef.current && mediaAudioRef.current.src && !mediaAudioRef.current.paused) {
        cur = Math.max(0, mediaAudioRef.current.currentTime - (currentChart.startTimeSec || 0));
      } else if (youtubeVideoId && ytHandleRef.current?.isReady()) {
        cur = Math.max(0, ytHandleRef.current.getCurrentTime() - (currentChart.startTimeSec || 0));
      }
      if (cur >= dur) {
        stopPreview();
      } else {
        setElapsedSec(cur);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [currentChart, isPlaying, stopPreview, youtubeVideoId]);

  const durationSec = currentChart
    ? Math.max(5, currentChart.endTimeSec - currentChart.startTimeSec)
    : 0;

  return (
    <PreviewPlayerContext.Provider
      value={{
        currentChart,
        isPlaying,
        elapsedSec,
        durationSec,
        youtubeVideoId,
        ytHandleRef,
        togglePreviewChart,
        pausePreview,
        resumePreview,
        stopPreview,
        seekPreview,
        notifyYtReady,
        notifyYtState,
      }}
    >
      {children}
    </PreviewPlayerContext.Provider>
  );
}

export function usePreviewPlayer() {
  const ctx = useContext(PreviewPlayerContext);
  if (!ctx) {
    throw new Error('usePreviewPlayer must be used within PreviewPlayerProvider');
  }
  return ctx;
}
