import { useEffect, useState } from 'react';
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
  ShieldCheck,
  Shuffle,
  Sun,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { useToast } from '../contexts/ToastContext';
import { KEY_COUNT_OPTIONS, formatKeyCode } from '../data/keyLayouts';
import {
  clearRecentSearchQueries,
  isPersonalizationEnabled,
  isSearchHistoryEnabled,
  resetDismissedRecommendations,
  setPersonalizationEnabled,
  setSearchHistoryEnabled,
} from '../lib/localStore';
import { checkGeminiServerKey, fetchBackendHealth } from '../services/apiClient';
import type { BackendHealth } from '../types/ai';
import type { KeyCount } from '../types/game';
import { AutoCalibrationModal } from '../components/game/AutoCalibrationModal';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';

export function SettingsPage() {
  const { settings, updateSettings, resetSettings, persistToRemote } = useSettings();
  const { user, session, profile, isConfigured } = useAuth();
  const { pushToast } = useToast();

  const [listeningLane, setListeningLane] = useState<{ keys: KeyCount; lane: number } | null>(null);
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [testingKey, setTestingKey] = useState(false);
  const [calibModalOpen, setCalibModalOpen] = useState(false);
  const [personalRecOn, setPersonalRecOn] = useState(() => isPersonalizationEnabled());
  const [searchHistOn, setSearchHistOn] = useState(() => isSearchHistoryEnabled());

  useEffect(() => {
    fetchBackendHealth().then(setHealth);
  }, []);

  const handleTestGeminiKey = async () => {
    setTestingKey(true);
    try {
      if (profile.isAdmin && session?.access_token) {
        const res = await checkGeminiServerKey(session.access_token);
        pushToast(res.ok ? 'success' : 'warning', 'Gemini 연결 점검 결과', res.message);
      } else {
        const latest = await fetchBackendHealth();
        setHealth(latest);
        pushToast(
          latest.apiReachable ? 'success' : 'warning',
          '서버 연결 상태 확인',
          latest.geminiConfigured
            ? '서버 및 AI 채보 엔진이 정상 연결되어 있습니다.'
            : latest.apiReachable
              ? '서버는 정상이나 AI 키가 설정되지 않았습니다.'
              : '백엔드 서버에 연결할 수 없습니다.'
        );
        return;
      }
      fetchBackendHealth().then(setHealth);
    } finally {
      setTestingKey(false);
    }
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
        <h1 className="text-2xl font-extrabold text-white">설정</h1>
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

          {/* Play Mode & Lane Effector (moved from Pre-Start quick icon into Settings) */}
          <div className="space-y-3 border-t border-[var(--bv-border)] pt-4 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--bv-text)]">
              <Shuffle className="h-3.5 w-3.5 text-[var(--bv-primary)]" />
              <span>플레이 모드 & 레인 이펙터</span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="text-[var(--bv-text-muted)]">레인 배치 이펙터</span>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'none', label: 'NORMAL' },
                      { id: 'mirror', label: 'MIRROR' },
                      { id: 'random', label: 'RANDOM' },
                      { id: 'half_random', label: 'HALF' },
                    ] as const
                  ).map((ef) => {
                    const active = (settings.laneEffector ?? 'none') === ef.id;
                    return (
                      <button
                        key={ef.id}
                        type="button"
                        onClick={() => updateSettings({ laneEffector: ef.id })}
                        className={`rounded-xl border py-1.5 font-display text-[11px] font-bold transition ${
                          active
                            ? 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)] text-[var(--bv-text)]'
                            : 'border-[var(--bv-border)] text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
                        }`}
                      >
                        {ef.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-[var(--bv-text-muted)]">체력 게이지 모드</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'standard', label: 'STANDARD' },
                      { id: 'hard', label: 'HARD LIFE' },
                      { id: 'no_fail', label: 'NO FAIL' },
                    ] as const
                  ).map((gm) => {
                    const active = (settings.gaugeMode ?? 'standard') === gm.id;
                    return (
                      <button
                        key={gm.id}
                        type="button"
                        onClick={() => updateSettings({ gaugeMode: gm.id })}
                        className={`rounded-xl border py-1.5 font-display text-[11px] font-bold transition ${
                          active
                            ? gm.id === 'hard'
                              ? 'border-[#F43F5E]/60 bg-[#F43F5E]/16 text-[#FDA4AF]'
                              : gm.id === 'no_fail'
                                ? 'border-[#34D399]/60 bg-[#34D399]/16 text-[#6EE7B7]'
                                : 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)] text-[var(--bv-text)]'
                            : 'border-[var(--bv-border)] text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
                        }`}
                      >
                        {gm.label}
                      </button>
                    );
                  })}
                </div>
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
              애니메이션 & 부드러운 스크롤 활성화
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={settings.showFastLate !== false}
                onChange={(e) => updateSettings({ showFastLate: e.target.checked })}
                className="accent-[#00D9FF]"
              />
              FAST/LATE & 실시간 타이밍 바 표시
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

            <div className="flex items-center justify-between rounded-xl bg-[var(--bv-bg-elevated)] px-3.5 py-2.5">
              <div>
                <div className="font-semibold text-[var(--bv-text)]">UI 조작 효과음</div>
                <div className="text-[11px] text-[var(--bv-text-subtle)]">
                  메뉴 전환·버튼 클릭 시 가벼운 피드백 사운드 재생
                </div>
              </div>
              <button
                type="button"
                onClick={() => updateSettings({ uiSfxEnabled: settings.uiSfxEnabled === false })}
                className={`rounded-lg px-3 py-1 font-display text-xs font-bold transition ${
                  settings.uiSfxEnabled !== false
                    ? 'bg-[var(--bv-primary)] text-[#050912]'
                    : 'bg-white/10 text-[var(--bv-text-muted)]'
                }`}
              >
                {settings.uiSfxEnabled !== false ? 'ON' : 'OFF'}
              </button>
            </div>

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
            {/* Keyboard Timing Auto-Calibration */}
            <div className="space-y-3 rounded-xl border border-white/10 bg-black/30 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-white">
                  <Activity className="h-4 w-4 text-white/70" />
                  <span>타이밍 자동 보정</span>
                </div>
                <Button size="sm" onClick={() => setCalibModalOpen(true)}>
                  측정 시작
                </Button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/35 px-3 py-2 text-[11px]">
                <span className="text-[var(--bv-text-muted)]">
                  현재 보정 합계:{' '}
                  <strong className="font-display text-[#00D9FF]">
                    {settings.audioOffsetMs + settings.judgeOffsetMs > 0
                      ? `+${settings.audioOffsetMs + settings.judgeOffsetMs}`
                      : settings.audioOffsetMs + settings.judgeOffsetMs}
                    ms
                  </strong>{' '}
                  (오디오 {settings.audioOffsetMs > 0 ? `+${settings.audioOffsetMs}` : settings.audioOffsetMs}ms · 판정{' '}
                  {settings.judgeOffsetMs > 0 ? `+${settings.judgeOffsetMs}` : settings.judgeOffsetMs}ms)
                </span>
                {(settings.audioOffsetMs !== 0 || settings.judgeOffsetMs !== 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      updateSettings({ audioOffsetMs: 0, judgeOffsetMs: 0 });
                      pushToast('info', '오디오 및 판정 보정값이 0ms로 초기화되었습니다');
                    }}
                    className="font-semibold text-[var(--bv-text-subtle)] hover:text-white hover:underline"
                  >
                    0ms 초기화
                  </button>
                )}
              </div>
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

        {/* System Connection Status */}
        <Card className="space-y-3 p-6 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-white">서버 연결 상태</h2>
            <Button size="sm" variant="secondary" loading={testingKey} onClick={handleTestGeminiKey}>
              연결 확인
            </Button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between rounded-xl bg-[var(--bv-bg-elevated)] p-3">
              <span className="flex items-center gap-2 text-white/85">
                <Database className="h-4 w-4 text-white/60" />
                계정 · 랭킹 서버
              </span>
              <span
                className={`inline-flex items-center gap-1 font-semibold ${
                  isConfigured ? 'text-[#34D399]' : 'text-[#EAB308]'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {isConfigured ? '연결됨' : '로컬 모드'}
              </span>
            </div>

            <div className="flex items-center justify-between rounded-xl bg-[var(--bv-bg-elevated)] p-3">
              <span className="flex items-center gap-2 text-white/85">
                <Cpu className="h-4 w-4 text-white/60" />
                AI 채보 엔진
              </span>
              <span
                className={`font-semibold ${
                  health?.geminiConfigured
                    ? 'text-[#34D399]'
                    : health?.apiReachable
                      ? 'text-[#EAB308]'
                      : 'text-[#FDA4AF]'
                }`}
              >
                {health?.geminiConfigured
                  ? '연결됨'
                  : health?.apiReachable
                    ? '키 미설정'
                    : '오프라인'}
              </span>
            </div>
          </div>
        </Card>

        {/* Privacy, Search History & Recommendation Personalization Controls */}
        <Card className="space-y-4 p-6 text-xs lg:col-span-2">
          <h2 className="flex items-center gap-2 text-base font-bold text-[var(--bv-text)]">
            <ShieldCheck className="h-4 w-4 text-[var(--bv-success)]" />
            개인정보 · 검색 기록 · 추천 제어
          </h2>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between rounded-xl bg-[var(--bv-bg-elevated)] p-3.5">
              <div>
                <div className="font-semibold text-[var(--bv-text)]">개인화 추천 알고리즘 사용</div>
                <p className="mt-0.5 text-[11px] text-[var(--bv-text-muted)]">
                  끄면 최근 플레이 취향 대신 품질 및 신규 다양성 기준으로 추천합니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = !personalRecOn;
                  setPersonalizationEnabled(next);
                  setPersonalRecOn(next);
                  pushToast('info', next ? '개인화 추천을 켰습니다' : '개인화 추천을 껐습니다');
                }}
                className={`shrink-0 rounded-lg px-3 py-1.5 font-bold transition ${
                  personalRecOn
                    ? 'bg-[var(--bv-primary)] text-[#090A0D]'
                    : 'bg-white/10 text-[var(--bv-text-muted)]'
                }`}
              >
                {personalRecOn ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="flex items-center justify-between rounded-xl bg-[var(--bv-bg-elevated)] p-3.5">
              <div>
                <div className="font-semibold text-[var(--bv-text)]">검색어 기록 자동 저장</div>
                <p className="mt-0.5 text-[11px] text-[var(--bv-text-muted)]">
                  공용 기기 이용 시 끄면 최근 검색어가 로컬에 남지 않습니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = !searchHistOn;
                  setSearchHistoryEnabled(next);
                  setSearchHistOn(next);
                  if (!next) clearRecentSearchQueries();
                  pushToast('info', next ? '검색 기록 저장 ON' : '검색 기록 저장 OFF 및 삭제 완료');
                }}
                className={`shrink-0 rounded-lg px-3 py-1.5 font-bold transition ${
                  searchHistOn
                    ? 'bg-[var(--bv-primary)] text-[#090A0D]'
                    : 'bg-white/10 text-[var(--bv-text-muted)]'
                }`}
              >
                {searchHistOn ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                clearRecentSearchQueries();
                pushToast('success', '최근 검색어를 모두 삭제했습니다');
              }}
            >
              최근 검색어 전체 삭제
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                resetDismissedRecommendations();
                pushToast('success', '관심 없음·숨긴 추천 제작자 목록을 초기화했습니다');
              }}
            >
              숨긴 추천 항목 초기화
            </Button>
          </div>
        </Card>
      </div>

      <AutoCalibrationModal open={calibModalOpen} onClose={() => setCalibModalOpen(false)} />
    </div>
  );
}
