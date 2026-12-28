import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  FileAudio,
  Hand,
  Play,
  RefreshCw,
  Sparkles,
  Wand2,
  Wrench,
  Youtube,
} from 'lucide-react';
import { DIFFICULTY_META, KEY_COUNT_OPTIONS } from '../../data/keyLayouts';
import { analyzeAudioFile } from '../../lib/audioAnalyzer';
import { generateChartFromAnalysis } from '../../lib/chartGenerator';
import {
  extractYouTubeId,
  fetchYouTubeMetadata,
  getYouTubeThumbnailUrl,
  loadYouTubeIframeApi,
} from '../../lib/youtube';
import { fetchBackendHealth, requestGeminiChartGeneration } from '../../services/apiClient';
import { formatTime } from '../../lib/utils';
import type { AiChartGenerationResponse, AudioAnalysisSummary, BackendHealth } from '../../types/ai';
import type { ChartNote, DifficultyKey, KeyCount } from '../../types/game';
import { useToast } from '../../contexts/ToastContext';
import { Button } from '../ui/Button';
import { Badge, DifficultyBadge } from '../ui/Badge';
import { ProgressBar } from '../ui/ProgressBar';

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

/**
 * Compact interactive YouTube preview that also reads the exact official video duration
 * via the YouTube IFrame API so full-length charts match the exact track length.
 */
function YouTubeDurationPreview({
  videoId,
  onDurationDetected,
}: {
  videoId: string;
  onDurationDetected: (sec: number) => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const cbRef = useRef(onDurationDetected);
  cbRef.current = onDurationDetected;

  useEffect(() => {
    let active = true;
    let player: { getDuration?: () => number; destroy?: () => void } | null = null;
    let pollTimer: number | null = null;

    loadYouTubeIframeApi()
      .then(() => {
        if (!active || !hostRef.current) return;
        hostRef.current.innerHTML = '';
        const div = document.createElement('div');
        div.style.width = '100%';
        div.style.height = '100%';
        hostRef.current.appendChild(div);

        const YT = (window as unknown as {
          YT: {
            Player: new (
              el: HTMLElement,
              opts: Record<string, unknown>
            ) => { getDuration?: () => number; destroy?: () => void };
          };
        }).YT;

        const readDur = () => {
          const d = Math.round(Number(player?.getDuration?.()) || 0);
          if (d >= 15 && d <= 600) {
            cbRef.current(d);
            return true;
          }
          return false;
        };

        player = new YT.Player(div, {
          width: '100%',
          height: '100%',
          videoId,
          playerVars: {
            autoplay: 0,
            controls: 1,
            rel: 0,
            playsinline: 1,
            cc_load_policy: 0,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              if (!active) return;
              if (!readDur()) {
                let tries = 0;
                pollTimer = window.setInterval(() => {
                  tries += 1;
                  if (!active || readDur() || tries >= 12) {
                    if (pollTimer !== null) window.clearInterval(pollTimer);
                  }
                }, 400);
              }
            },
            onStateChange: () => {
              if (active) readDur();
            },
          },
        });
      })
      .catch(() => {});

    return () => {
      active = false;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      try {
        player?.destroy?.();
      } catch {
        // ignore
      }
    };
  }, [videoId]);

  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-black/50">
      <div ref={hostRef} className="aspect-video w-full" />
    </div>
  );
}

/**
 * Horizontal mini chart preview canvas showing notes distributed across lanes & energy curve.
 */
function MiniChartPreview({
  notes,
  keyCount,
  durationMs,
  energyEnvelope,
}: {
  notes: ChartNote[];
  keyCount: KeyCount;
  durationMs: number;
  energyEnvelope?: number[];
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = 900;
    const h = 112;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#0D0D16';
    ctx.fillRect(0, 0, w, h);

    if (energyEnvelope && energyEnvelope.length > 0) {
      ctx.fillStyle = 'rgba(155, 108, 255, 0.14)';
      ctx.beginPath();
      ctx.moveTo(0, h);
      energyEnvelope.forEach((v, i) => {
        const x = (i / Math.max(1, energyEnvelope.length - 1)) * w;
        const y = h - v * (h * 0.85);
        ctx.lineTo(x, y);
      });
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
    }

    const rowH = (h - 16) / keyCount;
    for (let l = 1; l < keyCount; l++) {
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(0, 8 + l * rowH, w, 1);
    }

    const safeDur = Math.max(1000, durationMs);
    for (const n of notes) {
      const x = (n.timeMs / safeDur) * w;
      const y = 8 + (keyCount - 1 - n.lane) * rowH + rowH * 0.2;
      const nh = Math.max(3, rowH * 0.6);
      const nw = n.type === 'hold' && n.durationMs > 0 ? Math.max(4, (n.durationMs / safeDur) * w) : 3;
      ctx.fillStyle = n.accent ? '#FF70C5' : n.lane % 2 === 0 ? '#9B6CFF' : '#00D9FF';
      ctx.fillRect(x, y, nw, nh);
    }
  }, [durationMs, energyEnvelope, keyCount, notes]);

  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[10px] text-[var(--bv-text-subtle)]">
        <span>채보 분포 미리보기 (0:00 → {formatTime(durationMs / 1000)})</span>
        <span>
          {keyCount}K · {notes.length} 노트
        </span>
      </div>
      <canvas ref={ref} className="h-28 w-full rounded-xl border border-white/10" />
    </div>
  );
}

const GEN_STEPS = [
  '곡 정보 및 전체 구간 구조 분석 중...',
  'Gemini AI 서버로 안전하게 요청 중...',
  '원곡 인트로부터 엔딩까지 구간별 채보 생성 중...',
  '노트 겹침·BPM 정합성·전체 커버리지 검증 및 자동 보정 중...',
];

export function AiGeneratorPanel({
  onApplyToEditor,
  onTestPlay,
}: {
  onApplyToEditor: (payload: {
    title: string;
    artist: string;
    bpm: number;
    durationSec: number;
    keyCount: KeyCount;
    difficulty: DifficultyKey;
    youtubeUrl?: string;
    youtubeId?: string;
    thumbnailUrl?: string;
    notes: ChartNote[];
    source: 'ai' | 'dsp';
    audioBuffer?: AudioBuffer | null;
  }) => void;
  onTestPlay: (payload: {
    title: string;
    artist: string;
    bpm: number;
    durationSec: number;
    keyCount: KeyCount;
    difficulty: DifficultyKey;
    youtubeUrl?: string;
    youtubeId?: string;
    thumbnailUrl?: string;
    notes: ChartNote[];
    source: 'ai' | 'dsp';
    audioBuffer?: AudioBuffer | null;
  }) => void;
}) {
  const { pushToast } = useToast();

  // Default to fast YouTube-link-only mode (no MP3 needed!), with optional Audio Precision mode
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
  const tapTimesRef = useRef<number[]>([]);

  const [keyCount, setKeyCount] = useState<KeyCount>(4);
  const [difficulty, setDifficulty] = useState<DifficultyKey>('normal');

  // Optional Audio File Precision mode state
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [analysis, setAnalysis] = useState<AudioAnalysisSummary | null>(null);

  const [generating, setGenerating] = useState(false);
  const [genProgress, setGenProgress] = useState(0);
  const [genStepIdx, setGenStepIdx] = useState(0);
  const [genError, setGenError] = useState<string | null>(null);
  const [result, setResult] = useState<AiChartGenerationResponse | null>(null);

  const refreshHealth = async () => {
    setCheckingHealth(true);
    const h = await fetchBackendHealth();
    setHealth(h);
    setCheckingHealth(false);
  };

  useEffect(() => {
    refreshHealth();
  }, []);

  const loadYoutubeInfo = async (rawUrl: string) => {
    const id = extractYouTubeId(rawUrl);
    setYoutubeId(id);
    if (!id) {
      setYtDurationDetected(false);
      return;
    }
    setYtThumb(getYouTubeThumbnailUrl(id, 'hq'));
    setLoadingYt(true);
    setGenError(null);
    try {
      const meta = await fetchYouTubeMetadata(rawUrl);
      setTitle(meta.title);
      setArtist(meta.authorName);
      setYtThumb(meta.thumbnailUrl);
      setYoutubeId(meta.videoId);
      pushToast('success', 'YouTube 영상 연결 완료', meta.title);
    } catch {
      // Even if oEmbed fails, iframe preview & videoId still work
      setTitle((prev) => prev || `YouTube Track (${id})`);
    } finally {
      setLoadingYt(false);
    }
  };

  const handleYoutubeInputChange = (val: string) => {
    setYoutubeUrl(val);
    const id = extractYouTubeId(val);
    if (id && id !== youtubeId) {
      setYtDurationDetected(false);
      loadYoutubeInfo(val);
    } else if (!id) {
      setYoutubeId(null);
      setYtDurationDetected(false);
    }
  };

  const handleTapBpm = () => {
    const now = performance.now();
    const recent = tapTimesRef.current.filter((t) => now - t < 4000);
    recent.push(now);
    tapTimesRef.current = recent.slice(-8);
    if (recent.length >= 2) {
      const diffs = [];
      for (let i = 1; i < recent.length; i++) diffs.push(recent[i] - recent[i - 1]);
      const avgMs = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      const bpm = Math.round(60000 / avgMs);
      if (bpm >= 55 && bpm <= 240) {
        setManualBpm(String(bpm));
      }
    }
  };

  const handleFilePick = async (file: File | null) => {
    setGenError(null);
    setResult(null);
    setAnalysis(null);
    setAudioBuffer(null);
    setAudioFile(file);
    if (!file) return;

    if (!title) {
      setTitle(file.name.replace(/\.[^.]+$/, ''));
    }

    setAnalyzing(true);
    setProgress(5);
    setProgressLabel('분석 준비 중...');
    try {
      const { buffer, summary } = await analyzeAudioFile(file, (p, lbl) => {
        setProgress(p);
        setProgressLabel(lbl);
      });
      setAudioBuffer(buffer);
      setAnalysis(summary);
      pushToast(
        'success',
        '오디오 신호 분석 완료',
        `추정 BPM ${summary.estimatedBpm} · 비트 ${summary.beatTimesMs.length}개 · 온셋 ${summary.onsets.length}개`
      );
    } catch (err) {
      setGenError(
        err instanceof Error
          ? `오디오 디코딩 실패: ${err.message}`
          : '지원되는 오디오 형식(MP3, WAV, OGG, M4A, FLAC)인지 확인해 주세요.'
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleGenerateGemini = async () => {
    setGenError(null);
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

    setGenerating(true);
    setGenProgress(12);
    setGenStepIdx(0);

    const progTimer = window.setInterval(() => {
      setGenProgress((p) => {
        const next = Math.min(93, p + 6);
        setGenStepIdx(next < 30 ? 1 : next < 72 ? 2 : 3);
        return next;
      });
    }, 950);

    try {
      let res: AiChartGenerationResponse;

      if (inputMode === 'youtube') {
        const id = extractYouTubeId(youtubeUrl)!;
        const parsedBpm = Number(manualBpm);
        res = await requestGeminiChartGeneration({
          mode: 'youtube_url',
          title: title.trim() || `YouTube Track (${id})`,
          artist: artist.trim() || 'Unknown Artist',
          youtubeUrl: youtubeUrl.trim(),
          youtubeId: id,
          durationSec: Math.max(15, Math.min(600, Math.round(ytDurationSec || 180))),
          bpm: Number.isFinite(parsedBpm) && parsedBpm >= 55 && parsedBpm <= 240 ? parsedBpm : undefined,
          keyCount,
          difficulty,
        });
      } else {
        let audioBase64: string | undefined;
        let audioMimeType: string | undefined;
        if (audioFile && audioFile.size <= 6 * 1024 * 1024) {
          audioBase64 = await fileToBase64(audioFile);
          audioMimeType = audioFile.type || 'audio/mpeg';
        }
        res = await requestGeminiChartGeneration({
          mode: 'audio_analysis',
          title: title.trim() || analysis!.fileName,
          artist: artist.trim() || 'Unknown Artist',
          youtubeUrl: youtubeUrl.trim() || undefined,
          keyCount,
          difficulty,
          analysis: analysis!,
          audioBase64,
          audioMimeType,
          rightsConfirmed: true,
        });
      }

      setGenProgress(100);
      setResult(res);
      if (res.model) {
        setHealth((prev) => (prev ? { ...prev, geminiModel: res.model! } : prev));
      }
      pushToast(
        'success',
        'Gemini AI 채보 생성 완료!',
        `${res.notes.length}개 노트 (${formatTime(res.metadata.durationSec)}) · 검증 ${res.validation.score}점`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini AI 생성 오류';
      setGenError(msg);
      pushToast('error', 'Gemini AI 호출 실패', msg);
    } finally {
      window.clearInterval(progTimer);
      setGenerating(false);
    }
  };

  const handleGenerateLocalDsp = () => {
    setGenError(null);
    if (!analysis) {
      setGenError('로컬 DSP 생성은 오디오 파일(MP3/WAV) 업로드 후 이용할 수 있습니다.');
      return;
    }
    const { notes, validation } = generateChartFromAnalysis(analysis, keyCount, difficulty, 7);
    const climax = analysis.sections.find((s) => s.name === 'climax') ?? analysis.sections[0];
    const brk = analysis.sections.find((s) => s.name === 'break') ?? null;

    setResult({
      provider: 'dsp',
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
  };

  const buildPayload = () => {
    if (!result) return null;
    const ytId = youtubeId || (youtubeUrl ? extractYouTubeId(youtubeUrl) ?? undefined : undefined);
    return {
      title: result.metadata.title,
      artist: result.metadata.artist,
      bpm: result.metadata.bpm,
      durationSec: result.metadata.durationSec,
      keyCount,
      difficulty,
      youtubeUrl: youtubeUrl.trim() || undefined,
      youtubeId: ytId,
      thumbnailUrl: ytThumb || (ytId ? getYouTubeThumbnailUrl(ytId, 'hq') : undefined),
      notes: result.notes,
      source: (result.provider === 'gemini' ? 'ai' : 'dsp') as 'ai' | 'dsp',
      // Only pass audioBuffer in audio mode (in YouTube mode, YouTube player provides audio!)
      audioBuffer: inputMode === 'audio' ? audioBuffer : null,
    };
  };

  const geminiReady = Boolean(health?.geminiConfigured);
  const canGenerateYoutube = geminiReady && Boolean(youtubeId);
  const canGenerateAudio = geminiReady && Boolean(analysis) && rightsConfirmed;

  return (
    <div className="space-y-5">
      {/* Mode Switcher + Gemini Server Status */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="inline-flex rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-panel)] p-1">
          <button
            type="button"
            onClick={() => {
              setInputMode('youtube');
              setGenError(null);
            }}
            className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
              inputMode === 'youtube'
                ? 'bv-gradient-bg text-white shadow-md'
                : 'text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
            }`}
          >
            <Youtube className="h-4 w-4" />
            YouTube 링크로 바로 생성 (간편 · MP3 불필요)
          </button>
          <button
            type="button"
            onClick={() => {
              setInputMode('audio');
              setGenError(null);
            }}
            className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
              inputMode === 'audio'
                ? 'bg-[var(--bv-primary)] text-white shadow-md'
                : 'text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
            }`}
          >
            <FileAudio className="h-4 w-4" />
            오디오 파일 정밀 분석 (MP3/WAV)
          </button>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3.5 py-2 text-xs">
          <Cpu
            className={`h-4 w-4 shrink-0 ${geminiReady ? 'text-[#2DE0A0]' : 'text-[#FFBE3B]'}`}
          />
          <span className="font-semibold text-[var(--bv-text)]">Gemini AI</span>
          {geminiReady ? (
            <Badge className="bg-[#2DE0A0]/15 text-[#2DE0A0]">연결됨 ({health?.geminiModel})</Badge>
          ) : health?.apiReachable ? (
            <Badge className="bg-[#FFBE3B]/15 text-[#FFBE3B]">API 키 미설정</Badge>
          ) : (
            <Badge className="bg-[#FF4F7D]/15 text-[#FF7A9C]">서버 오프라인</Badge>
          )}
          <button
            type="button"
            onClick={refreshHealth}
            disabled={checkingHealth}
            className="ml-1 rounded-lg bg-white/6 p-1 text-[var(--bv-text-muted)] hover:bg-white/12"
            title="서버 상태 재확인"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Main Generator Card */}
      <div className="bv-panel grid gap-6 p-6 lg:grid-cols-12">
        {/* Left: Song Input & Options (7 cols) */}
        <div className="space-y-5 lg:col-span-7">
          {inputMode === 'youtube' ? (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--bv-text)]">
                    <Youtube className="h-4 w-4 text-[#FF4F7D]" />
                    1. YouTube 영상 링크만 붙여넣으세요
                  </h3>
                  {youtubeId && (
                    <span className="text-[11px] font-semibold text-[#2DE0A0]">
                      ✓ 영상 연결됨 {ytDurationDetected ? `(${formatTime(ytDurationSec)})` : ''}
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={youtubeUrl}
                    onChange={(e) => handleYoutubeInputChange(e.target.value)}
                    placeholder="https://youtu.be/... 또는 https://www.youtube.com/watch?v=..."
                    className="flex-1 rounded-xl border border-[var(--bv-border-strong)] bg-[var(--bv-bg-elevated)] px-4 py-3 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-secondary)]"
                  />
                  <Button
                    variant="secondary"
                    loading={loadingYt}
                    onClick={() => loadYoutubeInfo(youtubeUrl)}
                  >
                    불러오기
                  </Button>
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--bv-text-muted)]">
                  MP3 파일 없이 링크만으로 제목·아티스트·영상 길이를 불러와 원곡 길이 끝까지 채보를 생성합니다.
                  <span className="mt-1 block text-[10px] text-[var(--bv-warning)]">
                    ※ 안내: YouTube URL 간편 모드는 YouTube 영상·음원을 다운로드하거나 실제 오디오를 직접 디코딩하지 않으며, 공식 메타데이터와 BPM·곡 구조 추정 기반으로 채보를 설계합니다. 실제 파형·온셋 직접 분석은 [오디오 파일 정밀 분석] 모드를 이용해 주세요.
                  </span>
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="text-[var(--bv-text-muted)]">곡 제목</span>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="링크를 붙여넣으면 자동 입력"
                    className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-[var(--bv-text-muted)]">아티스트 / 채널</span>
                  <input
                    value={artist}
                    onChange={(e) => setArtist(e.target.value)}
                    placeholder="링크를 붙여넣으면 자동 입력"
                    className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[var(--bv-text-muted)]">곡 길이 (초)</span>
                    <span className="font-display text-[var(--bv-secondary)]">
                      {formatTime(ytDurationSec)}
                    </span>
                  </div>
                  <input
                    type="number"
                    min={15}
                    max={600}
                    value={ytDurationSec}
                    onChange={(e) => {
                      setYtDurationSec(Math.max(15, Math.min(600, Number(e.target.value) || 180)));
                      setYtDurationDetected(false);
                    }}
                    className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 font-display text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                  />
                </label>

                <div className="space-y-1 text-xs">
                  <span className="text-[var(--bv-text-muted)]">BPM (비워두면 AI 자동 추정)</span>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={55}
                      max={240}
                      value={manualBpm}
                      onChange={(e) => setManualBpm(e.target.value)}
                      placeholder="자동 (예: 136)"
                      className="min-w-0 flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 font-display text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<Hand className="h-3.5 w-3.5" />}
                      onClick={handleTapBpm}
                      title="오른쪽 미리보기 영상을 들으며 박자에 맞춰 클릭해 BPM을 측정하세요"
                    >
                      박자 탭
                    </Button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-[var(--bv-text)]">
                  1. 오디오 파일 업로드 (실제 파형 · 정밀 비트 분석)
                </h3>
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--bv-border-strong)] bg-[var(--bv-primary-soft)]/30 px-4 py-6 text-center transition hover:bg-[var(--bv-primary-soft)]/50">
                  <FileAudio className="mb-2 h-7 w-7 text-[var(--bv-primary)]" />
                  <span className="text-sm font-semibold text-[var(--bv-text)]">
                    {audioFile ? audioFile.name : 'MP3, WAV, OGG, M4A, FLAC 파일 선택'}
                  </span>
                  <span className="mt-1 text-xs text-[var(--bv-text-muted)]">
                    {audioFile
                      ? `${(audioFile.size / 1024 / 1024).toFixed(2)} MB`
                      : '브라우저에서 실제 파형·BPM·드럼 온셋을 정밀 추출합니다.'}
                  </span>
                  <input
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
                  />
                </label>

                {analyzing && (
                  <div className="space-y-1.5 rounded-xl bg-black/30 p-3">
                    <div className="flex justify-between text-xs">
                      <span className="text-[var(--bv-text-muted)]">{progressLabel}</span>
                      <span className="font-display text-[var(--bv-secondary)]">{progress}%</span>
                    </div>
                    <ProgressBar value={progress} max={100} heightClass="h-1.5" />
                  </div>
                )}

                <div className="flex gap-2">
                  <input
                    type="url"
                    value={youtubeUrl}
                    onChange={(e) => handleYoutubeInputChange(e.target.value)}
                    placeholder="(선택) 플레이 배경용 YouTube 영상 URL"
                    className="flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3.5 py-2 text-xs text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="곡 제목"
                    className="rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)]"
                  />
                  <input
                    value={artist}
                    onChange={(e) => setArtist(e.target.value)}
                    placeholder="아티스트"
                    className="rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)]"
                  />
                </div>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-3 text-xs text-[var(--bv-text-muted)]">
                  <input
                    type="checkbox"
                    checked={rightsConfirmed}
                    onChange={(e) => setRightsConfirmed(e.target.checked)}
                    className="mt-0.5 accent-[#9B6CFF]"
                  />
                  <span>
                    업로드한 오디오를 리듬게임 분석 및 개인 채보 제작 용도로 사용할 권한이 있음을 확인합니다.
                  </span>
                </label>
              </div>
            </>
          )}

          {/* Shared Difficulty & Key Count Selection */}
          <div className="grid gap-4 border-t border-[var(--bv-border)] pt-4 sm:grid-cols-2">
            <div className="space-y-2">
              <span className="text-xs font-semibold text-[var(--bv-text-muted)]">2. 키 개수</span>
              <div className="flex gap-1.5">
                {KEY_COUNT_OPTIONS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKeyCount(k)}
                    className={`flex-1 rounded-xl border py-2 font-display text-xs font-bold transition ${
                      keyCount === k
                        ? 'border-[var(--bv-secondary)] bg-[var(--bv-secondary-soft)] text-[var(--bv-secondary)]'
                        : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)] hover:border-white/20'
                    }`}
                  >
                    {k}K
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-semibold text-[var(--bv-text-muted)]">3. 난이도</span>
              <div className="grid grid-cols-4 gap-1.5">
                {(['easy', 'normal', 'hard', 'expert'] as DifficultyKey[]).map((d) => {
                  const meta = DIFFICULTY_META[d];
                  const active = difficulty === d;
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDifficulty(d)}
                      style={{
                        borderColor: active ? meta.color : undefined,
                        backgroundColor: active ? meta.bg : undefined,
                        color: active ? meta.color : undefined,
                      }}
                      className={`rounded-xl border py-2 text-xs font-bold transition ${
                        active
                          ? ''
                          : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)]'
                      }`}
                    >
                      {meta.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {generating && (
            <div className="space-y-2 rounded-xl border border-[#9B6CFF]/40 bg-[#9B6CFF]/10 p-3.5 text-xs">
              <div className="flex justify-between">
                <span className="font-semibold text-[var(--bv-text)]">
                  {GEN_STEPS[genStepIdx] ?? GEN_STEPS[0]}
                </span>
                <span className="font-display text-[#00D9FF]">{genProgress}%</span>
              </div>
              <ProgressBar value={genProgress} max={100} heightClass="h-1.5" />
            </div>
          )}

          {genError && (
            <div className="flex items-start gap-2 rounded-xl border border-[#FF4F7D]/40 bg-[#FF4F7D]/10 p-3 text-xs text-[#FF88A8]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{genError}</span>
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              size="lg"
              className="flex-1"
              loading={generating}
              disabled={inputMode === 'youtube' ? !canGenerateYoutube : !canGenerateAudio}
              icon={<Sparkles className="h-4 w-4" />}
              onClick={handleGenerateGemini}
            >
              {geminiReady ? 'Gemini AI 채보 생성' : 'Gemini AI (키 미설정)'}
            </Button>
            {inputMode === 'audio' && (
              <Button
                size="lg"
                variant="secondary"
                disabled={!analysis}
                icon={<Wand2 className="h-4 w-4" />}
                onClick={handleGenerateLocalDsp}
              >
                로컬 DSP (베타)
              </Button>
            )}
          </div>
        </div>

        {/* Right: Live YouTube Preview OR Audio Waveform Analysis (5 cols) */}
        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-4 lg:col-span-5">
          {inputMode === 'youtube' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-[var(--bv-text)]">영상 미리보기</span>
                <span className="text-[11px] text-[var(--bv-text-subtle)]">
                  {youtubeId ? '영상 재생하며 박자 탭 가능' : '링크를 넣으면 여기에 표시됩니다'}
                </span>
              </div>
              {youtubeId ? (
                <YouTubeDurationPreview
                  videoId={youtubeId}
                  onDurationDetected={(sec) => {
                    setYtDurationSec(sec);
                    setYtDurationDetected(true);
                  }}
                />
              ) : (
                <div className="flex aspect-video flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-black/30 p-6 text-center text-xs text-[var(--bv-text-muted)]">
                  <Youtube className="mb-2 h-10 w-10 text-[#FF4F7D]/60" />
                  <p className="font-semibold text-[var(--bv-text)]">YouTube 링크를 붙여넣어 주세요</p>
                  <p className="mt-1 text-[11px] text-[var(--bv-text-subtle)]">
                    영상 제목, 썸네일, 전체 길이가 자동으로 불러와집니다.
                  </p>
                </div>
              )}
              <div className="rounded-xl bg-black/25 p-3 text-[11px] leading-relaxed text-[var(--bv-text-muted)]">
                <strong className="text-[var(--bv-secondary)]">간편 모드 안내:</strong> MP3 파일 없이도
                YouTube 영상 길이와 곡 정보를 바탕으로 Gemini AI가 원곡 전체 구간 채보를 생성합니다.
                더 정밀한 파형 싱크가 필요할 때만 상단의 <strong>오디오 파일 정밀 분석</strong> 탭을 이용하세요.
              </div>
            </div>
          ) : analysis ? (
            <div className="space-y-3">
              <div className="text-xs font-bold text-[var(--bv-text)]">오디오 정밀 분석 결과</div>
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-xl bg-black/25 p-2.5">
                  <div className="text-[var(--bv-text-subtle)]">추정 BPM</div>
                  <div className="font-display text-base font-bold text-[#00D9FF]">
                    {analysis.estimatedBpm}
                  </div>
                </div>
                <div className="rounded-xl bg-black/25 p-2.5">
                  <div className="text-[var(--bv-text-subtle)]">곡 길이</div>
                  <div className="font-display text-base font-bold text-[var(--bv-text)]">
                    {formatTime(analysis.durationSec)}
                  </div>
                </div>
                <div className="rounded-xl bg-black/25 p-2.5">
                  <div className="text-[var(--bv-text-subtle)]">신뢰도</div>
                  <div className="font-display text-base font-bold text-[#2DE0A0]">
                    {Math.round(analysis.bpmConfidence * 100)}%
                  </div>
                </div>
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[10px] text-[var(--bv-text-subtle)]">
                  <span>에너지 파형 ({analysis.sections.length}개 구간)</span>
                  <span>온셋 {analysis.onsets.length}개</span>
                </div>
                <div className="flex h-20 items-end gap-[2px] rounded-xl bg-black/30 p-2">
                  {analysis.energyEnvelope.map((val, idx) => (
                    <div
                      key={idx}
                      className="flex-1 rounded-t-sm"
                      style={{
                        height: `${Math.max(10, Math.round(val * 100))}%`,
                        background:
                          val > 0.78 ? '#FF4F7D' : val > 0.55 ? '#9B6CFF' : '#00D9FF',
                        opacity: 0.75 + val * 0.25,
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-full min-h-[200px] flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-black/25 p-6 text-center text-xs text-[var(--bv-text-muted)]">
              <FileAudio className="mb-2 h-9 w-9 text-[var(--bv-primary)]/60" />
              <p className="font-semibold text-[var(--bv-text)]">오디오 파일을 올리면 파형이 표시됩니다</p>
              <p className="mt-1 text-[11px] text-[var(--bv-text-subtle)]">
                실제 킥·스네어·하이햇 타이밍을 분석해 채보에 반영합니다.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Result Preview & Actions */}
      {result && (
        <div className="bv-panel space-y-5 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--bv-border)] pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {result.provider === 'gemini' ? (
                  <Badge className="bg-[#00D9FF]/15 text-[#00D9FF]">
                    Gemini AI ({result.model})
                  </Badge>
                ) : (
                  <Badge className="bg-[#FFBE3B]/15 text-[#FFBE3B]">
                    로컬 DSP 베타 (Gemini 미사용)
                  </Badge>
                )}
                <DifficultyBadge difficulty={result.metadata.difficulty} />
                <span className="font-display text-xs text-[var(--bv-text-muted)]">
                  {keyCount}K · {result.metadata.bpm} BPM
                </span>
              </div>
              <h3 className="text-lg font-extrabold text-[var(--bv-text)]">
                {result.metadata.title} — {result.metadata.artist}
              </h3>
              <p className="text-xs text-[var(--bv-text-muted)]">{result.metadata.styleSummary}</p>
            </div>

            <div className="text-right">
              <div className="text-[11px] text-[var(--bv-text-subtle)]">채보 품질 검증 점수</div>
              <div className="font-display text-3xl font-black text-[#2DE0A0]">
                {result.validation.score}
                <span className="text-sm text-[var(--bv-text-muted)]">/100</span>
              </div>
            </div>
          </div>

          <MiniChartPreview
            notes={result.notes}
            keyCount={keyCount}
            durationMs={result.metadata.durationSec * 1000}
            energyEnvelope={analysis?.energyEnvelope}
          />

          <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
            <div className="rounded-xl bg-black/25 p-3">
              <div className="text-[var(--bv-text-subtle)]">총 노트</div>
              <div className="mt-1 font-display text-lg font-bold text-[var(--bv-text)]">
                {result.validation.noteCount}
              </div>
            </div>
            <div className="rounded-xl bg-black/25 p-3">
              <div className="text-[var(--bv-text-subtle)]">롱 / 동시</div>
              <div className="mt-1 font-display text-lg font-bold text-[var(--bv-text)]">
                {result.validation.holdCount} / {result.validation.chordCount}
              </div>
            </div>
            <div className="rounded-xl bg-black/25 p-3">
              <div className="text-[var(--bv-text-subtle)]">평균 밀도</div>
              <div className="mt-1 font-display text-lg font-bold text-[#00D9FF]">
                {result.validation.densityPerSec}/s
              </div>
            </div>
            <div className="rounded-xl bg-black/25 p-3">
              <div className="text-[var(--bv-text-subtle)]">BPM 정합성</div>
              <div className="mt-1 font-display text-lg font-bold text-[#2DE0A0]">
                {Math.round(result.validation.bpmAlignmentRatio * 100)}%
              </div>
            </div>
            <div className="rounded-xl bg-black/25 p-3">
              <div className="text-[var(--bv-text-subtle)]">자동 보정</div>
              <div className="mt-1 font-display text-lg font-bold text-[#C1A3FF]">
                {result.validation.repairedCount}건
              </div>
            </div>
          </div>

          {result.warnings.length > 0 && (
            <div className="space-y-1 rounded-xl border border-[#FFBE3B]/35 bg-[#FFBE3B]/8 p-3 text-xs text-[#FFD166]">
              {result.warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2 text-xs text-[#2DE0A0]">
            <CheckCircle2 className="h-4 w-4" />
            <span>
              자동 생성된 채보는 바로 공개되지 않습니다. 먼저 테스트 플레이와 편집을 거쳐 게시해 주세요.
            </span>
          </div>

          <div className="flex flex-col gap-2.5 sm:flex-row">
            <Button
              size="lg"
              className="flex-1"
              icon={<Play className="h-4 w-4" />}
              onClick={() => {
                const payload = buildPayload();
                if (payload) onTestPlay(payload);
              }}
            >
              바로 테스트 플레이
            </Button>
            <Button
              size="lg"
              variant="secondary"
              className="flex-1"
              onClick={() => {
                const payload = buildPayload();
                if (payload) onApplyToEditor(payload);
              }}
            >
              스튜디오 편집기로 보내기
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
