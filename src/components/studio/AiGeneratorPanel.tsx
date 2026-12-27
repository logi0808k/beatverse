import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  FileAudio,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Wand2,
  Wrench,
} from 'lucide-react';
import { DIFFICULTY_META, KEY_COUNT_OPTIONS } from '../../data/keyLayouts';
import { analyzeAudioFile } from '../../lib/audioAnalyzer';
import { generateChartFromAnalysis } from '../../lib/chartGenerator';
import { extractYouTubeId, fetchYouTubeMetadata } from '../../lib/youtube';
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

    // Subtle energy backdrop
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
        <span>{keyCount}K · {notes.length} 노트</span>
      </div>
      <canvas
        ref={ref}
        className="h-28 w-full rounded-xl border border-white/10"
      />
    </div>
  );
}

const GEN_STEPS = [
  '오디오 분석 데이터 검증 중...',
  '백엔드 서버 프록시로 안전하게 전송 중...',
  'Gemini AI가 난이도별 독립 채보를 생성 중...',
  '노트 겹침·BPM 정합성·밀도 검증 및 자동 보정 중...',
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

  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [ytThumb, setYtThumb] = useState<string | undefined>(undefined);
  const [keyCount, setKeyCount] = useState<KeyCount>(4);
  const [difficulty, setDifficulty] = useState<DifficultyKey>('normal');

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

  const handleLoadYoutube = async () => {
    try {
      const meta = await fetchYouTubeMetadata(youtubeUrl);
      setTitle((prev) => prev || meta.title);
      setArtist((prev) => prev || meta.authorName);
      setYtThumb(meta.thumbnailUrl);
      pushToast('success', 'YouTube 영상 정보를 불러왔습니다', meta.title);
    } catch (err) {
      pushToast('error', 'YouTube URL 오류', err instanceof Error ? err.message : '확인 실패');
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
        '현재 서버에 GEMINI_API_KEY가 설정되지 않아 Gemini AI 기능을 사용할 수 없습니다. 프로젝트 루트의 .env에 GEMINI_API_KEY를 설정하고 서버를 재시작한 뒤 다시 확인해 주세요.'
      );
      return;
    }
    if (!analysis || !audioFile) {
      setGenError('먼저 합법적으로 사용 가능한 오디오 파일을 업로드해 분석해 주세요.');
      return;
    }
    if (!rightsConfirmed) {
      setGenError('오디오 분석 권한 확인 체크박스에 동의해 주세요.');
      return;
    }

    setGenerating(true);
    setGenProgress(15);
    setGenStepIdx(0);

    const progTimer = window.setInterval(() => {
      setGenProgress((p) => {
        const next = Math.min(92, p + 8);
        setGenStepIdx(next < 35 ? 1 : next < 72 ? 2 : 3);
        return next;
      });
    }, 900);

    try {
      let audioBase64: string | undefined;
      let audioMimeType: string | undefined;
      if (audioFile.size <= 6 * 1024 * 1024) {
        audioBase64 = await fileToBase64(audioFile);
        audioMimeType = audioFile.type || 'audio/mpeg';
      }

      const res = await requestGeminiChartGeneration({
        title: title.trim() || analysis.fileName,
        artist: artist.trim() || 'Unknown Artist',
        youtubeUrl: youtubeUrl.trim() || undefined,
        keyCount,
        difficulty,
        analysis,
        audioBase64,
        audioMimeType,
        rightsConfirmed: true,
      });
      setGenProgress(100);
      setResult(res);
      if (res.model) {
        setHealth((prev) => (prev ? { ...prev, geminiModel: res.model! } : prev));
      }
      pushToast(
        'success',
        'Gemini AI 채보 생성 완료',
        `${res.notes.length}개 노트 · 검증 점수 ${res.validation.score}점`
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
      setGenError('먼저 오디오 파일을 업로드해 분석해 주세요.');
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
    const ytId = youtubeUrl ? extractYouTubeId(youtubeUrl) ?? undefined : undefined;
    return {
      title: result.metadata.title,
      artist: result.metadata.artist,
      bpm: result.metadata.bpm,
      durationSec: result.metadata.durationSec,
      keyCount,
      difficulty,
      youtubeUrl: youtubeUrl.trim() || undefined,
      youtubeId: ytId,
      thumbnailUrl: ytThumb,
      notes: result.notes,
      source: (result.provider === 'gemini' ? 'ai' : 'dsp') as 'ai' | 'dsp',
      audioBuffer,
    };
  };

  const geminiReady = Boolean(health?.geminiConfigured);

  return (
    <div className="space-y-6">
      {/* Honest Legal & Server Status Banner */}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="flex items-start gap-3 rounded-2xl border border-[#00D9FF]/30 bg-[#00D9FF]/8 p-4 text-xs leading-relaxed text-[var(--bv-text-muted)]">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#00D9FF]" />
          <div>
            <p className="font-semibold text-[var(--bv-text)]">오디오 입력 분리 정책 (중요)</p>
            <p className="mt-1">
              YouTube URL만으로 AI가 오디오를 직접 분석하지 않습니다. YouTube 링크는 영상 정보와
              실제 플레이 배경에만 사용하며, 음악 분석은 직접 소유하거나 분석 권한이 있는 오디오
              파일(MP3/WAV/OGG/M4A)을 업로드해 수행합니다.
            </p>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-2 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-4 text-xs leading-relaxed">
          <div className="flex items-start gap-3">
            <Cpu
              className={`mt-0.5 h-5 w-5 shrink-0 ${
                geminiReady ? 'text-[#2DE0A0]' : 'text-[#FFBE3B]'
              }`}
            />
            <div className="flex-1 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[var(--bv-text)]">Gemini API 서버 상태</span>
                  {geminiReady ? (
                    <Badge className="bg-[#2DE0A0]/15 text-[#2DE0A0]">연결됨 ({health?.geminiModel})</Badge>
                  ) : health?.apiReachable ? (
                    <Badge className="bg-[#FFBE3B]/15 text-[#FFBE3B]">GEMINI_API_KEY 미설정</Badge>
                  ) : (
                    <Badge className="bg-[#FF4F7D]/15 text-[#FF7A9C]">API 서버 오프라인</Badge>
                  )}
                </div>
                <button
                  type="button"
                  onClick={refreshHealth}
                  disabled={checkingHealth}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/6 px-2 py-1 text-[10px] font-semibold text-[var(--bv-text-muted)] transition hover:bg-white/12"
                >
                  <RefreshCw className={`h-3 w-3 ${checkingHealth ? 'animate-spin' : ''}`} />
                  재확인
                </button>
              </div>
              <p className="text-[var(--bv-text-muted)]">
                {geminiReady
                  ? '서버 환경변수가 정상 연결되어 실제 Gemini AI 오디오 채보 생성을 사용할 수 있습니다.'
                  : '현재 Gemini AI 기능은 비활성화되어 있습니다. 프로젝트 루트 .env 파일에 GEMINI_API_KEY=... 를 추가한 뒤 서버를 재시작하세요. (VITE_ 접두사 금지)'}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Step 1: Metadata + YouTube + Authorized Audio */}
      <div className="bv-panel grid gap-6 p-6 lg:grid-cols-2">
        <div className="space-y-4">
          <h3 className="text-sm font-bold text-[var(--bv-text)]">1. 곡 정보 및 YouTube 배경 (선택)</h3>
          <div className="flex gap-2">
            <input
              type="url"
              value={youtubeUrl}
              onChange={(e) => setYoutubeUrl(e.target.value)}
              placeholder="YouTube 영상 URL 붙여넣기 (플레이 배경용)"
              className="flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3.5 py-2.5 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
            />
            <Button variant="secondary" onClick={handleLoadYoutube}>
              불러오기
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="text-[var(--bv-text-muted)]">곡 제목</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="예: Midnight Pulse"
                className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-[var(--bv-text-muted)]">아티스트</span>
              <input
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="예: Studio Synth"
                className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
              />
            </label>
          </div>

          {/* Difficulty & Key count */}
          <div className="space-y-2 pt-2">
            <span className="text-xs font-semibold text-[var(--bv-text-muted)]">키 개수</span>
            <div className="flex gap-2">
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
            <span className="text-xs font-semibold text-[var(--bv-text-muted)]">
              난이도 선택 (난이도별 독립 채보 생성)
            </span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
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
                    className={`rounded-xl border py-2.5 text-xs font-bold transition ${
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

        {/* Step 2: Audio File Upload & Signal Analysis */}
        <div className="space-y-4">
          <h3 className="text-sm font-bold text-[var(--bv-text)]">
            2. 분석용 오디오 파일 업로드 (필수)
          </h3>

          <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--bv-border-strong)] bg-[var(--bv-primary-soft)]/35 px-4 py-7 text-center transition hover:bg-[var(--bv-primary-soft)]/55">
            <FileAudio className="mb-2 h-8 w-8 text-[var(--bv-primary)]" />
            <span className="text-sm font-semibold text-[var(--bv-text)]">
              {audioFile ? audioFile.name : '오디오 파일 선택 (MP3, WAV, OGG, M4A, FLAC)'}
            </span>
            <span className="mt-1 text-xs text-[var(--bv-text-muted)]">
              {audioFile
                ? `${(audioFile.size / 1024 / 1024).toFixed(2)} MB`
                : '브라우저에서 직접 BPM · 비트 · 구간 에너지를 추출합니다.'}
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

          {analysis && (
            <div className="space-y-3 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-4">
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-xl bg-black/25 p-2">
                  <div className="text-[var(--bv-text-subtle)]">추정 BPM</div>
                  <div className="font-display text-base font-bold text-[#00D9FF]">
                    {analysis.estimatedBpm}
                  </div>
                </div>
                <div className="rounded-xl bg-black/25 p-2">
                  <div className="text-[var(--bv-text-subtle)]">곡 길이</div>
                  <div className="font-display text-base font-bold text-[var(--bv-text)]">
                    {formatTime(analysis.durationSec)}
                  </div>
                </div>
                <div className="rounded-xl bg-black/25 p-2">
                  <div className="text-[var(--bv-text-subtle)]">신뢰도</div>
                  <div className="font-display text-base font-bold text-[#2DE0A0]">
                    {Math.round(analysis.bpmConfidence * 100)}%
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-1 flex justify-between text-[10px] text-[var(--bv-text-subtle)]">
                  <span>음악 에너지 파형 ({analysis.sections.length}개 구간 감지)</span>
                  <span>온셋 {analysis.onsets.length}개</span>
                </div>
                <div className="flex h-12 items-end gap-[2px] rounded-xl bg-black/30 p-2">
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
          )}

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
              className="flex-1"
              loading={generating}
              disabled={!geminiReady || !analysis || !rightsConfirmed}
              title={
                !geminiReady
                  ? '서버에 GEMINI_API_KEY가 설정되지 않았습니다'
                  : undefined
              }
              icon={<Sparkles className="h-4 w-4" />}
              onClick={handleGenerateGemini}
            >
              {geminiReady ? 'Gemini AI 채보 생성' : 'Gemini AI (키 미설정)'}
            </Button>
            <Button
              variant="secondary"
              disabled={!analysis}
              icon={<Wand2 className="h-4 w-4" />}
              onClick={handleGenerateLocalDsp}
            >
              로컬 DSP 생성 (베타)
            </Button>
          </div>
        </div>
      </div>

      {/* Step 3: Result, Mini Preview & Quality Validation Report */}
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
                <span className="font-display text-xs text-[var(--bv-text-muted)]">{keyCount}K</span>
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

          <div className="grid gap-3 text-xs md:grid-cols-3">
            <div className="rounded-xl bg-[var(--bv-bg-elevated)] p-3.5">
              <span className="font-semibold text-[var(--bv-secondary)]">분위기 분석</span>
              <p className="mt-1 text-[var(--bv-text-muted)]">{result.musicalAnalysis.mood}</p>
            </div>
            <div className="rounded-xl bg-[var(--bv-bg-elevated)] p-3.5">
              <span className="font-semibold text-[var(--bv-primary)]">드럼/리듬 특성</span>
              <p className="mt-1 text-[var(--bv-text-muted)]">{result.musicalAnalysis.drumCharacter}</p>
            </div>
            <div className="rounded-xl bg-[var(--bv-bg-elevated)] p-3.5">
              <span className="font-semibold text-[#FF70C5]">멜로디 변화</span>
              <p className="mt-1 text-[var(--bv-text-muted)]">
                {result.musicalAnalysis.melodyShiftSummary}
              </p>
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

          {result.validation.warnings.length > 0 && (
            <div className="max-h-28 space-y-1 overflow-y-auto rounded-xl bg-black/25 p-3 text-[11px] text-[var(--bv-text-muted)]">
              {result.validation.warnings.slice(0, 8).map((w, i) => (
                <div key={i}>• {w.message}</div>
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
