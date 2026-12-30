import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Cpu,
  Download,
  Eraser,
  FileJson,
  FlipHorizontal2,
  FolderOpen,
  Hand,
  Loader2,
  MousePointer2,
  Music2,
  Pause,
  Play,
  PlusSquare,
  Redo2,
  RotateCcw,
  Save,
  ShieldCheck,
  SkipBack,
  Trash2,
  Undo2,
  Upload,
  Wrench,
  Youtube,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useAiGeneration } from '../contexts/AiGenerationContext';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { useToast } from '../contexts/ToastContext';
import { DIFFICULTY_META, KEY_COUNT_OPTIONS } from '../data/keyLayouts';
import { analyzeAudioFile } from '../lib/audioAnalyzer';
import { BeatverseAudioEngine, sharedAudioEngine } from '../lib/audioSynth';
import { validateAndRepairChart } from '../lib/chartValidator';
import { deleteDraftChart, loadDraftCharts, saveDraftChart } from '../lib/localStore';
import { SPRING_CHEWY, SPRING_SNAPPY } from '../lib/motion';
import { extractYouTubeId, fetchYouTubeMetadata, getYouTubeThumbnailUrl } from '../lib/youtube';
import { publishChartToSupabase } from '../services/repository';
import { cn, formatTimeMs, generateCoverDataUrl, uid } from '../lib/utils';
import type { Chart, ChartNote, DifficultyKey, Visibility } from '../types/game';
import { AiGeneratorPanel } from '../components/studio/AiGeneratorPanel';
import { JsonImportModal } from '../components/studio/JsonImportModal';
import { PublishModal } from '../components/studio/PublishModal';
import { TimelineCanvas, type EditorTool } from '../components/studio/TimelineCanvas';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DifficultyBadge, SourceBadge } from '../components/ui/Badge';

function createBlankChart(): Chart {
  const now = new Date().toISOString();
  const id = uid('draft');
  return {
    id,
    songId: uid('song'),
    creatorId: 'local-guest',
    creatorName: '나',
    title: '새 리듬게임 맵',
    description: '',
    difficulty: 'normal',
    levelRating: 6,
    keyCount: 4,
    bpm: 128,
    startTimeSec: 0,
    endTimeSec: 60,
    source: 'manual',
    visibility: 'public',
    version: 1,
    thumbnailUrl: generateCoverDataUrl('New Chart', '#38BDF8', '#C084FC'),
    tags: ['custom'],
    notes: [],
    noteCount: 0,
    playCount: 0,
    likeCount: 0,
    favoriteCount: 0,
    commentCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function StudioPage({
  initialChart,
  aiTabNonce = 0,
  onConsumeInitialChart,
  onTestPlay,
  onPublished,
}: {
  initialChart?: Chart | null;
  aiTabNonce?: number;
  onConsumeInitialChart?: () => void;
  onTestPlay: (chart: Chart, audioBuffer?: AudioBuffer | null) => void;
  onPublished: (chart: Chart) => void;
}) {
  const { user, profile } = useAuth();
  const { settings } = useSettings();
  const { pushToast } = useToast();
  const {
    generating: aiGenerating,
    genProgress: aiGenProgress,
    hasUnreadResult: aiHasUnreadResult,
    hasUnreadError: aiHasUnreadError,
  } = useAiGeneration();

  const [tab, setTab] = useState<'ai' | 'editor' | 'drafts'>(initialChart ? 'editor' : 'ai');
  const [chart, setChart] = useState<Chart>(() =>
    initialChart ? structuredClone(initialChart) : createBlankChart()
  );
  const [drafts, setDrafts] = useState<Chart[]>(() => loadDraftCharts());
  const [customBuffer, setCustomBuffer] = useState<AudioBuffer | null>(null);
  const tapTimesRef = useRef<number[]>([]);

  // Undo / Redo history for notes
  const [undoStack, setUndoStack] = useState<ChartNote[][]>([]);
  const [redoStack, setRedoStack] = useState<ChartNote[][]>([]);
  const [clipboard, setClipboard] = useState<ChartNote[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [tool, setTool] = useState<EditorTool>('tap');
  const [snapDiv, setSnapDiv] = useState(4);
  const [zoomPxPerSec, setZoomPxPerSec] = useState(145);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [hasTestPlayed, setHasTestPlayed] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [jsonImportOpen, setJsonImportOpen] = useState(false);
  const [droppedJsonFile, setDroppedJsonFile] = useState<File | null>(null);
  const [studioDragOver, setStudioDragOver] = useState(false);
  const [tagsInput, setTagsInput] = useState((chart.tags ?? []).join(', '));
  const [autoSaveStatus, setAutoSaveStatus] = useState<string>('');

  const audioEngineRef = useRef<BeatverseAudioEngine | null>(null);
  const previewRafRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialChart) {
      setChart(structuredClone(initialChart));
      setTagsInput((initialChart.tags ?? []).join(', '));
      setUndoStack([]);
      setRedoStack([]);
      setSelectedIds([]);
      setTab('editor');
      onConsumeInitialChart?.();
    }
  }, [initialChart, onConsumeInitialChart]);

  useEffect(() => {
    if (aiTabNonce > 0) {
      setTab('ai');
    }
  }, [aiTabNonce]);

  const durationMs = Math.max(5000, (chart.endTimeSec - chart.startTimeSec) * 1000);

  const validation = useMemo(
    () =>
      validateAndRepairChart(
        chart.notes,
        {
          keyCount: chart.keyCount,
          durationMs,
          bpm: chart.bpm,
          difficulty: chart.difficulty,
        },
        false
      ).report,
    [chart.bpm, chart.difficulty, chart.keyCount, chart.notes, durationMs]
  );

  // Per-lane note distribution & chart end timestamp for Right Note Inspector
  const noteStats = useMemo(() => {
    const counts = Array.from({ length: chart.keyCount }, () => 0);
    let lastEndMs = 0;
    for (const n of chart.notes) {
      if (n.lane >= 0 && n.lane < chart.keyCount) {
        counts[n.lane] += 1;
      }
      const end = n.timeMs + (n.durationMs || 0);
      if (end > lastEndMs) lastEndMs = end;
    }
    return {
      laneCounts: counts,
      lastEndMs,
    };
  }, [chart.keyCount, chart.notes]);

  const singleSelectedNote = useMemo(() => {
    if (selectedIds.length !== 1) return null;
    return chart.notes.find((n) => n.id === selectedIds[0]) ?? null;
  }, [chart.notes, selectedIds]);

  const commitNotes = useCallback(
    (next: ChartNote[]) => {
      setUndoStack((prev) => [...prev.slice(-39), chart.notes]);
      setRedoStack([]);
      setChart((prev) => ({ ...prev, notes: next, noteCount: next.length }));
    },
    [chart.notes]
  );

  const undo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prevNotes = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [chart.notes, ...r.slice(0, 39)]);
    setChart((c) => ({ ...c, notes: prevNotes, noteCount: prevNotes.length }));
  }, [chart.notes, undoStack]);

  const redo = useCallback(() => {
    if (redoStack.length === 0) return;
    const nextNotes = redoStack[0];
    setRedoStack((r) => r.slice(1));
    setUndoStack((s) => [...s.slice(-39), chart.notes]);
    setChart((c) => ({ ...c, notes: nextNotes, noteCount: nextNotes.length }));
  }, [chart.notes, redoStack]);

  const copySelected = useCallback(() => {
    if (selectedIds.length === 0) return;
    const picked = chart.notes.filter((n) => selectedIds.includes(n.id));
    setClipboard(picked);
    pushToast('info', `${picked.length}개 노트 복사됨`);
  }, [chart.notes, pushToast, selectedIds]);

  const pasteClipboard = useCallback(() => {
    if (clipboard.length === 0) return;
    const minTime = Math.min(...clipboard.map((n) => n.timeMs));
    const offset = playheadMs - minTime;
    const pasted: ChartNote[] = clipboard.map((n) => ({
      ...n,
      id: uid('cp'),
      timeMs: Math.max(0, Math.round(n.timeMs + offset)),
    }));
    const next = [...chart.notes, ...pasted].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
    commitNotes(next);
    setSelectedIds(pasted.map((p) => p.id));
    pushToast('info', `${pasted.length}개 노트 붙여넣기 완료`);
  }, [chart.notes, clipboard, commitNotes, playheadMs, pushToast]);

  const deleteSelected = useCallback(() => {
    if (selectedIds.length === 0) return;
    if (
      selectedIds.length >= 10 &&
      !window.confirm(
        `선택한 노트 ${selectedIds.length}개를 한 번에 삭제하시겠습니까? (Ctrl+Z로 복구 가능)`
      )
    ) {
      return;
    }
    const sel = new Set(selectedIds);
    commitNotes(chart.notes.filter((n) => !sel.has(n.id)));
    setSelectedIds([]);
  }, [chart.notes, commitNotes, selectedIds]);

  const mirrorNotes = useCallback(() => {
    if (chart.notes.length === 0) return;
    sharedAudioEngine.playClickSfx(false);
    const selSet = new Set(selectedIds);
    const targetSelectionOnly = selSet.size > 0;
    const next = chart.notes
      .map((n) =>
        !targetSelectionOnly || selSet.has(n.id)
          ? { ...n, lane: Math.max(0, chart.keyCount - 1 - n.lane) }
          : n
      )
      .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
    commitNotes(next);
    pushToast(
      'info',
      targetSelectionOnly
        ? `선택한 노트 ${selSet.size}개를 좌우 반전했습니다`
        : '전체 채보를 좌우 반전(Mirror)했습니다'
    );
  }, [chart.keyCount, chart.notes, commitNotes, pushToast, selectedIds]);

  const shiftNotesTiming = useCallback(
    (deltaMs: number) => {
      if (chart.notes.length === 0 || deltaMs === 0) return;
      sharedAudioEngine.playClickSfx(false);
      const selSet = new Set(selectedIds);
      const targetSelectionOnly = selSet.size > 0;
      const maxEndMs = Math.max(500, durationMs - 60);
      const next = chart.notes
        .map((n) => {
          if (targetSelectionOnly && !selSet.has(n.id)) return n;
          const shifted = Math.max(0, Math.min(maxEndMs - 20, Math.round(n.timeMs + deltaMs)));
          if (n.type === 'hold' && n.durationMs > 0) {
            const clippedDur = Math.min(n.durationMs, maxEndMs - shifted);
            return clippedDur >= 160
              ? { ...n, timeMs: shifted, durationMs: Math.round(clippedDur) }
              : { ...n, timeMs: shifted, durationMs: 0, type: 'tap' as const };
          }
          return { ...n, timeMs: shifted };
        })
        .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
      commitNotes(next);
    },
    [chart.notes, commitNotes, durationMs, selectedIds]
  );

  // Debounced automatic draft protection
  useEffect(() => {
    if (tab !== 'editor' || chart.notes.length === 0) return;
    const timer = window.setTimeout(() => {
      const snapshot: Chart = {
        ...chart,
        creatorId: user?.id ?? 'local-guest',
        creatorName: profile.username,
        noteCount: chart.notes.length,
      };
      setDrafts(saveDraftChart(snapshot));
      const nowStr = new Date().toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setAutoSaveStatus(`자동 저장됨 · ${nowStr}`);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [chart, profile.username, tab, user?.id]);

  // Editor keyboard shortcuts
  useEffect(() => {
    if (tab !== 'editor') return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        copySelected();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        pasteClipboard();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.length > 0) {
          e.preventDefault();
          deleteSelected();
        }
      } else if (e.key === '1') setTool('select');
      else if (e.key === '2') setTool('tap');
      else if (e.key === '3') setTool('hold');
      else if (e.key === '4') setTool('erase');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [copySelected, deleteSelected, pasteClipboard, redo, selectedIds.length, tab, undo]);

  // Preview audio loop
  const stopPreview = useCallback(() => {
    setPreviewPlaying(false);
    audioEngineRef.current?.stop();
    if (previewRafRef.current !== null) {
      cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = null;
    }
  }, []);

  const togglePreview = () => {
    if (previewPlaying) {
      stopPreview();
      return;
    }
    const eng = audioEngineRef.current ?? new BeatverseAudioEngine();
    audioEngineRef.current = eng;
    eng.setVolumes(settings.musicVolume, settings.sfxVolume);
    setPreviewPlaying(true);

    const anchorPerf = performance.now();
    const anchorMs = playheadMs >= durationMs - 200 ? 0 : playheadMs;
    if (playheadMs >= durationMs - 200) setPlayheadMs(0);

    if (customBuffer) {
      eng.startAudioBuffer(customBuffer, chart.startTimeSec + anchorMs / 1000);
    } else if (chart.song?.synthSpec) {
      eng.startSynth(chart.song.synthSpec, chart.startTimeSec + anchorMs / 1000);
    }

    const playedIds = new Set<string>();
    const loop = () => {
      const nowMs =
        customBuffer || chart.song?.synthSpec
          ? Math.max(0, (eng.getCurrentTimeSec() - chart.startTimeSec) * 1000)
          : anchorMs + (performance.now() - anchorPerf);
      setPlayheadMs(nowMs);
      for (const n of chart.notes) {
        if (!playedIds.has(n.id) && n.timeMs <= nowMs && n.timeMs >= nowMs - 40) {
          playedIds.add(n.id);
          eng.playClickSfx();
        }
      }
      if (nowMs >= durationMs) {
        stopPreview();
        return;
      }
      previewRafRef.current = requestAnimationFrame(loop);
    };
    previewRafRef.current = requestAnimationFrame(loop);
  };

  useEffect(() => {
    return () => {
      stopPreview();
      audioEngineRef.current?.dispose();
    };
  }, [stopPreview]);

  const handleTapBpm = () => {
    const now = performance.now();
    const recent = tapTimesRef.current.filter((t) => now - t < 4000);
    recent.push(now);
    tapTimesRef.current = recent.slice(-8);
    if (recent.length >= 2) {
      const diffs: number[] = [];
      for (let i = 1; i < recent.length; i++) diffs.push(recent[i] - recent[i - 1]);
      const avgMs = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      const bpm = Math.round(60000 / avgMs);
      if (bpm >= 40 && bpm <= 300) {
        setChart((c) => ({ ...c, bpm }));
      }
    }
  };

  const launchEditorTestPlay = () => {
    stopPreview();
    const ytId =
      chart.youtubeId ||
      (chart.youtubeUrl ? extractYouTubeId(chart.youtubeUrl) ?? undefined : undefined);
    setHasTestPlayed(true);
    onTestPlay(
      {
        ...chart,
        youtubeId: ytId,
        noteCount: chart.notes.length,
      },
      customBuffer
    );
  };

  const handleLoadYoutube = async () => {
    if (!chart.youtubeUrl) return;
    try {
      const meta = await fetchYouTubeMetadata(chart.youtubeUrl);
      setChart((prev) => ({
        ...prev,
        youtubeId: meta.videoId,
        youtubeUrl: meta.watchUrl,
        thumbnailUrl: meta.thumbnailUrl,
        title: prev.title === '새 리듬게임 맵' ? meta.title : prev.title,
        song: {
          id: prev.songId,
          title: prev.title === '새 리듬게임 맵' ? meta.title : prev.title,
          artist: meta.authorName,
          coverUrl: meta.thumbnailUrl,
          youtubeUrl: meta.watchUrl,
          youtubeId: meta.videoId,
          durationSec: Math.max(10, prev.endTimeSec - prev.startTimeSec),
          bpm: prev.bpm,
          tags: prev.tags,
          createdAt: prev.createdAt,
        },
      }));
      pushToast('success', 'YouTube 영상 메타데이터 연결 완료', meta.title);
    } catch (err) {
      pushToast('error', 'YouTube 링크 오류', err instanceof Error ? err.message : undefined);
    }
  };

  const handleAudioImport = async (file: File | null) => {
    if (!file) return;
    try {
      const { buffer, summary } = await analyzeAudioFile(file);
      setCustomBuffer(buffer);
      setChart((prev) => ({
        ...prev,
        bpm: summary.estimatedBpm,
        endTimeSec: Math.max(prev.startTimeSec + 5, Math.round(summary.durationSec)),
      }));
      pushToast(
        'success',
        '오디오 불러오기 및 BPM 자동 추정 완료',
        `추정 BPM: ${summary.estimatedBpm} · 길이: ${Math.round(summary.durationSec)}초`
      );
    } catch (err) {
      pushToast('error', '오디오 분석 실패', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSaveDraft = () => {
    const updated: Chart = {
      ...chart,
      creatorId: user?.id ?? 'local-guest',
      creatorName: profile.username,
      tags: tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      noteCount: chart.notes.length,
      youtubeId: chart.youtubeUrl
        ? extractYouTubeId(chart.youtubeUrl) ?? undefined
        : chart.youtubeId,
    };
    const nextList = saveDraftChart(updated);
    setDrafts(nextList);
    setChart(updated);
    pushToast(
      'success',
      '임시 저장 완료 (로컬 저장소)',
      `${updated.title} (${updated.notes.length} 노트)`
    );
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(chart, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${
      chart.title.replace(/[^a-zA-Z0-9가-힣_-]/g, '_') || 'beatverse_chart'
    }.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const applyImportedChart = useCallback(
    (imported: Chart) => {
      stopPreview();
      const savedList = saveDraftChart(imported);
      setDrafts(savedList);
      setChart(imported);
      setCustomBuffer(null);
      setTagsInput((imported.tags ?? []).join(', '));
      setUndoStack([]);
      setRedoStack([]);
      setSelectedIds([]);
      setPlayheadMs(0);
      setTab('editor');
      pushToast(
        'success',
        'JSON 채보를 스튜디오로 불러왔습니다',
        `${imported.title} · ${imported.keyCount}K · 노트 ${imported.notes.length}개`
      );
    },
    [pushToast, stopPreview]
  );

  const handleAutoRepair = () => {
    const res = validateAndRepairChart(
      chart.notes,
      { keyCount: chart.keyCount, durationMs, bpm: chart.bpm, difficulty: chart.difficulty },
      true
    );
    commitNotes(res.notes);
    pushToast(
      'success',
      '자동 채보 검증 및 보정 완료',
      `${res.report.repairedCount}건 보정 · 품질 점수 ${res.report.score}/100`
    );
  };

  const handlePublish = async (meta: {
    title: string;
    description: string;
    visibility: Visibility;
    levelRating: number;
    thumbnailUrl: string;
    versionSummary: string;
  }) => {
    if (!user) throw new Error('로그인이 필요합니다.');
    const prepared: Chart = {
      ...chart,
      ...meta,
      tags: tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      noteCount: chart.notes.length,
    };
    const published = await publishChartToSupabase(prepared, user.id, meta.versionSummary);
    setChart(published);
    pushToast('success', '커뮤니티에 게시되었습니다!', published.title);
    onPublished(published);
  };

  return (
    <div
      className="relative space-y-5"
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.items || []).some((it) => it.kind === 'file')) {
          e.preventDefault();
          setStudioDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setStudioDragOver(false);
      }}
      onDrop={(e) => {
        setStudioDragOver(false);
        const file = e.dataTransfer.files?.[0] ?? null;
        if (file && (file.name.toLowerCase().endsWith('.json') || file.type.includes('json'))) {
          e.preventDefault();
          setDroppedJsonFile(file);
          setJsonImportOpen(true);
        }
      }}
    >
      {studioDragOver && !jsonImportOpen && (
        <div className="pointer-events-none fixed inset-4 z-40 flex items-center justify-center rounded-3xl border-2 border-dashed border-[var(--bv-primary)] bg-[#050811]/85 backdrop-blur-md">
          <div className="bv-glass flex items-center gap-3 rounded-2xl px-6 py-4 text-sm font-bold text-white shadow-2xl">
            <FileJson className="h-6 w-6 text-[var(--bv-primary)]" />
            <span>여기에 .json 채보 파일을 놓아 스튜디오 에디터로 바로 불러오기</span>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TOP WORKSTATION HEADER BAR (Rhythm Plus V2 Studio Header)             */}
      {/* ===================================================================== */}
      <div className="bv-glass flex flex-col gap-3 rounded-2xl px-4 py-3 xl:flex-row xl:items-center xl:justify-between">
        {/* Left: Mode Switcher Capsule */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 pr-1">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/[0.06] text-white/80">
              <Wrench className="h-4 w-4" />
            </div>
            <span className="text-sm font-extrabold tracking-tight text-white">스튜디오</span>
          </div>

          <div className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-black/40 p-1">
            {(
              [
                { id: 'ai', label: '자동 생성', icon: Cpu },
                { id: 'editor', label: '채보 에디터', icon: Music2 },
                { id: 'drafts', label: `임시 저장 (${drafts.length})`, icon: FolderOpen },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    stopPreview();
                    sharedAudioEngine.playClickSfx(false);
                    setTab(t.id);
                  }}
                  className={cn(
                    'relative flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition',
                    active ? 'text-white' : 'text-white/55 hover:text-white'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="studio-mode-pill"
                      transition={SPRING_CHEWY}
                      className="absolute inset-0 rounded-full border border-white/22 bg-white/[0.1]"
                    />
                  )}
                  <Icon className="relative z-10 h-3.5 w-3.5" />
                  <span className="relative z-10">{t.label}</span>
                  {t.id === 'ai' && aiGenerating && (
                    <span className="relative z-10 inline-flex items-center gap-1 rounded-full bg-white/10 px-1.5 py-0.5 font-display text-[10px] font-bold text-white bv-tabular">
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      {aiGenProgress}%
                    </span>
                  )}
                  {t.id === 'ai' && !aiGenerating && aiHasUnreadResult && (
                    <span className="relative z-10 h-1.5 w-1.5 rounded-full bg-[#34D399]" />
                  )}
                  {t.id === 'ai' && !aiGenerating && !aiHasUnreadResult && aiHasUnreadError && (
                    <span className="relative z-10 h-1.5 w-1.5 rounded-full bg-[#F43F5E]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Center (Editor mode): Floating Tool Capsule */}
        {tab === 'editor' && (
          <div className="inline-flex flex-wrap items-center gap-1 self-start rounded-full border border-white/12 bg-black/45 p-1 xl:self-center">
            {(
              [
                { id: 'select', label: '선택', shortcut: '1', icon: MousePointer2 },
                { id: 'tap', label: '노트', shortcut: '2', icon: PlusSquare },
                { id: 'hold', label: '롱노트', shortcut: '3', icon: PlusSquare },
                { id: 'erase', label: '지우개', shortcut: '4', icon: Eraser },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = tool === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    sharedAudioEngine.playClickSfx(false);
                    setTool(t.id);
                  }}
                  className={cn(
                    'relative inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition',
                    active ? 'text-white' : 'text-white/55 hover:text-white'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="studio-tool-pill"
                      transition={SPRING_CHEWY}
                      className="absolute inset-0 rounded-full border border-[var(--bv-primary)]/50 bg-[var(--bv-primary)]/20"
                    />
                  )}
                  <Icon className="relative z-10 h-3.5 w-3.5 text-[var(--bv-primary)]" />
                  <span className="relative z-10">{t.label}</span>
                  <span className="relative z-10 hidden font-mono text-[10px] text-white/45 sm:inline">
                    {t.shortcut}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Right: Undo/Redo + JSON Import + Save + Test + Publish */}
        <div className="flex flex-wrap items-center gap-1.5">
          {tab === 'editor' && (
            <>
              <Button
                size="icon"
                variant="ghost"
                aria-label="실행 취소"
                title="실행 취소 (Ctrl+Z)"
                onClick={undo}
                disabled={undoStack.length === 0}
              >
                <Undo2 className="h-4 w-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label="다시 실행"
                title="다시 실행 (Ctrl+Y)"
                onClick={redo}
                disabled={redoStack.length === 0}
              >
                <Redo2 className="h-4 w-4" />
              </Button>
              {autoSaveStatus && (
                <span className="hidden px-1.5 text-[11px] font-semibold text-[#34D399] 2xl:inline bv-tabular">
                  ✓ {autoSaveStatus}
                </span>
              )}
            </>
          )}

          <Button
            size="sm"
            variant="secondary"
            icon={<FileJson className="h-3.5 w-3.5 text-[var(--bv-primary)]" />}
            onClick={() => {
              setDroppedJsonFile(null);
              setJsonImportOpen(true);
            }}
          >
            JSON 불러오기
          </Button>

          {tab === 'editor' && (
            <>
              <Button
                size="sm"
                variant="secondary"
                icon={<Save className="h-3.5 w-3.5" />}
                onClick={handleSaveDraft}
              >
                저장
              </Button>
              <Button
                size="sm"
                variant="play"
                icon={<Play className="h-3.5 w-3.5 fill-current" />}
                onClick={launchEditorTestPlay}
              >
                테스트
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon={<Upload className="h-3.5 w-3.5" />}
                onClick={() => setPublishOpen(true)}
              >
                게시하기
              </Button>
            </>
          )}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: GEMINI AI & DSP AUTO GENERATOR                                 */}
      {/* ===================================================================== */}
      {tab === 'ai' && (
        <AiGeneratorPanel
          onApplyToEditor={(payload) => {
            const nextChart: Chart = {
              ...createBlankChart(),
              title: payload.title,
              bpm: payload.bpm,
              endTimeSec: Math.max(10, Math.round(payload.durationSec)),
              keyCount: payload.keyCount,
              difficulty: payload.difficulty,
              source: payload.source,
              youtubeUrl: payload.youtubeUrl,
              youtubeId: payload.youtubeId,
              thumbnailUrl:
                payload.thumbnailUrl ||
                generateCoverDataUrl(payload.title, '#38BDF8', '#C084FC'),
              notes: payload.notes,
              noteCount: payload.notes.length,
              song: {
                id: uid('song'),
                title: payload.title,
                artist: payload.artist,
                coverUrl:
                  payload.thumbnailUrl ||
                  generateCoverDataUrl(payload.title, '#38BDF8', '#C084FC'),
                youtubeUrl: payload.youtubeUrl,
                youtubeId: payload.youtubeId,
                durationSec: payload.durationSec,
                bpm: payload.bpm,
                tags: [payload.source, payload.difficulty],
                createdAt: new Date().toISOString(),
              },
            };
            setChart(nextChart);
            setCustomBuffer(payload.audioBuffer ?? null);
            setTagsInput(nextChart.tags.join(', '));
            setUndoStack([]);
            setRedoStack([]);
            setTab('editor');
            pushToast('success', '생성된 채보를 3패널 에디터로 불러왔습니다');
          }}
          onTestPlay={(payload) => {
            const tempChart: Chart = {
              ...createBlankChart(),
              title: payload.title,
              bpm: payload.bpm,
              endTimeSec: Math.max(10, Math.round(payload.durationSec)),
              keyCount: payload.keyCount,
              difficulty: payload.difficulty,
              source: payload.source,
              youtubeUrl: payload.youtubeUrl,
              youtubeId: payload.youtubeId,
              thumbnailUrl:
                payload.thumbnailUrl ||
                generateCoverDataUrl(payload.title, '#38BDF8', '#C084FC'),
              notes: payload.notes,
              noteCount: payload.notes.length,
              song: {
                id: uid('song'),
                title: payload.title,
                artist: payload.artist,
                coverUrl: payload.thumbnailUrl || '',
                youtubeUrl: payload.youtubeUrl,
                youtubeId: payload.youtubeId,
                durationSec: payload.durationSec,
                bpm: payload.bpm,
                tags: [],
                createdAt: new Date().toISOString(),
              },
            };
            setHasTestPlayed(true);
            stopPreview();
            onTestPlay(tempChart, payload.audioBuffer);
          }}
        />
      )}

      {/* ===================================================================== */}
      {/* TAB 2: SAVED DRAFTS                                                   */}
      {/* ===================================================================== */}
      {tab === 'drafts' && (
        <div className="space-y-4">
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="secondary"
              icon={<FileJson className="h-3.5 w-3.5 text-[var(--bv-primary)]" />}
              onClick={() => {
                setDroppedJsonFile(null);
                setJsonImportOpen(true);
              }}
            >
              JSON 파일 업로드
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setChart(createBlankChart());
                setCustomBuffer(null);
                setTab('editor');
              }}
            >
              새 맵 만들기
            </Button>
          </div>
          {drafts.length === 0 ? (
            <Card className="p-10 text-center text-sm text-white/60">
              아직 로컬에 임시 저장된 맵이 없습니다.
            </Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {drafts.map((d) => (
                <Card key={d.id} hoverable className="flex flex-col justify-between gap-3 p-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <DifficultyBadge difficulty={d.difficulty} rating={d.levelRating} />
                      <SourceBadge source={d.source} />
                      <span className="font-display text-xs font-bold text-[var(--bv-primary)]">
                        {d.keyCount}K
                      </span>
                    </div>
                    <h3 className="mt-2 truncate text-base font-bold text-white">{d.title}</h3>
                    <p className="text-xs text-white/60 bv-tabular">
                      {d.bpm} BPM · 노트 {d.notes.length}개
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      className="flex-1"
                      icon={<FolderOpen className="h-3.5 w-3.5" />}
                      onClick={() => {
                        setChart(structuredClone(d));
                        setCustomBuffer(null);
                        setTagsInput((d.tags ?? []).join(', '));
                        setTab('editor');
                      }}
                    >
                      열기
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<Copy className="h-3.5 w-3.5" />}
                      onClick={() => {
                        const dup = {
                          ...structuredClone(d),
                          id: uid('draft'),
                          title: `${d.title} (복사본)`,
                        };
                        setDrafts(saveDraftChart(dup));
                        pushToast('success', '맵을 복제했습니다');
                      }}
                    >
                      복제
                    </Button>
                    <Button
                      size="icon"
                      variant="danger"
                      aria-label="삭제"
                      onClick={() => setDrafts(deleteDraftChart(d.id))}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: 3-PANEL PRO CHART WORKSTATION + BOTTOM TRANSPORT SCRUBBER      */}
      {/* ===================================================================== */}
      {tab === 'editor' && (
        <div className="space-y-4">
          <div className="grid items-start gap-4 xl:grid-cols-12">
            {/* --------------------------------------------------------------- */}
            {/* LEFT PANEL (3 cols): Audio Source & Song Metadata               */}
            {/* --------------------------------------------------------------- */}
            <Card className="space-y-3.5 p-4 xl:col-span-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-white">음원 및 곡 설정</h2>
                <SourceBadge source={chart.source} />
              </div>

              {/* YouTube Source Box */}
              <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-black/35 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-bold text-white/85">
                    <Youtube className="h-3.5 w-3.5 text-[#FB7185]" /> YouTube 음원 / BGA
                  </span>
                  {chart.youtubeId && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#34D399]">
                      <CheckCircle2 className="h-3 w-3" /> 연결됨
                    </span>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={chart.youtubeUrl || ''}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const extracted = extractYouTubeId(raw);
                      setChart((c) => ({
                        ...c,
                        youtubeUrl: raw,
                        youtubeId: extracted ?? undefined,
                        thumbnailUrl: extracted
                          ? getYouTubeThumbnailUrl(extracted, 'hq')
                          : c.thumbnailUrl,
                      }));
                    }}
                    placeholder="YouTube URL 또는 영상 ID..."
                    className="min-w-0 flex-1 rounded-xl border border-white/12 bg-black/45 px-2.5 py-1.5 text-xs text-white outline-none focus:border-[var(--bv-primary)]"
                  />
                  <Button size="sm" variant="secondary" onClick={handleLoadYoutube}>
                    연결
                  </Button>
                </div>
                {chart.youtubeId && (
                  <div className="overflow-hidden rounded-xl border border-white/10">
                    <img
                      src={getYouTubeThumbnailUrl(chart.youtubeId, 'hq')}
                      alt="YouTube 배경 미리보기"
                      className="h-20 w-full object-cover"
                    />
                  </div>
                )}
              </div>

              <label className="block space-y-1 text-xs">
                <span className="text-white/60">로컬 오디오 파일 (BPM 자동 추정)</span>
                <input
                  type="file"
                  accept="audio/*"
                  onChange={(e) => handleAudioImport(e.target.files?.[0] ?? null)}
                  className="w-full text-[11px] text-white/65 file:mr-2 file:rounded-lg file:border-0 file:bg-[var(--bv-primary)]/18 file:px-2.5 file:py-1 file:text-xs file:font-bold file:text-[var(--bv-primary)]"
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-white/60">맵 제목</span>
                <input
                  value={chart.title}
                  onChange={(e) => setChart((c) => ({ ...c, title: e.target.value }))}
                  className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-xs font-semibold text-white outline-none focus:border-[var(--bv-primary)]"
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-white/60">아티스트</span>
                <input
                  value={chart.song?.artist || ''}
                  onChange={(e) =>
                    setChart((c) => ({
                      ...c,
                      song: {
                        ...(c.song ?? {
                          id: c.songId,
                          title: c.title,
                          artist: '',
                          coverUrl: c.thumbnailUrl,
                          durationSec: c.endTimeSec - c.startTimeSec,
                          bpm: c.bpm,
                          tags: c.tags,
                          createdAt: c.createdAt,
                        }),
                        artist: e.target.value,
                      },
                    }))
                  }
                  className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-[var(--bv-primary)]"
                />
              </label>

              <div className="space-y-1.5 text-xs">
                <span className="text-white/60">BPM</span>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={40}
                    max={300}
                    value={chart.bpm}
                    onChange={(e) =>
                      setChart((c) => ({ ...c, bpm: Number(e.target.value) || 120 }))
                    }
                    className="min-w-0 flex-1 rounded-xl border border-white/12 bg-black/40 px-3 py-1.5 font-display text-sm font-bold text-white"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Hand className="h-3.5 w-3.5" />}
                    onClick={handleTapBpm}
                  >
                    박자 탭
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5 text-xs">
                <span className="text-white/60">난이도 & 키 모드</span>
                <div className="grid grid-cols-4 gap-1">
                  {(['easy', 'normal', 'hard', 'expert'] as DifficultyKey[]).map((d) => {
                    const meta = DIFFICULTY_META[d];
                    const active = chart.difficulty === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setChart((c) => ({ ...c, difficulty: d }))}
                        style={{
                          borderColor: active ? meta.color : undefined,
                          backgroundColor: active ? meta.bg : undefined,
                          color: active ? meta.color : undefined,
                        }}
                        className={cn(
                          'rounded-lg border py-1.5 text-[11px] font-bold transition',
                          !active && 'border-white/10 bg-black/35 text-white/60'
                        )}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-4 gap-1 pt-1">
                  {KEY_COUNT_OPTIONS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setChart((c) => ({ ...c, keyCount: k }))}
                      className={cn(
                        'rounded-lg border py-1.5 font-display text-[11px] font-bold transition',
                        chart.keyCount === k
                          ? 'border-[var(--bv-primary)] bg-[var(--bv-primary)]/18 text-[var(--bv-primary)]'
                          : 'border-white/10 bg-black/35 text-white/60'
                      )}
                    >
                      {k}K
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="space-y-1">
                  <span className="text-white/60">시작 (초)</span>
                  <input
                    type="number"
                    min={0}
                    value={chart.startTimeSec}
                    onChange={(e) =>
                      setChart((c) => ({
                        ...c,
                        startTimeSec: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full rounded-xl border border-white/12 bg-black/40 px-2.5 py-1.5 font-display text-xs text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-white/60">종료 (초)</span>
                  <input
                    type="number"
                    min={5}
                    value={chart.endTimeSec}
                    onChange={(e) =>
                      setChart((c) => ({
                        ...c,
                        endTimeSec: Math.max(c.startTimeSec + 5, Number(e.target.value) || 60),
                      }))
                    }
                    className="w-full rounded-xl border border-white/12 bg-black/40 px-2.5 py-1.5 font-display text-xs text-white"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-xs">
                <span className="text-white/60">태그 (쉼표 구분)</span>
                <input
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="kpop, synth, 4k"
                  className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-1.5 text-xs text-white"
                />
              </label>
            </Card>

            {/* --------------------------------------------------------------- */}
            {/* CENTER STAGE (6 cols): Theater Note Highway + Shortcut Legend   */}
            {/* --------------------------------------------------------------- */}
            <div className="relative overflow-hidden rounded-3xl border border-white/12 bg-[#03050A] p-3 shadow-2xl xl:col-span-6">
              <TimelineCanvas
                notes={chart.notes}
                selectedIds={selectedIds}
                keyCount={chart.keyCount}
                keyBindings={settings.keyBindings[chart.keyCount]}
                bpm={chart.bpm}
                durationMs={durationMs}
                snapDiv={snapDiv}
                zoomPxPerSec={zoomPxPerSec}
                playheadMs={playheadMs}
                tool={tool}
                onNotesChange={commitNotes}
                onSelectChange={setSelectedIds}
                onSeek={(t) => setPlayheadMs(t)}
              />

              {/* Bottom-Left Translucent Shortcut Overlay (Rhythm Plus V2 Studio style) */}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-2 text-[11px] text-white/50">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>클릭: 배치 / 선택</span>
                  <span>Shift+클릭: 강조 / 다중 선택</span>
                  <span>드래그: 롱노트 / 이동</span>
                  <span>우클릭: 즉시 삭제</span>
                </div>
                <span className="font-mono text-[10px] text-white/40">Ctrl+Z · Y · C · V</span>
              </div>
            </div>

            {/* --------------------------------------------------------------- */}
            {/* RIGHT PANEL (3 cols): Note Inspector, Pattern Tools & QA        */}
            {/* --------------------------------------------------------------- */}
            <div className="space-y-3.5 xl:col-span-3">
              {/* 1. Note Info & Pattern Transform Card */}
              <Card className="space-y-3.5 p-4">
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-white">
                    <Music2 className="h-4 w-4 text-[var(--bv-primary)]" />
                    노트 정보
                  </h2>
                  <span className="rounded-full bg-white/[0.07] px-2.5 py-0.5 font-display text-[10px] font-bold text-white/75 bv-tabular">
                    선택 {selectedIds.length}개
                  </span>
                </div>

                {/* Single Note Precision Editor or Summary */}
                <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-black/35 p-3 text-xs bv-tabular">
                  {singleSelectedNote ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-bold text-[var(--bv-gold)]">
                        <span>선택된 단일 노트 편집</span>
                        <span>{singleSelectedNote.type === 'hold' ? '롱노트' : '일반 노트'}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-0.5 text-[11px]">
                          <span className="text-white/55">타이밍 (ms)</span>
                          <input
                            type="number"
                            min={0}
                            value={Math.round(singleSelectedNote.timeMs)}
                            onChange={(e) => {
                              const nextMs = Math.max(0, Number(e.target.value) || 0);
                              commitNotes(
                                chart.notes
                                  .map((n) =>
                                    n.id === singleSelectedNote.id ? { ...n, timeMs: nextMs } : n
                                  )
                                  .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane)
                              );
                            }}
                            className="w-full rounded-lg border border-white/12 bg-black/50 px-2 py-1 font-display text-xs text-white"
                          />
                        </label>
                        <label className="space-y-0.5 text-[11px]">
                          <span className="text-white/55">레인 (1~{chart.keyCount})</span>
                          <input
                            type="number"
                            min={1}
                            max={chart.keyCount}
                            value={singleSelectedNote.lane + 1}
                            onChange={(e) => {
                              const nextLane = Math.max(
                                0,
                                Math.min(chart.keyCount - 1, (Number(e.target.value) || 1) - 1)
                              );
                              commitNotes(
                                chart.notes
                                  .map((n) =>
                                    n.id === singleSelectedNote.id ? { ...n, lane: nextLane } : n
                                  )
                                  .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane)
                              );
                            }}
                            className="w-full rounded-lg border border-white/12 bg-black/50 px-2 py-1 font-display text-xs text-white"
                          />
                        </label>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-white/55">
                      {selectedIds.length > 1
                        ? `${selectedIds.length}개의 노트가 다중 선택되었습니다.`
                        : '선택 도구(1)로 노트를 클릭하면 정밀 타이밍과 레인을 확인·수정할 수 있습니다.'}
                    </p>
                  )}

                  <div className="space-y-1.5 border-t border-white/[0.07] pt-2 text-[11px]">
                    <div className="flex justify-between">
                      <span className="text-white/55">노트 총 개수</span>
                      <span className="font-display font-bold text-white">
                        {chart.notes.length}개
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-white/55">라인별 분포</span>
                      <span className="font-display font-bold text-[var(--bv-primary)]">
                        {noteStats.laneCounts.join(' - ')}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-white/55">채보 끝 시간</span>
                      <span className="font-display font-bold text-white/90">
                        {formatTimeMs(noteStats.lastEndMs)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 1-Click Pattern Action Grid (Mirror / Copy / Paste / Clear) */}
                <div className="grid grid-cols-2 gap-2">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    transition={SPRING_SNAPPY}
                    disabled={chart.notes.length === 0}
                    onClick={mirrorNotes}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] py-2 text-xs font-bold text-white/85 transition hover:border-white/25 hover:bg-white/[0.1] disabled:opacity-40"
                  >
                    <FlipHorizontal2 className="h-3.5 w-3.5 text-[var(--bv-primary)]" />
                    <span>좌우 반전</span>
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    transition={SPRING_SNAPPY}
                    disabled={selectedIds.length === 0}
                    onClick={copySelected}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] py-2 text-xs font-bold text-white/85 transition hover:border-white/25 hover:bg-white/[0.1] disabled:opacity-40"
                  >
                    <Copy className="h-3.5 w-3.5 text-[var(--bv-secondary)]" />
                    <span>선택 복사</span>
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    transition={SPRING_SNAPPY}
                    disabled={clipboard.length === 0}
                    onClick={pasteClipboard}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] py-2 text-xs font-bold text-white/85 transition hover:border-white/25 hover:bg-white/[0.1] disabled:opacity-40"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5 text-[#34D399]" />
                    <span>붙여넣기</span>
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    transition={SPRING_SNAPPY}
                    disabled={chart.notes.length === 0}
                    onClick={() => {
                      if (
                        chart.notes.length >= 10 &&
                        !window.confirm('모든 노트를 비우시겠습니까? (Ctrl+Z로 복구 가능)')
                      ) {
                        return;
                      }
                      commitNotes([]);
                      setSelectedIds([]);
                      pushToast('info', '모든 노트를 비웠습니다', 'Ctrl+Z로 되돌릴 수 있습니다.');
                    }}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] py-2 text-xs font-bold text-white/75 transition hover:border-[#FB7185]/45 hover:text-[#FB7185] disabled:opacity-40"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>전체 비우기</span>
                  </motion.button>
                </div>

                {/* Quick Sync Timing Nudge inside Studio Inspector */}
                <div className="space-y-1.5 rounded-2xl border border-white/[0.08] bg-black/35 p-2.5 text-[11px]">
                  <div className="flex items-center justify-between text-white/65">
                    <span className="font-bold text-white/85">싱크 일괄 이동</span>
                    <span>
                      {selectedIds.length > 0 ? `선택 ${selectedIds.length}개` : '전체 노트'}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 bv-tabular">
                    {[-50, -15, 15, 50].map((ms) => (
                      <button
                        key={ms}
                        type="button"
                        disabled={chart.notes.length === 0}
                        onClick={() => shiftNotesTiming(ms)}
                        className="rounded-lg border border-white/10 bg-white/[0.05] py-1 font-display text-[10px] font-bold text-white/85 transition hover:border-white/25 hover:bg-white/[0.12] disabled:opacity-40"
                      >
                        {ms > 0 ? `+${ms}` : ms}ms
                      </button>
                    ))}
                  </div>
                </div>
              </Card>

              {/* 2. Automated Quality Inspection Card */}
              <Card className="space-y-3 p-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-sm font-extrabold text-white">
                    <ShieldCheck className="h-4 w-4 text-[#34D399]" />
                    자동 검사
                  </span>
                  <span
                    className={cn(
                      'font-display text-sm font-black bv-tabular',
                      validation.score >= 80
                        ? 'text-[#34D399]'
                        : validation.score >= 55
                          ? 'text-[#FBBF24]'
                          : 'text-[#FB7185]'
                    )}
                  >
                    {validation.score} / 100
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-black/35 p-2.5 text-center text-[11px] bv-tabular">
                  <div>
                    <div className="text-white/50">평균 밀도</div>
                    <div className="font-display font-bold text-white">
                      {validation.densityPerSec.toFixed(1)} NPS
                    </div>
                  </div>
                  <div>
                    <div className="text-white/50">오류</div>
                    <div
                      className={cn(
                        'font-display font-bold',
                        validation.errors.length > 0 ? 'text-[#FB7185]' : 'text-[#34D399]'
                      )}
                    >
                      {validation.errors.length}
                    </div>
                  </div>
                  <div>
                    <div className="text-white/50">경고</div>
                    <div className="font-display font-bold text-[#FBBF24]">
                      {validation.warnings.length}
                    </div>
                  </div>
                </div>

                {(validation.errors.length > 0 || validation.warnings.length > 0) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full"
                    onClick={handleAutoRepair}
                  >
                    겹침 · 범위 오류 자동 보정
                  </Button>
                )}
              </Card>

              {/* 3. JSON & Export Card */}
              <Card className="space-y-2.5 p-4">
                <div className="text-xs font-extrabold text-white/85">파일 입출력 & 게시</div>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<FileJson className="h-3.5 w-3.5 text-[var(--bv-primary)]" />}
                    onClick={() => {
                      setDroppedJsonFile(null);
                      setJsonImportOpen(true);
                    }}
                  >
                    JSON 업로드
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Download className="h-3.5 w-3.5" />}
                    onClick={handleExportJson}
                  >
                    JSON 저장
                  </Button>
                </div>
              </Card>
            </div>
          </div>

          {/* ================================================================= */}
          {/* BOTTOM FULL-WIDTH TRANSPORT SCRUBBER BAR (Rhythm Plus V2 style)   */}
          {/* ================================================================= */}
          <div className="sticky bottom-16 z-30 flex flex-col gap-3 rounded-2xl border border-white/14 bg-[#0B1120]/95 px-4 py-3 shadow-[0_-10px_35px_rgba(0,0,0,0.65)] backdrop-blur-2xl md:bottom-3 lg:flex-row lg:items-center">
            {/* Left: Play/Pause + Rewind + Timecode */}
            <div className="flex items-center gap-2.5">
              <motion.button
                type="button"
                whileHover={{ scale: 1.07 }}
                whileTap={{ scale: 0.92 }}
                transition={SPRING_SNAPPY}
                onClick={togglePreview}
                aria-label={previewPlaying ? '미리듣기 정지' : '미리듣기 재생'}
                className={cn(
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition',
                  previewPlaying
                    ? 'bg-[#F43F5E] text-white'
                    : 'bg-white text-[#090B10] hover:bg-white/90'
                )}
              >
                {previewPlaying ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-4 w-4 fill-current" />
                )}
              </motion.button>

              <button
                type="button"
                onClick={() => {
                  stopPreview();
                  setPlayheadMs(0);
                }}
                title="처음으로 (00:00)"
                aria-label="처음으로 이동"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/[0.05] text-white/75 transition hover:bg-white/15 hover:text-white"
              >
                <SkipBack className="h-3.5 w-3.5" />
              </button>

              <div className="font-display text-xs font-bold text-white bv-tabular">
                <span className="text-[var(--bv-primary)]">{formatTimeMs(playheadMs)}</span>
                <span className="mx-1 text-white/35">/</span>
                <span className="text-white/65">{formatTimeMs(durationMs)}</span>
              </div>
            </div>

            {/* Center: Interactive Timeline Scrubber Slider */}
            <div className="flex flex-1 items-center gap-3">
              <input
                type="range"
                aria-label="타임라인 재생 위치"
                min={0}
                max={durationMs}
                step={10}
                value={Math.min(durationMs, Math.round(playheadMs))}
                onChange={(e) => {
                  if (previewPlaying) stopPreview();
                  setPlayheadMs(Number(e.target.value));
                }}
                className="h-1.5 w-full cursor-pointer accent-[var(--bv-primary)]"
              />
            </div>

            {/* Right: Beat Snap Selector Pills + Zoom Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 lg:justify-end">
              <div className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-black/40 p-0.5">
                {[1, 2, 4, 8, 16].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setSnapDiv(d)}
                    className={cn(
                      'rounded-full px-2.5 py-1 font-display text-[10px] font-bold transition',
                      snapDiv === d
                        ? 'bg-[var(--bv-primary)] text-[#050912]'
                        : 'text-white/55 hover:text-white'
                    )}
                  >
                    1/{d}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1">
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="타임라인 축소"
                  onClick={() => setZoomPxPerSec((z) => Math.max(70, z - 25))}
                >
                  <ZoomOut className="h-4 w-4" />
                </Button>
                <span className="w-11 text-center font-display text-[10px] font-bold text-white/65 bv-tabular">
                  {Math.round((zoomPxPerSec / 145) * 100)}%
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="타임라인 확대"
                  onClick={() => setZoomPxPerSec((z) => Math.min(340, z + 25))}
                >
                  <ZoomIn className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <PublishModal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        chart={chart}
        hasTestPlayed={hasTestPlayed}
        onPublish={handlePublish}
      />

      <JsonImportModal
        open={jsonImportOpen}
        initialFile={droppedJsonFile}
        hasExistingNotes={chart.notes.length > 0}
        creatorId={user?.id ?? 'local-guest'}
        creatorName={profile.username}
        onClose={() => {
          setJsonImportOpen(false);
          setDroppedJsonFile(null);
        }}
        onConfirmImport={applyImportedChart}
        onQuickTestPlay={(imported) => {
          applyImportedChart(imported);
          setHasTestPlayed(true);
          onTestPlay(imported, null);
        }}
      />
    </div>
  );
}
