import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Cpu,
  Download,
  Eraser,
  Eye,
  EyeOff,
  FileAudio,
  FileJson,
  Film,
  FlipHorizontal2,
  FolderOpen,
  Grid,
  Hand,
  HelpCircle,
  History,
  Layers,
  Loader2,
  MousePointer2,
  Music2,
  Pause,
  Play,
  PlusSquare,
  Radio,
  Redo2,
  RotateCcw,
  Save,
  ShieldCheck,
  SkipBack,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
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
import { BeatverseAudioEngine, sharedAudioEngine, unlockGlobalMobileAudio } from '../lib/audioSynth';
import { useDeviceMode } from '../lib/device';
import { validateAndRepairChart } from '../lib/chartValidator';
import { deleteDraftChart, loadDraftCharts, saveDraftChart } from '../lib/localStore';
import {
  captureVideoPoster,
  LOCAL_MEDIA_ACCEPT,
  probeLocalMediaElement,
  resolveChartMediaAsset,
  type LocalMediaAsset,
} from '../lib/localMedia';
import { loadCachedMedia, saveCachedMedia } from '../lib/mediaCache';
import { uploadChartMediaApi } from '../services/apiClient';
import { SPRING_SNAPPY } from '../lib/motion';
import {
  buildPlaytestChartFromPosition,
  EDITOR_PLAYBACK_RATES,
  EDITOR_SNAP_DIVISORS,
  extractWaveformPeaks,
  isLinkedNewDifficultyDraft,
  quantizeNotesToGrid,
  snapTimeMs,
} from '../lib/studioEditor';
import { extractYouTubeId, fetchYouTubeMetadata, getYouTubeThumbnailUrl } from '../lib/youtube';
import {
  isPlaceholderSongTitle,
  resolveSongMainTitle,
  stripAudioExtension,
} from '../lib/songTitle';
import { fetchChartVersions, publishChartToSupabase } from '../services/repository';
import { cn, formatTime, formatTimeMs, generateCoverDataUrl, uid } from '../lib/utils';
import type { ChartVersionItem } from '../types/database';
import type { Chart, ChartNote, DifficultyKey, Visibility } from '../types/game';
import { YouTubeBackground, type YouTubePlayerHandle } from '../components/game/YouTubeBackground';
import {
  AiGeneratorPanel,
  type AiGeneratedChartPayload,
} from '../components/studio/AiGeneratorPanel';
import { EditorShortcutsModal } from '../components/studio/EditorShortcutsModal';
import { JsonImportModal } from '../components/studio/JsonImportModal';
import { PublishModal } from '../components/studio/PublishModal';
import { StudioManagePanel } from '../components/studio/StudioManagePanel';
import {
  TimelineCanvas,
  type EditorTool,
  type TimelineContextAction,
} from '../components/studio/TimelineCanvas';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DifficultyBadge, SourceBadge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { SlidingHighlight } from '../components/ui/SlidingHighlight';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  onOpenSongDetail,
  onCatalogChanged,
  onPublished,
}: {
  initialChart?: Chart | null;
  aiTabNonce?: number;
  onConsumeInitialChart?: () => void;
  onTestPlay: (
    chart: Chart,
    audioBuffer?: AudioBuffer | null,
    localMedia?: LocalMediaAsset | null
  ) => void;
  onOpenSongDetail?: (chart: Chart) => void;
  onCatalogChanged?: () => void;
  onPublished: (chart: Chart) => void;
}) {
  const { user, session, profile } = useAuth();
  const { settings } = useSettings();
  const { pushToast } = useToast();
  const { isMobileUi } = useDeviceMode();
  const {
    generating: aiGenerating,
    genProgress: aiGenProgress,
    hasUnreadResult: aiHasUnreadResult,
    hasUnreadError: aiHasUnreadError,
    targetSongContext: aiTargetSongContext,
    prepareForExistingSong: prepareAiForExistingSong,
    clearTargetSongContext: clearAiTargetSongContext,
  } = useAiGeneration();

  const [tab, setTab] = useState<'manage' | 'ai' | 'editor' | 'drafts'>(
    initialChart ? 'editor' : aiTabNonce > 0 ? 'ai' : 'manage'
  );
  const [manageRefreshSignal, setManageRefreshSignal] = useState(0);
  const [chart, setChart] = useState<Chart>(() =>
    initialChart ? structuredClone(initialChart) : createBlankChart()
  );
  const [drafts, setDrafts] = useState<Chart[]>(() => loadDraftCharts());
  const [customBuffer, setCustomBuffer] = useState<AudioBuffer | null>(null);
  const [customMedia, setCustomMedia] = useState<LocalMediaAsset | null>(null);
  const [importingAudio, setImportingAudio] = useState(false);
  const [localVideoVisible, setLocalVideoVisible] = useState(true);
  const tapTimesRef = useRef<number[]>([]);

  // Undo / Redo history for notes
  const [undoStack, setUndoStack] = useState<ChartNote[][]>([]);
  const [redoStack, setRedoStack] = useState<ChartNote[][]>([]);
  const [clipboard, setClipboard] = useState<ChartNote[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Rhythm Plus V2 Editor Controls
  const [tool, setTool] = useState<EditorTool>('tap');
  const [snapDiv, setSnapDiv] = useState<number>(4);
  const [gridOffsetMs, setGridOffsetMs] = useState<number>(0);
  const [zoomPxPerSec, setZoomPxPerSec] = useState(145);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [metronomeEnabled, setMetronomeEnabled] = useState<boolean>(false);
  const [hitsoundEnabled, setHitsoundEnabled] = useState<boolean>(true);
  const [ytVideoVisible, setYtVideoVisible] = useState<boolean>(true);

  // Live Record Mode state
  const [recordMode, setRecordMode] = useState<boolean>(false);
  const [recordAutoSnap, setRecordAutoSnap] = useState<boolean>(true);
  const [pressedLanes, setPressedLanes] = useState<number[]>([]);
  const [recordingHolds, setRecordingHolds] = useState<{ lane: number; startMs: number }[]>([]);

  // Modals & status
  const [hasTestPlayed, setHasTestPlayed] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [jsonImportOpen, setJsonImportOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [editorVersionsOpen, setEditorVersionsOpen] = useState(false);
  const [editorVersions, setEditorVersions] = useState<ChartVersionItem[]>([]);
  const [editorVersionsLoading, setEditorVersionsLoading] = useState(false);
  const [droppedJsonFile, setDroppedJsonFile] = useState<File | null>(null);
  const [studioDragOver, setStudioDragOver] = useState(false);
  const [tagsInput, setTagsInput] = useState((chart.tags ?? []).join(', '));
  const [autoSaveStatus, setAutoSaveStatus] = useState<string>('');

  // Refs for jitter-free 60fps playback, YouTube sync, local MP4 sync & live recording
  const audioEngineRef = useRef<BeatverseAudioEngine | null>(null);
  const ytPlayerRef = useRef<YouTubePlayerHandle | null>(null);
  const localMediaElRef = useRef<HTMLVideoElement | null>(null);
  const ownedObjectUrlRef = useRef<string | null>(null);
  const mediaLoadSeqRef = useRef(0);
  const customBufferRef = useRef<AudioBuffer | null>(null);
  customBufferRef.current = customBuffer;
  const customMediaRef = useRef<LocalMediaAsset | null>(null);
  customMediaRef.current = customMedia;
  const previewRafRef = useRef<number | null>(null);
  const playheadMsRef = useRef<number>(0);
  playheadMsRef.current = playheadMs;

  const chartRef = useRef<Chart>(chart);
  chartRef.current = chart;

  const playbackRateRef = useRef<number>(playbackRate);
  playbackRateRef.current = playbackRate;
  const metronomeRef = useRef<boolean>(metronomeEnabled);
  metronomeRef.current = metronomeEnabled;
  const hitsoundRef = useRef<boolean>(hitsoundEnabled);
  hitsoundRef.current = hitsoundEnabled;
  const gridOffsetRef = useRef<number>(gridOffsetMs);
  gridOffsetRef.current = gridOffsetMs;

  const activeRecordHoldsRef = useRef<Map<number, number>>(new Map());
  const recordUndoCapturedRef = useRef<boolean>(false);

  // Refs for persistent smooth sliding pill highlights inside Studio
  const studioModeRef = useRef<HTMLDivElement | null>(null);
  const studioToolRef = useRef<HTMLDivElement | null>(null);
  const editorDiffRef = useRef<HTMLDivElement | null>(null);
  const editorKeyRef = useRef<HTMLDivElement | null>(null);
  const editorRateRef = useRef<HTMLDivElement | null>(null);
  const editorSnapRef = useRef<HTMLDivElement | null>(null);

  const revokeOwnedObjectUrl = useCallback((keepUrl?: string | null) => {
    if (ownedObjectUrlRef.current && ownedObjectUrlRef.current !== keepUrl) {
      URL.revokeObjectURL(ownedObjectUrlRef.current);
      ownedObjectUrlRef.current = null;
    }
  }, []);

  const loadChartIntoEditor = useCallback(
    (
      nextChart: Chart,
      audioBuf: AudioBuffer | null = null,
      localMedia: LocalMediaAsset | null = null
    ) => {
      const loadSeq = ++mediaLoadSeqRef.current;
      const resolvedMedia = localMedia ?? resolveChartMediaAsset(nextChart);
      revokeOwnedObjectUrl(resolvedMedia?.isRemote ? null : resolvedMedia?.objectUrl);
      setChart(structuredClone(nextChart));
      setCustomBuffer(audioBuf);
      customBufferRef.current = audioBuf;
      setCustomMedia(resolvedMedia);
      customMediaRef.current = resolvedMedia;
      setTagsInput((nextChart.tags ?? []).join(', '));
      setUndoStack([]);
      setRedoStack([]);
      setSelectedIds([]);
      setPlayheadMs(0);
      setGridOffsetMs(0);
      setRecordMode(false);
      setHasTestPlayed(false);
      setTab('editor');

      // If no explicit or cloud media is present yet, restore any locally cached draft media from IndexedDB
      if (!resolvedMedia) {
        void loadCachedMedia([nextChart.id, nextChart.songId]).then((cached) => {
          if (!cached) return;
          if (mediaLoadSeqRef.current !== loadSeq) {
            if (!cached.isRemote) URL.revokeObjectURL(cached.objectUrl);
            return;
          }
          revokeOwnedObjectUrl(cached.objectUrl);
          ownedObjectUrlRef.current = cached.objectUrl;
          setCustomMedia(cached);
          customMediaRef.current = cached;
        });
      }
    },
    [revokeOwnedObjectUrl]
  );

  useEffect(() => {
    if (initialChart) {
      loadChartIntoEditor(initialChart, null);
      onConsumeInitialChart?.();
    }
  }, [initialChart, loadChartIntoEditor, onConsumeInitialChart]);

  useEffect(() => {
    if (aiTabNonce > 0) {
      setTab('ai');
    }
  }, [aiTabNonce]);

  const durationMs = Math.max(5000, (chart.endTimeSec - chart.startTimeSec) * 1000);
  const waveformPeaks = useMemo(() => extractWaveformPeaks(customBuffer, 400), [customBuffer]);
  const isEditingPublished = UUID_RE.test(chart.id);
  const isAddingDifficultyToSong = !isEditingPublished && UUID_RE.test(chart.songId);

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

  const commitNotes = useCallback((next: ChartNote[]) => {
    setChart((prev) => {
      setUndoStack((s) => [...s.slice(-39), prev.notes]);
      setRedoStack([]);
      return { ...prev, notes: next, noteCount: next.length };
    });
  }, []);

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

  const pasteClipboardAt = useCallback(
    (targetTimeMs: number) => {
      if (clipboard.length === 0) return;
      const minTime = Math.min(...clipboard.map((n) => n.timeMs));
      const offset = targetTimeMs - minTime;
      const pasted: ChartNote[] = clipboard.map((n) => ({
        ...n,
        id: uid('cp'),
        timeMs: Math.max(0, Math.min(durationMs - 60, Math.round(n.timeMs + offset))),
      }));
      const next = [...chart.notes, ...pasted].sort(
        (a, b) => a.timeMs - b.timeMs || a.lane - b.lane
      );
      commitNotes(next);
      setSelectedIds(pasted.map((p) => p.id));
      pushToast('info', `${pasted.length}개 노트 붙여넣기 완료`);
    },
    [chart.notes, clipboard, commitNotes, durationMs, pushToast]
  );

  const pasteClipboard = useCallback(() => {
    pasteClipboardAt(playheadMs);
  }, [pasteClipboardAt, playheadMs]);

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
        : '전체 채보를 좌우 반전했습니다'
    );
  }, [chart.keyCount, chart.notes, commitNotes, pushToast, selectedIds]);

  const toggleAccentSelected = useCallback(() => {
    if (selectedIds.length === 0) return;
    const selSet = new Set(selectedIds);
    const next = chart.notes.map((n) => (selSet.has(n.id) ? { ...n, accent: !n.accent } : n));
    commitNotes(next);
  }, [chart.notes, commitNotes, selectedIds]);

  const quantizeNotes = useCallback(() => {
    if (chart.notes.length === 0) return;
    const res = quantizeNotesToGrid(
      chart.notes,
      selectedIds,
      chart.bpm,
      snapDiv,
      gridOffsetMs,
      durationMs
    );
    commitNotes(res.notes);
    pushToast(
      'success',
      `1/${snapDiv} 박자 그리드 정렬 완료`,
      res.changedCount > 0 ? `${res.changedCount}개 노트를 정렬했습니다` : '이미 정렬되어 있습니다'
    );
  }, [chart.bpm, chart.notes, commitNotes, durationMs, gridOffsetMs, pushToast, selectedIds, snapDiv]);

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

  // Flush any held lane keys during Live Record Mode into notes cleanly
  const finalizeRecordedLane = useCallback(
    (lane: number, endRawMs: number) => {
      const startRawMs = activeRecordHoldsRef.current.get(lane);
      if (startRawMs === undefined) return;
      activeRecordHoldsRef.current.delete(lane);
      setRecordingHolds(
        Array.from(activeRecordHoldsRef.current.entries()).map(([l, s]) => ({
          lane: l,
          startMs: s,
        }))
      );
      setPressedLanes((prev) => prev.filter((l) => l !== lane));

      const curChart = chartRef.current;
      const durMs = Math.max(5000, (curChart.endTimeSec - curChart.startTimeSec) * 1000);
      const beatMs = 60000 / Math.max(40, curChart.bpm || 120);
      const holdThresholdMs = Math.max(150, Math.min(260, beatMs * 0.45));

      const finalStart = recordAutoSnap
        ? snapTimeMs(startRawMs, curChart.bpm, snapDiv, gridOffsetRef.current, durMs - 80)
        : Math.max(0, Math.min(durMs - 80, Math.round(startRawMs)));
      const finalEnd = recordAutoSnap
        ? snapTimeMs(endRawMs, curChart.bpm, snapDiv, gridOffsetRef.current, durMs - 60)
        : Math.max(finalStart, Math.min(durMs - 60, Math.round(endRawMs)));
      const rawDur = finalEnd - finalStart;
      const isHold = endRawMs - startRawMs >= holdThresholdMs && rawDur >= 120;

      const created: ChartNote = {
        id: uid(isHold ? 'rh' : 'rn'),
        lane,
        timeMs: finalStart,
        durationMs: isHold ? Math.round(rawDur) : 0,
        type: isHold ? 'hold' : 'tap',
        accent: false,
      };

      setChart((prev) => {
        if (!recordUndoCapturedRef.current) {
          recordUndoCapturedRef.current = true;
          setUndoStack((s) => [...s.slice(-39), prev.notes]);
          setRedoStack([]);
        }
        // Avoid accidental duplicate on exact same lane + timestamp
        const dup = prev.notes.some(
          (n) => n.lane === created.lane && Math.abs(n.timeMs - created.timeMs) < 24
        );
        if (dup) return prev;
        const next = [...prev.notes, created].sort(
          (a, b) => a.timeMs - b.timeMs || a.lane - b.lane
        );
        return { ...prev, notes: next, noteCount: next.length };
      });
    },
    [recordAutoSnap, snapDiv]
  );

  // Stop synced preview (AudioBuffer / YouTube / Synth / Clock) + flush live recording
  const stopPreview = useCallback(() => {
    if (activeRecordHoldsRef.current.size > 0) {
      const endMs = playheadMsRef.current;
      for (const lane of Array.from(activeRecordHoldsRef.current.keys())) {
        finalizeRecordedLane(lane, endMs);
      }
    }
    setPressedLanes([]);
    setRecordingHolds([]);
    recordUndoCapturedRef.current = false;
    setPreviewPlaying(false);
    audioEngineRef.current?.stop();
    try {
      ytPlayerRef.current?.pause();
    } catch {
      // ignore
    }
    try {
      localMediaElRef.current?.pause();
    } catch {
      // ignore
    }
    if (previewRafRef.current !== null) {
      cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = null;
    }
  }, [finalizeRecordedLane]);

  const startPlaybackFrom = useCallback(
    (startMs: number, rateOverride?: number) => {
      stopPreview();
      const rate = rateOverride ?? playbackRateRef.current;
      const curChart = chartRef.current;
      const durMs = Math.max(5000, (curChart.endTimeSec - curChart.startTimeSec) * 1000);
      const anchorMs = startMs >= durMs - 200 ? 0 : Math.max(0, startMs);
      setPlayheadMs(anchorMs);
      playheadMsRef.current = anchorMs;

      unlockGlobalMobileAudio();
      const eng = audioEngineRef.current ?? new BeatverseAudioEngine();
      audioEngineRef.current = eng;
      eng.setVolumes(settings.musicVolume, settings.sfxVolume);
      eng.ensureContext();
      setPreviewPlaying(true);

      const activeBuf = customBufferRef.current;
      const activeMedia = customMediaRef.current;
      const mediaEl = localMediaElRef.current;

      const useAudioBuf = Boolean(activeBuf);
      const useLocalMediaAudio = !useAudioBuf && Boolean(activeMedia && mediaEl);
      const useLocalVideoVisual = useAudioBuf && Boolean(activeMedia?.hasVideo && mediaEl);
      const useYoutube =
        !useAudioBuf &&
        !useLocalMediaAudio &&
        Boolean(curChart.youtubeId && ytPlayerRef.current?.isReady());
      const useSynth =
        !useAudioBuf && !useLocalMediaAudio && !useYoutube && Boolean(curChart.song?.synthSpec);

      const targetSec = Math.max(0, curChart.startTimeSec + anchorMs / 1000);

      if (useAudioBuf && activeBuf) {
        const clampedSec = Math.min(targetSec, Math.max(0, activeBuf.duration - 0.05));
        eng.startAudioBuffer(activeBuf, clampedSec, rate);
        if (useLocalVideoVisual && mediaEl) {
          try {
            mediaEl.muted = true;
            mediaEl.playbackRate = Math.max(0.25, Math.min(2, rate));
            mediaEl.currentTime = clampedSec;
            mediaEl.play().catch(() => {});
          } catch {
            // ignore video visual sync failure
          }
        }
      } else if (useLocalMediaAudio && mediaEl) {
        try {
          mediaEl.muted = settings.musicVolume === 0;
          mediaEl.volume = Math.max(0, Math.min(1, settings.musicVolume));
          mediaEl.playbackRate = Math.max(0.25, Math.min(2, rate));
          const maxSec =
            Number.isFinite(mediaEl.duration) && mediaEl.duration > 0
              ? Math.max(0, mediaEl.duration - 0.05)
              : targetSec;
          mediaEl.currentTime = Math.min(targetSec, maxSec);
          mediaEl.play().catch(() => {});
        } catch {
          // ignore native play error
        }
      } else if (useYoutube && ytPlayerRef.current) {
        ytPlayerRef.current.setPlaybackRate(rate);
        if (settings.musicVolume === 0) {
          ytPlayerRef.current.setMuted(true);
          ytPlayerRef.current.seekTo(targetSec);
          ytPlayerRef.current.play();
        } else {
          ytPlayerRef.current.unmuteAndPlay(targetSec, settings.musicVolume * 100);
        }
      } else if (useSynth && curChart.song?.synthSpec) {
        eng.startSynth(curChart.song.synthSpec, targetSec, rate);
      }

      let lastPerf = performance.now();
      let smoothMs = anchorMs;
      const beatMs = 60000 / Math.max(40, curChart.bpm || 120);
      let lastBeatIdx = Math.floor((anchorMs - gridOffsetRef.current) / beatMs);
      const playedIds = new Set<string>(
        curChart.notes.filter((n) => n.timeMs < anchorMs).map((n) => n.id)
      );

      const loop = () => {
        const nowPerf = performance.now();
        const dtMs = Math.max(0, Math.min(120, nowPerf - lastPerf));
        lastPerf = nowPerf;
        const activeRate = playbackRateRef.current;
        const latestChart = chartRef.current;
        const latestDurMs = Math.max(
          5000,
          (latestChart.endTimeSec - latestChart.startTimeSec) * 1000
        );

        let nowMs: number;
        if (useAudioBuf || useSynth) {
          nowMs = Math.max(0, (eng.getCurrentTimeSec() - latestChart.startTimeSec) * 1000);
          if (useLocalVideoVisual && mediaEl && !mediaEl.paused) {
            const expectedSec = latestChart.startTimeSec + nowMs / 1000;
            if (Math.abs(mediaEl.currentTime - expectedSec) > 0.16) {
              try {
                mediaEl.currentTime = Math.max(0, expectedSec);
              } catch {
                // ignore
              }
            }
          }
        } else if (useLocalMediaAudio && mediaEl) {
          if (!mediaEl.paused && !mediaEl.ended && mediaEl.readyState >= 2) {
            nowMs = Math.max(0, (mediaEl.currentTime - latestChart.startTimeSec) * 1000);
            smoothMs = nowMs;
          } else if (mediaEl.ended) {
            nowMs = latestDurMs;
          } else {
            smoothMs += dtMs * activeRate;
            nowMs = smoothMs;
          }
        } else if (useYoutube && ytPlayerRef.current?.isReady()) {
          const ytState = ytPlayerRef.current.getPlayerState();
          if (ytState === 1) {
            const ytMs = Math.max(
              0,
              (ytPlayerRef.current.getCurrentTime() - latestChart.startTimeSec) * 1000
            );
            smoothMs += dtMs * activeRate;
            const drift = ytMs - smoothMs;
            if (Math.abs(drift) > 220) {
              smoothMs = ytMs;
            } else if (Math.abs(drift) > 45) {
              smoothMs += drift * 0.25;
            }
          }
          nowMs = smoothMs;
        } else {
          smoothMs += dtMs * activeRate;
          nowMs = smoothMs;
        }

        playheadMsRef.current = nowMs;
        setPlayheadMs(nowMs);

        // Metronome click on beat crossings
        if (metronomeRef.current) {
          const curBeatMs = 60000 / Math.max(40, latestChart.bpm || 120);
          const curBeatIdx = Math.floor((nowMs - gridOffsetRef.current) / curBeatMs);
          if (curBeatIdx > lastBeatIdx && nowMs >= gridOffsetRef.current - 5) {
            lastBeatIdx = curBeatIdx;
            const isDownbeat = ((curBeatIdx % 4) + 4) % 4 === 0;
            eng.playClickSfx(isDownbeat);
          }
        }

        // Hitsound clap on note crossings
        if (hitsoundRef.current) {
          for (const n of latestChart.notes) {
            if (!playedIds.has(n.id) && n.timeMs <= nowMs && n.timeMs >= nowMs - 48) {
              playedIds.add(n.id);
              eng.playClickSfx(Boolean(n.accent));
            }
          }
        }

        if (nowMs >= latestDurMs) {
          stopPreview();
          return;
        }
        previewRafRef.current = requestAnimationFrame(loop);
      };

      previewRafRef.current = requestAnimationFrame(loop);
    },
    [settings.musicVolume, settings.sfxVolume, stopPreview]
  );

  const togglePreview = useCallback(() => {
    if (previewPlaying) {
      stopPreview();
    } else {
      startPlaybackFrom(playheadMsRef.current);
    }
  }, [previewPlaying, startPlaybackFrom, stopPreview]);

  const handleChangePlaybackRate = useCallback(
    (nextRate: number) => {
      setPlaybackRate(nextRate);
      playbackRateRef.current = nextRate;
      if (previewPlaying) {
        if (chart.youtubeId && !customBufferRef.current && !customMediaRef.current && ytPlayerRef.current?.isReady()) {
          ytPlayerRef.current.setPlaybackRate(nextRate);
        } else {
          startPlaybackFrom(playheadMsRef.current, nextRate);
        }
      }
    },
    [chart.youtubeId, previewPlaying, startPlaybackFrom]
  );

  const handleSeek = useCallback(
    (nextMs: number) => {
      const clamped = Math.max(0, Math.min(durationMs, Math.round(nextMs)));
      if (previewPlaying) stopPreview();
      setPlayheadMs(clamped);
      playheadMsRef.current = clamped;
      const targetSec = chart.startTimeSec + clamped / 1000;
      if (localMediaElRef.current && customMediaRef.current) {
        try {
          localMediaElRef.current.currentTime = Math.max(0, targetSec);
        } catch {
          // ignore
        }
      }
      if (chart.youtubeId && ytPlayerRef.current?.isReady()) {
        ytPlayerRef.current.seekTo(targetSec);
      }
    },
    [chart.startTimeSec, chart.youtubeId, durationMs, previewPlaying, stopPreview]
  );

  // Live-sync music/SFX volume while editing
  useEffect(() => {
    audioEngineRef.current?.setVolumes(settings.musicVolume, settings.sfxVolume);
    if (localMediaElRef.current && !customBufferRef.current) {
      localMediaElRef.current.muted = settings.musicVolume === 0;
      localMediaElRef.current.volume = Math.max(0, Math.min(1, settings.musicVolume));
    }
  }, [settings.musicVolume, settings.sfxVolume]);

  useEffect(() => {
    return () => {
      stopPreview();
      audioEngineRef.current?.dispose();
      revokeOwnedObjectUrl();
    };
  }, [revokeOwnedObjectUrl, stopPreview]);

  // Debounced automatic draft protection (skip overwriting local draft slots for published UUID charts unless user clicks Save)
  useEffect(() => {
    if (tab !== 'editor' || chart.notes.length === 0 || isEditingPublished) return;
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
  }, [chart, isEditingPublished, profile.username, tab, user?.id]);

  const launchEditorTestPlay = useCallback(
    (fromCurrentPos = false) => {
      stopPreview();
      const ytId =
        chart.youtubeId ||
        (chart.youtubeUrl ? extractYouTubeId(chart.youtubeUrl) ?? undefined : undefined);
      const baseChart: Chart = {
        ...chart,
        youtubeId: ytId,
        noteCount: chart.notes.length,
      };
      let testChart = baseChart;
      if (fromCurrentPos && playheadMs > 500) {
        const sliced = buildPlaytestChartFromPosition(baseChart, playheadMs, 1200);
        if (sliced.notes.length === 0) {
          pushToast(
            'info',
            '현재 위치 이후 노트가 없어 처음부터 테스트합니다'
          );
        } else {
          testChart = sliced;
        }
      }
      setHasTestPlayed(true);
      onTestPlay(testChart, customBufferRef.current, customMediaRef.current);
    },
    [chart, onTestPlay, playheadMs, pushToast, stopPreview]
  );

  // Live Record Mode keydown / keyup listener (Rhythm Plus V2 real-time key tapping!)
  useEffect(() => {
    if (tab !== 'editor' || !recordMode || !previewPlaying) return;
    const bindings = settings.keyBindings[chart.keyCount] ?? [];

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      const laneIdx = bindings.indexOf(e.code);
      if (laneIdx < 0) return;
      e.preventDefault();
      if (activeRecordHoldsRef.current.has(laneIdx)) return;

      const startMs = playheadMsRef.current;
      activeRecordHoldsRef.current.set(laneIdx, startMs);
      setPressedLanes((prev) => (prev.includes(laneIdx) ? prev : [...prev, laneIdx]));
      setRecordingHolds(
        Array.from(activeRecordHoldsRef.current.entries()).map(([l, s]) => ({
          lane: l,
          startMs: s,
        }))
      );
      sharedAudioEngine.playClickSfx(true);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const laneIdx = bindings.indexOf(e.code);
      if (laneIdx < 0) return;
      if (!activeRecordHoldsRef.current.has(laneIdx)) return;
      e.preventDefault();
      finalizeRecordedLane(laneIdx, playheadMsRef.current);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [chart.keyCount, finalizeRecordedLane, previewPlaying, recordMode, settings.keyBindings, tab]);

  // Editor Keyboard Shortcuts (Rhythm Plus V2 complete bindings)
  useEffect(() => {
    if (tab !== 'editor') return;
    const bindings = settings.keyBindings[chart.keyCount] ?? [];
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      // During live recording playback, let lane keys belong strictly to recording!
      if (recordMode && previewPlaying && !e.ctrlKey && !e.metaKey && bindings.includes(e.code)) {
        return;
      }

      const lower = e.key.toLowerCase();
      if (e.code === 'Space') {
        e.preventDefault();
        togglePreview();
      } else if ((e.ctrlKey || e.metaKey) && lower === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (lower === 'y' || (e.shiftKey && lower === 'z'))
      ) {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && lower === 'a') {
        e.preventDefault();
        setSelectedIds(chart.notes.map((n) => n.id));
      } else if ((e.ctrlKey || e.metaKey) && lower === 'c') {
        e.preventDefault();
        copySelected();
      } else if ((e.ctrlKey || e.metaKey) && lower === 'v') {
        e.preventDefault();
        pasteClipboard();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.length > 0) {
          e.preventDefault();
          deleteSelected();
        }
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === '1') setTool('select');
        else if (e.key === '2') setTool('tap');
        else if (e.key === '3') setTool('hold');
        else if (e.key === '4') setTool('erase');
        else if (lower === 'r') {
          e.preventDefault();
          setRecordMode((v) => !v);
        } else if (lower === 'm') {
          e.preventDefault();
          setMetronomeEnabled((v) => !v);
        } else if (lower === 'h') {
          e.preventDefault();
          setHitsoundEnabled((v) => !v);
        } else if (lower === 'q') {
          e.preventDefault();
          quantizeNotes();
        } else if (lower === 'p') {
          e.preventDefault();
          launchEditorTestPlay(e.shiftKey);
        } else if (e.key === '?') {
          e.preventDefault();
          setShortcutsOpen((v) => !v);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    chart.keyCount,
    chart.notes,
    copySelected,
    deleteSelected,
    launchEditorTestPlay,
    pasteClipboard,
    previewPlaying,
    quantizeNotes,
    recordMode,
    redo,
    selectedIds.length,
    settings.keyBindings,
    tab,
    togglePreview,
    undo,
  ]);

  const handleContextAction = useCallback(
    (action: TimelineContextAction, atTimeMs: number) => {
      if (action === 'delete') deleteSelected();
      else if (action === 'duplicate') {
        if (selectedIds.length === 0) return;
        const picked = chart.notes.filter((n) => selectedIds.includes(n.id));
        const beatMs = 60000 / Math.max(40, chart.bpm || 120);
        const duped = picked.map((n) => ({
          ...n,
          id: uid('dup'),
          timeMs: Math.min(durationMs - 60, Math.round(n.timeMs + beatMs)),
        }));
        commitNotes(
          [...chart.notes, ...duped].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane)
        );
        setSelectedIds(duped.map((d) => d.id));
      } else if (action === 'mirror') mirrorNotes();
      else if (action === 'toggleAccent') toggleAccentSelected();
      else if (action === 'quantize') quantizeNotes();
      else if (action === 'paste') pasteClipboardAt(atTimeMs);
      else if (action === 'selectAll') setSelectedIds(chart.notes.map((n) => n.id));
    },
    [
      chart.bpm,
      chart.notes,
      commitNotes,
      deleteSelected,
      durationMs,
      mirrorNotes,
      pasteClipboardAt,
      quantizeNotes,
      selectedIds,
      toggleAccentSelected,
    ]
  );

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

  const handleLoadYoutube = async (urlOverride?: string) => {
    const rawUrl = urlOverride ?? chart.youtubeUrl;
    if (!rawUrl) return;
    try {
      const meta = await fetchYouTubeMetadata(rawUrl);
      setChart((prev) => {
        const linkedToExistingSong = UUID_RE.test(prev.songId);
        const nextSongTitle = linkedToExistingSong
          ? prev.song?.title || meta.title
          : meta.title;
        return {
          ...prev,
          youtubeId: meta.videoId,
          youtubeUrl: meta.watchUrl,
          thumbnailUrl: meta.thumbnailUrl,
          title: isPlaceholderSongTitle(prev.title) ? meta.title : prev.title,
          song: {
            ...(prev.song ?? {
              id: prev.songId,
              title: nextSongTitle,
              artist: meta.authorName,
              coverUrl: meta.thumbnailUrl,
              durationSec: Math.max(10, prev.endTimeSec - prev.startTimeSec),
              bpm: prev.bpm,
              tags: prev.tags,
              createdAt: prev.createdAt,
            }),
            id: prev.songId,
            title: nextSongTitle,
            artist: prev.song?.artist && prev.song.artist !== 'Unknown Artist' ? prev.song.artist : meta.authorName,
            coverUrl: meta.thumbnailUrl,
            youtubeUrl: meta.watchUrl,
            youtubeId: meta.videoId,
          },
        };
      });
      pushToast('success', 'YouTube 영상 연결 완료', meta.title);
    } catch (err) {
      pushToast('error', 'YouTube 링크 오류', err instanceof Error ? err.message : undefined);
    }
  };

  const handleClearLocalMedia = useCallback(() => {
    stopPreview();
    setCustomBuffer(null);
    customBufferRef.current = null;
    setCustomMedia(null);
    customMediaRef.current = null;
    revokeOwnedObjectUrl();
    setChart((prev) => ({
      ...prev,
      mediaUrl: undefined,
      mediaHasVideo: undefined,
      song: prev.song
        ? { ...prev.song, mediaUrl: undefined, mediaHasVideo: undefined }
        : prev.song,
    }));
    pushToast('info', '로컬 오디오/영상 연결을 해제했습니다');
  }, [pushToast, revokeOwnedObjectUrl, stopPreview]);

  const handleAudioImport = async (file: File | null) => {
    if (!file) return;
    stopPreview();
    unlockGlobalMobileAudio();

    const fileBaseName = stripAudioExtension(file.name);
    const objectUrl = URL.createObjectURL(file);
    revokeOwnedObjectUrl(objectUrl);
    ownedObjectUrlRef.current = objectUrl;
    setImportingAudio(true);
    setPlayheadMs(0);
    playheadMsRef.current = 0;

    try {
      // 1. Immediately probe native <video> metadata (works for ALL MP3/WAV/OGG/M4A/FLAC/MP4/WebM)
      const probed = await probeLocalMediaElement(objectUrl, file.name, file.type);
      const poster = probed.hasVideo ? await captureVideoPoster(objectUrl) : null;
      if (ownedObjectUrlRef.current !== objectUrl) return;
      const initialMedia: LocalMediaAsset = {
        objectUrl,
        file,
        posterBlob: poster?.blob ?? null,
        posterDataUrl: poster?.dataUrl ?? null,
        fileName: file.name,
        mimeType: file.type,
        hasVideo: probed.hasVideo,
        durationSec: probed.durationSec,
        isRemote: false,
      };
      setCustomMedia(initialMedia);
      customMediaRef.current = initialMedia;

      setChart((prev) => {
        const linkedToExistingSong = UUID_RE.test(prev.songId);
        const keepYoutubeSongTitle = Boolean(
          prev.youtubeId && !isPlaceholderSongTitle(prev.song?.title)
        );
        const nextSongTitle = linkedToExistingSong
          ? prev.song?.title || fileBaseName
          : keepYoutubeSongTitle
            ? prev.song!.title
            : fileBaseName;
        const resolvedDur =
          probed.durationSec >= 5
            ? Math.round(probed.durationSec)
            : Math.max(5, prev.endTimeSec - prev.startTimeSec);
        const nextStart =
          probed.durationSec >= 5 && prev.startTimeSec >= probed.durationSec - 2
            ? 0
            : prev.startTimeSec;
        const shouldUsePosterThumb =
          Boolean(poster?.dataUrl) &&
          (!prev.thumbnailUrl || prev.thumbnailUrl.startsWith('data:image/svg+xml'));
        return {
          ...prev,
          title: isPlaceholderSongTitle(prev.title) ? fileBaseName : prev.title,
          thumbnailUrl: shouldUsePosterThumb ? poster!.dataUrl : prev.thumbnailUrl,
          mediaUrl: undefined,
          mediaHasVideo: probed.hasVideo,
          startTimeSec: nextStart,
          endTimeSec: Math.max(nextStart + 5, resolvedDur),
          song: {
            ...(prev.song ?? {
              id: prev.songId,
              title: nextSongTitle,
              artist: profile.username || 'Unknown Artist',
              coverUrl: shouldUsePosterThumb ? poster!.dataUrl : prev.thumbnailUrl,
              youtubeUrl: prev.youtubeUrl,
              youtubeId: prev.youtubeId,
              durationSec: Math.max(10, resolvedDur),
              bpm: prev.bpm,
              tags: prev.tags,
              createdAt: prev.createdAt,
            }),
            title: nextSongTitle,
            coverUrl: shouldUsePosterThumb ? poster!.dataUrl : (prev.song?.coverUrl || prev.thumbnailUrl),
            mediaUrl: undefined,
            mediaHasVideo: probed.hasVideo,
            durationSec: Math.max(10, resolvedDur),
          },
        };
      });

      // 2. Decode into Web Audio AudioBuffer for waveform visualization & BPM auto-estimation
      //    (if decodeAudioData fails on an exotic MP4 codec or huge file, native <video> playback still works!)
      try {
        const { buffer, summary } = await analyzeAudioFile(file);
        if (ownedObjectUrlRef.current !== objectUrl) return;
        setCustomBuffer(buffer);
        customBufferRef.current = buffer;
        const exactDur = Math.max(5, Math.round(summary.durationSec));
        const refinedMedia: LocalMediaAsset = {
          ...initialMedia,
          durationSec: summary.durationSec || initialMedia.durationSec,
        };
        setCustomMedia(refinedMedia);
        customMediaRef.current = refinedMedia;
        setChart((prev) => {
          const nextStart = prev.startTimeSec >= exactDur - 2 ? 0 : prev.startTimeSec;
          return {
            ...prev,
            bpm: summary.estimatedBpm,
            startTimeSec: nextStart,
            endTimeSec: Math.max(nextStart + 5, exactDur),
            song: prev.song
              ? {
                  ...prev.song,
                  durationSec: exactDur,
                  bpm: summary.estimatedBpm,
                }
              : prev.song,
          };
        });
        pushToast(
          'success',
          probed.hasVideo ? '로컬 MP4 영상 · 음원 적용 완료' : '로컬 오디오 적용 완료',
          `${fileBaseName} · 추정 BPM: ${summary.estimatedBpm} · 길이: ${formatTime(summary.durationSec)}`
        );
      } catch {
        if (ownedObjectUrlRef.current !== objectUrl) return;
        setCustomBuffer(null);
        customBufferRef.current = null;
        if (probed.durationSec > 0) {
          pushToast(
            'success',
            probed.hasVideo ? '로컬 MP4 영상 · 음원 적용 완료' : '로컬 오디오 적용 완료',
            `${fileBaseName} · ${formatTime(probed.durationSec)} (네이티브 재생 모드)`
          );
        } else {
          pushToast(
            'warning',
            '로컬 파일이 연결되었으나 메타데이터를 읽지 못했습니다',
            '브라우저가 지원하는 MP3, WAV, OGG, M4A, MP4(H.264/AAC) 파일인지 확인해 주세요.'
          );
        }
      }
    } finally {
      setImportingAudio(false);
    }
  };

  const buildChartFromAiPayload = useCallback(
    (payload: AiGeneratedChartPayload): Chart => {
      const blank = createBlankChart();
      const startSec = Math.max(0, Math.round(payload.startTimeSec ?? 0));
      const endSec = Math.max(startSec + 10, startSec + Math.round(payload.durationSec));
      const resolvedSongId = payload.targetSongId || blank.songId;
      const resolvedSongTitle =
        payload.targetSong?.title?.trim() ||
        payload.songTitle?.trim() ||
        payload.title;
      const resolvedCover =
        payload.thumbnailUrl ||
        payload.targetSong?.coverUrl ||
        generateCoverDataUrl(resolvedSongTitle, '#38BDF8', '#C084FC');
      const defaultRating =
        payload.difficulty === 'easy'
          ? 4
          : payload.difficulty === 'normal'
            ? 8
            : payload.difficulty === 'hard'
              ? 14
              : 18;

      return {
        ...blank,
        id: payload.draftId || blank.id,
        songId: resolvedSongId,
        creatorId: user?.id ?? 'local-guest',
        creatorName: profile.username,
        title: payload.title,
        bpm: payload.bpm,
        startTimeSec: startSec,
        endTimeSec: endSec,
        keyCount: payload.keyCount,
        difficulty: payload.difficulty,
        levelRating: payload.levelRating ?? defaultRating,
        source: payload.source,
        youtubeUrl: payload.youtubeUrl,
        youtubeId: payload.youtubeId,
        thumbnailUrl: resolvedCover,
        tags: payload.tags && payload.tags.length > 0 ? payload.tags : [payload.source, payload.difficulty],
        notes: payload.notes,
        noteCount: payload.notes.length,
        song: payload.targetSong
          ? {
              ...payload.targetSong,
              id: resolvedSongId,
            }
          : {
              id: resolvedSongId,
              title: resolvedSongTitle,
              artist: payload.artist,
              coverUrl: resolvedCover,
              youtubeUrl: payload.youtubeUrl,
              youtubeId: payload.youtubeId,
              durationSec: payload.durationSec,
              bpm: payload.bpm,
              tags: [payload.source, payload.difficulty],
              createdAt: new Date().toISOString(),
            },
      };
    },
    [profile.username, user?.id]
  );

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
    onCatalogChanged?.();
    const activeMedia = customMediaRef.current;
    if (activeMedia && !activeMedia.isRemote && activeMedia.file) {
      void saveCachedMedia([updated.id, updated.songId], activeMedia.file, {
        fileName: activeMedia.fileName,
        mimeType: activeMedia.mimeType,
        hasVideo: activeMedia.hasVideo,
        durationSec: activeMedia.durationSec,
      });
    }
    pushToast(
      'success',
      isLinkedNewDifficultyDraft(updated) ? '임시 저장 완료 (기존 곡 새 난이도)' : '임시 저장 완료',
      `${updated.title} · ${DIFFICULTY_META[updated.difficulty].label} ${updated.keyCount}K (${updated.notes.length} 노트)`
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
      onCatalogChanged?.();
      loadChartIntoEditor(imported, null);
      pushToast(
        'success',
        'JSON 채보를 스튜디오로 불러왔습니다',
        `${imported.title} · ${imported.keyCount}K · 노트 ${imported.notes.length}개`
      );
    },
    [loadChartIntoEditor, onCatalogChanged, pushToast, stopPreview]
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
      '자동 검증 및 보정 완료',
      `${res.report.repairedCount}건 보정 · 점수 ${res.report.score}/100`
    );
  };

  const openEditorVersionHistory = async () => {
    if (!isEditingPublished) return;
    setEditorVersionsOpen(true);
    setEditorVersions([]);
    setEditorVersionsLoading(true);
    try {
      const list = await fetchChartVersions(chart.id, true);
      setEditorVersions(list);
    } finally {
      setEditorVersionsLoading(false);
    }
  };

  const handlePublish = async (meta: {
    songTitle?: string;
    title: string;
    description: string;
    visibility: Visibility;
    levelRating: number;
    thumbnailUrl: string;
    versionSummary: string;
    publishAsNewDifficulty?: boolean;
  }) => {
    if (!user) throw new Error('로그인이 필요합니다.');

    const resolvedSongTitle =
      meta.songTitle?.trim() ||
      resolveSongMainTitle(chart) ||
      meta.title;

    let resolvedMediaUrl = chart.mediaUrl || chart.song?.mediaUrl;
    let resolvedMediaHasVideo = Boolean(chart.mediaHasVideo ?? chart.song?.mediaHasVideo);
    let resolvedThumbnailUrl = meta.thumbnailUrl;
    let uploadedLocalBlob: Blob | null = null;

    // Upload attached local audio / MP4 file to Supabase Storage so published maps play music & video everywhere!
    const attachedMedia = customMediaRef.current;
    if (attachedMedia && !attachedMedia.isRemote && attachedMedia.objectUrl) {
      const token = session?.access_token;
      if (!token) {
        throw new Error('로그인 세션이 만료되었습니다. 다시 로그인한 뒤 게시해 주세요.');
      }
      const mediaBlob: Blob = attachedMedia.file
        ? attachedMedia.file
        : await fetch(attachedMedia.objectUrl).then((r) => {
            if (!r.ok) throw new Error('로컬 오디오/영상 파일을 읽을 수 없습니다.');
            return r.blob();
          });
      uploadedLocalBlob = mediaBlob;

      const uploaded = await uploadChartMediaApi(mediaBlob, {
        fileName: attachedMedia.fileName || 'track.mp3',
        mimeType: attachedMedia.mimeType || mediaBlob.type,
        hasVideo: attachedMedia.hasVideo,
        accessToken: token,
      });
      resolvedMediaUrl = uploaded.publicUrl;
      resolvedMediaHasVideo = uploaded.hasVideo;

      // Auto-upload captured MP4 video poster frame when user didn't supply an external thumbnail URL
      const needsUploadedPoster =
        attachedMedia.hasVideo &&
        (!resolvedThumbnailUrl || resolvedThumbnailUrl.startsWith('data:image/'));
      if (needsUploadedPoster) {
        const posterBlob =
          attachedMedia.posterBlob ??
          (await captureVideoPoster(attachedMedia.objectUrl))?.blob ??
          null;
        if (posterBlob && posterBlob.size > 0) {
          try {
            const posterUp = await uploadChartMediaApi(posterBlob, {
              fileName: 'poster.jpg',
              mimeType: 'image/jpeg',
              hasVideo: false,
              accessToken: token,
            });
            resolvedThumbnailUrl = posterUp.publicUrl;
          } catch {
            // Non-fatal: keep chart publish proceeding even if optional poster upload fails
          }
        }
      }
    }

    const prepared: Chart = {
      ...chart,
      id: meta.publishAsNewDifficulty ? uid('draft') : chart.id,
      version: meta.publishAsNewDifficulty ? 1 : chart.version,
      title: meta.title,
      description: meta.description,
      visibility: meta.visibility,
      levelRating: meta.levelRating,
      thumbnailUrl: resolvedThumbnailUrl,
      mediaUrl: resolvedMediaUrl,
      mediaHasVideo: resolvedMediaUrl ? resolvedMediaHasVideo : undefined,
      song: {
        ...(chart.song ?? {
          id: chart.songId,
          title: resolvedSongTitle,
          artist: profile.username || 'Unknown Artist',
          coverUrl: resolvedThumbnailUrl,
          youtubeUrl: chart.youtubeUrl,
          youtubeId: chart.youtubeId,
          mediaUrl: resolvedMediaUrl,
          mediaHasVideo: resolvedMediaUrl ? resolvedMediaHasVideo : undefined,
          durationSec: Math.max(5, chart.endTimeSec - chart.startTimeSec),
          bpm: chart.bpm,
          tags: chart.tags,
          createdAt: chart.createdAt,
        }),
        title: resolvedSongTitle,
        coverUrl: resolvedThumbnailUrl || chart.song?.coverUrl || '',
        mediaUrl: resolvedMediaUrl || chart.song?.mediaUrl,
        mediaHasVideo: resolvedMediaUrl ? resolvedMediaHasVideo : chart.song?.mediaHasVideo,
      },
      tags: tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      noteCount: chart.notes.length,
    };
    const prevDraftId = chart.id;
    const published = await publishChartToSupabase(prepared, user.id, meta.versionSummary);
    const enrichedPublished: Chart =
      resolvedMediaUrl && !published.mediaUrl
        ? {
            ...published,
            mediaUrl: resolvedMediaUrl,
            mediaHasVideo: resolvedMediaHasVideo,
            song: published.song
              ? {
                  ...published.song,
                  mediaUrl: resolvedMediaUrl,
                  mediaHasVideo: resolvedMediaHasVideo,
                }
              : published.song,
          }
        : published;

    if (uploadedLocalBlob && attachedMedia) {
      void saveCachedMedia([enrichedPublished.id, enrichedPublished.songId], uploadedLocalBlob, {
        fileName: attachedMedia.fileName,
        mimeType: attachedMedia.mimeType,
        hasVideo: resolvedMediaHasVideo,
        durationSec: attachedMedia.durationSec,
      });
    }

    setChart(enrichedPublished);
    // Clean up temporary draft once published to community so no stale duplicate remains
    if (!UUID_RE.test(prevDraftId)) {
      setDrafts(deleteDraftChart(prevDraftId));
    }
    if (aiTargetSongContext?.songId === enrichedPublished.songId) {
      clearAiTargetSongContext();
    }
    setManageRefreshSignal((n) => n + 1);
    pushToast(
      'success',
      meta.publishAsNewDifficulty
        ? '새 난이도 시트를 게시했습니다'
        : isEditingPublished
          ? `v${enrichedPublished.version} 업데이트가 게시되었습니다`
          : '커뮤니티에 게시되었습니다',
      enrichedPublished.title
    );
    onPublished(enrichedPublished);
  };

  const validationIssues = useMemo(
    () => [...validation.errors, ...validation.warnings].slice(0, 5),
    [validation.errors, validation.warnings]
  );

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
        <div className="pointer-events-none fixed inset-4 z-40 flex items-center justify-center rounded-3xl border-2 border-dashed border-white/40 bg-[#050811]/85 backdrop-blur-md">
          <div className="bv-glass flex items-center gap-3 rounded-2xl px-6 py-4 text-sm font-bold text-white shadow-2xl">
            <FileJson className="h-6 w-6 text-white/80" />
            <span>여기에 .json 채보 파일을 놓아 에디터로 바로 불러오기</span>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TOP WORKSTATION HEADER BAR                                            */}
      {/* ===================================================================== */}
      <div className="bv-glass flex flex-col gap-3 rounded-2xl px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Left: Mode Switcher Capsule (Manage -> AI -> Editor -> Drafts) */}
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-2.5">
          <div className="flex shrink-0 items-center gap-2 pr-1">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/[0.06] text-white/80">
              <Wrench className="h-4 w-4" />
            </div>
            <span className="text-sm font-extrabold tracking-tight text-white">스튜디오</span>
          </div>

          <div
            ref={studioModeRef}
            className={cn(
              'relative items-center gap-1 rounded-full border border-white/10 bg-black/40 p-1',
              isMobileUi
                ? 'no-scrollbar flex max-w-full overflow-x-auto'
                : 'inline-flex flex-wrap'
            )}
          >
            <SlidingHighlight
              containerRef={studioModeRef}
              activeKey={`${tab}:${drafts.length}:${aiGenerating ? 'g' : 'i'}:${isMobileUi ? 'm' : 'd'}`}
              className="rounded-full border border-white/24 bg-white/[0.13] shadow-[0_2px_10px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.14)]"
            />
            {(
              [
                { id: 'manage', label: '내 작품', icon: Layers },
                { id: 'ai', label: '자동 생성', icon: Cpu },
                { id: 'editor', label: '맵 제작', icon: Music2 },
                { id: 'drafts', label: `임시 저장 (${drafts.length})`, icon: FolderOpen },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-slide-active={active ? 'true' : undefined}
                  onClick={() => {
                    stopPreview();
                    sharedAudioEngine.playClickSfx(false);
                    setTab(t.id);
                  }}
                  className={cn(
                    'relative z-10 flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full font-semibold transition-colors duration-200 active:opacity-80',
                    isMobileUi ? 'px-2.5 py-1.5 text-[11px]' : 'gap-1.5 px-3.5 py-1.5 text-xs',
                    active ? 'text-white' : 'text-white/55 hover:text-white'
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t.label}</span>
                  {t.id === 'ai' && aiGenerating && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-1.5 py-0.5 font-display text-[10px] font-bold text-white bv-tabular">
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      {aiGenProgress}%
                    </span>
                  )}
                  {t.id === 'ai' && !aiGenerating && aiHasUnreadResult && (
                    <span className="h-1.5 w-1.5 rounded-full bg-[#34D399]" />
                  )}
                  {t.id === 'ai' && !aiGenerating && !aiHasUnreadResult && aiHasUnreadError && (
                    <span className="h-1.5 w-1.5 rounded-full bg-[#F43F5E]" />
                  )}
                  {t.id === 'editor' && isEditingPublished && (
                    <span className="rounded bg-white/10 px-1 py-0.5 font-display text-[9px] font-bold text-white/80">
                      v{chart.version}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Primary Tab Actions (clean single line, never wraps awkwardly) */}
        <div className="flex flex-wrap items-center gap-1.5">
          {tab === 'editor' && autoSaveStatus && !isEditingPublished && (
            <span className="hidden px-1.5 text-[11px] font-medium text-[#34D399] xl:inline bv-tabular">
              {autoSaveStatus}
            </span>
          )}

          {tab !== 'manage' && tab !== 'editor' && (
            <Button
              size="sm"
              variant="secondary"
              icon={<FileJson className="h-3.5 w-3.5" />}
              onClick={() => {
                setDroppedJsonFile(null);
                setJsonImportOpen(true);
              }}
            >
              JSON 불러오기
            </Button>
          )}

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
                variant="secondary"
                title="현재 재생 위치부터 바로 테스트 (Shift+P)"
                onClick={() => launchEditorTestPlay(true)}
              >
                구간 테스트
              </Button>
              <Button
                size="sm"
                variant="play"
                icon={<Play className="h-3.5 w-3.5 fill-current" />}
                title="처음부터 테스트 플레이 (P)"
                onClick={() => launchEditorTestPlay(false)}
              >
                테스트
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon={<Upload className="h-3.5 w-3.5" />}
                onClick={() => setPublishOpen(true)}
              >
                {isEditingPublished ? `v${chart.version + 1} 게시` : '게시하기'}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Dedicated Single-Row Editor Command Strip (Tools, Live Record, Undo/Redo, Guide) */}
      {tab === 'editor' && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-white/[0.09] bg-[#11151E]/90 px-3.5 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <div
              ref={studioToolRef}
              className={cn(
                'relative inline-flex items-center rounded-full border border-white/12 bg-black/45 p-1',
                isMobileUi ? 'no-scrollbar max-w-full flex-nowrap gap-1.5 overflow-x-auto' : 'flex-wrap gap-1'
              )}
            >
              <SlidingHighlight
                containerRef={studioToolRef}
                activeKey={`${tool}:${isMobileUi ? 'm' : 'd'}`}
                insetX={1}
                className="rounded-full border border-white/25 bg-white/[0.14] shadow-[0_2px_10px_rgba(0,0,0,0.35)]"
              />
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
                    data-slide-active={active ? 'true' : undefined}
                    onClick={() => {
                      sharedAudioEngine.playClickSfx(false);
                      setTool(t.id);
                    }}
                    className={cn(
                      'relative z-10 inline-flex shrink-0 items-center whitespace-nowrap rounded-full font-bold transition-colors duration-200 active:opacity-80',
                      isMobileUi ? 'gap-1 px-2.5 py-1 text-[11px]' : 'gap-1.5 px-3 py-1 text-xs',
                      active ? 'text-white' : 'text-white/55 hover:text-white'
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{t.label}</span>
                    <span className="hidden font-mono text-[10px] text-white/45 sm:inline">
                      {t.shortcut}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setRecordMode((v) => !v)}
              title="실시간 키 입력 녹화 모드 (R)"
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition',
                recordMode
                  ? 'border-[#F43F5E]/60 bg-[#F43F5E]/18 text-[#FDA4AF]'
                  : 'border-white/12 bg-black/40 text-white/65 hover:border-white/25 hover:text-white'
              )}
            >
              <Radio className={cn('h-3.5 w-3.5', recordMode && 'animate-pulse text-[#F43F5E]')} />
              <span>녹화</span>
              <span className="hidden font-mono text-[10px] opacity-65 sm:inline">R</span>
            </button>

            {recordMode && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/10 bg-black/35 px-3 py-1 text-[11px] text-white/80">
                <input
                  type="checkbox"
                  checked={recordAutoSnap}
                  onChange={(e) => setRecordAutoSnap(e.target.checked)}
                  className="accent-white"
                />
                <span>1/{snapDiv} 스냅 자동 맞춤</span>
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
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
            {isEditingPublished && (
              <Button
                size="sm"
                variant="secondary"
                icon={<History className="h-3.5 w-3.5" />}
                onClick={() => void openEditorVersionHistory()}
              >
                버전 기록
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              icon={<FileJson className="h-3.5 w-3.5" />}
              onClick={() => {
                setDroppedJsonFile(null);
                setJsonImportOpen(true);
              }}
            >
              JSON 불러오기
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="단축키 및 에디터 가이드"
              title="단축키 및 에디터 가이드 (?)"
              icon={<HelpCircle className="h-3.5 w-3.5" />}
              onClick={() => setShortcutsOpen(true)}
            >
              가이드
            </Button>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 0: MY STUDIO — PUBLISHED SONGS & SHEETS MANAGER (Rhythm Plus V2)  */}
      {/* ===================================================================== */}
      {tab === 'manage' && (
        <StudioManagePanel
          drafts={drafts}
          refreshSignal={manageRefreshSignal}
          onOpenInEditor={(targetChart) => {
            stopPreview();
            loadChartIntoEditor(targetChart, null);
          }}
          onOpenNewDifficultyInEditor={(newDiffDraft) => {
            stopPreview();
            loadChartIntoEditor(newDiffDraft, null);
          }}
          onOpenNewDifficultyInAi={(params) => {
            stopPreview();
            prepareAiForExistingSong(params);
            setTab('ai');
          }}
          onCreateNewSongInEditor={(newSongDraft) => {
            stopPreview();
            loadChartIntoEditor(newSongDraft, null);
          }}
          onDeleteDraft={(draftId) => {
            setDrafts(deleteDraftChart(draftId));
            pushToast('info', '임시 저장 시트를 삭제했습니다');
          }}
          onPlaytestChart={(targetChart) => {
            stopPreview();
            onTestPlay(targetChart, null);
          }}
          onOpenSongDetail={onOpenSongDetail}
          onSwitchToAi={() => setTab('ai')}
          onOpenJsonImport={() => {
            setDroppedJsonFile(null);
            setJsonImportOpen(true);
          }}
          onCatalogChanged={onCatalogChanged}
        />
      )}

      {/* ===================================================================== */}
      {/* TAB 1: GEMINI AI & DSP AUTO GENERATOR                                 */}
      {/* ===================================================================== */}
      {tab === 'ai' && (
        <AiGeneratorPanel
          onApplyToEditor={(payload) => {
            const nextChart = buildChartFromAiPayload(payload);
            loadChartIntoEditor(nextChart, payload.audioBuffer ?? null, payload.localMedia ?? null);
            pushToast(
              'success',
              isLinkedNewDifficultyDraft(nextChart)
                ? '기존 곡의 새 난이도로 에디터에 불러왔습니다'
                : '생성된 채보를 에디터로 불러왔습니다'
            );
          }}
          onSaveDraft={(payload) => {
            const draftChart = buildChartFromAiPayload(payload);
            const nextList = saveDraftChart(draftChart);
            setDrafts(nextList);
            onCatalogChanged?.();
            if (payload.localMedia && !payload.localMedia.isRemote && payload.localMedia.file) {
              void saveCachedMedia(
                [draftChart.id, draftChart.songId],
                payload.localMedia.file,
                {
                  fileName: payload.localMedia.fileName,
                  mimeType: payload.localMedia.mimeType,
                  hasVideo: payload.localMedia.hasVideo,
                  durationSec: payload.localMedia.durationSec,
                }
              );
            }
            pushToast(
              'success',
              isLinkedNewDifficultyDraft(draftChart)
                ? '임시 저장 완료 (기존 곡 새 난이도)'
                : '임시 저장 완료',
              `${draftChart.title} · ${DIFFICULTY_META[draftChart.difficulty].label} ${draftChart.keyCount}K (${draftChart.notes.length} 노트)`
            );
          }}
          onTestPlay={(payload) => {
            const tempChart = buildChartFromAiPayload(payload);
            setHasTestPlayed(true);
            stopPreview();
            onTestPlay(tempChart, payload.audioBuffer, payload.localMedia ?? null);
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
              icon={<FileJson className="h-3.5 w-3.5" />}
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
                loadChartIntoEditor(createBlankChart(), null);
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
              {drafts.map((d) => {
                const linked = isLinkedNewDifficultyDraft(d);
                return (
                  <Card key={d.id} hoverable className="flex flex-col justify-between gap-3 p-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <DifficultyBadge difficulty={d.difficulty} rating={d.levelRating} />
                        <SourceBadge source={d.source} />
                        <span className="font-display text-xs font-bold text-white/80">
                          {d.keyCount}K
                        </span>
                        {linked && (
                          <span className="rounded bg-[#34D399]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#34D399]">
                            기존 곡 연결
                          </span>
                        )}
                      </div>
                      <h3 className="mt-2 truncate text-base font-bold text-white">{d.title}</h3>
                      <p className="text-xs text-white/60 bv-tabular">
                        {d.bpm} BPM · 노트 {d.notes.length}개
                        {linked && d.song?.title ? ` · ${d.song.title}` : ''}
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        className="flex-1"
                        icon={<FolderOpen className="h-3.5 w-3.5" />}
                        onClick={() => loadChartIntoEditor(d, null)}
                      >
                        열기
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Cpu className="h-3.5 w-3.5" />}
                        title="AI 자동 생성으로 채보 생성"
                        onClick={() => {
                          prepareAiForExistingSong({
                            songId: d.songId,
                            songTitle: d.song?.title || d.title,
                            chartTitle: d.title,
                            artist: d.song?.artist || profile.username || 'Unknown Artist',
                            bpm: d.bpm,
                            durationSec: Math.max(15, Math.round(d.endTimeSec - d.startTimeSec)),
                            keyCount: d.keyCount,
                            difficulty: d.difficulty,
                            levelRating: d.levelRating,
                            startTimeSec: d.startTimeSec,
                            youtubeUrl: d.youtubeUrl,
                            youtubeId: d.youtubeId,
                            thumbnailUrl: d.thumbnailUrl,
                            tags: d.tags,
                            sourceSong: d.song,
                            existingDraftId: d.id,
                          });
                          setTab('ai');
                        }}
                      >
                        AI
                      </Button>
                      <Button
                        size="icon"
                        variant="secondary"
                        aria-label="복제"
                        title="복제"
                        onClick={() => {
                          const dup = {
                            ...structuredClone(d),
                            id: uid('draft'),
                            title: `${d.title} (복사본)`,
                          };
                          setDrafts(saveDraftChart(dup));
                          onCatalogChanged?.();
                          pushToast('success', '맵을 복제했습니다');
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="danger"
                        aria-label="삭제"
                        onClick={() => {
                          setDrafts(deleteDraftChart(d.id));
                          onCatalogChanged?.();
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: RHYTHM PLUS V2-INSPIRED PRO CHART EDITOR                       */}
      {/* ===================================================================== */}
      {tab === 'editor' && (
        <div className="space-y-4">
          {/* Context Banner: Editing Published Post OR Adding Difficulty */}
          {(isEditingPublished || isAddingDifficultyToSong) && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-white/10 bg-[#11151E]/90 px-3.5 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                {isEditingPublished && (
                  <div className="flex items-center gap-2 text-white/85">
                    <span className="h-2 w-2 rounded-full bg-[#38BDF8]" />
                    <span>
                      게시물 수정 중 · <strong>{chart.title}</strong> (현재 v{chart.version})
                    </span>
                  </div>
                )}
                {isAddingDifficultyToSong && (
                  <div className="flex items-center gap-2 text-[#A7F3D0]">
                    <span className="h-2 w-2 rounded-full bg-[#34D399]" />
                    <span>
                      기존 곡에 새 난이도 시트 추가 중 ·{' '}
                      <strong>{chart.song?.title || chart.title}</strong>
                    </span>
                  </div>
                )}
              </div>
              {isAddingDifficultyToSong && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Cpu className="h-3.5 w-3.5" />}
                  onClick={() => {
                    stopPreview();
                    prepareAiForExistingSong({
                      songId: chart.songId,
                      songTitle: chart.song?.title || chart.title,
                      chartTitle: chart.title,
                      artist: chart.song?.artist || profile.username || 'Unknown Artist',
                      bpm: chart.bpm,
                      durationSec: Math.max(15, Math.round(chart.endTimeSec - chart.startTimeSec)),
                      keyCount: chart.keyCount,
                      difficulty: chart.difficulty,
                      levelRating: chart.levelRating,
                      startTimeSec: chart.startTimeSec,
                      youtubeUrl: chart.youtubeUrl,
                      youtubeId: chart.youtubeId,
                      thumbnailUrl: chart.thumbnailUrl,
                      tags: tagsInput
                        .split(',')
                        .map((t) => t.trim())
                        .filter(Boolean),
                      sourceSong: chart.song,
                      existingDraftId: chart.id,
                    });
                    setTab('ai');
                  }}
                >
                  AI 자동 생성으로 채우기
                </Button>
              )}
            </div>
          )}

          <div className="grid items-start gap-4 xl:grid-cols-12">
            {/* --------------------------------------------------------------- */}
            {/* LEFT PANEL (3 cols): Live YouTube Monitor, Timing & Metadata    */}
            {/* --------------------------------------------------------------- */}
            <Card className="space-y-3.5 p-4 xl:col-span-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-white">음원 · 타이밍 설정</h2>
                <SourceBadge source={chart.source} />
              </div>

              {/* YouTube Source + Real Synced Live Monitor */}
              <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-black/35 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-bold text-white/85">
                    <Youtube className="h-3.5 w-3.5 text-[#FB7185]" /> YouTube 동기화
                  </span>
                  {chart.youtubeId && (
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#34D399]">
                        <CheckCircle2 className="h-3 w-3" /> 연결됨
                      </span>
                      <button
                        type="button"
                        onClick={() => setYtVideoVisible((v) => !v)}
                        title={ytVideoVisible ? '영상 화면 가리기 (소리는 유지)' : '영상 화면 보기'}
                        className="rounded p-0.5 text-white/50 hover:bg-white/10 hover:text-white"
                      >
                        {ytVideoVisible ? (
                          <Eye className="h-3.5 w-3.5" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={chart.youtubeUrl || ''}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const extracted = extractYouTubeId(raw);
                      const prevYtId = chart.youtubeId;
                      setChart((c) => ({
                        ...c,
                        youtubeUrl: raw,
                        youtubeId: extracted ?? undefined,
                        thumbnailUrl: extracted
                          ? getYouTubeThumbnailUrl(extracted, 'hq')
                          : c.thumbnailUrl,
                      }));
                      if (extracted && extracted !== prevYtId) {
                        void handleLoadYoutube(raw);
                      }
                    }}
                    placeholder="YouTube URL 또는 영상 ID..."
                    className="min-w-0 flex-1 rounded-xl border border-white/12 bg-black/45 px-2.5 py-1.5 text-xs text-white outline-none focus:border-white/30"
                  />
                  <Button size="sm" variant="secondary" onClick={() => void handleLoadYoutube()}>
                    연결
                  </Button>
                </div>

                {chart.youtubeId && (
                  <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-white/10 bg-black">
                    <YouTubeBackground
                      ref={ytPlayerRef}
                      videoId={chart.youtubeId}
                      startSec={chart.startTimeSec}
                      endSec={chart.endTimeSec}
                      volume={settings.musicVolume * 100}
                      muted={settings.musicVolume === 0}
                      visible={ytVideoVisible}
                      dim={0.18}
                      onReady={() => {
                        const dur = Math.round(ytPlayerRef.current?.getDuration() || 0);
                        if (dur >= 15 && dur <= 600 && chart.endTimeSec === 60 && chart.notes.length === 0) {
                          setChart((c) => ({ ...c, endTimeSec: dur }));
                        }
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Local Audio / MP4 Video Loader & Live Synced Video Monitor */}
              <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-black/35 p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-bold text-white/85">
                    {customMedia?.hasVideo ? (
                      <Film className="h-3.5 w-3.5 text-[#38BDF8]" />
                    ) : (
                      <FileAudio className="h-3.5 w-3.5 text-[#2DD4BF]" />
                    )}
                    로컬 오디오 · MP4 영상
                  </span>
                  {customMedia && (
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#34D399]">
                        <CheckCircle2 className="h-3 w-3" /> 적용됨
                      </span>
                      {customMedia.hasVideo && (
                        <button
                          type="button"
                          onClick={() => setLocalVideoVisible((v) => !v)}
                          title={localVideoVisible ? '영상 화면 가리기 (소리는 유지)' : '영상 화면 보기'}
                          className="rounded p-0.5 text-white/50 hover:bg-white/10 hover:text-white"
                        >
                          {localVideoVisible ? (
                            <Eye className="h-3.5 w-3.5" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleClearLocalMedia}
                        className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-white/55 hover:bg-white/10 hover:text-[#FB7185]"
                      >
                        해제
                      </button>
                    </div>
                  )}
                </div>

                <input
                  type="file"
                  accept={LOCAL_MEDIA_ACCEPT}
                  disabled={importingAudio}
                  onChange={(e) => {
                    const picked = e.target.files?.[0] ?? null;
                    e.currentTarget.value = '';
                    void handleAudioImport(picked);
                  }}
                  className="w-full text-[11px] text-white/65 file:mr-2 file:cursor-pointer file:rounded-lg file:border-0 file:bg-white/10 file:px-2.5 py-1 file:text-xs file:font-semibold file:text-white hover:file:bg-white/18"
                />

                {importingAudio && (
                  <div className="flex items-center gap-2 text-[11px] text-white/70">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2DD4BF]" />
                    <span>오디오 · 영상 분석 및 적용 중...</span>
                  </div>
                )}

                {customMedia && !importingAudio && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/40 px-2.5 py-1.5 text-[11px]">
                    <span className="min-w-0 truncate font-semibold text-white">
                      {customMedia.fileName}
                    </span>
                    <span className="shrink-0 font-display text-[10px] text-white/60 bv-tabular">
                      {customMedia.hasVideo ? 'MP4 배경 · ' : ''}
                      {customMedia.durationSec > 0 ? formatTime(customMedia.durationSec) : ''}
                    </span>
                  </div>
                )}

                {customMedia && (
                  <div
                    className={
                      customMedia.hasVideo
                        ? 'relative aspect-video w-full overflow-hidden rounded-xl border border-white/10 bg-black'
                        : 'pointer-events-none h-0 w-0 overflow-hidden opacity-0'
                    }
                  >
                    <video
                      ref={localMediaElRef}
                      src={customMedia.objectUrl}
                      playsInline
                      preload="auto"
                      muted={Boolean(customBuffer)}
                      className={cn(
                        'h-full w-full object-cover transition-opacity duration-200',
                        customMedia.hasVideo && !localVideoVisible ? 'opacity-0' : 'opacity-100'
                      )}
                    />
                  </div>
                )}
              </div>

              {/* BPM & Beat Grid Offset */}
              <div className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-black/30 p-3 text-xs">
                <div className="space-y-1">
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
                      탭
                    </Button>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-white/60">첫 박자 오프셋 (ms)</span>
                    <button
                      type="button"
                      onClick={() => setGridOffsetMs(Math.round(playheadMs))}
                      className="text-[10px] font-semibold text-white/70 hover:text-white hover:underline"
                    >
                      현재 위치로 설정
                    </button>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setGridOffsetMs((v) => v - 10)}
                      className="rounded-lg border border-white/10 bg-white/[0.05] px-2 py-1 font-display text-[10px] font-bold text-white/80 hover:bg-white/10"
                    >
                      -10
                    </button>
                    <input
                      type="number"
                      min={-2000}
                      max={10000}
                      value={gridOffsetMs}
                      onChange={(e) => setGridOffsetMs(Number(e.target.value) || 0)}
                      className="min-w-0 flex-1 rounded-lg border border-white/12 bg-black/45 px-2 py-1 text-center font-display text-xs text-white bv-tabular"
                    />
                    <button
                      type="button"
                      onClick={() => setGridOffsetMs((v) => v + 10)}
                      className="rounded-lg border border-white/10 bg-white/[0.05] px-2 py-1 font-display text-[10px] font-bold text-white/80 hover:bg-white/10"
                    >
                      +10
                    </button>
                  </div>
                </div>
              </div>

              <label className="block space-y-1 text-xs">
                <span className="text-white/60">곡 대제목 (YouTube / MP3 파일명)</span>
                <input
                  value={chart.song?.title ?? ''}
                  disabled={isAddingDifficultyToSong}
                  placeholder={chart.title}
                  onChange={(e) =>
                    setChart((c) => ({
                      ...c,
                      song: {
                        ...(c.song ?? {
                          id: c.songId,
                          title: '',
                          artist: profile.username || 'Unknown Artist',
                          coverUrl: c.thumbnailUrl,
                          durationSec: c.endTimeSec - c.startTimeSec,
                          bpm: c.bpm,
                          tags: c.tags,
                          createdAt: c.createdAt,
                        }),
                        title: e.target.value,
                      },
                    }))
                  }
                  className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-xs font-semibold text-white outline-none focus:border-white/30 disabled:opacity-65"
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-white/60">채보 제목 (난이도 시트명)</span>
                <input
                  value={chart.title}
                  onChange={(e) => setChart((c) => ({ ...c, title: e.target.value }))}
                  className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-xs font-semibold text-white outline-none focus:border-white/30"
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
                  className="w-full rounded-xl border border-white/12 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-white/30"
                />
              </label>

              <div className="space-y-1.5 text-xs">
                <span className="text-white/60">난이도 · 키 모드</span>
                <div
                  ref={editorDiffRef}
                  className="relative grid grid-cols-4 gap-1 rounded-xl border border-white/10 bg-black/35 p-1"
                >
                  <SlidingHighlight
                    containerRef={editorDiffRef}
                    activeKey={chart.difficulty}
                    style={{
                      borderColor: DIFFICULTY_META[chart.difficulty].color,
                      backgroundColor: DIFFICULTY_META[chart.difficulty].bg,
                    }}
                    className="rounded-lg border transition-[background-color,border-color] duration-200"
                  />
                  {(['easy', 'normal', 'hard', 'expert'] as DifficultyKey[]).map((d) => {
                    const meta = DIFFICULTY_META[d];
                    const active = chart.difficulty === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        data-slide-active={active ? 'true' : undefined}
                        onClick={() => {
                          sharedAudioEngine.playClickSfx(false);
                          setChart((c) => ({ ...c, difficulty: d }));
                        }}
                        style={{ color: active ? meta.color : undefined }}
                        className={cn(
                          'relative z-10 rounded-lg py-1.5 text-[11px] font-bold transition-colors duration-200',
                          !active && 'text-white/60 hover:text-white'
                        )}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>

                <div
                  ref={editorKeyRef}
                  className="relative mt-1 grid grid-cols-4 gap-1 rounded-xl border border-white/10 bg-black/35 p-1"
                >
                  <SlidingHighlight
                    containerRef={editorKeyRef}
                    activeKey={chart.keyCount}
                    className="rounded-lg border border-white/28 bg-white/14"
                  />
                  {KEY_COUNT_OPTIONS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      data-slide-active={chart.keyCount === k ? 'true' : undefined}
                      onClick={() => {
                        sharedAudioEngine.playClickSfx(false);
                        setChart((c) => ({ ...c, keyCount: k }));
                      }}
                      className={cn(
                        'relative z-10 rounded-lg py-1.5 font-display text-[11px] font-bold transition-colors duration-200',
                        chart.keyCount === k ? 'text-white' : 'text-white/60 hover:text-white'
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
            {/* CENTER STAGE (6 cols): Pro Vertical Highway + Minimap           */}
            {/* --------------------------------------------------------------- */}
            <div
              data-smooth-scroll-ignore
              className="relative overflow-hidden rounded-3xl border border-white/12 bg-[#06080E] p-3 shadow-2xl xl:col-span-6"
            >
              <TimelineCanvas
                notes={chart.notes}
                selectedIds={selectedIds}
                keyCount={chart.keyCount}
                keyBindings={settings.keyBindings[chart.keyCount]}
                bpm={chart.bpm}
                durationMs={durationMs}
                snapDiv={snapDiv}
                gridOffsetMs={gridOffsetMs}
                zoomPxPerSec={zoomPxPerSec}
                playheadMs={playheadMs}
                tool={tool}
                waveformPeaks={waveformPeaks}
                pressedLanes={pressedLanes}
                recordingHolds={recordingHolds}
                recordMode={recordMode}
                isPlaying={previewPlaying}
                hasClipboard={clipboard.length > 0}
                onNotesChange={commitNotes}
                onSelectChange={setSelectedIds}
                onSeek={handleSeek}
                onZoomChange={setZoomPxPerSec}
                onContextAction={handleContextAction}
              />

              {/* Compact Bottom Shortcut Strip */}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-white/45">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>Space 재생</span>
                  <span>R 녹화</span>
                  <span>Shift+휠 박자 이동</span>
                  <span>우클릭 메뉴</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShortcutsOpen(true)}
                  className="font-semibold text-white/65 transition hover:text-white"
                >
                  단축키 전체 보기 (?)
                </button>
              </div>
            </div>

            {/* --------------------------------------------------------------- */}
            {/* RIGHT PANEL (3 cols): Note Inspector, Pattern Tools & Auto-Mod  */}
            {/* --------------------------------------------------------------- */}
            <div className="space-y-3.5 xl:col-span-3">
              {/* 1. Note Inspector & Pattern Transform */}
              <Card className="space-y-3.5 p-4">
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-white">
                    <Music2 className="h-4 w-4 text-white/75" />
                    노트 편집
                  </h2>
                  <span className="rounded-full bg-white/[0.07] px-2.5 py-0.5 font-display text-[10px] font-bold text-white/75 bv-tabular">
                    선택 {selectedIds.length}개
                  </span>
                </div>

                {/* Single Note Precision Editor or Summary */}
                <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-black/35 p-3 text-xs bv-tabular">
                  {singleSelectedNote ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-bold text-[#FBBF24]">
                        <span>단일 노트 속성</span>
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
                      {singleSelectedNote.type === 'hold' && (
                        <label className="block space-y-0.5 text-[11px]">
                          <span className="text-white/55">롱노트 길이 (ms)</span>
                          <input
                            type="number"
                            min={0}
                            value={Math.round(singleSelectedNote.durationMs)}
                            onChange={(e) => {
                              const nextDur = Math.max(0, Number(e.target.value) || 0);
                              commitNotes(
                                chart.notes.map((n) =>
                                  n.id === singleSelectedNote.id
                                    ? {
                                        ...n,
                                        durationMs: nextDur >= 100 ? nextDur : 0,
                                        type: nextDur >= 100 ? 'hold' : 'tap',
                                      }
                                    : n
                                )
                              );
                            }}
                            className="w-full rounded-lg border border-white/12 bg-black/50 px-2 py-1 font-display text-xs text-white"
                          />
                        </label>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-white/55">
                      {selectedIds.length > 1
                        ? `${selectedIds.length}개 노트가 선택됨 — 드래그 이동, 우클릭 메뉴, 단축키 편집이 가능합니다.`
                        : '선택 도구(1)로 박스를 드래그해 여러 노트를 한 번에 선택하거나 롱노트 끝단을 드래그해 길이를 조절할 수 있습니다.'}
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
                      <span className="font-display font-bold text-white/85">
                        {noteStats.laneCounts.join(' - ')}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-white/55">채보 끝 시간</span>
                      <span className="font-display font-bold text-white/85">
                        {formatTimeMs(noteStats.lastEndMs)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Pattern Action Grid */}
                <div className="grid grid-cols-2 gap-1.5">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    transition={SPRING_SNAPPY}
                    disabled={chart.notes.length === 0}
                    onClick={quantizeNotes}
                    title="선택(또는 전체) 노트를 현재 1/N 박자 그리드에 맞춤 (Q)"
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] py-2 text-xs font-semibold text-white/85 transition hover:border-white/25 hover:bg-white/[0.1] disabled:opacity-40"
                  >
                    <Grid className="h-3.5 w-3.5 text-white/70" />
                    <span>그리드 정렬</span>
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    transition={SPRING_SNAPPY}
                    disabled={chart.notes.length === 0}
                    onClick={mirrorNotes}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] py-2 text-xs font-semibold text-white/85 transition hover:border-white/25 hover:bg-white/[0.1] disabled:opacity-40"
                  >
                    <FlipHorizontal2 className="h-3.5 w-3.5 text-white/70" />
                    <span>좌우 반전</span>
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    transition={SPRING_SNAPPY}
                    disabled={selectedIds.length === 0}
                    onClick={toggleAccentSelected}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] py-2 text-xs font-semibold text-white/85 transition hover:border-white/25 hover:bg-white/[0.1] disabled:opacity-40"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#F472B6]" />
                    <span>강조 토글</span>
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    transition={SPRING_SNAPPY}
                    disabled={selectedIds.length === 0}
                    onClick={copySelected}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] py-2 text-xs font-semibold text-white/85 transition hover:border-white/25 hover:bg-white/[0.1] disabled:opacity-40"
                  >
                    <Copy className="h-3.5 w-3.5 text-white/70" />
                    <span>선택 복사</span>
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    transition={SPRING_SNAPPY}
                    disabled={clipboard.length === 0}
                    onClick={pasteClipboard}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] py-2 text-xs font-semibold text-white/85 transition hover:border-white/25 hover:bg-white/[0.1] disabled:opacity-40"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5 text-[#34D399]" />
                    <span>붙여넣기</span>
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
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
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] py-2 text-xs font-semibold text-white/75 transition hover:border-[#FB7185]/45 hover:text-[#FB7185] disabled:opacity-40"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>전체 비우기</span>
                  </motion.button>
                </div>

                {/* Quick Sync Timing Nudge */}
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

              {/* 2. Automated Quality Inspection (Auto-Mod with Click-to-Jump) */}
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

                {validationIssues.length > 0 && (
                  <div className="max-h-32 space-y-1 overflow-y-auto pr-0.5">
                    {validationIssues.map((iss, idx) => (
                      <button
                        key={`${iss.code}-${idx}`}
                        type="button"
                        onClick={() => {
                          if (typeof iss.timeMs === 'number') handleSeek(iss.timeMs);
                          if (iss.noteId) setSelectedIds([iss.noteId]);
                        }}
                        className="flex w-full items-start gap-1.5 rounded-lg border border-white/[0.06] bg-black/30 px-2 py-1.5 text-left text-[11px] transition hover:border-white/20 hover:bg-white/[0.06]"
                      >
                        <AlertTriangle
                          className={cn(
                            'mt-0.5 h-3 w-3 shrink-0',
                            iss.severity === 'error' ? 'text-[#FB7185]' : 'text-[#FBBF24]'
                          )}
                        />
                        <span className="line-clamp-2 flex-1 text-white/75">{iss.message}</span>
                      </button>
                    ))}
                  </div>
                )}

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

              {/* 3. JSON Import / Export Card */}
              <Card className="space-y-2.5 p-4">
                <div className="text-xs font-extrabold text-white/85">파일 입출력</div>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<FileJson className="h-3.5 w-3.5" />}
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
          <div className="sticky bottom-16 z-30 flex flex-col gap-3 rounded-2xl border border-white/14 bg-[#0B101B]/95 px-4 py-3 shadow-[0_-10px_35px_rgba(0,0,0,0.65)] backdrop-blur-2xl md:bottom-3 xl:flex-row xl:items-center">
            {/* Left: Play/Pause + Rewind + Timecode + Speed + Metronome/Hitsound */}
            <div className="flex flex-wrap items-center gap-2">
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
                onClick={() => handleSeek(0)}
                title="처음으로 (00:00)"
                aria-label="처음으로 이동"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/[0.05] text-white/75 transition hover:bg-white/15 hover:text-white"
              >
                <SkipBack className="h-3.5 w-3.5" />
              </button>

              <div className="font-display text-xs font-bold text-white bv-tabular">
                <span className="text-white">{formatTimeMs(playheadMs)}</span>
                <span className="mx-1 text-white/35">/</span>
                <span className="text-white/55">{formatTimeMs(durationMs)}</span>
              </div>

              {/* Playback Speed Pills */}
              <div
                ref={editorRateRef}
                className="relative inline-flex items-center gap-0.5 rounded-full border border-white/10 bg-black/40 p-0.5"
              >
                <SlidingHighlight
                  containerRef={editorRateRef}
                  activeKey={playbackRate}
                  className="rounded-full bg-white shadow-sm"
                />
                {EDITOR_PLAYBACK_RATES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    data-slide-active={playbackRate === r ? 'true' : undefined}
                    onClick={() => handleChangePlaybackRate(r)}
                    className={cn(
                      'relative z-10 rounded-full px-2 py-0.5 font-display text-[10px] font-bold transition-colors duration-200 bv-tabular',
                      playbackRate === r ? 'text-[#090B10]' : 'text-white/50 hover:text-white'
                    )}
                  >
                    {r}x
                  </button>
                ))}
              </div>

              {/* Metronome & Hitsound Toggles */}
              <button
                type="button"
                onClick={() => setMetronomeEnabled((v) => !v)}
                title="메트로놈 (M)"
                aria-label="메트로놈 전환"
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[10px] font-bold transition',
                  metronomeEnabled
                    ? 'border-white/30 bg-white/14 text-white'
                    : 'border-white/10 bg-black/35 text-white/50 hover:text-white'
                )}
              >
                {metronomeEnabled ? <Bell className="h-3 w-3" /> : <BellOff className="h-3 w-3" />}
                <span>메트로놈</span>
              </button>

              <button
                type="button"
                onClick={() => setHitsoundEnabled((v) => !v)}
                title="노트 타격음 (H)"
                aria-label="노트 타격음 전환"
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[10px] font-bold transition',
                  hitsoundEnabled
                    ? 'border-white/30 bg-white/14 text-white'
                    : 'border-white/10 bg-black/35 text-white/50 hover:text-white'
                )}
              >
                {hitsoundEnabled ? (
                  <Volume2 className="h-3 w-3" />
                ) : (
                  <VolumeX className="h-3 w-3" />
                )}
                <span>타격음</span>
              </button>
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
                onChange={(e) => handleSeek(Number(e.target.value))}
                className="h-1.5 w-full cursor-pointer accent-white"
              />
            </div>

            {/* Right: Extended Beat Snap Divisors + Zoom Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 xl:justify-end">
              <div
                ref={editorSnapRef}
                className="relative inline-flex items-center gap-0.5 rounded-full border border-white/10 bg-black/40 p-0.5"
              >
                <SlidingHighlight
                  containerRef={editorSnapRef}
                  activeKey={snapDiv}
                  className="rounded-full bg-white shadow-sm"
                />
                {EDITOR_SNAP_DIVISORS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    data-slide-active={snapDiv === d ? 'true' : undefined}
                    onClick={() => {
                      sharedAudioEngine.playClickSfx(false);
                      setSnapDiv(d);
                    }}
                    className={cn(
                      'relative z-10 rounded-full px-2 py-1 font-display text-[10px] font-bold transition-colors duration-200',
                      snapDiv === d ? 'text-[#090B10]' : 'text-white/50 hover:text-white'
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
                <span className="w-10 text-center font-display text-[10px] font-bold text-white/65 bv-tabular">
                  {Math.round((zoomPxPerSec / 145) * 100)}%
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="타임라인 확대"
                  onClick={() => setZoomPxPerSec((z) => Math.min(360, z + 25))}
                >
                  <ZoomIn className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODALS: Publish, JSON Import, Shortcuts/Guide, Inline Version History */}
      {/* ===================================================================== */}
      <PublishModal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        chart={chart}
        localMedia={customMedia}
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
          onTestPlay(imported, null);
        }}
      />

      <EditorShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <Modal
        open={editorVersionsOpen}
        onClose={() => setEditorVersionsOpen(false)}
        title="버전 기록 및 복원"
        subtitle={`${chart.title} · 현재 v${chart.version}`}
        maxWidth="max-w-lg"
      >
        <div className="space-y-3 text-xs">
          {editorVersionsLoading ? (
            <div className="flex items-center justify-center py-8 text-white/50">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 버전 기록 불러오는 중...
            </div>
          ) : editorVersions.length === 0 ? (
            <div className="rounded-xl border border-white/[0.08] bg-black/25 p-6 text-center text-white/50">
              저장된 버전 기록이 없습니다.
            </div>
          ) : (
            <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {editorVersions.map((ver) => (
                <div
                  key={ver.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-black/30 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-display font-bold text-white bv-tabular">
                        v{ver.version}
                      </span>
                      <span className="text-[11px] text-white/45 bv-tabular">
                        노트 {ver.noteCount}개 · {new Date(ver.createdAt).toLocaleString('ko-KR')}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-white/75">{ver.summary}</div>
                  </div>
                  {ver.notesSnapshot && ver.notesSnapshot.length > 0 && (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<RotateCcw className="h-3 w-3" />}
                      onClick={() => {
                        commitNotes(ver.notesSnapshot!);
                        setEditorVersionsOpen(false);
                        pushToast('info', `v${ver.version} 노트를 복원했습니다`, 'Ctrl+Z로 되돌릴 수 있습니다.');
                      }}
                    >
                      복원
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
