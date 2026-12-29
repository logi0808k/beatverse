import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  FileJson,
  FolderOpen,
  Play,
  Upload,
  Wrench,
  Youtube,
} from 'lucide-react';
import {
  MAX_CHART_JSON_BYTES,
  parseImportedChartJson,
  type ImportedChartResult,
} from '../../lib/chartJsonImporter';
import { formatTime } from '../../lib/utils';
import type { Chart } from '../../types/game';
import { DifficultyBadge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

const FORMAT_LABELS: Record<ImportedChartResult['detectedFormat'], string> = {
  beatverse_chart: 'BEATVERSE 정규 채보 JSON',
  ai_bundle: 'AI 생성 채보 번들 JSON',
  custom_notes: '커스텀 노트 데이터 JSON',
};

export function JsonImportModal({
  open,
  initialFile = null,
  hasExistingNotes = false,
  creatorId,
  creatorName,
  onClose,
  onConfirmImport,
  onQuickTestPlay,
}: {
  open: boolean;
  initialFile?: File | null;
  hasExistingNotes?: boolean;
  creatorId?: string;
  creatorName?: string;
  onClose: () => void;
  onConfirmImport: (chart: Chart) => void;
  onQuickTestPlay?: (chart: Chart) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [mode, setMode] = useState<'file' | 'paste'>('file');
  const [dragActive, setDragActive] = useState(false);
  const [autoRepair, setAutoRepair] = useState(true);
  const [fileName, setFileName] = useState<string>('');
  const [rawText, setRawText] = useState<string>('');
  const [parsedResult, setParsedResult] = useState<ImportedChartResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runParse = (text: string, nameHint: string, repair: boolean) => {
    setErrorMsg(null);
    if (!text.trim()) {
      setParsedResult(null);
      return;
    }
    try {
      const fallbackTitle = nameHint
        ? nameHint.replace(/\.json$/i, '').replace(/[_-]+/g, ' ').trim()
        : undefined;
      const res = parseImportedChartJson(text, {
        fallbackTitle,
        autoRepair: repair,
        creatorId,
        creatorName,
      });
      setParsedResult(res);
    } catch (err) {
      setParsedResult(null);
      setErrorMsg(err instanceof Error ? err.message : 'JSON 파일을 해석할 수 없습니다.');
    }
  };

  const loadFileObject = async (file: File | null) => {
    if (!file) return;
    setErrorMsg(null);
    if (file.size > MAX_CHART_JSON_BYTES) {
      setParsedResult(null);
      setErrorMsg('JSON 파일 크기가 5MB를 초과합니다. 5MB 이하 채보 파일을 선택해 주세요.');
      return;
    }
    try {
      const text = await file.text();
      setFileName(file.name);
      setRawText(text);
      runParse(text, file.name, autoRepair);
    } catch {
      setParsedResult(null);
      setErrorMsg('파일을 읽는 중 오류가 발생했습니다.');
    }
  };

  // Automatically parse a file dropped directly onto StudioPage
  useEffect(() => {
    if (open && initialFile) {
      setMode('file');
      void loadFileObject(initialFile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile, open]);

  // Re-run validation when autoRepair checkbox toggles
  useEffect(() => {
    if (open && rawText.trim()) {
      runParse(rawText, fileName, autoRepair);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRepair]);

  const resetAndClose = () => {
    setDragActive(false);
    setErrorMsg(null);
    setParsedResult(null);
    setRawText('');
    setFileName('');
    onClose();
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    if (dropped) {
      void loadFileObject(dropped);
    }
  };

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      title="JSON 채보 파일 불러오기"
      subtitle="저장해 둔 BEATVERSE 맵(.json)이나 커스텀 채보 JSON 파일을 업로드해 스튜디오 편집기로 불러옵니다."
      maxWidth="max-w-xl"
    >
      <div className="space-y-4 text-xs">
        {/* Input Mode Tabs */}
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--bv-bg-elevated)] p-1">
          <button
            type="button"
            onClick={() => setMode('file')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 font-semibold transition ${
              mode === 'file'
                ? 'bg-[var(--bv-surface)] text-[var(--bv-text)]'
                : 'text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
            }`}
          >
            <Upload className="h-3.5 w-3.5" /> JSON 파일 업로드
          </button>
          <button
            type="button"
            onClick={() => setMode('paste')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 font-semibold transition ${
              mode === 'paste'
                ? 'bg-[var(--bv-surface)] text-[var(--bv-text)]'
                : 'text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
            }`}
          >
            <ClipboardPaste className="h-3.5 w-3.5" /> JSON 코드 붙여넣기
          </button>
        </div>

        {mode === 'file' ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed p-7 text-center transition ${
              dragActive
                ? 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)]'
                : 'border-[var(--bv-border-strong)] bg-[var(--bv-bg-elevated)] hover:border-[var(--bv-primary)] hover:bg-[var(--bv-surface)]'
            }`}
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--bv-primary-soft)] text-[var(--bv-primary)]">
              <FileJson className="h-6 w-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-[var(--bv-text)]">
                {fileName ? `선택된 파일: ${fileName}` : '클릭하거나 이 영역에 .json 파일을 드래그하세요'}
              </p>
              <p className="mt-1 text-[11px] text-[var(--bv-text-muted)]">
                BEATVERSE 채보 JSON, AI 생성 JSON, 커스텀 notes 배열 JSON 지원 (최대 5MB)
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              icon={<FolderOpen className="h-3.5 w-3.5" />}
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
            >
              파일 선택하기
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json,text/plain"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                void loadFileObject(f);
                e.target.value = '';
              }}
            />
          </div>
        ) : (
          <div className="space-y-2">
            <textarea
              rows={6}
              value={rawText}
              onChange={(e) => {
                const val = e.target.value;
                setFileName('');
                setRawText(val);
                runParse(val, '', autoRepair);
              }}
              placeholder='{"title": "My Song", "bpm": 140, "keyCount": 4, "notes": [{"lane": 0, "timeMs": 1000, "durationMs": 0, "type": "tap"}]}'
              className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-3 font-mono text-xs text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
            />
          </div>
        )}

        {/* Auto-repair toggle */}
        <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3.5 py-2.5">
          <span className="flex items-center gap-2 font-medium text-[var(--bv-text)]">
            <Wrench className="h-3.5 w-3.5 text-[var(--bv-primary)]" />
            레인 범위 초과 · 중복 노트 · 짧은 롱노트 자동 보정
          </span>
          <input
            type="checkbox"
            checked={autoRepair}
            onChange={(e) => setAutoRepair(e.target.checked)}
            className="accent-[var(--bv-primary)]"
          />
        </label>

        {/* Parse Error Banner */}
        {errorMsg && (
          <div className="flex items-start gap-2 rounded-xl border border-[var(--bv-danger)]/45 bg-[var(--bv-danger)]/12 p-3 text-[var(--bv-danger)]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Parsed Chart Preview & Validation Summary */}
        {parsedResult && (
          <div className="space-y-3 rounded-2xl border border-[var(--bv-border-strong)] bg-[var(--bv-bg-elevated)] p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--bv-success)]">
                  <CheckCircle2 className="h-3 w-3" />
                  {FORMAT_LABELS[parsedResult.detectedFormat]} 인식 완료
                </span>
                <h3 className="mt-0.5 text-base font-bold text-[var(--bv-text)]">
                  {parsedResult.chart.title}
                </h3>
                <p className="text-[11px] text-[var(--bv-text-muted)]">
                  {parsedResult.chart.song?.artist || 'Unknown Artist'}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <DifficultyBadge
                  difficulty={parsedResult.chart.difficulty}
                  rating={parsedResult.chart.levelRating}
                />
                <span className="rounded-lg bg-[var(--bv-primary-soft)] px-2 py-0.5 font-display text-xs font-bold text-[var(--bv-primary)]">
                  {parsedResult.chart.keyCount}K
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-xl bg-black/25 p-3 text-[11px] sm:grid-cols-4 bv-tabular">
              <div>
                <div className="text-[var(--bv-text-subtle)]">BPM / 길이</div>
                <div className="mt-0.5 font-display font-bold text-[var(--bv-text)]">
                  {parsedResult.chart.bpm} BPM ·{' '}
                  {formatTime(parsedResult.chart.endTimeSec - parsedResult.chart.startTimeSec)}
                </div>
              </div>
              <div>
                <div className="text-[var(--bv-text-subtle)]">총 노트 수</div>
                <div className="mt-0.5 font-display font-bold text-[var(--bv-text)]">
                  {parsedResult.validation.noteCount}개
                </div>
              </div>
              <div>
                <div className="text-[var(--bv-text-subtle)]">롱노트 / 동시입력</div>
                <div className="mt-0.5 font-display font-bold text-[var(--bv-text)]">
                  {parsedResult.validation.holdCount} / {parsedResult.validation.chordCount}
                </div>
              </div>
              <div>
                <div className="text-[var(--bv-text-subtle)]">검증 점수</div>
                <div
                  className={`mt-0.5 font-display font-bold ${
                    parsedResult.validation.score >= 80
                      ? 'text-[var(--bv-success)]'
                      : 'text-[var(--bv-warning)]'
                  }`}
                >
                  {parsedResult.validation.score} / 100
                </div>
              </div>
            </div>

            {parsedResult.chart.youtubeId && (
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--bv-success)]">
                <Youtube className="h-3.5 w-3.5" />
                <span>YouTube 배경 영상 ID ({parsedResult.chart.youtubeId}) 자동 연결됨</span>
              </div>
            )}

            {parsedResult.warnings.length > 0 && (
              <ul className="space-y-1 rounded-xl bg-[var(--bv-warning)]/10 p-2.5 text-[11px] text-[var(--bv-warning)]">
                {parsedResult.warnings.map((w, i) => (
                  <li key={i}>• {w}</li>
                ))}
              </ul>
            )}

            {hasExistingNotes && (
              <p className="text-[11px] text-[var(--bv-text-muted)]">
                ※ 현재 편집기에 작성 중인 노트가 있습니다. 불러오면 새 임시 저장본으로 안전하게 열립니다.
              </p>
            )}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={resetAndClose}>
            취소
          </Button>
          {parsedResult && onQuickTestPlay && parsedResult.chart.notes.length > 0 && (
            <Button
              type="button"
              variant="outline"
              icon={<Play className="h-4 w-4" />}
              onClick={() => {
                const imported = parsedResult.chart;
                resetAndClose();
                onQuickTestPlay(imported);
              }}
            >
              바로 테스트 플레이
            </Button>
          )}
          <Button
            type="button"
            disabled={!parsedResult}
            icon={<FolderOpen className="h-4 w-4" />}
            onClick={() => {
              if (!parsedResult) return;
              const imported = parsedResult.chart;
              resetAndClose();
              onConfirmImport(imported);
            }}
          >
            편집기로 불러오기
          </Button>
        </div>
      </div>
    </Modal>
  );
}
