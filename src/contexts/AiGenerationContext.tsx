import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { DIFFICULTY_META } from '../data/keyLayouts';
import { analyzeAudioFile } from '../lib/audioAnalyzer';
import { generateChartFromAnalysis } from '../lib/chartGenerator';
import { extractYouTubeId, fetchYouTubeMetadata, getYouTubeThumbnailUrl } from '../lib/youtube';
import { fetchBackendHealth, requestGeminiChartGeneration } from '../services/apiClient';
import type {
  AiChartGenerationResponse,
  AudioAnalysisSummary,
  BackendHealth,
} from '../types/ai';
import type { DifficultyKey, KeyCount } from '../types/game';
import { useToast } from './ToastContext';

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export interface AiGenerationJobMeta {
  title: string;
  keyCount: KeyCount;
  difficulty: DifficultyKey;
  mode: 'youtube' | 'audio';
}

interface AiGenerationContextValue {
  inputMode: 'youtube' | 'audio';
  setInputMode: (mode: 'youtube' | 'audio') => void;

  health: BackendHealth | null;
  checkingHealth: boolean;
  refreshHealth: () => Promise<void>;

  title: string;
  setTitle: (val: string) => void;
  artist: string;
  setArtist: (val: string) => void;
  youtubeUrl: string;
  youtubeId: string | null;
  ytThumb: string | undefined;
  ytDurationSec: number;
  ytDurationDetected: boolean;
  manualBpm: string;
  setManualBpm: (val: string) => void;
  loadingYt: boolean;
  handleYoutubeInputChange: (val: string) => void;
  loadYoutubeInfo: (rawUrl: string) => Promise<void>;
  setManualYoutubeDuration: (sec: number) => void;
  setDetectedYoutubeDuration: (sec: number) => void;

  keyCount: KeyCount;
  setKeyCount: (k: KeyCount) => void;
  difficulty: DifficultyKey;
  setDifficulty: (d: DifficultyKey) => void;

  audioFile: File | null;
  audioBuffer: AudioBuffer | null;
  rightsConfirmed: boolean;
  setRightsConfirmed: (v: boolean) => void;
  analyzing: boolean;
  analyzeProgress: number;
  analyzeProgressLabel: string;
  analysis: AudioAnalysisSummary | null;
  handleFilePick: (file: File | null) => Promise<void>;

  generating: boolean;
  genProgress: number;
  genStepIdx: number;
  genError: string | null;
  setGenError: (err: string | null) => void;
  result: AiChartGenerationResponse | null;
  syncOffsetMs: number;
  setSyncOffsetMs: (updater: number | ((prev: number) => number)) => void;
  jobMeta: AiGenerationJobMeta | null;
  hasUnreadResult: boolean;
  hasUnreadError: boolean;

  startGeminiGeneration: () => Promise<void>;
  cancelGeneration: () => void;
  generateLocalDsp: () => void;
  setAiTabVisible: (visible: boolean) => void;
  dismissUnreadStatus: () => void;
}

const AiGenerationContext = createContext<AiGenerationContextValue | null>(null);

export function AiGenerationProvider({ children }: { children: ReactNode }) {
  const { pushToast } = useToast();

  const [inputMode, setInputMode] = useState<'youtube' | 'audio'>('youtube');

  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [youtubeId, setYoutubeId] = useState<string | null>(null);
  const [ytThumb, setYtThumb] = useState<string | undefined>(undefined);
  const [ytDurationSec, setYtDurationSec] = useState<number>(180);
  const [ytDurationDetected, setYtDurationDetected] = useState(false);
  const [manualBpm, setManualBpm] = useState<string>('');
  const [loadingYt, setLoadingYt] = useState(false);

  const [keyCount, setKeyCount] = useState<KeyCount>(4);
  const [difficulty, setDifficulty] = useState<DifficultyKey>('normal');

  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeProgress, setAnalyzeProgress] = useState(0);
  const [analyzeProgressLabel, setAnalyzeProgressLabel] = useState('');
  const [analysis, setAnalysis] = useState<AudioAnalysisSummary | null>(null);

  const [generating, setGenerating] = useState(false);
  const [genProgress, setGenProgress] = useState(0);
  const [genStepIdx, setGenStepIdx] = useState(0);
  const [genError, setGenError] = useState<string | null>(null);
  const [result, setResult] = useState<AiChartGenerationResponse | null>(null);
  const [syncOffsetMs, setSyncOffsetMs] = useState<number>(0);
  const [jobMeta, setJobMeta] = useState<AiGenerationJobMeta | null>(null);
  const [hasUnreadResult, setHasUnreadResult] = useState(false);
  const [hasUnreadError, setHasUnreadError] = useState(false);

  // Refs survive all route & inner tab switches; only explicit user cancel aborts.
  const abortRef = useRef<AbortController | null>(null);
  const progTimerRef = useRef<number | null>(null);
  const jobIdRef = useRef(0);
  const ytReqIdRef = useRef(0);
  const analyzeIdRef = useRef(0);
  const isAiTabVisibleRef = useRef(false);
  const ytDurationManualRef = useRef(false);
  const healthFetchedRef = useRef(false);

  const stopProgressTimer = useCallback(() => {
    if (progTimerRef.current !== null) {
      window.clearInterval(progTimerRef.current);
      progTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopProgressTimer();
    };
  }, [stopProgressTimer]);

  const refreshHealth = useCallback(async () => {
    setCheckingHealth(true);
    try {
      const h = await fetchBackendHealth();
      healthFetchedRef.current = true;
      setHealth(h);
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  const setAiTabVisible = useCallback((visible: boolean) => {
    isAiTabVisibleRef.current = visible;
    if (visible) {
      setHasUnreadResult(false);
      setHasUnreadError(false);
      if (!healthFetchedRef.current) {
        void refreshHealth();
      }
    }
  }, [refreshHealth]);

  const dismissUnreadStatus = useCallback(() => {
    setHasUnreadResult(false);
    setHasUnreadError(false);
  }, []);

  const setManualYoutubeDuration = useCallback((sec: number) => {
    ytDurationManualRef.current = true;
    setYtDurationSec(Math.max(15, Math.min(600, Math.round(sec || 180))));
    setYtDurationDetected(true);
  }, []);

  const setDetectedYoutubeDuration = useCallback((sec: number) => {
    if (ytDurationManualRef.current) return;
    setYtDurationSec(Math.max(15, Math.min(600, Math.round(sec))));
    setYtDurationDetected(true);
  }, []);

  const loadYoutubeInfo = useCallback(
    async (rawUrl: string) => {
      const reqId = ++ytReqIdRef.current;
      const id = extractYouTubeId(rawUrl);
      setYoutubeId(id);
      if (!id) {
        ytDurationManualRef.current = false;
        setYtDurationDetected(false);
        return;
      }
      setYtThumb(getYouTubeThumbnailUrl(id, 'hq'));
      setLoadingYt(true);
      setGenError(null);
      try {
        const meta = await fetchYouTubeMetadata(rawUrl);
        if (ytReqIdRef.current !== reqId) return;
        setTitle(meta.title);
        setArtist(meta.authorName);
        setYtThumb(meta.thumbnailUrl);
        setYoutubeId(meta.videoId);
        pushToast('success', 'YouTube 영상 연결 완료', meta.title);
      } catch {
        if (ytReqIdRef.current !== reqId) return;
        setTitle((prev) => prev || `YouTube Track (${id})`);
      } finally {
        if (ytReqIdRef.current === reqId) {
          setLoadingYt(false);
        }
      }
    },
    [pushToast]
  );

  const handleYoutubeInputChange = useCallback(
    (val: string) => {
      setYoutubeUrl(val);
      const id = extractYouTubeId(val);
      if (id && id !== youtubeId) {
        ytDurationManualRef.current = false;
        setYtDurationDetected(false);
        void loadYoutubeInfo(val);
      } else if (!id) {
        ytDurationManualRef.current = false;
        setYoutubeId(null);
        setYtDurationDetected(false);
      }
    },
    [loadYoutubeInfo, youtubeId]
  );

  const handleFilePick = useCallback(
    async (file: File | null) => {
      const reqId = ++analyzeIdRef.current;
      setGenError(null);
      setResult(null);
      setSyncOffsetMs(0);
      setHasUnreadResult(false);
      setHasUnreadError(false);
      setAnalysis(null);
      setAudioBuffer(null);
      setAudioFile(file);
      if (!file) {
        setAnalyzing(false);
        return;
      }

      setTitle((prev) => prev || file.name.replace(/\.[^.]+$/, ''));
      setAnalyzing(true);
      setAnalyzeProgress(5);
      setAnalyzeProgressLabel('분석 준비 중...');
      try {
        const { buffer, summary } = await analyzeAudioFile(file, (p, lbl) => {
          if (analyzeIdRef.current !== reqId) return;
          setAnalyzeProgress(p);
          setAnalyzeProgressLabel(lbl);
        });
        if (analyzeIdRef.current !== reqId) return;
        setAudioBuffer(buffer);
        setAnalysis(summary);
        pushToast(
          'success',
          '오디오 신호 분석 완료',
          `추정 BPM ${summary.estimatedBpm} · 비트 ${summary.beatTimesMs.length}개 · 온셋 ${summary.onsets.length}개`
        );
      } catch (err) {
        if (analyzeIdRef.current !== reqId) return;
        setGenError(
          err instanceof Error
            ? `오디오 디코딩 실패: ${err.message}`
            : '지원되는 오디오 형식(MP3, WAV, OGG, M4A, FLAC)인지 확인해 주세요.'
        );
      } finally {
        if (analyzeIdRef.current === reqId) {
          setAnalyzing(false);
        }
      }
    },
    [pushToast]
  );

  const cancelGeneration = useCallback(() => {
    if (!abortRef.current && !generating) return;
    jobIdRef.current += 1;
    stopProgressTimer();
    const ac = abortRef.current;
    abortRef.current = null;
    ac?.abort();
    setGenerating(false);
    setGenProgress(0);
    setGenStepIdx(0);
    setGenError(null);
    setHasUnreadResult(false);
    setHasUnreadError(false);
    pushToast('info', '채보 생성이 취소되었습니다');
  }, [generating, pushToast, stopProgressTimer]);

  const startGeminiGeneration = useCallback(async () => {
    if (generating) return;
    setGenError(null);
    setHasUnreadResult(false);
    setHasUnreadError(false);

    if (!health?.geminiConfigured) {
      setGenError(
        '현재 서버에 GEMINI_API_KEY가 설정되지 않아 Gemini AI 기능을 사용할 수 없습니다.'
      );
      return;
    }

    if (inputMode === 'youtube') {
      const id = extractYouTubeId(youtubeUrl);
      if (!id) {
        setGenError('먼저 올바른 YouTube 영상 링크를 붙여넣어 주세요.');
        return;
      }
    } else {
      if (!analysis || !audioFile) {
        setGenError('먼저 오디오 파일(MP3/WAV)을 업로드해 분석해 주세요.');
        return;
      }
      if (!rightsConfirmed) {
        setGenError('오디오 분석 권한 확인 체크박스에 동의해 주세요.');
        return;
      }
    }

    const myJobId = ++jobIdRef.current;
    const ac = new AbortController();
    abortRef.current = ac;

    const activeTitle =
      title.trim() ||
      (inputMode === 'youtube'
        ? `YouTube Track (${extractYouTubeId(youtubeUrl)!})`
        : analysis!.fileName);

    setJobMeta({
      title: activeTitle,
      keyCount,
      difficulty,
      mode: inputMode,
    });
    setGenerating(true);
    setGenProgress(10);
    setGenStepIdx(0);
    setSyncOffsetMs(0);

    stopProgressTimer();
    progTimerRef.current = window.setInterval(() => {
      setGenProgress((p) => {
        const next = Math.min(93, p + 5);
        setGenStepIdx(next < 32 ? 0 : next < 56 ? 1 : next < 80 ? 2 : 3);
        return next;
      });
    }, 1050);

    try {
      let res: AiChartGenerationResponse;

      if (inputMode === 'youtube') {
        const id = extractYouTubeId(youtubeUrl)!;
        const parsedBpm = Number(manualBpm);
        res = await requestGeminiChartGeneration(
          {
            mode: 'youtube_url',
            title: activeTitle,
            artist: artist.trim() || 'Unknown Artist',
            youtubeUrl: youtubeUrl.trim(),
            youtubeId: id,
            durationSec: Math.max(15, Math.min(600, Math.round(ytDurationSec || 180))),
            durationKnown: ytDurationDetected,
            bpm:
              Number.isFinite(parsedBpm) && parsedBpm >= 55 && parsedBpm <= 240
                ? parsedBpm
                : undefined,
            keyCount,
            difficulty,
          },
          ac.signal
        );
      } else {
        let audioBase64: string | undefined;
        let audioMimeType: string | undefined;
        if (audioFile && audioFile.size <= 6 * 1024 * 1024) {
          audioBase64 = await fileToBase64(audioFile);
          audioMimeType = audioFile.type || 'audio/mpeg';
        }
        if (jobIdRef.current !== myJobId || ac.signal.aborted) {
          return;
        }
        res = await requestGeminiChartGeneration(
          {
            mode: 'audio_analysis',
            title: activeTitle,
            artist: artist.trim() || 'Unknown Artist',
            youtubeUrl: youtubeUrl.trim() || undefined,
            keyCount,
            difficulty,
            analysis: analysis!,
            audioBase64,
            audioMimeType,
            rightsConfirmed: true,
          },
          ac.signal
        );
      }

      if (jobIdRef.current !== myJobId || ac.signal.aborted) {
        return;
      }

      setGenProgress(100);
      setResult(res);
      if (res.model) {
        setHealth((prev) => (prev ? { ...prev, geminiModel: res.model! } : prev));
      }
      if (!isAiTabVisibleRef.current) {
        setHasUnreadResult(true);
      }
      pushToast(
        'success',
        '채보 생성 완료',
        `${res.metadata.title} · ${res.notes.length}개 노트 · ${res.metadata.bpm} BPM`
      );
    } catch (err) {
      if (
        jobIdRef.current !== myJobId ||
        ac.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Gemini AI 생성 오류';
      setGenError(msg);
      if (!isAiTabVisibleRef.current) {
        setHasUnreadError(true);
      }
      pushToast('error', 'Gemini AI 호출 실패', msg);
    } finally {
      if (jobIdRef.current === myJobId) {
        stopProgressTimer();
        abortRef.current = null;
        setGenerating(false);
      }
    }
  }, [
    analysis,
    artist,
    audioFile,
    difficulty,
    generating,
    health?.geminiConfigured,
    inputMode,
    keyCount,
    manualBpm,
    pushToast,
    rightsConfirmed,
    stopProgressTimer,
    title,
    youtubeUrl,
    ytDurationDetected,
    ytDurationSec,
  ]);

  const generateLocalDsp = useCallback(() => {
    setGenError(null);
    setHasUnreadResult(false);
    setHasUnreadError(false);
    setSyncOffsetMs(0);
    if (!analysis) {
      setGenError('로컬 DSP 생성은 오디오 파일(MP3/WAV) 업로드 후 이용할 수 있습니다.');
      return;
    }
    const { notes, validation } = generateChartFromAnalysis(analysis, keyCount, difficulty, 7);
    const climax = analysis.sections.find((s) => s.name === 'climax') ?? analysis.sections[0];
    const brk = analysis.sections.find((s) => s.name === 'break') ?? null;

    setJobMeta({
      title: title.trim() || analysis.fileName,
      keyCount,
      difficulty,
      mode: 'audio',
    });
    setResult({
      provider: 'dsp',
      listeningMode: 'inline_audio_dsp',
      energyEnvelope: analysis.energyEnvelope,
      sections: analysis.sections,
      metadata: {
        title: title.trim() || analysis.fileName,
        artist: artist.trim() || 'Unknown Artist',
        bpm: analysis.estimatedBpm,
        durationSec: analysis.durationSec,
        difficulty,
        timeSignature: analysis.timeSignature,
        styleSummary: `Web Audio DSP 온셋/에너지 기반 독립 ${DIFFICULTY_META[difficulty].label} 채보`,
      },
      musicalAnalysis: {
        mood: analysis.averageEnergy > 0.55 ? '에너지 넘침' : '밸런스/감성',
        drumCharacter: `킥/스네어/하이햇 온셋 총 ${analysis.onsets.length}개 감지`,
        melodyShiftSummary: `구간 ${analysis.sections.length}개 에너지 변화 반영`,
        climaxRangeMs: climax
          ? [climax.startMs, climax.endMs]
          : [Math.round(analysis.durationMs * 0.45), Math.round(analysis.durationMs * 0.72)],
        breakRangeMs: brk ? [brk.startMs, brk.endMs] : null,
      },
      notes,
      validation,
      retried: false,
      warnings: [
        '이 결과는 Gemini AI가 아니라 브라우저의 로컬 DSP 신호 분석기(베타)로 생성되었습니다.',
      ],
    });
    pushToast(
      'info',
      '로컬 DSP 자동 채보 완료 (베타)',
      `노트 ${notes.length}개 · 품질 점수 ${validation.score}점`
    );
  }, [analysis, artist, difficulty, keyCount, pushToast, title]);

  return (
    <AiGenerationContext.Provider
      value={{
        inputMode,
        setInputMode,
        health,
        checkingHealth,
        refreshHealth,
        title,
        setTitle,
        artist,
        setArtist,
        youtubeUrl,
        youtubeId,
        ytThumb,
        ytDurationSec,
        ytDurationDetected,
        manualBpm,
        setManualBpm,
        loadingYt,
        handleYoutubeInputChange,
        loadYoutubeInfo,
        setManualYoutubeDuration,
        setDetectedYoutubeDuration,
        keyCount,
        setKeyCount,
        difficulty,
        setDifficulty,
        audioFile,
        audioBuffer,
        rightsConfirmed,
        setRightsConfirmed,
        analyzing,
        analyzeProgress,
        analyzeProgressLabel,
        analysis,
        handleFilePick,
        generating,
        genProgress,
        genStepIdx,
        genError,
        setGenError,
        result,
        syncOffsetMs,
        setSyncOffsetMs,
        jobMeta,
        hasUnreadResult,
        hasUnreadError,
        startGeminiGeneration,
        cancelGeneration,
        generateLocalDsp,
        setAiTabVisible,
        dismissUnreadStatus,
      }}
    >
      {children}
    </AiGenerationContext.Provider>
  );
}

export function useAiGeneration() {
  const ctx = useContext(AiGenerationContext);
  if (!ctx) {
    throw new Error('useAiGeneration must be used within AiGenerationProvider');
  }
  return ctx;
}
