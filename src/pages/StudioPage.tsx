import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  Eraser,
  FileJson,
  FolderOpen,
  Hand,
  MousePointer2,
  Pause,
  Play,
  PlusSquare,
  Redo2,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Youtube,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { useToast } from '../contexts/ToastContext';
import { DIFFICULTY_META, KEY_COUNT_OPTIONS } from '../data/keyLayouts';
import { analyzeAudioFile } from '../lib/audioAnalyzer';
import { BeatverseAudioEngine } from '../lib/audioSynth';
import { validateAndRepairChart } from '../lib/chartValidator';
import { deleteDraftChart, loadDraftCharts, saveDraftChart } from '../lib/localStore';
import { extractYouTubeId, fetchYouTubeMetadata, getYouTubeThumbnailUrl } from '../lib/youtube';
import { publishChartToSupabase } from '../services/repository';
import { formatTimeMs, generateCoverDataUrl, uid } from '../lib/utils';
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
    thumbnailUrl: generateCoverDataUrl('New Chart', '#9B6CFF', '#00D9FF'),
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
  onTestPlay,
  onPublished,
}: {
  initialChart?: Chart | null;
  onTestPlay: (chart: Chart, audioBuffer?: AudioBuffer | null) => void;
  onPublished: (chart: Chart) => void;
}) {
  const { user, profile } = useAuth();
  const { settings } = useSettings();
  const { pushToast } = useToast();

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
  const [zoomPxPerSec, setZoomPxPerSec] = useState(140);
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
    }
  }, [initialChart]);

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
      !window.confirm(`선택한 노트 ${selectedIds.length}개를 한 번에 삭제하시겠습니까? (Ctrl+Z로 복구 가능)`)
    ) {
      return;
    }
    const sel = new Set(selectedIds);
    commitNotes(chart.notes.filter((n) => !sel.has(n.id)));
    setSelectedIds([]);
  }, [chart.notes, commitNotes, selectedIds]);

  // Debounced automatic draft protection so work is never accidentally lost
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
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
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
    const anchorMs = playheadMs;
    if (customBuffer) {
      eng.startAudioBuffer(customBuffer, chart.startTimeSec + playheadMs / 1000);
    } else if (chart.song?.synthSpec) {
      eng.startSynth(chart.song.synthSpec, chart.startTimeSec + playheadMs / 1000);
    }

    const playedIds = new Set<string>();
    const loop = () => {
      const nowMs = customBuffer || chart.song?.synthSpec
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
    stopPreview(); // Always stop editor preview so music never overlaps!
    const ytId =
      chart.youtubeId || (chart.youtubeUrl ? extractYouTubeId(chart.youtubeUrl) ?? undefined : undefined);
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
      youtubeId: chart.youtubeUrl ? extractYouTubeId(chart.youtubeUrl) ?? undefined : chart.youtubeId,
    };
    const nextList = saveDraftChart(updated);
    setDrafts(nextList);
    setChart(updated);
    pushToast('success', '임시 저장 완료 (로컬 저장소)', `${updated.title} (${updated.notes.length} 노트)`);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(chart, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${chart.title.replace(/[^a-zA-Z0-9가-힣_-]/g, '_') || 'beatverse_chart'}.json`;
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
      className="relative space-y-6"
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
        <div className="pointer-events-none fixed inset-4 z-40 flex items-center justify-center rounded-3xl border-2 border-dashed border-[var(--bv-primary)] bg-[#090A0D]/80 backdrop-blur-sm">
          <div className="flex items-center gap-3 rounded-2xl border border-[var(--bv-border-strong)] bg-[var(--bv-surface)] px-6 py-4 text-sm font-bold text-[var(--bv-text)] shadow-2xl">
            <FileJson className="h-6 w-6 text-[var(--bv-primary)]" />
            <span>여기에 .json 채보 파일을 놓아 스튜디오로 바로 불러오기</span>
          </div>
        </div>
      )}

      {/* Header, Tabs & Quick Studio Actions */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold text-[var(--bv-text)]">맵 제작 스튜디오</h1>
          <p className="mt-1 text-sm text-[var(--bv-text-muted)]">
            YouTube 링크로 AI 채보를 생성하거나, JSON 채보 파일을 업로드하고 타임라인 편집기로 다듬어 게시하세요.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-panel)] p-1">
            {[
              { id: 'ai', label: 'AI 자동 생성' },
              { id: 'editor', label: '채보 편집기' },
              { id: 'drafts', label: `임시 저장 (${drafts.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  stopPreview();
                  setTab(t.id as typeof tab);
                }}
                className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  tab === t.id
                    ? 'bg-[var(--bv-primary)] text-[#090A0D] shadow-sm'
                    : 'text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
                }`}
              >
                {t.id === 'ai' && <Sparkles className="h-3.5 w-3.5" />}
                {t.label}
              </button>
            ))}
          </div>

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
            <div className="flex flex-wrap items-center gap-1.5">
              {autoSaveStatus && (
                <span className="mr-1 text-[11px] font-medium text-[var(--bv-success)] bv-tabular">
                  ✓ {autoSaveStatus}
                </span>
              )}
              <Button size="sm" variant="secondary" icon={<Save className="h-3.5 w-3.5" />} onClick={handleSaveDraft}>
                저장
              </Button>
              <Button size="sm" icon={<Play className="h-3.5 w-3.5" />} onClick={launchEditorTestPlay}>
                게임 테스트
              </Button>
              <Button size="sm" variant="outline" icon={<Upload className="h-3.5 w-3.5" />} onClick={() => setPublishOpen(true)}>
                게시
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Tab: AI Generator */}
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
                payload.thumbnailUrl || generateCoverDataUrl(payload.title, '#00D9FF', '#9B6CFF'),
              notes: payload.notes,
              noteCount: payload.notes.length,
              song: {
                id: uid('song'),
                title: payload.title,
                artist: payload.artist,
                coverUrl:
                  payload.thumbnailUrl ||
                  generateCoverDataUrl(payload.title, '#00D9FF', '#9B6CFF'),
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
            pushToast('success', '생성된 채보를 편집기로 불러왔습니다');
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
                payload.thumbnailUrl || generateCoverDataUrl(payload.title, '#00D9FF', '#9B6CFF'),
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

      {/* Tab: Saved Drafts */}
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
            <Card className="p-10 text-center text-sm text-[var(--bv-text-muted)]">
              아직 로컬에 임시 저장된 맵이 없습니다.
            </Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {drafts.map((d) => (
                <Card key={d.id} className="flex flex-col justify-between gap-3 p-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <DifficultyBadge difficulty={d.difficulty} rating={d.levelRating} />
                      <SourceBadge source={d.source} />
                      <span className="font-display text-xs text-[var(--bv-secondary)]">
                        {d.keyCount}K
                      </span>
                    </div>
                    <h3 className="mt-2 truncate text-base font-bold text-[var(--bv-text)]">
                      {d.title}
                    </h3>
                    <p className="text-xs text-[var(--bv-text-muted)]">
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

      {/* Tab: Manual Timeline Editor */}
      {tab === 'editor' && (
        <div className="grid gap-5 xl:grid-cols-4">
          {/* Left Metadata Sidebar */}
          <Card className="space-y-4 p-4 xl:col-span-1">
            <h2 className="text-sm font-bold text-[var(--bv-text)]">곡 / 채보 기본 정보</h2>

            <label className="block space-y-1 text-xs">
              <span className="text-[var(--bv-text-muted)]">맵 제목</span>
              <input
                value={chart.title}
                onChange={(e) => setChart((c) => ({ ...c, title: e.target.value }))}
                className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-[var(--bv-text-muted)]">아티스트</span>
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
                className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
              />
            </label>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 font-semibold text-[var(--bv-text-muted)]">
                  <Youtube className="h-3.5 w-3.5 text-[#FF4F7D]" /> YouTube 배경 영상
                </span>
                {chart.youtubeId && (
                  <span className="text-[10px] font-bold text-[#2DE0A0]">✓ 연결됨</span>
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
                      thumbnailUrl: extracted ? getYouTubeThumbnailUrl(extracted, 'hq') : c.thumbnailUrl,
                    }));
                  }}
                  placeholder="https://youtu.be/..."
                  className="min-w-0 flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-2.5 py-2 text-xs text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                />
                <Button size="sm" variant="secondary" onClick={handleLoadYoutube}>
                  연결
                </Button>
              </div>
              {chart.youtubeId && (
                <div className="overflow-hidden rounded-xl border border-white/10 bg-black/40">
                  <img
                    src={getYouTubeThumbnailUrl(chart.youtubeId, 'hq')}
                    alt="YouTube 배경 미리보기"
                    className="h-24 w-full object-cover"
                  />
                </div>
              )}
            </div>

            <label className="block space-y-1 text-xs">
              <span className="text-[var(--bv-text-muted)]">오디오 불러오기 (자동 BPM 추정)</span>
              <input
                type="file"
                accept="audio/*"
                onChange={(e) => handleAudioImport(e.target.files?.[0] ?? null)}
                className="w-full text-[11px] text-[var(--bv-text-muted)] file:mr-2 file:rounded-lg file:border-0 file:bg-[var(--bv-primary-soft)] file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-[var(--bv-text)]"
              />
            </label>

            <div className="space-y-1.5 text-xs">
              <span className="text-[var(--bv-text-muted)]">BPM</span>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  min={40}
                  max={300}
                  value={chart.bpm}
                  onChange={(e) => setChart((c) => ({ ...c, bpm: Number(e.target.value) || 120 }))}
                  className="min-w-0 flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-1.5 font-display text-sm text-[var(--bv-text)]"
                />
                <Button size="sm" variant="secondary" icon={<Hand className="h-3.5 w-3.5" />} onClick={handleTapBpm}>
                  박자 탭
                </Button>
              </div>
            </div>

            <div className="space-y-1.5 text-xs">
              <span className="text-[var(--bv-text-muted)]">난이도</span>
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
                      className={`rounded-lg border py-1.5 text-[11px] font-bold transition ${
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

            <div className="space-y-1.5 text-xs">
              <span className="text-[var(--bv-text-muted)]">키 모드</span>
              <div className="grid grid-cols-4 gap-1">
                {KEY_COUNT_OPTIONS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setChart((c) => ({ ...c, keyCount: k }))}
                    className={`rounded-lg border py-1.5 font-display text-[11px] font-bold transition ${
                      chart.keyCount === k
                        ? 'border-[var(--bv-secondary)] bg-[var(--bv-secondary-soft)] text-[var(--bv-secondary)]'
                        : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)]'
                    }`}
                  >
                    {k}K
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="space-y-1">
                <span className="text-[var(--bv-text-muted)]">시작 시간 (초)</span>
                <input
                  type="number"
                  min={0}
                  value={chart.startTimeSec}
                  onChange={(e) =>
                    setChart((c) => ({ ...c, startTimeSec: Math.max(0, Number(e.target.value) || 0) }))
                  }
                  className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-2.5 py-1.5 font-display text-xs text-[var(--bv-text)]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[var(--bv-text-muted)]">종료 시간 (초)</span>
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
                  className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-2.5 py-1.5 font-display text-xs text-[var(--bv-text)]"
                />
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="text-[var(--bv-text-muted)]">태그 (쉼표 구분)</span>
              <input
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="kpop, electronic, 4k"
                className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-1.5 text-xs text-[var(--bv-text)]"
              />
            </label>

            {/* Validation summary */}
            <div className="space-y-2 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--bv-text)]">실시간 채보 검증</span>
                <span
                  className={`font-display font-bold ${
                    validation.score >= 80
                      ? 'text-[#2DE0A0]'
                      : validation.score >= 55
                        ? 'text-[#FFBE3B]'
                        : 'text-[#FF4F7D]'
                  }`}
                >
                  {validation.score}점
                </span>
              </div>
              <div className="flex justify-between text-[11px] text-[var(--bv-text-muted)]">
                <span>노트 {validation.noteCount}</span>
                <span>오류 {validation.errors.length}</span>
                <span>경고 {validation.warnings.length}</span>
              </div>
              {(validation.errors.length > 0 || validation.warnings.length > 0) && (
                <Button size="sm" variant="secondary" className="w-full" onClick={handleAutoRepair}>
                  자동 보정 적용
                </Button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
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
              <Button size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={handleExportJson}>
                JSON 내보내기
              </Button>
            </div>
            <Button size="sm" variant="secondary" className="w-full" icon={<Save className="h-3.5 w-3.5" />} onClick={handleSaveDraft}>
              로컬 임시 저장
            </Button>
            <Button
              size="md"
              className="w-full"
              icon={<Play className="h-4 w-4" />}
              onClick={launchEditorTestPlay}
            >
              실제 게임 테스트
            </Button>
            <Button
              size="md"
              variant="outline"
              className="w-full"
              icon={<Upload className="h-4 w-4" />}
              onClick={() => setPublishOpen(true)}
            >
              커뮤니티 게시
            </Button>
          </Card>

          {/* Right Timeline Area */}
          <div className="space-y-3 xl:col-span-3">
            {/* Toolbar */}
            <Card className="flex flex-wrap items-center justify-between gap-2 p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  { id: 'select', label: '선택 (1)', icon: MousePointer2 },
                  { id: 'tap', label: '일반 노트 (2)', icon: PlusSquare },
                  { id: 'hold', label: '롱 노트 (3)', icon: PlusSquare },
                  { id: 'erase', label: '삭제 (4)', icon: Eraser },
                ] as const).map((t) => {
                  const Icon = t.icon;
                  const active = tool === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTool(t.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'bg-[var(--bv-primary)] text-white'
                          : 'bg-white/6 text-[var(--bv-text-muted)] hover:bg-white/12'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {t.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="icon" variant="ghost" aria-label="실행 취소" onClick={undo} disabled={undoStack.length === 0}>
                  <Undo2 className="h-4 w-4" />
                </Button>
                <Button size="icon" variant="ghost" aria-label="다시 실행" onClick={redo} disabled={redoStack.length === 0}>
                  <Redo2 className="h-4 w-4" />
                </Button>
                <Button size="icon" variant="ghost" aria-label="복사" onClick={copySelected} disabled={selectedIds.length === 0}>
                  <Copy className="h-4 w-4" />
                </Button>
                <Button size="icon" variant="ghost" aria-label="선택 삭제" onClick={deleteSelected} disabled={selectedIds.length === 0}>
                  <Trash2 className="h-4 w-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="전체 노트 초기화"
                  title="전체 노트 초기화 (Ctrl+Z로 복구 가능)"
                  disabled={chart.notes.length === 0}
                  onClick={() => {
                    commitNotes([]);
                    setSelectedIds([]);
                    pushToast('info', '모든 노트를 비웠습니다', 'Ctrl+Z로 되돌릴 수 있습니다.');
                  }}
                >
                  <RotateCcw className="h-4 w-4" />
                </Button>

                <select
                  aria-label="박자 스냅"
                  value={snapDiv}
                  onChange={(e) => setSnapDiv(Number(e.target.value))}
                  className="rounded-lg border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-2 py-1.5 text-xs text-[var(--bv-text)]"
                >
                  {[1, 2, 3, 4, 6, 8, 12, 16].map((d) => (
                    <option key={d} value={d}>
                      1/{d} 박자 스냅
                    </option>
                  ))}
                </select>

                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="축소"
                  onClick={() => setZoomPxPerSec((z) => Math.max(70, z - 25))}
                >
                  <ZoomOut className="h-4 w-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="확대"
                  onClick={() => setZoomPxPerSec((z) => Math.min(340, z + 25))}
                >
                  <ZoomIn className="h-4 w-4" />
                </Button>

                <Button
                  size="sm"
                  variant={previewPlaying ? 'danger' : 'secondary'}
                  icon={previewPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  onClick={togglePreview}
                >
                  {previewPlaying ? '정지' : '미리 듣기'}
                </Button>
              </div>
            </Card>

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

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--bv-text-subtle)]">
              <span>
                현재 위치 <strong className="font-display text-[var(--bv-secondary)]">{formatTimeMs(playheadMs)}</strong> · 선택됨 {selectedIds.length}개
              </span>
              <span>
                팁: Shift+클릭 강조/다중 선택 · 롱 노트 드래그 · 우클릭 즉시 삭제 · Ctrl+Z/Y/C/V
              </span>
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
