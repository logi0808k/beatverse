import { useEffect, useMemo, useRef } from 'react';
import {
  AlertCircle,
  Cpu,
  FileAudio,
  Hand,
  Layers,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Unlink,
  Wrench,
  X,
  Youtube,
} from 'lucide-react';
import { DIFFICULTY_META, KEY_COUNT_OPTIONS } from '../../data/keyLayouts';
import { LOCAL_MEDIA_ACCEPT, type LocalMediaAsset } from '../../lib/localMedia';
import {
  extractYouTubeId,
  getYouTubeThumbnailUrl,
  loadYouTubeIframeApi,
} from '../../lib/youtube';
import { formatTime } from '../../lib/utils';
import type { AudioSection } from '../../types/ai';
import type { ChartNote, DifficultyKey, KeyCount, Song } from '../../types/game';
import { useAiGeneration } from '../../contexts/AiGenerationContext';
import { useAuth } from '../../contexts/AuthContext';
import { Button } from '../ui/Button';
import { Badge, DifficultyBadge } from '../ui/Badge';
import { ProgressBar } from '../ui/ProgressBar';
import { SlidingHighlight } from '../ui/SlidingHighlight';

export interface AiGeneratedChartPayload {
  draftId?: string;
  targetSongId?: string;
  targetSong?: Song;
  songTitle?: string;
  levelRating?: number;
  startTimeSec?: number;
  tags?: string[];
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
  localMedia?: LocalMediaAsset | null;
}

/**
 * Non-destructively shifts base AI notes by `offsetMs` so the user can fine-tune
 * beat phase (-1/2 beat, -100ms, -25ms, +25ms, +100ms, +1/2 beat) losslessly.
 */
function applySyncOffsetToNotes(
  baseNotes: ChartNote[],
  offsetMs: number,
  durationMs: number
): ChartNote[] {
  if (!offsetMs || baseNotes.length === 0) return baseNotes;
  const maxEndMs = Math.max(1000, durationMs - 60);
  const out: ChartNote[] = [];
  for (const n of baseNotes) {
    const shifted = Math.round(n.timeMs + offsetMs);
    if (shifted < 40 || shifted > maxEndMs - 20) continue;
    if (n.type === 'hold' && n.durationMs > 0) {
      const clippedDur = Math.min(n.durationMs, maxEndMs - shifted);
      if (clippedDur >= 160) {
        out.push({ ...n, timeMs: shifted, durationMs: Math.round(clippedDur), type: 'hold' });
      } else {
        out.push({ ...n, timeMs: shifted, durationMs: 0, type: 'tap' });
      }
    } else {
      out.push({ ...n, timeMs: shifted, durationMs: 0, type: 'tap' });
    }
  }
  return out;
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

        const YT = (
          window as unknown as {
            YT: {
              Player: new (
                el: HTMLElement,
                opts: Record<string, unknown>
              ) => { getDuration?: () => number; destroy?: () => void };
            };
          }
        ).YT;

        const readDur = () => {
          const d = Math.round(Number(player?.getDuration?.()) || 0);
          if (d >= 15 && d <= 600) {
            cbRef.current(d);
            return true;
          }
          return false;
        };

        const safeOrigin =
          window.location.origin && /^https?:\/\//i.test(window.location.origin)
            ? window.location.origin
            : undefined;

        player = new YT.Player(div, {
          width: '100%',
          height: '100%',
          videoId,
          playerVars: {
            autoplay: 0,
            enablejsapi: 1,
            controls: 1,
            rel: 0,
            playsinline: 1,
            cc_load_policy: 0,
            ...(safeOrigin ? { origin: safeOrigin, widget_referrer: window.location.href } : {}),
          },
          events: {
            onReady: () => {
              if (!active) return;
              const iframe = hostRef.current?.querySelector('iframe');
              if (iframe) {
                iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
                iframe.setAttribute(
                  'allow',
                  'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen'
                );
              }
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
        const createdIframe = hostRef.current?.querySelector('iframe');
        if (createdIframe) {
          createdIframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
          createdIframe.setAttribute(
            'allow',
            'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen'
          );
        }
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

const SECTION_COLORS: Record<AudioSection['name'], string> = {
  intro: '#38BDF8',
  verse: '#818CF8',
  build: '#FBBF24',
  climax: '#FB7185',
  break: '#34D399',
  outro: '#94A3B8',
};

/**
 * Horizontal mini chart preview canvas showing notes distributed across lanes,
 * heard musical sections, & 60-bin energy curve.
 */
function MiniChartPreview({
  notes,
  keyCount,
  durationMs,
  energyEnvelope,
  sections,
}: {
  notes: ChartNote[];
  keyCount: KeyCount;
  durationMs: number;
  energyEnvelope?: number[];
  sections?: AudioSection[];
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = 900;
    const h = 116;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#070B14';
    ctx.fillRect(0, 0, w, h);

    if (energyEnvelope && energyEnvelope.length > 0) {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, 'rgba(56, 189, 248, 0.24)');
      grad.addColorStop(1, 'rgba(192, 132, 252, 0.05)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, h);
      energyEnvelope.forEach((v, i) => {
        const x = (i / Math.max(1, energyEnvelope.length - 1)) * w;
        const y = h - v * (h * 0.86);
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
      const nw =
        n.type === 'hold' && n.durationMs > 0 ? Math.max(4, (n.durationMs / safeDur) * w) : 3;
      ctx.fillStyle = n.accent ? '#F472B6' : n.lane % 2 === 0 ? '#A78BFA' : '#38BDF8';
      ctx.fillRect(x, y, nw, nh);
    }
  }, [durationMs, energyEnvelope, keyCount, notes]);

  const safeDur = Math.max(1000, durationMs);

  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-[11px] text-[var(--bv-text-subtle)] bv-tabular">
        <span>미리보기 (0:00 — {formatTime(durationMs / 1000)})</span>
        <span>
          {keyCount}K · {notes.length} 노트
        </span>
      </div>
      <canvas ref={ref} className="h-28 w-full rounded-xl border border-white/10" />
      {sections && sections.length > 0 && (
        <div className="flex h-5 w-full overflow-hidden rounded-lg border border-white/10 bg-black/40 text-[9px] font-bold">
          {sections.map((sec, idx) => {
            const widthPct = Math.max(
              3,
              ((Math.max(sec.startMs + 500, sec.endMs) - sec.startMs) / safeDur) * 100
            );
            const color = SECTION_COLORS[sec.name] || '#38BDF8';
            return (
              <div
                key={`${sec.name}-${idx}`}
                title={`${sec.name.toUpperCase()} (${formatTime(sec.startMs / 1000)}~${formatTime(
                  sec.endMs / 1000
                )}) · ${sec.mood}`}
                style={{
                  width: `${widthPct}%`,
                  backgroundColor: `${color}24`,
                  color,
                  borderRight: '1px solid rgba(255,255,255,0.08)',
                }}
                className="flex items-center justify-center truncate px-1 uppercase"
              >
                {sec.name}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const GEMINI_MODEL_LABELS: Record<string, string> = {
  'gemini-helium': 'Gemini Helium',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
  'gemini-3-flash-preview': 'Gemini 3 Flash',
  'gemini-2.5-flash': 'Gemini 2.5 Flash',
  'gemini-2.5-flash-lite': 'Gemini 2.5 Flash-Lite',
};

const GEMINI_MODEL_SHORT_LABELS: Record<string, string> = {
  'gemini-helium': 'Helium',
  'gemini-3.8-flash': '3.8 Flash',
  'gemini-3.5-flash-lite': 'Flash-Lite',
  'gemini-3-flash-preview': '3 Flash',
  'gemini-2.5-flash': '2.5 Flash',
  'gemini-2.5-flash-lite': '2.5 Flash-Lite',
};

function formatGeminiModelName(modelId?: string | null): string {
  const clean = String(modelId || '').trim().replace(/^models\//, '');
  if (!clean) return 'Gemini Helium';
  if (clean.includes(' + ')) {
    const [a, b] = clean.split(' + ').map((s) => s.trim());
    const aLabel = GEMINI_MODEL_LABELS[a.toLowerCase()] ?? a;
    const bShort = GEMINI_MODEL_SHORT_LABELS[b.toLowerCase()] ?? b;
    return `${aLabel} + ${bShort}`;
  }
  return GEMINI_MODEL_LABELS[clean.toLowerCase()] ?? clean;
}

const YOUTUBE_GEN_STEPS = [
  '오디오 스트림 및 템포 분석 중...',
  '구간별 박자 포인트 추출 중...',
  '난이도별 채보 구성 중...',
  '노트 타이밍 검증 중...',
];

const AUDIO_GEN_STEPS = [
  '오디오 파형 데이터 준비 중...',
  '구간 및 템포 분석 요청 중...',
  '채보 패턴 생성 중...',
  '노트 타이밍 검증 중...',
];

export function AiGeneratorPanel({
  onApplyToEditor,
  onSaveDraft,
  onTestPlay,
}: {
  onApplyToEditor: (payload: AiGeneratedChartPayload) => void;
  onSaveDraft?: (payload: AiGeneratedChartPayload) => void;
  onTestPlay: (payload: AiGeneratedChartPayload) => void;
}) {
  const { user, isConfigured, setAuthModalOpen } = useAuth();
  const {
    inputMode,
    setInputMode,
    targetSongContext,
    resultDraftId,
    clearTargetSongContext,
    health,
    checkingHealth,
    refreshHealth,
    title,
    setTitle,
    sourceMediaTitle,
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
    localMedia,
    rightsConfirmed,
    setRightsConfirmed,
    analyzing,
    analyzeProgress: progress,
    analyzeProgressLabel: progressLabel,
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
    startGeminiGeneration: handleGenerateGemini,
    cancelGeneration,
    generateLocalDsp: handleGenerateLocalDsp,
    setAiTabVisible,
  } = useAiGeneration();

  const tapTimesRef = useRef<number[]>([]);
  const aiModeRef = useRef<HTMLDivElement | null>(null);
  const aiKeyRef = useRef<HTMLDivElement | null>(null);
  const aiDiffRef = useRef<HTMLDivElement | null>(null);

  // Register panel visibility so background jobs know whether to raise unread status
  // without ever aborting when switching inner tabs or top-level routes.
  useEffect(() => {
    setAiTabVisible(true);
    return () => {
      setAiTabVisible(false);
    };
  }, [setAiTabVisible]);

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

  const adjustedNotes = useMemo(() => {
    if (!result) return [];
    return applySyncOffsetToNotes(result.notes, syncOffsetMs, result.metadata.durationSec * 1000);
  }, [result, syncOffsetMs]);

  const halfBeatMs = useMemo(() => {
    const bpm = result?.metadata.bpm || 120;
    return Math.round(30000 / Math.max(55, bpm));
  }, [result?.metadata.bpm]);

  const buildPayload = (): AiGeneratedChartPayload | null => {
    if (!result) return null;
    const ytId = youtubeId || (youtubeUrl ? extractYouTubeId(youtubeUrl) ?? undefined : undefined);
    const resolvedSongTitle =
      targetSongContext?.songTitle ||
      sourceMediaTitle ||
      title.trim() ||
      result.metadata.title;
    return {
      draftId: resultDraftId,
      targetSongId: targetSongContext?.songId,
      targetSong: targetSongContext?.sourceSong,
      songTitle: resolvedSongTitle,
      levelRating: targetSongContext?.levelRating,
      startTimeSec: targetSongContext?.startTimeSec ?? 0,
      tags: targetSongContext?.tags,
      title: title.trim() || result.metadata.title,
      artist: result.metadata.artist,
      bpm: result.metadata.bpm,
      durationSec: result.metadata.durationSec,
      keyCount,
      difficulty,
      youtubeUrl: youtubeUrl.trim() || undefined,
      youtubeId: ytId,
      thumbnailUrl:
        ytThumb ||
        (inputMode === 'audio' ? localMedia?.posterDataUrl || undefined : undefined) ||
        targetSongContext?.thumbnailUrl ||
        (ytId ? getYouTubeThumbnailUrl(ytId, 'hq') : undefined),
      notes: adjustedNotes,
      source: (result.provider === 'gemini' ? 'ai' : 'dsp') as 'ai' | 'dsp',
      audioBuffer: inputMode === 'audio' ? audioBuffer : null,
      localMedia: inputMode === 'audio' ? localMedia : null,
    };
  };

  const buildStubDraftPayload = (): AiGeneratedChartPayload | null => {
    if (!targetSongContext) return null;
    const ytId =
      youtubeId ||
      (youtubeUrl ? extractYouTubeId(youtubeUrl) ?? undefined : undefined) ||
      targetSongContext.youtubeId;
    const parsedBpm = Number(manualBpm);
    return {
      draftId: resultDraftId,
      targetSongId: targetSongContext.songId,
      targetSong: targetSongContext.sourceSong,
      songTitle: targetSongContext.songTitle,
      levelRating: targetSongContext.levelRating,
      startTimeSec: targetSongContext.startTimeSec ?? 0,
      tags: targetSongContext.tags,
      title: title.trim() || targetSongContext.songTitle,
      artist: artist.trim() || targetSongContext.artist || 'Unknown Artist',
      bpm:
        Number.isFinite(parsedBpm) && parsedBpm >= 40 && parsedBpm <= 300
          ? Math.round(parsedBpm)
          : analysis?.estimatedBpm || targetSongContext.sourceSong?.bpm || 128,
      durationSec: Math.max(
        15,
        Math.round(analysis?.durationSec || ytDurationSec || targetSongContext.sourceSong?.durationSec || 120)
      ),
      keyCount,
      difficulty,
      youtubeUrl: youtubeUrl.trim() || targetSongContext.youtubeUrl,
      youtubeId: ytId,
      thumbnailUrl:
        ytThumb ||
        (inputMode === 'audio' ? localMedia?.posterDataUrl || undefined : undefined) ||
        targetSongContext.thumbnailUrl ||
        (ytId ? getYouTubeThumbnailUrl(ytId, 'hq') : undefined),
      notes: result ? adjustedNotes : [],
      source: result ? (result.provider === 'gemini' ? 'ai' : 'dsp') : 'ai',
      audioBuffer: inputMode === 'audio' ? audioBuffer : null,
      localMedia: inputMode === 'audio' ? localMedia : null,
    };
  };

  const geminiReady = Boolean(health?.geminiConfigured);
  const analysisModelId = health?.geminiModel || 'gemini-helium';
  const chartModelId = health?.geminiChartModel || analysisModelId;
  const isHybridPipeline =
    Boolean(health?.hybridMode) ||
    (Boolean(health?.geminiChartModel) && health?.geminiChartModel !== analysisModelId);
  const activeAiModelId =
    (result?.provider === 'gemini' ? result.model : undefined) ||
    (isHybridPipeline ? `${analysisModelId} + ${chartModelId}` : analysisModelId);
  const activeAiModelLabel = formatGeminiModelName(activeAiModelId);
  const aiStatusTooltip = isHybridPipeline
    ? `곡 분석: ${analysisModelId}${health?.thinkingLevel ? ` (${health.thinkingLevel})` : ''} · 채보 생성: ${chartModelId} (${
        geminiReady ? '연결됨' : health?.apiReachable ? 'API 키 미설정' : '서버 오프라인'
      })`
    : `모델 ID: ${activeAiModelId} (${
        geminiReady ? '연결됨' : health?.apiReachable ? 'API 키 미설정' : '서버 오프라인'
      })`;
  const canGenerateYoutube = geminiReady && Boolean(youtubeId);
  const canGenerateAudio = geminiReady && Boolean(analysis) && rightsConfirmed;
  const activeSteps = inputMode === 'youtube' ? YOUTUBE_GEN_STEPS : AUDIO_GEN_STEPS;

  return (
    <div className="space-y-5">
      {/* Linked Existing Song Banner (when adding a new difficulty sheet via AI) */}
      {targetSongContext && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#34D399]/30 bg-[#34D399]/10 px-4 py-2.5 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-[#D1FAE5]">
            <Layers className="h-4 w-4 shrink-0 text-[#34D399]" />
            <span className="truncate">
              기존 곡에 새 난이도 추가 중 · <strong>{targetSongContext.songTitle}</strong>
            </span>
            <span className="rounded bg-black/35 px-2 py-0.5 font-display text-[11px] font-bold text-white bv-tabular">
              {DIFFICULTY_META[difficulty].label} Lv.{targetSongContext.levelRating} · {keyCount}K
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onSaveDraft && (
              <Button
                size="sm"
                variant="secondary"
                icon={<Save className="h-3.5 w-3.5" />}
                onClick={() => {
                  const payload = buildPayload() ?? buildStubDraftPayload();
                  if (payload) onSaveDraft(payload);
                }}
              >
                임시 저장
              </Button>
            )}
            <button
              type="button"
              onClick={clearTargetSongContext}
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black/30 px-2.5 py-1.5 text-[11px] font-semibold text-white/75 transition hover:border-white/30 hover:text-white"
            >
              <Unlink className="h-3 w-3" />
              연결 해제
            </button>
          </div>
        </div>
      )}

      {/* Mode Switcher + Server Status */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          ref={aiModeRef}
          className="relative inline-flex self-start rounded-xl border border-white/10 bg-[#11151E] p-1"
        >
          <SlidingHighlight
            containerRef={aiModeRef}
            activeKey={inputMode}
            className="rounded-lg bg-white shadow-sm"
          />
          <button
            type="button"
            data-slide-active={inputMode === 'youtube' ? 'true' : undefined}
            onClick={() => {
              setInputMode('youtube');
              setGenError(null);
            }}
            className={`relative z-10 flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors duration-200 ${
              inputMode === 'youtube'
                ? 'text-[#090B10]'
                : 'text-[var(--bv-text-muted)] hover:text-white'
            }`}
          >
            <Youtube className="h-3.5 w-3.5" />
            YouTube 링크
          </button>
          <button
            type="button"
            data-slide-active={inputMode === 'audio' ? 'true' : undefined}
            onClick={() => {
              setInputMode('audio');
              setGenError(null);
            }}
            className={`relative z-10 flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors duration-200 ${
              inputMode === 'audio'
                ? 'text-[#090B10]'
                : 'text-[var(--bv-text-muted)] hover:text-white'
            }`}
          >
            <FileAudio className="h-3.5 w-3.5" />
            오디오 파일
          </button>
        </div>

        <div
          className="flex items-center gap-2 self-start rounded-xl border border-white/10 bg-[#11151E] px-3 py-1.5 text-xs sm:self-auto"
          title={aiStatusTooltip}
        >
          <Cpu
            className={`h-3.5 w-3.5 shrink-0 ${
              geminiReady
                ? 'text-[#34D399]'
                : health?.apiReachable
                  ? 'text-[#EAB308]'
                  : 'text-[#F43F5E]'
            }`}
          />
          <span className="font-medium text-white/85">{activeAiModelLabel}</span>
          {geminiReady ? (
            <Badge className="bg-[#34D399]/15 text-[#34D399]">연결됨</Badge>
          ) : health?.apiReachable ? (
            <Badge className="bg-[#EAB308]/15 text-[#EAB308]">연결 안 됨</Badge>
          ) : (
            <Badge className="bg-[#F43F5E]/15 text-[#FDA4AF]">연결 안 됨</Badge>
          )}
          <button
            type="button"
            onClick={refreshHealth}
            disabled={checkingHealth}
            className="ml-0.5 rounded-md p-1 text-white/50 hover:bg-white/10 hover:text-white"
            title="상태 새로고침"
          >
            <RefreshCw className={`h-3 w-3 ${checkingHealth ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Main Generator Card */}
      <div className="bv-panel grid gap-6 p-6 lg:grid-cols-12">
        {/* Left: Song Input & Options (7 cols) */}
        <div className="space-y-4 lg:col-span-7">
          {inputMode === 'youtube' ? (
            <>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white/80">YouTube URL</span>
                  {youtubeId && (
                    <span className="text-[11px] font-medium text-[#34D399] bv-tabular">
                      연결됨 {ytDurationDetected ? `(${formatTime(ytDurationSec)})` : ''}
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={youtubeUrl}
                    onChange={(e) => handleYoutubeInputChange(e.target.value)}
                    placeholder="YouTube 동영상 URL 또는 ID 입력"
                    className="flex-1 rounded-xl border border-white/12 bg-black/40 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 outline-none focus:border-white/30"
                  />
                  <Button
                    variant="secondary"
                    loading={loadingYt}
                    onClick={() => loadYoutubeInfo(youtubeUrl)}
                  >
                    불러오기
                  </Button>
                </div>
              </div>

              {(targetSongContext?.songTitle || sourceMediaTitle) && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/30 px-3 py-2 text-xs">
                  <span className="shrink-0 text-white/50">곡 대제목 (YouTube)</span>
                  <span className="truncate font-semibold text-white">
                    {targetSongContext?.songTitle || sourceMediaTitle}
                  </span>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="text-white/60">채보 제목</span>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="난이도별 채보 제목 (자동 입력)"
                    className="w-full rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-sm text-white placeholder:text-white/35 outline-none focus:border-white/25"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-white/60">아티스트</span>
                  <input
                    value={artist}
                    onChange={(e) => setArtist(e.target.value)}
                    placeholder="자동 입력"
                    className="w-full rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-sm text-white placeholder:text-white/35 outline-none focus:border-white/25"
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-white/60">길이 (초)</span>
                    <span className="font-display text-white/75 bv-tabular">
                      {formatTime(ytDurationSec)}
                    </span>
                  </div>
                  <input
                    type="number"
                    min={15}
                    max={600}
                    value={ytDurationSec}
                    onChange={(e) => setManualYoutubeDuration(Number(e.target.value) || 180)}
                    className="w-full rounded-xl border border-white/10 bg-black/35 px-3 py-2 font-display text-sm text-white outline-none focus:border-white/25"
                  />
                </label>

                <div className="space-y-1 text-xs">
                  <span className="text-white/60">BPM (선택)</span>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={55}
                      max={240}
                      value={manualBpm}
                      onChange={(e) => setManualBpm(e.target.value)}
                      placeholder="자동"
                      className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/35 px-3 py-2 font-display text-sm text-white placeholder:text-white/35 outline-none focus:border-white/25"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<Hand className="h-3.5 w-3.5" />}
                      onClick={handleTapBpm}
                    >
                      탭
                    </Button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-3">
                <span className="block text-xs font-semibold text-white/80">오디오 / MP4 파일</span>
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-white/18 bg-black/30 px-4 py-6 text-center transition hover:border-white/30 hover:bg-black/45">
                  <FileAudio className="mb-2 h-6 w-6 text-white/65" />
                  <span className="text-sm font-semibold text-white">
                    {audioFile ? audioFile.name : '오디오 / MP4 파일 선택 (MP3, WAV, OGG, FLAC, MP4)'}
                  </span>
                  {audioFile && (
                    <span className="mt-1 text-xs text-white/55">
                      {(audioFile.size / 1024 / 1024).toFixed(2)} MB
                      {localMedia?.hasVideo ? ' · 영상 배경 포함' : ''}
                    </span>
                  )}
                  <input
                    type="file"
                    accept={LOCAL_MEDIA_ACCEPT}
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      e.currentTarget.value = '';
                      void handleFilePick(f);
                    }}
                  />
                </label>

                {analyzing && (
                  <div className="space-y-1.5 rounded-xl bg-black/30 p-3">
                    <div className="flex justify-between text-xs">
                      <span className="text-white/65">{progressLabel}</span>
                      <span className="font-display text-white">{progress}%</span>
                    </div>
                    <ProgressBar value={progress} max={100} heightClass="h-1.5" />
                  </div>
                )}

                <input
                  type="url"
                  value={youtubeUrl}
                  onChange={(e) => handleYoutubeInputChange(e.target.value)}
                  placeholder="배경 YouTube URL (선택)"
                  className="w-full rounded-xl border border-white/10 bg-black/35 px-3.5 py-2 text-xs text-white placeholder:text-white/35 outline-none focus:border-white/25"
                />

                {(targetSongContext?.songTitle || sourceMediaTitle) && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/30 px-3 py-2 text-xs">
                    <span className="shrink-0 text-white/50">곡 대제목 (파일명/YouTube)</span>
                    <span className="truncate font-semibold text-white">
                      {targetSongContext?.songTitle || sourceMediaTitle}
                    </span>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="채보 제목 (예: 곡명-normal)"
                    className="rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-sm text-white placeholder:text-white/35"
                  />
                  <input
                    value={artist}
                    onChange={(e) => setArtist(e.target.value)}
                    placeholder="아티스트"
                    className="rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-sm text-white placeholder:text-white/35"
                  />
                </div>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/10 bg-black/30 p-3 text-xs text-white/65">
                  <input
                    type="checkbox"
                    checked={rightsConfirmed}
                    onChange={(e) => setRightsConfirmed(e.target.checked)}
                    className="mt-0.5 accent-white"
                  />
                  <span>업로드한 음원의 개인 채보 제작 사용 권한을 확인했습니다.</span>
                </label>
              </div>
            </>
          )}

          {/* Shared Difficulty & Key Count Selection */}
          <div className="grid gap-4 border-t border-white/[0.08] pt-4 sm:grid-cols-2">
            <div className="space-y-2">
              <span className="text-xs font-medium text-white/65">키 모드</span>
              <div
                ref={aiKeyRef}
                className="relative flex gap-1.5 rounded-xl border border-white/10 bg-black/35 p-1"
              >
                <SlidingHighlight
                  containerRef={aiKeyRef}
                  activeKey={keyCount}
                  className="rounded-lg border border-white/28 bg-white/14"
                />
                {KEY_COUNT_OPTIONS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    data-slide-active={keyCount === k ? 'true' : undefined}
                    onClick={() => setKeyCount(k)}
                    className={`relative z-10 flex-1 rounded-lg py-1.5 font-display text-xs font-bold transition-colors duration-200 ${
                      keyCount === k ? 'text-white' : 'text-white/55 hover:text-white'
                    }`}
                  >
                    {k}K
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-medium text-white/65">난이도</span>
              <div
                ref={aiDiffRef}
                className="relative grid grid-cols-4 gap-1.5 rounded-xl border border-white/10 bg-black/35 p-1"
              >
                <SlidingHighlight
                  containerRef={aiDiffRef}
                  activeKey={difficulty}
                  style={{
                    borderColor: DIFFICULTY_META[difficulty].color,
                    backgroundColor: DIFFICULTY_META[difficulty].bg,
                  }}
                  className="rounded-lg border transition-[background-color,border-color] duration-200"
                />
                {(['easy', 'normal', 'hard', 'expert'] as DifficultyKey[]).map((d) => {
                  const meta = DIFFICULTY_META[d];
                  const active = difficulty === d;
                  return (
                    <button
                      key={d}
                      type="button"
                      data-slide-active={active ? 'true' : undefined}
                      onClick={() => setDifficulty(d)}
                      style={{ color: active ? meta.color : undefined }}
                      className={`relative z-10 rounded-lg py-1.5 text-xs font-bold transition-colors duration-200 ${
                        active ? '' : 'text-white/55 hover:text-white'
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
            <div className="space-y-2 rounded-xl border border-white/12 bg-black/40 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-medium text-white/85">
                  {activeSteps[genStepIdx] ?? activeSteps[0]}
                </span>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-display font-bold text-white bv-tabular">
                    {genProgress}%
                  </span>
                  <button
                    type="button"
                    onClick={cancelGeneration}
                    className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-white/75 transition hover:border-white/25 hover:bg-white/[0.12] hover:text-white"
                  >
                    <X className="h-3 w-3" />
                    취소
                  </button>
                </div>
              </div>
              <ProgressBar value={genProgress} max={100} heightClass="h-1.5" />
            </div>
          )}

          {genError && (
            <div className="flex items-start gap-2 rounded-xl border border-[#F43F5E]/35 bg-[#F43F5E]/10 p-3 text-xs text-[#FDA4AF]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{genError}</span>
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            {isConfigured && !user ? (
              <Button
                size="lg"
                variant="primary"
                className="flex-1"
                onClick={() => setAuthModalOpen(true)}
              >
                로그인하고 AI 채보 생성
              </Button>
            ) : (
              <Button
                size="lg"
                variant="primary"
                className="flex-1"
                loading={generating}
                disabled={inputMode === 'youtube' ? !canGenerateYoutube : !canGenerateAudio}
                onClick={handleGenerateGemini}
              >
                {geminiReady ? '채보 생성' : 'AI 엔진 키 미설정'}
              </Button>
            )}
            {inputMode === 'audio' && (
              <Button
                size="lg"
                variant="secondary"
                disabled={!analysis || generating}
                onClick={handleGenerateLocalDsp}
              >
                로컬 DSP 생성
              </Button>
            )}
          </div>
        </div>

        {/* Right: Live YouTube Preview OR Audio Waveform Analysis (5 cols) */}
        <div className="flex flex-col justify-between gap-4 rounded-xl border border-white/[0.08] bg-black/30 p-4 lg:col-span-5">
          {inputMode === 'youtube' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-white/80">미리보기</span>
              </div>
              {youtubeId ? (
                <YouTubeDurationPreview
                  videoId={youtubeId}
                  onDurationDetected={setDetectedYoutubeDuration}
                />
              ) : (
                <div className="flex aspect-video flex-col items-center justify-center rounded-xl border border-dashed border-white/12 bg-black/30 p-6 text-center text-xs text-white/50">
                  <Youtube className="mb-2 h-8 w-8 text-white/30" />
                  <p>YouTube URL을 입력하면 미리보기가 표시됩니다</p>
                </div>
              )}
            </div>
          ) : analysis ? (
            <div className="space-y-3">
              <div className="text-xs font-semibold text-white/80">파형 분석</div>
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-lg bg-black/35 p-2.5">
                  <div className="text-white/45">BPM</div>
                  <div className="font-display text-base font-bold text-white">
                    {analysis.estimatedBpm}
                  </div>
                </div>
                <div className="rounded-lg bg-black/35 p-2.5">
                  <div className="text-white/45">길이</div>
                  <div className="font-display text-base font-bold text-white">
                    {formatTime(analysis.durationSec)}
                  </div>
                </div>
                <div className="rounded-lg bg-black/35 p-2.5">
                  <div className="text-white/45">신뢰도</div>
                  <div className="font-display text-base font-bold text-[#34D399]">
                    {Math.round(analysis.bpmConfidence * 100)}%
                  </div>
                </div>
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[10px] text-white/45">
                  <span>에너지 분포</span>
                  <span>타격점 {analysis.onsets.length}</span>
                </div>
                <div className="flex h-20 items-end gap-[2px] rounded-lg bg-black/35 p-2">
                  {analysis.energyEnvelope.map((val, idx) => (
                    <div
                      key={idx}
                      className="flex-1 rounded-t-sm bg-white/70"
                      style={{
                        height: `${Math.max(10, Math.round(val * 100))}%`,
                        opacity: 0.35 + val * 0.65,
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-full min-h-[200px] flex-col items-center justify-center rounded-xl border border-dashed border-white/12 bg-black/25 p-6 text-center text-xs text-white/50">
              <FileAudio className="mb-2 h-8 w-8 text-white/30" />
              <p>오디오 파일을 선택하면 파형이 표시됩니다</p>
            </div>
          )}
        </div>
      </div>

      {/* Result Preview, Sync Offset & Actions */}
      {result && (
        <div className="bv-panel space-y-5 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <DifficultyBadge difficulty={result.metadata.difficulty} />
                <span className="font-display text-xs font-semibold text-white/65 bv-tabular">
                  {keyCount}K · {result.metadata.bpm} BPM · {result.metadata.timeSignature}
                </span>
              </div>
              <h3 className="text-lg font-extrabold text-white">
                {result.metadata.title} — {result.metadata.artist}
              </h3>
            </div>

            <div className="text-right">
              <div className="text-[11px] text-white/45">검증 점수</div>
              <div className="font-display text-2xl font-black text-white bv-tabular">
                {result.validation.score}
                <span className="text-xs text-white/45">/100</span>
              </div>
            </div>
          </div>

          <MiniChartPreview
            notes={adjustedNotes}
            keyCount={keyCount}
            durationMs={result.metadata.durationSec * 1000}
            energyEnvelope={result.energyEnvelope ?? analysis?.energyEnvelope}
            sections={result.sections ?? analysis?.sections}
          />

          {/* Clean Sync Offset Control */}
          <div className="flex flex-col gap-2.5 rounded-xl border border-white/10 bg-black/30 p-3.5 text-xs sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 font-semibold text-white">
              <SlidersHorizontal className="h-3.5 w-3.5 text-white/65" />
              <span>싱크 오프셋</span>
              <span className="rounded bg-white/10 px-2 py-0.5 font-display text-[11px] font-bold text-white bv-tabular">
                {syncOffsetMs > 0 ? `+${syncOffsetMs}ms` : `${syncOffsetMs}ms`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 bv-tabular">
              {[
                { label: `-1/2박`, delta: -halfBeatMs },
                { label: '-100ms', delta: -100 },
                { label: '-25ms', delta: -25 },
              ].map((btn) => (
                <button
                  key={btn.label}
                  type="button"
                  onClick={() => setSyncOffsetMs((v) => Math.max(-3000, v + btn.delta))}
                  className="rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1.5 font-display text-[11px] font-semibold text-white/80 transition hover:border-white/25 hover:bg-white/[0.1]"
                >
                  {btn.label}
                </button>
              ))}

              <button
                type="button"
                disabled={syncOffsetMs === 0}
                onClick={() => setSyncOffsetMs(0)}
                title="초기화"
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-[11px] font-semibold text-white/60 transition hover:text-white disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" /> 0ms
              </button>

              {[
                { label: '+25ms', delta: 25 },
                { label: '+100ms', delta: 100 },
                { label: `+1/2박`, delta: halfBeatMs },
              ].map((btn) => (
                <button
                  key={btn.label}
                  type="button"
                  onClick={() => setSyncOffsetMs((v) => Math.min(3000, v + btn.delta))}
                  className="rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1.5 font-display text-[11px] font-semibold text-white/80 transition hover:border-white/25 hover:bg-white/[0.1]"
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4 bv-tabular">
            <div className="rounded-xl bg-black/25 p-3">
              <div className="text-white/45">총 노트</div>
              <div className="mt-1 font-display text-lg font-bold text-white">
                {adjustedNotes.length}
              </div>
            </div>
            <div className="rounded-xl bg-black/25 p-3">
              <div className="text-white/45">롱 / 동시</div>
              <div className="mt-1 font-display text-lg font-bold text-white">
                {result.validation.holdCount} / {result.validation.chordCount}
              </div>
            </div>
            <div className="rounded-xl bg-black/25 p-3">
              <div className="text-white/45">평균 밀도</div>
              <div className="mt-1 font-display text-lg font-bold text-white">
                {result.validation.densityPerSec}/s
              </div>
            </div>
            <div className="rounded-xl bg-black/25 p-3">
              <div className="text-white/45">박자 정합성</div>
              <div className="mt-1 font-display text-lg font-bold text-[#34D399]">
                {Math.round(result.validation.bpmAlignmentRatio * 100)}%
              </div>
            </div>
          </div>

          {result.warnings.length > 0 && (
            <div className="space-y-1 rounded-xl border border-[#EAB308]/30 bg-[#EAB308]/8 p-3 text-xs text-[#FDE68A]">
              {result.warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-col gap-2.5 sm:flex-row">
            <Button
              size="lg"
              variant="play"
              className="flex-1"
              icon={<Play className="h-4 w-4 fill-current" />}
              onClick={() => {
                const payload = buildPayload();
                if (payload) onTestPlay(payload);
              }}
            >
              테스트 플레이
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
              에디터에서 편집
            </Button>
            {onSaveDraft && (
              <Button
                size="lg"
                variant="secondary"
                icon={<Save className="h-4 w-4" />}
                onClick={() => {
                  const payload = buildPayload();
                  if (payload) onSaveDraft(payload);
                }}
              >
                임시 저장
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
