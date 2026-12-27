import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  Keyboard,
  Maximize2,
  Moon,
  RotateCcw,
  Save,
  Sun,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { useToast } from '../contexts/ToastContext';
import { KEY_COUNT_OPTIONS, formatKeyCode } from '../data/keyLayouts';
import { sharedAudioEngine } from '../lib/audioSynth';
import { checkGeminiServerKey, fetchBackendHealth } from '../services/apiClient';
import type { BackendHealth } from '../types/ai';
import type { KeyCount } from '../types/game';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';

export function SettingsPage() {
  const { settings, updateSettings, resetSettings, persistToRemote } = useSettings();
  const { user, isConfigured } = useAuth();
  const { pushToast } = useToast();

  const [listeningLane, setListeningLane] = useState<{ keys: KeyCount; lane: number } | null>(null);
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [testingKey, setTestingKey] = useState(false);

  // Audio Offset quick calibrator state
  const [calibrating, setCalibrating] = useState(false);
  const [calibDeltas, setCalibDeltas] = useState<number[]>([]);
  const calibBeatRef = useRef<{ timer: number | null; lastTickMs: number }>({
    timer: null,
    lastTickMs: 0,
  });

  useEffect(() => {
    fetchBackendHealth().then(setHealth);
    return () => {
      if (calibBeatRef.current.timer !== null) {
        window.clearInterval(calibBeatRef.current.timer);
      }
    };
  }, []);

  const toggleCalibrator = () => {
    if (calibrating) {
      if (calibBeatRef.current.timer !== null) {
        window.clearInterval(calibBeatRef.current.timer);
        calibBeatRef.current.timer = null;
      }
      setCalibrating(false);
      return;
    }
    setCalibDeltas([]);
    setCalibrating(true);
    let beat = 0;
    const fire = () => {
      calibBeatRef.current.lastTickMs = performance.now();
      sharedAudioEngine.playMetronomeTick(beat % 4 === 0);
      beat += 1;
    };
    fire();
    calibBeatRef.current.timer = window.setInterval(fire, 500);
  };

  const recordCalibTap = () => {
    if (!calibrating || calibBeatRef.current.lastTickMs === 0) return;
    const sinceLast = performance.now() - calibBeatRef.current.lastTickMs;
    const delta = sinceLast > 250 ? sinceLast - 500 : sinceLast;
    setCalibDeltas((prev) => [...prev.slice(-11), Math.round(delta)]);
  };

  const calibAvg =
    calibDeltas.length > 0
      ? Math.round(calibDeltas.reduce((s, v) => s + v, 0) / calibDeltas.length)
      : 0;

  const handleTestGeminiKey = async () => {
    setTestingKey(true);
    const res = await checkGeminiServerKey();
    setTestingKey(false);
    pushToast(res.ok ? 'success' : 'warning', 'Gemini 연결 점검 결과', res.message);
    fetchBackendHealth().then(setHealth);
  };

  useEffect(() => {
    if (!listeningLane) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.code === 'Escape') {
        setListeningLane(null);
        return;
      }
      const nextArr = [...settings.keyBindings[listeningLane.keys]];
      nextArr[listeningLane.lane] = e.code;
      updateSettings({
        keyBindings: { ...settings.keyBindings, [listeningLane.keys]: nextArr },
      });
      setListeningLane(null);
      pushToast('success', `키 변경 완료: Lane ${listeningLane.lane + 1} → ${formatKeyCode(e.code)}`);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [listeningLane, pushToast, settings.keyBindings, updateSettings]);

  const handleSaveCloud = async () => {
    if (!user) {
      pushToast('info', '로컬에 자동 저장되었습니다', 'Supabase 로그인 시 계정에도 동기화됩니다.');
      return;
    }
    try {
      await persistToRemote(user.id);
      pushToast('success', '계정에 설정이 저장되었습니다');
    } catch {
      pushToast('error', '클라우드 설정 저장 실패');
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold text-[var(--bv-text)]">설정</h1>
          <p className="mt-1 text-sm text-[var(--bv-text-muted)]">
            키 설정, 노트 속도, 판정 타이밍, 배경 영상, 오디오, 테마를 맞춤 설정하세요.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" icon={<RotateCcw className="h-4 w-4" />} onClick={resetSettings}>
            기본값 초기화
          </Button>
          <Button icon={<Save className="h-4 w-4" />} onClick={handleSaveCloud}>
            설정 저장
          </Button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Game & Keybindings */}
        <Card className="space-y-5 p-6">
          <h2 className="flex items-center gap-2 text-base font-bold text-[var(--bv-text)]">
            <Keyboard className="h-4 w-4 text-[var(--bv-primary)]" />
            게임 및 키 설정
          </h2>

          <div className="space-y-2">
            <span className="text-xs text-[var(--bv-text-muted)]">기본 키 개수 및 키 매핑</span>
            <div className="flex gap-2">
              {KEY_COUNT_OPTIONS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => updateSettings({ keyCount: k })}
                  className={`flex-1 rounded-xl border py-2 font-display text-xs font-bold transition ${
                    settings.keyCount === k
                      ? 'border-[var(--bv-secondary)] bg-[var(--bv-secondary-soft)] text-[var(--bv-secondary)]'
                      : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)]'
                  }`}
                >
                  {k}K
                </button>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {settings.keyBindings[settings.keyCount].map((code, idx) => {
                const isListening =
                  listeningLane?.keys === settings.keyCount && listeningLane.lane === idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setListeningLane({ keys: settings.keyCount, lane: idx })}
                    className={`min-w-[54px] flex-1 rounded-xl border px-3 py-2.5 text-center transition ${
                      isListening
                        ? 'animate-pulse border-[#FFE066] bg-[#FFE066]/15 text-[#FFE066]'
                        : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text)] hover:border-[var(--bv-primary)]'
                    }`}
                  >
                    <div className="text-[10px] text-[var(--bv-text-subtle)]">L{idx + 1}</div>
                    <div className="font-display text-sm font-bold">
                      {isListening ? '입력...' : formatKeyCode(code)}
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-[var(--bv-text-subtle)]">
              변경할 레인 버튼을 클릭한 뒤 원하는 키보드 키를 누르세요 (ESC 취소).
            </p>
          </div>

          <div className="grid gap-4 text-xs sm:grid-cols-2">
            <label className="space-y-1.5">
              <div className="flex justify-between">
                <span className="text-[var(--bv-text-muted)]">노트 속도</span>
                <span className="font-display text-[var(--bv-secondary)]">
                  x{settings.noteSpeed.toFixed(1)}
                </span>
              </div>
              <input
                type="range"
                min={1.0}
                max={5.0}
                step={0.1}
                value={settings.noteSpeed}
                onChange={(e) => updateSettings({ noteSpeed: Number(e.target.value) })}
                className="w-full accent-[#9B6CFF]"
              />
            </label>

            <label className="space-y-1.5">
              <div className="flex justify-between">
                <span className="text-[var(--bv-text-muted)]">판정선 위치</span>
                <span className="font-display text-[var(--bv-secondary)]">
                  {Math.round(settings.judgeLinePos * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.68}
                max={0.9}
                step={0.01}
                value={settings.judgeLinePos}
                onChange={(e) => updateSettings({ judgeLinePos: Number(e.target.value) })}
                className="w-full accent-[#9B6CFF]"
              />
            </label>

            <label className="space-y-1.5">
              <div className="flex justify-between">
                <span className="text-[var(--bv-text-muted)]">노트 크기</span>
                <span className="font-display text-[var(--bv-secondary)]">
                  {Math.round(settings.noteScale * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.75}
                max={1.3}
                step={0.05}
                value={settings.noteScale}
                onChange={(e) => updateSettings({ noteScale: Number(e.target.value) })}
                className="w-full accent-[#9B6CFF]"
              />
            </label>

            <div className="space-y-1.5">
              <span className="text-[var(--bv-text-muted)]">스크롤 방향</span>
              <div className="grid grid-cols-2 gap-1.5">
                {(['down', 'up'] as const).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => updateSettings({ scrollDirection: dir })}
                    className={`rounded-xl border py-1.5 font-semibold ${
                      settings.scrollDirection === dir
                        ? 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)] text-[var(--bv-text)]'
                        : 'border-[var(--bv-border)] text-[var(--bv-text-muted)]'
                    }`}
                  >
                    {dir === 'down' ? '다운스크롤' : '업스크롤'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-4 border-t border-[var(--bv-border)] pt-4 text-xs">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={settings.showVideo}
                onChange={(e) => updateSettings({ showVideo: e.target.checked })}
                className="accent-[#9B6CFF]"
              />
              배경 영상 표시
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={settings.effectsEnabled}
                onChange={(e) => updateSettings({ effectsEnabled: e.target.checked })}
                className="accent-[#9B6CFF]"
              />
              이펙트 활성화
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={settings.animationsEnabled}
                onChange={(e) => updateSettings({ animationsEnabled: e.target.checked })}
                className="accent-[#9B6CFF]"
              />
              애니메이션 활성화
            </label>
          </div>
        </Card>

        {/* Audio & Timing Windows */}
        <Card className="space-y-5 p-6">
          <h2 className="flex items-center gap-2 text-base font-bold text-[var(--bv-text)]">
            <Volume2 className="h-4 w-4 text-[var(--bv-secondary)]" />
            오디오 및 판정 설정
          </h2>

          <div className="space-y-4 text-xs">
            <label className="block space-y-1.5">
              <div className="flex justify-between">
                <span className="text-[var(--bv-text-muted)]">음악 볼륨</span>
                <span className="font-display">{Math.round(settings.musicVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={settings.musicVolume}
                onChange={(e) => updateSettings({ musicVolume: Number(e.target.value) })}
                className="w-full accent-[#00D9FF]"
              />
            </label>

            <label className="block space-y-1.5">
              <div className="flex justify-between">
                <span className="text-[var(--bv-text-muted)]">효과음 볼륨</span>
                <span className="font-display">{Math.round(settings.sfxVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={settings.sfxVolume}
                onChange={(e) => updateSettings({ sfxVolume: Number(e.target.value) })}
                className="w-full accent-[#00D9FF]"
              />
            </label>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-[var(--bv-text-muted)]">오디오 오프셋</span>
                  <span className="font-display">{settings.audioOffsetMs} ms</span>
                </div>
                <input
                  type="range"
                  min={-250}
                  max={250}
                  step={5}
                  value={settings.audioOffsetMs}
                  onChange={(e) => updateSettings({ audioOffsetMs: Number(e.target.value) })}
                  className="w-full accent-[#9B6CFF]"
                />
              </label>

              <label className="space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-[var(--bv-text-muted)]">판정 보정</span>
                  <span className="font-display">{settings.judgeOffsetMs} ms</span>
                </div>
                <input
                  type="range"
                  min={-150}
                  max={150}
                  step={5}
                  value={settings.judgeOffsetMs}
                  onChange={(e) => updateSettings({ judgeOffsetMs: Number(e.target.value) })}
                  className="w-full accent-[#9B6CFF]"
                />
              </label>
            </div>

            {/* Judgement timing windows */}
            <div className="space-y-2 rounded-2xl bg-[var(--bv-bg-elevated)] p-4">
              <div className="font-semibold text-[var(--bv-text)]">판정 시간 허용 오차 (±ms)</div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {(['perfectMs', 'goodMs', 'offbeatMs', 'missMs'] as const).map((k) => (
                  <label key={k} className="space-y-1">
                    <span className="text-[10px] uppercase text-[var(--bv-text-subtle)]">
                      {k.replace('Ms', '')}
                    </span>
                    <input
                      type="number"
                      min={15}
                      max={300}
                      value={settings.judgementWindows[k]}
                      onChange={(e) =>
                        updateSettings({
                          judgementWindows: {
                            ...settings.judgementWindows,
                            [k]: Math.max(15, Math.min(300, Number(e.target.value) || 45)),
                          },
                        })
                      }
                      className="w-full rounded-lg border border-[var(--bv-border)] bg-[var(--bv-panel)] px-2 py-1 font-display text-xs text-[var(--bv-text)]"
                    />
                  </label>
                ))}
              </div>
            </div>
            {/* Audio offset quick calibrator */}
            <div className="space-y-2.5 rounded-2xl border border-[var(--bv-border)] bg-black/25 p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-[var(--bv-text)]">
                  <Activity className="h-4 w-4 text-[#00D9FF]" />
                  오디오 싱크 측정기 (120 BPM)
                </span>
                <Button size="sm" variant={calibrating ? 'danger' : 'secondary'} onClick={toggleCalibrator}>
                  {calibrating ? '정지' : '측정 시작'}
                </Button>
              </div>
              {calibrating && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button size="sm" onClick={recordCalibTap}>
                    박자에 맞춰 클릭 ({calibDeltas.length}회)
                  </Button>
                  {calibDeltas.length >= 4 && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        updateSettings({ audioOffsetMs: Math.max(-250, Math.min(250, calibAvg)) });
                        pushToast('success', `오디오 오프셋 적용됨: ${calibAvg}ms`);
                        toggleCalibrator();
                      }}
                    >
                      평균 {calibAvg >= 0 ? `+${calibAvg}` : calibAvg}ms 적용
                    </Button>
                  )}
                </div>
              )}
              <p className="text-[11px] text-[var(--bv-text-subtle)]">
                메트로놈 소리에 맞춰 버튼을 4회 이상 탭하면 평균 지연 시간을 계산해 오디오 오프셋으로 적용할 수 있습니다.
              </p>
            </div>
          </div>
        </Card>

        {/* Display & Background Video */}
        <Card className="space-y-4 p-6 text-xs">
          <h2 className="text-base font-bold text-[var(--bv-text)]">화면 및 배경 영상 설정</h2>

          <div className="grid gap-4 sm:grid-cols-3">
            <label className="space-y-1.5">
              <div className="flex justify-between">
                <span className="text-[var(--bv-text-muted)]">배경 어둡기</span>
                <span className="font-display">{Math.round(settings.videoDim * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.1}
                max={0.95}
                step={0.05}
                value={settings.videoDim}
                onChange={(e) => updateSettings({ videoDim: Number(e.target.value) })}
                className="w-full accent-[#9B6CFF]"
              />
            </label>
            <label className="space-y-1.5">
              <div className="flex justify-between">
                <span className="text-[var(--bv-text-muted)]">배경 영상 크기</span>
                <span className="font-display">{Math.round(settings.videoScale * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.7}
                max={1.5}
                step={0.05}
                value={settings.videoScale}
                onChange={(e) => updateSettings({ videoScale: Number(e.target.value) })}
                className="w-full accent-[#9B6CFF]"
              />
            </label>
            <label className="space-y-1.5">
              <div className="flex justify-between">
                <span className="text-[var(--bv-text-muted)]">영상 세로 위치</span>
                <span className="font-display">{settings.videoOffsetY}%</span>
              </div>
              <input
                type="range"
                min={-20}
                max={20}
                step={1}
                value={settings.videoOffsetY}
                onChange={(e) => updateSettings({ videoOffsetY: Number(e.target.value) })}
                className="w-full accent-[#9B6CFF]"
              />
            </label>
          </div>

          <div className="grid gap-4 pt-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <span className="text-[var(--bv-text-muted)]">테마</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => updateSettings({ theme: 'dark' })}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 font-semibold ${
                    settings.theme === 'dark'
                      ? 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)] text-[var(--bv-text)]'
                      : 'border-[var(--bv-border)] text-[var(--bv-text-muted)]'
                  }`}
                >
                  <Moon className="h-3.5 w-3.5" /> 다크
                </button>
                <button
                  type="button"
                  onClick={() => updateSettings({ theme: 'light' })}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 font-semibold ${
                    settings.theme === 'light'
                      ? 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)] text-[var(--bv-text)]'
                      : 'border-[var(--bv-border)] text-[var(--bv-text-muted)]'
                  }`}
                >
                  <Sun className="h-3.5 w-3.5" /> 라이트
                </button>
              </div>
            </div>

            <label className="space-y-1.5">
              <div className="flex justify-between">
                <span className="text-[var(--bv-text-muted)]">UI 크기</span>
                <span className="font-display">{Math.round(settings.uiScale * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.85}
                max={1.15}
                step={0.05}
                value={settings.uiScale}
                onChange={(e) => updateSettings({ uiScale: Number(e.target.value) })}
                className="w-full accent-[#00D9FF]"
              />
            </label>
          </div>

          <Button
            variant="secondary"
            size="sm"
            icon={<Maximize2 className="h-3.5 w-3.5" />}
            onClick={toggleFullscreen}
          >
            전체 화면 전환
          </Button>
        </Card>

        {/* System & Backend Diagnostics */}
        <Card className="space-y-3 p-6 text-xs">
          <h2 className="text-base font-bold text-[var(--bv-text)]">백엔드 및 AI 연동 상태</h2>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between rounded-xl bg-[var(--bv-bg-elevated)] p-3">
              <span className="flex items-center gap-2 text-[var(--bv-text)]">
                <Database className="h-4 w-4 text-[var(--bv-primary)]" />
                Supabase PostgreSQL / Auth
              </span>
              <span
                className={`inline-flex items-center gap-1 font-semibold ${
                  isConfigured ? 'text-[#2DE0A0]' : 'text-[#FFBE3B]'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {isConfigured ? '연결됨' : '미연결 (로컬 체험)'}
              </span>
            </div>

            <div className="flex items-center justify-between rounded-xl bg-[var(--bv-bg-elevated)] p-3">
              <span className="flex items-center gap-2 text-[var(--bv-text)]">
                <Cpu className="h-4 w-4 text-[var(--bv-secondary)]" />
                Gemini AI 서버 프록시
              </span>
              <span
                className={`font-semibold ${
                  health?.geminiConfigured
                    ? 'text-[#2DE0A0]'
                    : health?.apiReachable
                      ? 'text-[#FFBE3B]'
                      : 'text-[#FF7A9C]'
                }`}
              >
                {health?.geminiConfigured
                  ? `연결됨 (${health.geminiModel})`
                  : health?.apiReachable
                    ? 'API 키 미설정'
                    : '서버 오프라인'}
              </span>
            </div>

            <div className="flex items-center justify-between rounded-xl bg-[var(--bv-bg-elevated)] p-3">
              <span className="text-[var(--bv-text)]">오픈 베타 제보/피드백 저장소</span>
              <span className="font-semibold text-[#00D9FF]">
                {health?.betaStorageMode === 'supabase'
                  ? 'Supabase DB'
                  : health?.apiReachable
                    ? '서버 로컬 파일'
                    : '서버 오프라인'}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <p className="leading-relaxed text-[var(--bv-text-subtle)]">
              보안을 위해 Gemini API 키는 오직 백엔드 서버의 <code>GEMINI_API_KEY</code> 환경변수에만
              설정하며 프론트엔드 번들에 절대 포함되지 않습니다.
            </p>
            <Button size="sm" variant="secondary" loading={testingKey} onClick={handleTestGeminiKey}>
              키 연결 점검
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
