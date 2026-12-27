import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Award,
  Check,
  Disc3,
  Flame,
  Headphones,
  Lock,
  Music,
  Palette,
  Pause,
  Play,
  Radar,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { useToast } from '../contexts/ToastContext';
import { BeatverseAudioEngine, sharedAudioEngine } from '../lib/audioSynth';
import { BUILTIN_SONGS } from '../lib/builtinCharts';
import {
  DJ_PLATES,
  DJ_TITLES,
  getPlateById,
  getTierByLp,
} from '../lib/pvpLadder';
import { formatNumber } from '../lib/utils';
import type { Chart, KeyCount, PlayResult, Song } from '../types/game';
import type { PvpLocalRecord } from '../types/pvp';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';

export function CollectionPage({
  charts,
  recentRecords,
  pvpHistory,
  ladderLp,
  clearedMissionCount,
  onQuickPlay,
}: {
  charts: Chart[];
  recentRecords: PlayResult[];
  pvpHistory: PvpLocalRecord[];
  ladderLp: number;
  clearedMissionCount: number;
  onQuickPlay: (chart: Chart) => void;
}) {
  const { profile, user, unlockedAchievements } = useAuth();
  const { settings, updateSettings, persistToRemote } = useSettings();
  const { pushToast } = useToast();

  const [tab, setTab] = useState<'radar' | 'plates' | 'jukebox'>('radar');
  const [playingSongId, setPlayingSongId] = useState<string | null>(null);
  const jukeboxAudioRef = useRef<BeatverseAudioEngine | null>(null);
  const eqCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const achSet = useMemo(() => new Set(unlockedAchievements), [unlockedAchievements]);
  const tierInfo = useMemo(() => getTierByLp(ladderLp), [ladderLp]);
  const equippedPlate = getPlateById(settings.djPlateId);
  const equippedTitle =
    DJ_TITLES.find((t) => t.id === settings.djTitleId)?.label ?? '신입 비트러너';

  // Compute 5-axis DJ Skill Radar metrics (0..100 each) from actual play & PvP records
  const skillMetrics = useMemo(() => {
    const clears = recentRecords.filter((r) => r.cleared);
    const bestAcc = clears.reduce((m, r) => Math.max(m, r.accuracy), 0);
    const avgAcc =
      clears.length > 0
        ? clears.reduce((s, r) => s + r.accuracy, 0) / clears.length
        : profile.averageAccuracy;

    // 1. Accuracy (정밀도)
    const accuracyAxis = Math.min(100, Math.round(avgAcc * 0.65 + bestAcc * 0.35));

    // 2. Speed / High-Difficulty Mastery (고속·고난도 처리력)
    const hardClears = clears.filter((r) => r.difficulty === 'hard' || r.difficulty === 'expert');
    const expertClears = clears.filter((r) => r.difficulty === 'expert');
    const speedAxis = Math.min(
      100,
      Math.round(
        Math.min(45, clears.length * 8) +
          Math.min(35, hardClears.length * 14) +
          Math.min(25, expertClears.length * 25)
      )
    );

    // 3. Stamina / Combo Stability (지속력 & 풀콤보)
    const maxCombo = Math.max(
      profile.maxComboEver,
      recentRecords.reduce((m, r) => Math.max(m, r.maxCombo), 0)
    );
    const fcCount = recentRecords.filter((r) => r.fullCombo).length;
    const comboAxis = Math.min(100, Math.round(Math.min(72, (maxCombo / 260) * 72) + Math.min(28, fcCount * 14)));

    // 4. Multi-Key Versatility (다키 숙련도: 4K/6K/7K/8K)
    const distinctKeys = new Set(clears.map((r) => r.keyCount)).size;
    const highKeyClears = clears.filter((r) => r.keyCount >= 6).length;
    const multiKeyAxis = Math.min(100, distinctKeys * 22 + Math.min(24, highKeyClears * 8));

    // 5. Arena Versus (대전 실력 & LP)
    const pvpWins = pvpHistory.filter((p) => p.outcome === 'win').length;
    const lpScore = Math.max(0, Math.min(70, Math.round(((ladderLp - 950) / 1100) * 70)));
    const versusAxis = Math.min(100, lpScore + Math.min(30, pvpWins * 10));

    const djRating = Math.round(
      (accuracyAxis * 1.3 + speedAxis * 1.2 + comboAxis * 1.1 + multiKeyAxis * 0.8 + versusAxis * 0.8) * 3.8
    );

    const grades = {
      'S+': recentRecords.filter((r) => r.grade === 'S+').length,
      S: recentRecords.filter((r) => r.grade === 'S').length,
      A: recentRecords.filter((r) => r.grade === 'A').length,
      B: recentRecords.filter((r) => r.grade === 'B').length,
      FC: fcCount,
      AP: recentRecords.filter((r) => r.allPerfect).length,
    };

    const keyClears: Record<KeyCount, number> = {
      4: clears.filter((r) => r.keyCount === 4).length,
      6: clears.filter((r) => r.keyCount === 6).length,
      7: clears.filter((r) => r.keyCount === 7).length,
      8: clears.filter((r) => r.keyCount === 8).length,
    };

    return {
      axes: [
        { label: '정확도', sub: 'ACCURACY', value: accuracyAxis },
        { label: '고속 패턴', sub: 'SPEED', value: speedAxis },
        { label: '콤보 유지', sub: 'COMBO', value: comboAxis },
        { label: '멀티 키', sub: 'MULTI-KEY', value: multiKeyAxis },
        { label: '아레나', sub: 'VERSUS', value: versusAxis },
      ],
      djRating,
      grades,
      keyClears,
    };
  }, [ladderLp, profile.averageAccuracy, profile.maxComboEver, pvpHistory, recentRecords]);

  // Jukebox audio lifecycle & 60fps spectrum animation
  useEffect(() => {
    return () => {
      jukeboxAudioRef.current?.dispose();
      jukeboxAudioRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (tab !== 'jukebox') return;
    let raf = 0;
    const activeSong = BUILTIN_SONGS.find((s) => s.id === playingSongId);
    const bpm = activeSong?.bpm ?? 128;

    const draw = (now: number) => {
      const canvas = eqCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const rect = canvas.getBoundingClientRect();
          const w = Math.max(240, rect.width || 420);
          const h = Math.max(72, rect.height || 88);
          if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
            canvas.width = Math.floor(w * dpr);
            canvas.height = Math.floor(h * dpr);
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, w, h);

          const bars = 36;
          const gap = 4;
          const barW = (w - gap * (bars - 1)) / bars;
          const beatFreq = (bpm / 60) * Math.PI * 2;

          for (let i = 0; i < bars; i++) {
            const amp = playingSongId
              ? 0.22 +
                0.45 * Math.abs(Math.sin((now / 1000) * beatFreq * 0.5 + i * 0.36)) +
                0.3 * Math.abs(Math.cos(now * 0.006 + i * 0.7))
              : 0.1;
            const bh = Math.max(5, Math.min(h - 6, amp * (h - 8)));
            const grad = ctx.createLinearGradient(0, h, 0, h - bh);
            grad.addColorStop(0, '#9B6CFF');
            grad.addColorStop(1, '#00D9FF');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.roundRect(i * (barW + gap), h - bh, Math.max(2, barW), bh, 3);
            ctx.fill();
          }
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [playingSongId, tab]);

  const toggleJukeboxSong = (song: Song) => {
    if (!song.synthSpec) return;
    if (playingSongId === song.id) {
      jukeboxAudioRef.current?.stop();
      setPlayingSongId(null);
      return;
    }
    if (!jukeboxAudioRef.current) {
      jukeboxAudioRef.current = new BeatverseAudioEngine();
    }
    jukeboxAudioRef.current.setVolumes(settings.musicVolume, settings.sfxVolume);
    jukeboxAudioRef.current.startSynth(song.synthSpec, 0);
    setPlayingSongId(song.id);
  };

  const isTitleUnlocked = (t: (typeof DJ_TITLES)[number]) => {
    if (t.minLevel && profile.level >= t.minLevel) return true;
    if (t.achievementId && achSet.has(t.achievementId)) return true;
    if (t.missionCount && clearedMissionCount >= t.missionCount) return true;
    if (t.minLp && ladderLp >= t.minLp) return true;
    return false;
  };

  const handleEquipPlate = async (plateId: string, unlockLevel: number, name: string) => {
    if (profile.level < unlockLevel) {
      pushToast('warning', '잠긴 플레이트입니다', `레벨 ${unlockLevel} 달성 시 해금됩니다.`);
      return;
    }
    sharedAudioEngine.playClickSfx(true);
    updateSettings({ djPlateId: plateId });
    if (user) {
      await persistToRemote(user.id, { ...settings, djPlateId: plateId }).catch(() => {});
    }
    pushToast('success', 'DJ 배틀 플레이트 장착 완료', name);
  };

  const handleEquipTitle = async (t: (typeof DJ_TITLES)[number]) => {
    if (!isTitleUnlocked(t)) {
      pushToast('warning', '잠긴 칭호입니다', `해금 조건: ${t.requirementText}`);
      return;
    }
    sharedAudioEngine.playClickSfx(true);
    updateSettings({ djTitleId: t.id });
    if (user) {
      await persistToRemote(user.id, { ...settings, djTitleId: t.id }).catch(() => {});
    }
    pushToast('success', 'DJ 칭호 장착 완료', t.label);
  };

  return (
    <div className="space-y-6">
      {/* Header + Live DJ Battle Plate Showcase */}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="bv-panel flex flex-col justify-between p-6 lg:col-span-2">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C1A3FF]/40 bg-[#9B6CFF]/15 px-3 py-1 font-display text-[11px] font-black tracking-wider text-[#D2BAFF]">
              <Sparkles className="h-3.5 w-3.5" /> DJ COLLECTION & ANALYTICS
            </span>
            <h1 className="mt-2 text-2xl font-black text-[var(--bv-text)] sm:text-3xl">
              컬렉션 · 실력 레이더 · 주크박스
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-[var(--bv-text-muted)] sm:text-sm">
              5축 리듬 실력 레이더로 플레이 성향을 분석하고, PvP 아레나에 표시되는 나만의 DJ 플레이트와 칭호를
              꾸미거나 오리지널 신스 트랙을 감상하세요.
            </p>
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            {(
              [
                { id: 'radar', label: '실력 레이더 & 기록 분석', icon: Radar },
                { id: 'plates', label: 'DJ 플레이트 & 칭호', icon: Palette },
                { id: 'jukebox', label: 'OST 주크박스', icon: Headphones },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    sharedAudioEngine.playClickSfx(false);
                    if (item.id !== 'jukebox' && playingSongId) {
                      jukeboxAudioRef.current?.stop();
                      setPlayingSongId(null);
                    }
                    setTab(item.id);
                  }}
                  className={`inline-flex items-center gap-2 rounded-2xl border px-4 py-2.5 text-xs font-extrabold transition ${
                    active
                      ? 'bv-gradient-bg border-white/25 text-white shadow-[var(--bv-glow-primary)]'
                      : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)] hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Equipped DJ Plate Preview */}
        <div
          className="relative flex flex-col justify-between overflow-hidden rounded-3xl border-2 p-5"
          style={{
            background: equippedPlate.gradient,
            borderColor: equippedPlate.borderColor,
            boxShadow: `0 0 30px ${tierInfo.tier.glow}`,
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold" style={{ color: equippedPlate.accentColor }}>
                {equippedTitle}
              </div>
              <div className="mt-0.5 text-xl font-black text-white">{profile.username}</div>
              <div className="mt-1 font-display text-xs text-white/70">
                Lv.{profile.level} · {tierInfo.divisionLabel}
              </div>
            </div>
            <div className="rounded-2xl bg-black/45 px-3 py-2 text-right font-display">
              <div className="text-[9px] font-bold text-white/60">DJ RATING</div>
              <div className="text-lg font-black text-[#00D9FF]">
                {formatNumber(skillMetrics.djRating)}
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-white/15 pt-3 text-[11px] text-white/75">
            <span>장착 플레이트: {equippedPlate.name}</span>
            <span className="font-display font-bold text-[#FFE066]">{ladderLp} LP</span>
          </div>
        </div>
      </div>

      {/* TAB 1: 5-AXIS SKILL RADAR & GRADE MATRIX */}
      {tab === 'radar' && (
        <div className="grid gap-5 lg:grid-cols-5">
          <Card className="flex flex-col items-center justify-center p-6 lg:col-span-2">
            <h2 className="mb-2 flex items-center gap-2 self-start text-base font-extrabold text-[var(--bv-text)]">
              <Radar className="h-4 w-4 text-[#00D9FF]" />
              5축 DJ 실력 분석 레이더
            </h2>
            <SkillRadarSvg axes={skillMetrics.axes} />
          </Card>

          <div className="space-y-5 lg:col-span-3">
            <Card className="space-y-4 p-6">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-[var(--bv-text)]">
                <Trophy className="h-4 w-4 text-[#FFE066]" />
                달성 랭크 & 퍼펙트 컬렉션
              </h2>
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
                {[
                  { label: 'S+ RANK', val: skillMetrics.grades['S+'], color: '#FFE066' },
                  { label: 'S RANK', val: skillMetrics.grades.S, color: '#00D9FF' },
                  { label: 'A RANK', val: skillMetrics.grades.A, color: '#C1A3FF' },
                  { label: 'B RANK', val: skillMetrics.grades.B, color: '#2DE0A0' },
                  { label: 'FULL COMBO', val: skillMetrics.grades.FC, color: '#FF85B3' },
                  { label: 'ALL PERFECT', val: skillMetrics.grades.AP, color: '#FF3B6B' },
                ].map((g) => (
                  <div
                    key={g.label}
                    className="rounded-2xl border border-white/8 bg-[var(--bv-bg-elevated)] p-3 text-center"
                  >
                    <div className="font-display text-[10px] font-black" style={{ color: g.color }}>
                      {g.label}
                    </div>
                    <div className="mt-1 font-display text-2xl font-black text-[var(--bv-text)]">
                      {g.val}
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="space-y-4 p-6">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-[var(--bv-text)]">
                <Flame className="h-4 w-4 text-[#9B6CFF]" />
                키 모드별 클리어 숙련도
              </h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {([4, 6, 7, 8] as KeyCount[]).map((k) => (
                  <div
                    key={k}
                    className="rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] p-4"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-display text-base font-black text-[#00D9FF]">{k}K</span>
                      <span className="text-[11px] text-[var(--bv-text-subtle)]">MODE</span>
                    </div>
                    <div className="mt-2 font-display text-2xl font-black text-[var(--bv-text)]">
                      {skillMetrics.keyClears[k]}
                      <span className="ml-1 text-xs font-semibold text-[var(--bv-text-muted)]">
                        회 클리어
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* TAB 2: DJ PLATES & TITLES */}
      {tab === 'plates' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="space-y-4 p-6">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-[var(--bv-text)]">
              <Palette className="h-4 w-4 text-[#00D9FF]" />
              DJ 배틀 플레이트 테마
            </h2>
            <div className="space-y-3">
              {DJ_PLATES.map((plate) => {
                const unlocked = profile.level >= plate.unlockLevel;
                const active = (settings.djPlateId || 'plate_violet') === plate.id;
                return (
                  <button
                    key={plate.id}
                    type="button"
                    onClick={() => handleEquipPlate(plate.id, plate.unlockLevel, plate.name)}
                    style={{
                      background: plate.gradient,
                      borderColor: active ? '#2DE0A0' : plate.borderColor,
                    }}
                    className="flex w-full items-center justify-between rounded-2xl border-2 p-4 text-left transition hover:scale-[1.01]"
                  >
                    <div>
                      <div className="text-xs font-bold" style={{ color: plate.accentColor }}>
                        {equippedTitle}
                      </div>
                      <div className="text-base font-black text-white">{plate.name}</div>
                      <div className="mt-0.5 text-[11px] text-white/65">
                        해금 조건: 레벨 {plate.unlockLevel}
                      </div>
                    </div>
                    {active ? (
                      <span className="inline-flex items-center gap-1 rounded-xl bg-[#2DE0A0] px-3 py-1 font-display text-xs font-black text-[#06150F]">
                        <Check className="h-3.5 w-3.5" /> 장착 중
                      </span>
                    ) : unlocked ? (
                      <span className="rounded-xl bg-white/15 px-3 py-1 text-xs font-bold text-white">
                        장착하기
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-xl bg-black/50 px-3 py-1 text-xs font-bold text-white/60">
                        <Lock className="h-3.5 w-3.5" /> Lv.{plate.unlockLevel}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </Card>

          <Card className="space-y-4 p-6">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-[var(--bv-text)]">
              <Award className="h-4 w-4 text-[#FFE066]" />
              DJ 칭호 컬렉션
            </h2>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {DJ_TITLES.map((t) => {
                const unlocked = isTitleUnlocked(t);
                const active = (settings.djTitleId || 'title_rookie') === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleEquipTitle(t)}
                    className={`flex flex-col justify-between rounded-2xl border p-3.5 text-left transition ${
                      active
                        ? 'border-[#00D9FF] bg-[#00D9FF]/15'
                        : unlocked
                          ? 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] hover:border-white/30'
                          : 'border-[var(--bv-border)] bg-black/20 opacity-65'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-black text-[var(--bv-text)]">{t.label}</span>
                      {active ? (
                        <Check className="h-4 w-4 text-[#00D9FF]" />
                      ) : !unlocked ? (
                        <Lock className="h-3.5 w-3.5 text-[var(--bv-text-subtle)]" />
                      ) : null}
                    </div>
                    <div className="mt-1.5 text-[11px] text-[var(--bv-text-muted)]">
                      {t.requirementText}
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>
        </div>
      )}

      {/* TAB 3: OST JUKEBOX & SPECTRUM VISUALIZER */}
      {tab === 'jukebox' && (
        <div className="space-y-5">
          <Card className="space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Music className="h-5 w-5 text-[#00D9FF]" />
                <span className="text-sm font-extrabold text-[var(--bv-text)]">
                  {playingSongId
                    ? `NOW PLAYING — ${BUILTIN_SONGS.find((s) => s.id === playingSongId)?.title}`
                    : 'BEATVERSE ORIGINAL SOUNDTRACK JUKEBOX'}
                </span>
              </div>
              {playingSongId && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Pause className="h-3.5 w-3.5" />}
                  onClick={() => {
                    jukeboxAudioRef.current?.stop();
                    setPlayingSongId(null);
                  }}
                >
                  재생 정지
                </Button>
              )}
            </div>
            <canvas ref={eqCanvasRef} className="block h-[88px] w-full rounded-xl bg-black/35 p-2" />
          </Card>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {BUILTIN_SONGS.map((song) => {
              const isPlaying = playingSongId === song.id;
              const playTarget =
                charts.find((c) => c.songId === song.id && c.keyCount === 4 && c.difficulty === 'normal') ??
                charts.find((c) => c.songId === song.id);
              return (
                <motion.div key={song.id} whileHover={{ y: -3 }}>
                  <Card className="flex h-full flex-col overflow-hidden p-0">
                    <div className="relative aspect-[16/10] w-full overflow-hidden">
                      <img src={song.coverUrl} alt={song.title} className="h-full w-full object-cover" />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B12] via-transparent to-transparent" />
                      <button
                        type="button"
                        onClick={() => toggleJukeboxSong(song)}
                        className="bv-gradient-bg absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-full text-white shadow-lg transition hover:scale-110"
                      >
                        {isPlaying ? (
                          <Pause className="h-4 w-4" />
                        ) : (
                          <Play className="ml-0.5 h-4 w-4 fill-current" />
                        )}
                      </button>
                    </div>
                    <div className="flex flex-1 flex-col justify-between p-4">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-extrabold text-[var(--bv-text)]">{song.title}</h3>
                          <span className="font-display text-xs font-bold text-[#00D9FF]">
                            {song.bpm} BPM
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--bv-text-muted)]">{song.artist}</p>
                      </div>

                      {playTarget && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="mt-4 w-full"
                          icon={<Disc3 className="h-3.5 w-3.5" />}
                          onClick={() => {
                            jukeboxAudioRef.current?.stop();
                            setPlayingSongId(null);
                            onQuickPlay(playTarget);
                          }}
                        >
                          이 곡 플레이하기
                        </Button>
                      )}
                    </div>
                  </Card>
                </motion.div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function SkillRadarSvg({
  axes,
}: {
  axes: { label: string; sub: string; value: number }[];
}) {
  const size = 250;
  const cx = size / 2;
  const cy = size / 2;
  const rMax = 82;

  const pointAt = (idx: number, ratio: number) => {
    const angle = -Math.PI / 2 + (idx * Math.PI * 2) / axes.length;
    return {
      x: cx + Math.cos(angle) * rMax * ratio,
      y: cy + Math.sin(angle) * rMax * ratio,
    };
  };

  const polyPoints = axes
    .map((a, i) => {
      const p = pointAt(i, Math.max(0.12, a.value / 100));
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="h-64 w-64 select-none">
      <defs>
        <linearGradient id="bvRadarFill" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#9B6CFF" stopOpacity="0.52" />
          <stop offset="100%" stopColor="#00D9FF" stopOpacity="0.42" />
        </linearGradient>
      </defs>

      {[0.25, 0.5, 0.75, 1].map((ring) => (
        <polygon
          key={ring}
          points={axes
            .map((_, i) => {
              const p = pointAt(i, ring);
              return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
            })
            .join(' ')}
          fill="none"
          stroke="rgba(255,255,255,0.1)"
          strokeWidth="1"
        />
      ))}

      {axes.map((_, i) => {
        const end = pointAt(i, 1);
        return (
          <line
            key={i}
            x1={cx}
            y1={cy}
            x2={end.x}
            y2={end.y}
            stroke="rgba(255,255,255,0.1)"
            strokeWidth="1"
          />
        );
      })}

      <polygon
        points={polyPoints}
        fill="url(#bvRadarFill)"
        stroke="#00D9FF"
        strokeWidth="2"
      />

      {axes.map((a, i) => {
        const dot = pointAt(i, Math.max(0.12, a.value / 100));
        const lbl = pointAt(i, 1.27);
        return (
          <g key={a.sub}>
            <circle cx={dot.x} cy={dot.y} r="4" fill="#00D9FF" />
            <text
              x={lbl.x}
              y={lbl.y - 4}
              textAnchor="middle"
              fill="#F5F5FA"
              fontSize="10"
              fontWeight="800"
            >
              {a.label}
            </text>
            <text
              x={lbl.x}
              y={lbl.y + 8}
              textAnchor="middle"
              fill="#00D9FF"
              fontSize="9"
              fontWeight="700"
            >
              {a.value}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
