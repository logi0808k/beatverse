import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Headphones,
  Keyboard,
  Monitor,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useSettings } from '../../contexts/SettingsContext';
import { useToast } from '../../contexts/ToastContext';
import { formatKeyCode } from '../../data/keyLayouts';
import { judgeTiming } from '../../engine/scoring';
import { sharedAudioEngine } from '../../lib/audioSynth';
import {
  computeAutoCalibrationResult,
  normalizeBeatDeltaMs,
  type AutoCalibrationResult,
} from '../../lib/calibration';
import type { JudgementType } from '../../types/game';
import { useDeviceMode } from '../../lib/device';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

const BEAT_MS = 500; // 120 BPM
const QUICK_TAP_TARGET = 10;
const TWO_STEP_TAP_TARGET = 8;

type WizardStage = 'intro' | 'audio_tap' | 'visual_tap' | 'preview';

interface TapMarker {
  id: number;
  deltaMs: number;
  atPerfMs: number;
}

interface PreviewFeedback {
  judgement: JudgementType;
  deltaMs: number;
  atPerfMs: number;
}

const IGNORED_KEYS = new Set([
  'Escape',
  'Tab',
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'CapsLock',
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
]);

export function AutoCalibrationModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { settings, updateSettings, persistToRemote } = useSettings();
  const { user } = useAuth();
  const { pushToast } = useToast();
  const { isMobileUi } = useDeviceMode();

  const [mode, setMode] = useState<'quick' | 'two_step'>('quick');
  const [stage, setStage] = useState<WizardStage>('intro');
  const [audioTaps, setAudioTaps] = useState<number[]>([]);
  const [visualTaps, setVisualTaps] = useState<number[]>([]);
  const [markers, setMarkers] = useState<TapMarker[]>([]);
  const [lastPressedKey, setLastPressedKey] = useState<string>('SPACE');
  const [result, setResult] = useState<AutoCalibrationResult | null>(null);
  const [draftAudioOffset, setDraftAudioOffset] = useState<number>(settings.audioOffsetMs);
  const [draftJudgeOffset, setDraftJudgeOffset] = useState<number>(settings.judgeOffsetMs);
  const [previewHit, setPreviewHit] = useState<PreviewFeedback | null>(null);
  const [saving, setSaving] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const schedulerRef = useRef<number | null>(null);

  // Mutable timing refs accessed inside RAF & keydown capture without stale closures
  const clockRef = useRef({
    startCtxTime: 0,
    startPerfMs: 0,
    nextBeatIdx: 0,
    lastTappedBeatIdx: -1,
    keyFlashPerfMs: -9999,
  });

  const stageRef = useRef<WizardStage>(stage);
  stageRef.current = stage;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const audioTapsRef = useRef<number[]>(audioTaps);
  audioTapsRef.current = audioTaps;
  const visualTapsRef = useRef<number[]>(visualTaps);
  visualTapsRef.current = visualTaps;
  const offsetsRef = useRef({ audio: draftAudioOffset, judge: draftJudgeOffset });
  offsetsRef.current = { audio: draftAudioOffset, judge: draftJudgeOffset };
  const markersRef = useRef<TapMarker[]>(markers);
  markersRef.current = markers;
  const previewHitRef = useRef<PreviewFeedback | null>(previewHit);
  previewHitRef.current = previewHit;

  const activeKeyHints = useMemo(() => {
    const keys = settings.keyBindings[settings.keyCount] ?? ['KeyD', 'KeyF', 'KeyJ', 'KeyK'];
    return ['SPACE', ...keys.map(formatKeyCode).filter((k) => k !== 'SPACE')].slice(0, 5);
  }, [settings.keyBindings, settings.keyCount]);

  const stopLoops = useCallback(() => {
    if (schedulerRef.current !== null) {
      window.clearInterval(schedulerRef.current);
      schedulerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const startStageClock = useCallback(
    (nextStage: Exclude<WizardStage, 'intro'>) => {
      stopLoops();
      const ctx = sharedAudioEngine.ensureContext();
      const startCtxTime = ctx.currentTime + 0.12;
      const startPerfMs = performance.now() + 120;

      clockRef.current = {
        startCtxTime,
        startPerfMs,
        nextBeatIdx: 0,
        lastTappedBeatIdx: -1,
        keyFlashPerfMs: -9999,
      };
      setMarkers([]);
      setPreviewHit(null);
      setStage(nextStage);

      // Sample-accurate Web Audio metronome lookahead scheduler (disabled on silent visual_tap stage)
      if (nextStage === 'audio_tap' || nextStage === 'preview') {
        const scheduleTick = () => {
          const audioCtx = sharedAudioEngine.ensureContext();
          const nowCtx = audioCtx.currentTime;
          while (
            clockRef.current.startCtxTime + clockRef.current.nextBeatIdx * (BEAT_MS / 1000) <=
            nowCtx + 0.14
          ) {
            const beatTime =
              clockRef.current.startCtxTime + clockRef.current.nextBeatIdx * (BEAT_MS / 1000);
            if (beatTime >= nowCtx - 0.02) {
              sharedAudioEngine.scheduleMetronomeAt(
                beatTime,
                clockRef.current.nextBeatIdx % 4 === 0
              );
            }
            clockRef.current.nextBeatIdx += 1;
          }
        };
        scheduleTick();
        schedulerRef.current = window.setInterval(scheduleTick, 25);
      }

      // 60-144fps Canvas visualizer loop
      const renderFrame = () => {
        const canvas = canvasRef.current;
        if (canvas) {
          const c = canvas.getContext('2d');
          if (c) {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const rect = canvas.getBoundingClientRect();
            const w = Math.max(280, rect.width || 480);
            const h = Math.max(180, rect.height || 210);
            if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
              canvas.width = Math.floor(w * dpr);
              canvas.height = Math.floor(h * dpr);
            }
            c.setTransform(dpr, 0, 0, dpr, 0, 0);
            drawCalibrationCanvas(c, w, h, {
              stage: stageRef.current,
              clock: clockRef.current,
              noteSpeed: settings.noteSpeed,
              audioOffsetMs: offsetsRef.current.audio,
              markers: markersRef.current,
              previewHit: previewHitRef.current,
            });
          }
        }
        rafRef.current = window.requestAnimationFrame(renderFrame);
      };
      rafRef.current = window.requestAnimationFrame(renderFrame);
    },
    [settings.noteSpeed, stopLoops]
  );

  // Reset cleanly whenever modal opens or closes
  useEffect(() => {
    if (!open) {
      stopLoops();
      return;
    }
    setStage('intro');
    setAudioTaps([]);
    setVisualTaps([]);
    setMarkers([]);
    setResult(null);
    setDraftAudioOffset(settings.audioOffsetMs);
    setDraftJudgeOffset(settings.judgeOffsetMs);
    setPreviewHit(null);
    return () => stopLoops();
  }, [open, settings.audioOffsetMs, settings.judgeOffsetMs, stopLoops]);

  const finishAndEnterPreview = useCallback(
    (finalAudioTaps: number[], finalVisualTaps?: number[]) => {
      const computed = computeAutoCalibrationResult({
        mode: modeRef.current,
        audioTapDeltas: finalAudioTaps,
        visualTapDeltas: finalVisualTaps,
      });
      setResult(computed);
      setDraftAudioOffset(computed.audioOffsetMs);
      setDraftJudgeOffset(computed.judgeOffsetMs);
      offsetsRef.current = {
        audio: computed.audioOffsetMs,
        judge: computed.judgeOffsetMs,
      };
      startStageClock('preview');
    },
    [startStageClock]
  );

  const handleTapInput = useCallback(
    (keyLabel: string) => {
      const curStage = stageRef.current;
      if (curStage === 'intro') return;

      const nowPerf = performance.now();
      clockRef.current.keyFlashPerfMs = nowPerf;
      setLastPressedKey(keyLabel);

      if (curStage === 'audio_tap') {
        const ctx = sharedAudioEngine.ensureContext();
        const elapsedMs = (ctx.currentTime - clockRef.current.startCtxTime) * 1000;
        // Wait at least 1 beat lead-in so first sudden sound doesn't startle-skew
        if (elapsedMs < BEAT_MS * 0.65) return;

        const nearestBeat = Math.round(elapsedMs / BEAT_MS);
        if (nearestBeat === clockRef.current.lastTappedBeatIdx) return;
        clockRef.current.lastTappedBeatIdx = nearestBeat;

        const deltaMs = normalizeBeatDeltaMs(elapsedMs, BEAT_MS);
        setMarkers((prev) => [...prev.slice(-15), { id: nowPerf, deltaMs, atPerfMs: nowPerf }]);

        const next = [...audioTapsRef.current, deltaMs];
        audioTapsRef.current = next;
        setAudioTaps(next);

        const target = modeRef.current === 'quick' ? QUICK_TAP_TARGET : TWO_STEP_TAP_TARGET;
        if (next.length >= target) {
          if (modeRef.current === 'quick') {
            finishAndEnterPreview(next);
          } else {
            setVisualTaps([]);
            visualTapsRef.current = [];
            startStageClock('visual_tap');
          }
        }
        return;
      }

      if (curStage === 'visual_tap') {
        const elapsedMs = nowPerf - clockRef.current.startPerfMs;
        if (elapsedMs < BEAT_MS * 1.5) return; // Wait for first falling bar to reach line at beat 2

        const nearestBeat = Math.round(elapsedMs / BEAT_MS);
        if (nearestBeat === clockRef.current.lastTappedBeatIdx) return;
        clockRef.current.lastTappedBeatIdx = nearestBeat;

        const deltaMs = normalizeBeatDeltaMs(elapsedMs, BEAT_MS);
        sharedAudioEngine.playClickSfx(false);
        setMarkers((prev) => [...prev.slice(-15), { id: nowPerf, deltaMs, atPerfMs: nowPerf }]);

        const next = [...visualTapsRef.current, deltaMs];
        visualTapsRef.current = next;
        setVisualTaps(next);

        if (next.length >= TWO_STEP_TAP_TARGET) {
          finishAndEnterPreview(audioTapsRef.current, next);
        }
        return;
      }

      if (curStage === 'preview') {
        const ctx = sharedAudioEngine.ensureContext();
        const audioElapsedMs = (ctx.currentTime - clockRef.current.startCtxTime) * 1000;
        if (audioElapsedMs < BEAT_MS * 0.5) return;

        // Apply exact RhythmEngine judgement formula:
        // judgeTime = externalTimeMs - audioOffsetMs - judgeOffsetMs
        const judgeTimeMs =
          audioElapsedMs - offsetsRef.current.audio - offsetsRef.current.judge;
        const nearestBeat = Math.round(judgeTimeMs / BEAT_MS);
        if (nearestBeat === clockRef.current.lastTappedBeatIdx) return;
        clockRef.current.lastTappedBeatIdx = nearestBeat;

        const residualDeltaMs = normalizeBeatDeltaMs(judgeTimeMs, BEAT_MS);
        const j = judgeTiming(residualDeltaMs, settings.judgementWindows) ?? 'MISS';
        sharedAudioEngine.playHitSfx(j);
        setPreviewHit({ judgement: j, deltaMs: residualDeltaMs, atPerfMs: nowPerf });
        setMarkers((prev) => [
          ...prev.slice(-15),
          { id: nowPerf, deltaMs: residualDeltaMs, atPerfMs: nowPerf },
        ]);
      }
    },
    [finishAndEnterPreview, settings.judgementWindows, startStageClock]
  );

  // High-priority keyboard listener while calibration wizard is active
  useEffect(() => {
    if (!open || stage === 'intro') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        stopLoops();
        onClose();
        return;
      }
      if (IGNORED_KEYS.has(e.code)) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      e.preventDefault();
      e.stopPropagation();
      handleTapInput(formatKeyCode(e.code));
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [handleTapInput, onClose, open, stage, stopLoops]);

  const beginCalibration = () => {
    setAudioTaps([]);
    setVisualTaps([]);
    audioTapsRef.current = [];
    visualTapsRef.current = [];
    setResult(null);
    startStageClock('audio_tap');
  };

  const applyCalibration = async () => {
    setSaving(true);
    const nextPatch = {
      audioOffsetMs: draftAudioOffset,
      judgeOffsetMs: draftJudgeOffset,
    };
    updateSettings(nextPatch);
    if (user) {
      await persistToRemote(user.id, { ...settings, ...nextPatch }).catch(() => {});
    }
    setSaving(false);
    stopLoops();
    pushToast(
      'success',
      '키보드 타이밍 자동 보정이 적용되었습니다',
      `오디오 ${formatSigned(draftAudioOffset)}ms · 키 입력 판정 ${formatSigned(draftJudgeOffset)}ms`
    );
    onClose();
  };

  const targetCount = mode === 'quick' ? QUICK_TAP_TARGET : TWO_STEP_TAP_TARGET;
  const currentTapCount =
    stage === 'audio_tap' ? audioTaps.length : stage === 'visual_tap' ? visualTaps.length : 0;

  return (
    <Modal
      open={open}
      onClose={() => {
        stopLoops();
        onClose();
      }}
      title="키보드 타이밍 자동 보정"
      subtitle="키보드를 누르는 실제 타이밍을 정밀 측정해 오디오·모니터·키보드 입력 딜레이를 자동으로 제거합니다."
      maxWidth="max-w-xl"
    >
      {stage === 'intro' && (
        <div className="space-y-4">
          {/* Current Settings Snapshot */}
          <div className="grid grid-cols-3 gap-2.5 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-3.5 text-center text-xs">
            <div>
              <div className="text-[11px] text-[var(--bv-text-subtle)]">현재 오디오 오프셋</div>
              <div className="mt-0.5 font-display text-base font-bold text-[#00D9FF]">
                {formatSigned(settings.audioOffsetMs)} ms
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--bv-text-subtle)]">키 입력 판정 보정</div>
              <div className="mt-0.5 font-display text-base font-bold text-[#C1A3FF]">
                {formatSigned(settings.judgeOffsetMs)} ms
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--bv-text-subtle)]">총 딜레이 보정량</div>
              <div className="mt-0.5 font-display text-base font-bold text-[var(--bv-text)]">
                {formatSigned(settings.audioOffsetMs + settings.judgeOffsetMs)} ms
              </div>
            </div>
          </div>

          {/* Mode Selection */}
          <div className="grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setMode('quick')}
              className={`rounded-2xl border p-4 text-left transition ${
                mode === 'quick'
                  ? 'border-[#9B6CFF] bg-[#9B6CFF]/15'
                  : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--bv-text)]">
                  <Sparkles className="h-4 w-4 text-[#C1A3FF]" />
                  빠른 원스텝 보정 (권장)
                </span>
                <span className="rounded-md bg-[#9B6CFF]/25 px-1.5 py-0.5 font-display text-[10px] font-bold text-[#D6C2FF]">
                  약 5초
                </span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--bv-text-muted)]">
                120 BPM 비트에 맞춰 키보드를 <strong>{QUICK_TAP_TARGET}회</strong> 누르면 오디오와 입력
                지연을 한 번에 자동 계산합니다.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setMode('two_step')}
              className={`rounded-2xl border p-4 text-left transition ${
                mode === 'two_step'
                  ? 'border-[#00D9FF] bg-[#00D9FF]/12'
                  : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--bv-text)]">
                  <Sliders className="h-4 w-4 text-[#00D9FF]" />
                  2단계 정밀 분리 보정
                </span>
                <span className="rounded-md bg-[#00D9FF]/20 px-1.5 py-0.5 font-display text-[10px] font-bold text-[#00D9FF]">
                  약 10초
                </span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--bv-text-muted)]">
                <strong>소리 박자({TWO_STEP_TAP_TARGET}회)</strong>와{' '}
                <strong>화면 낙하 노트({TWO_STEP_TAP_TARGET}회)</strong>를 각각 측정해 무선 이어폰
                지연과 키보드 입력 지연을 완벽히 분리합니다.
              </p>
            </button>
          </div>

          {/* Instructions */}
          <div className="space-y-2 rounded-2xl border border-white/10 bg-black/25 p-4 text-xs text-[var(--bv-text-muted)]">
            <div className="flex items-center gap-2 font-semibold text-[var(--bv-text)]">
              <Keyboard className="h-4 w-4 text-[#00D9FF]" />
              사용 가능한 측정 키:{' '}
              <span className="font-display text-[#00D9FF]">{activeKeyHints.join(' · ')}</span>
            </div>
            <ul className="space-y-1 text-[11px]">
              <li>• 실제 게임에서 주로 쓰는 키보드 키(예: 스페이스바 또는 D·F·J·K)를 일정한 박자로 눌러 주세요.</li>
              <li>• 실수로 엇박에 누른 값(이상치)은 알고리즘이 자동으로 걸러내고 정밀 평균을 산출합니다.</li>
              <li>• 측정 직후 떨어지는 노트를 직접 쳐보며 딜레이가 사라졌는지 바로 체감할 수 있습니다.</li>
            </ul>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                updateSettings({ audioOffsetMs: 0, judgeOffsetMs: 0 });
                pushToast('info', '보정값이 0ms 기본값으로 초기화되었습니다');
              }}
            >
              0ms 기본값으로 초기화
            </Button>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={onClose}>
                닫기
              </Button>
              <Button icon={<Play className="h-4 w-4" />} onClick={beginCalibration}>
                자동 보정 시작
              </Button>
            </div>
          </div>
        </div>
      )}

      {(stage === 'audio_tap' || stage === 'visual_tap') && (
        <div className="space-y-4">
          {/* Step Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-4 py-3">
            <div className="flex items-center gap-2.5">
              {stage === 'audio_tap' ? (
                <Headphones className="h-5 w-5 text-[#9B6CFF]" />
              ) : (
                <Monitor className="h-5 w-5 text-[#00D9FF]" />
              )}
              <div>
                <div className="text-xs font-extrabold text-[var(--bv-text)]">
                  {stage === 'audio_tap'
                    ? mode === 'two_step'
                      ? '1단계 · 메트로놈 소리에 맞춰 키보드 누르기'
                      : '메트로놈 비트 소리에 맞춰 키보드 누르기'
                    : '2단계 · 노트가 판정선에 닿는 순간 키보드 누르기 (무음)'}
                </div>
                <div className="text-[11px] text-[var(--bv-text-muted)]">
                  {stage === 'audio_tap'
                    ? '귀로 들리는 일정한 박자에 집중해 키보드를 가볍게 탭하세요.'
                    : '소리가 꺼집니다. 떨어지는 바가 하단 판정선과 겹치는 정확한 순간 키를 누르세요.'}
                </div>
              </div>
            </div>

            <div className="font-display text-sm font-black text-[#00D9FF]">
              {currentTapCount} / {targetCount}
            </div>
          </div>

          {/* Progress bar */}
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="bv-gradient-bg h-full transition-all duration-150"
              style={{ width: `${Math.min(100, Math.round((currentTapCount / targetCount) * 100))}%` }}
            />
          </div>

          {/* Live Canvas Stage */}
          <div className="relative overflow-hidden rounded-2xl border border-[var(--bv-border-strong)] bg-[#090910]">
            <canvas ref={canvasRef} className="block h-[220px] w-full" />
            <div className="pointer-events-none absolute right-3 top-3 rounded-lg bg-black/60 px-2.5 py-1 font-display text-[10px] font-bold text-white/80">
              입력 키: <span className="text-[#00D9FF]">{lastPressedKey}</span>
            </div>
          </div>

          {/* Mobile / Touch fallback tap button + Early finish option */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                handleTapInput('TAP');
              }}
              className="rounded-xl border border-[#00D9FF]/40 bg-[#00D9FF]/12 px-4 py-2 text-xs font-bold text-[#00D9FF] active:scale-95"
            >
              키보드 입력 또는 여기 탭 ({activeKeyHints.slice(0, 3).join(' / ')})
            </button>

            <div className="flex gap-2">
              {stage === 'audio_tap' && mode === 'quick' && audioTaps.length >= 5 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => finishAndEnterPreview(audioTaps)}
                >
                  현재 {audioTaps.length}회로 계산
                </Button>
              )}
              <Button size="sm" variant="secondary" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={beginCalibration}>
                다시 측정
              </Button>
            </div>
          </div>
        </div>
      )}

      {stage === 'preview' && result && (
        <div className="space-y-4">
          {/* Computed Offset Cards */}
          <div className="rounded-2xl border border-[#2DE0A0]/40 bg-[#2DE0A0]/10 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-extrabold text-[#2DE0A0]">
                <CheckCircle2 className="h-4 w-4" />
                자동 보정 분석 완료 ({result.keptCount}회 유효 입력
                {result.outlierCount > 0 ? ` · 이상치 ${result.outlierCount}회 자동 제외` : ''})
              </span>
              <span className="rounded-full bg-black/35 px-2.5 py-0.5 text-[11px] font-semibold text-white/85">
                입력 안정도: <strong className="text-[#00D9FF]">{result.stabilityLabel}</strong> (±
                {result.stdDevMs}ms)
              </span>
            </div>
            <p className="mt-1.5 text-xs text-white/85">{result.diagnosisText}</p>

            <div className="mt-3 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/10 bg-[#0B0B12]/80 p-3">
                <div className="flex items-center justify-between text-[11px] text-[var(--bv-text-muted)]">
                  <span className="flex items-center gap-1">
                    <Volume2 className="h-3.5 w-3.5 text-[#00D9FF]" /> 오디오 오프셋
                  </span>
                  <span className="font-display text-sm font-black text-[#00D9FF]">
                    {formatSigned(draftAudioOffset)} ms
                  </span>
                </div>
                <div className="mt-2 flex gap-1">
                  {[-5, -1, 1, 5].map((step) => (
                    <button
                      key={step}
                      type="button"
                      onClick={() =>
                        setDraftAudioOffset((v) => Math.max(-250, Math.min(250, v + step)))
                      }
                      className="flex-1 rounded-lg bg-white/8 py-1 font-display text-[10px] font-bold text-white/80 hover:bg-white/15"
                    >
                      {step > 0 ? `+${step}` : step}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#0B0B12]/80 p-3">
                <div className="flex items-center justify-between text-[11px] text-[var(--bv-text-muted)]">
                  <span className="flex items-center gap-1">
                    <Activity className="h-3.5 w-3.5 text-[#C1A3FF]" /> 키 입력 판정 보정
                  </span>
                  <span className="font-display text-sm font-black text-[#C1A3FF]">
                    {formatSigned(draftJudgeOffset)} ms
                  </span>
                </div>
                <div className="mt-2 flex gap-1">
                  {[-5, -1, 1, 5].map((step) => (
                    <button
                      key={step}
                      type="button"
                      onClick={() =>
                        setDraftJudgeOffset((v) => Math.max(-150, Math.min(150, v + step)))
                      }
                      className="flex-1 rounded-lg bg-white/8 py-1 font-display text-[10px] font-bold text-white/80 hover:bg-white/15"
                    >
                      {step > 0 ? `+${step}` : step}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Live Zero-Delay Test Canvas */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-[var(--bv-text)]">
                실시간 보정 확인 테스트 — 지금 키보드를 눌러 PERFECT 싱크를 확인해 보세요!
              </span>
              {previewHit && (
                <span className="font-display text-xs font-extrabold text-[#00D9FF]">
                  {previewHit.judgement} ({formatSigned(previewHit.deltaMs)}ms)
                </span>
              )}
            </div>
            <div className="relative overflow-hidden rounded-2xl border border-[var(--bv-border-strong)] bg-[#090910]">
              <canvas ref={canvasRef} className="block h-[200px] w-full" />
              {isMobileUi && (
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    handleTapInput('TAP');
                  }}
                  className="absolute bottom-2.5 right-2.5 rounded-lg border border-white/15 bg-black/65 px-2.5 py-1 text-[10px] font-bold text-white/80"
                >
                  터치 테스트
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              variant="secondary"
              size="sm"
              icon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={beginCalibration}
            >
              다시 측정하기
            </Button>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                onClick={() => {
                  stopLoops();
                  onClose();
                }}
              >
                취소
              </Button>
              <Button loading={saving} icon={<CheckCircle2 className="h-4 w-4" />} onClick={applyCalibration}>
                이 보정값 적용하기
              </Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

function formatSigned(val: number): string {
  return val > 0 ? `+${val}` : `${val}`;
}

function drawCalibrationCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: {
    stage: WizardStage;
    clock: {
      startCtxTime: number;
      startPerfMs: number;
      keyFlashPerfMs: number;
    };
    noteSpeed: number;
    audioOffsetMs: number;
    markers: TapMarker[];
    previewHit: PreviewFeedback | null;
  }
) {
  ctx.clearRect(0, 0, w, h);
  const nowPerf = performance.now();

  // Top section (0 .. h - 54): Stage visualizer (Beat Pulse OR Falling Note Highway)
  const stageH = h - 54;
  const flashAge = nowPerf - opts.clock.keyFlashPerfMs;
  const flashAlpha = flashAge >= 0 && flashAge < 220 ? 1 - flashAge / 220 : 0;

  if (opts.stage === 'audio_tap') {
    const audioCtx = sharedAudioEngine.ensureContext();
    const elapsedMs = Math.max(0, (audioCtx.currentTime - opts.clock.startCtxTime) * 1000);
    const beatPhase = ((elapsedMs % BEAT_MS) + BEAT_MS) % BEAT_MS;
    const pulse = Math.max(0, 1 - beatPhase / 240);

    const cx = w / 2;
    const cy = stageH / 2;

    // Outer beat ripple
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 28 + (1 - pulse) * 38, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(155, 108, 255, ${(pulse * 0.65).toFixed(3)})`;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Key-press cyan flash ring
    if (flashAlpha > 0.01) {
      ctx.beginPath();
      ctx.arc(cx, cy, 34 + (1 - flashAlpha) * 26, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(0, 217, 255, ${(flashAlpha * 0.9).toFixed(3)})`;
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    // Core rhythm orb
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 32 + pulse * 10);
    grad.addColorStop(0, '#00D9FF');
    grad.addColorStop(0.6, '#9B6CFF');
    grad.addColorStop(1, 'rgba(155, 108, 255, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, 32 + pulse * 10, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = '700 12px "Plus Jakarta Sans", Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('120 BPM · BEAT PULSE', cx, stageH - 12);
    ctx.restore();
  } else if (opts.stage === 'visual_tap' || opts.stage === 'preview') {
    // Falling-note highway lane
    const laneW = Math.min(200, w * 0.44);
    const laneX = (w - laneW) / 2;
    const judgeY = stageH - 24;
    const pxPerMs = 0.22 + opts.noteSpeed * 0.06;

    const elapsedMs =
      opts.stage === 'visual_tap'
        ? nowPerf - opts.clock.startPerfMs
        : (sharedAudioEngine.ensureContext().currentTime - opts.clock.startCtxTime) * 1000 -
          opts.audioOffsetMs;

    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.fillRect(laneX, 0, laneW, stageH);
    ctx.strokeStyle = 'rgba(155, 108, 255, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(laneX, -2, laneW, stageH + 4);

    // Key press beam
    if (flashAlpha > 0.01) {
      const beam = ctx.createLinearGradient(0, judgeY, 0, 12);
      beam.addColorStop(0, `rgba(0, 217, 255, ${(flashAlpha * 0.42).toFixed(3)})`);
      beam.addColorStop(1, 'rgba(0, 217, 255, 0)');
      ctx.fillStyle = beam;
      ctx.fillRect(laneX, 0, laneW, judgeY);
    }

    // Judgement line
    ctx.fillStyle = '#00D9FF';
    ctx.shadowColor = '#00D9FF';
    ctx.shadowBlur = 12;
    ctx.fillRect(laneX - 6, judgeY - 2, laneW + 12, 4);
    ctx.shadowBlur = 0;

    // Falling beat notes (starting at beat 2 so player sees approach clearly)
    const firstBeat = Math.max(2, Math.floor((elapsedMs - 220) / BEAT_MS));
    const lookAheadBeats = Math.ceil(stageH / Math.max(0.1, pxPerMs * BEAT_MS)) + 1;
    for (let b = firstBeat; b <= firstBeat + lookAheadBeats; b++) {
      const noteTime = b * BEAT_MS;
      const dist = (noteTime - elapsedMs) * pxPerMs;
      const ny = judgeY - dist;
      if (ny < -16 || ny > stageH + 10) continue;

      const isAccent = b % 4 === 0;
      ctx.fillStyle = isAccent ? '#00D9FF' : '#9B6CFF';
      ctx.shadowColor = isAccent ? '#00D9FF' : '#9B6CFF';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.roundRect(laneX + 12, ny - 7, laneW - 24, 14, 6);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // Floating judgement feedback in preview stage
    if (opts.stage === 'preview' && opts.previewHit && nowPerf - opts.previewHit.atPerfMs < 700) {
      const age = (nowPerf - opts.previewHit.atPerfMs) / 700;
      const j = opts.previewHit.judgement;
      const color =
        j === 'PERFECT'
          ? '#00D9FF'
          : j === 'GOOD'
            ? '#2DE0A0'
            : j === 'OFFBEAT'
              ? '#FFBE3B'
              : '#FF4F7D';
      ctx.globalAlpha = 1 - age * 0.85;
      ctx.fillStyle = color;
      ctx.font = '900 18px "Plus Jakarta Sans", Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(j, w / 2, judgeY - 38 - age * 12);
      ctx.font = '700 11px "Plus Jakarta Sans", Inter, sans-serif';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(`${formatSigned(opts.previewHit.deltaMs)} ms`, w / 2, judgeY - 22 - age * 12);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  // Bottom section (stageH .. h): Real-time FAST / 0ms / LATE timing scatter meter
  const barY = h - 24;
  const barX = 28;
  const barW = w - 56;
  const centerX = barX + barW / 2;
  const maxRangeMs = 160;

  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.beginPath();
  ctx.roundRect(barX, barY - 4, barW, 8, 4);
  ctx.fill();

  // PERFECT green/cyan zone (+/-45ms)
  const perfHalfW = (45 / maxRangeMs) * (barW / 2);
  ctx.fillStyle = 'rgba(0, 217, 255, 0.22)';
  ctx.fillRect(centerX - perfHalfW, barY - 4, perfHalfW * 2, 8);

  // Center 0ms tick
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(centerX - 1, barY - 9, 2, 18);

  // Labels
  ctx.font = '600 10px "Plus Jakarta Sans", Inter, sans-serif';
  ctx.fillStyle = 'rgba(0, 217, 255, 0.85)';
  ctx.textAlign = 'left';
  ctx.fillText('FAST (-ms)', barX, barY - 12);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.textAlign = 'center';
  ctx.fillText('0ms', centerX, barY - 12);
  ctx.fillStyle = 'rgba(255, 190, 59, 0.9)';
  ctx.textAlign = 'right';
  ctx.fillText('LATE (+ms)', barX + barW, barY - 12);

  // Plot recorded tap markers
  opts.markers.forEach((m, idx) => {
    const clamped = Math.max(-maxRangeMs, Math.min(maxRangeMs, m.deltaMs));
    const mx = centerX + (clamped / maxRangeMs) * (barW / 2);
    const isLatest = idx === opts.markers.length - 1;
    ctx.beginPath();
    ctx.arc(mx, barY, isLatest ? 6 : 4, 0, Math.PI * 2);
    ctx.fillStyle =
      Math.abs(m.deltaMs) <= 45
        ? '#00D9FF'
        : m.deltaMs > 0
          ? '#FFBE3B'
          : '#C1A3FF';
    ctx.globalAlpha = isLatest ? 1 : 0.55;
    ctx.fill();

    if (isLatest) {
      ctx.font = '700 10px "Plus Jakarta Sans", Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(`${formatSigned(m.deltaMs)}ms`, mx, barY + 17);
    }
  });
  ctx.restore();
}
