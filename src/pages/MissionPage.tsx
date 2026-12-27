import { useMemo } from 'react';
import { motion } from 'framer-motion';
import {
  Award,
  CheckCircle2,
  Flame,
  Gift,
  Lock,
  Play,
  ShieldAlert,
  Sparkles,
  Target,
  Trophy,
} from 'lucide-react';
import { sharedAudioEngine } from '../lib/audioSynth';
import {
  ARCADE_MISSIONS,
  buildDailyQuests,
  formatMissionObjective,
  type ArcadeMissionDef,
} from '../lib/missions';
import type { Chart, PlayResult } from '../types/game';
import type { PvpLocalRecord } from '../types/pvp';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DifficultyBadge } from '../components/ui/Badge';
import { ProgressBar } from '../components/ui/ProgressBar';

export function MissionPage({
  charts,
  recentRecords,
  pvpHistory,
  clearedMissionIds,
  claimedQuestKeys,
  onStartMission,
  onClaimQuest,
}: {
  charts: Chart[];
  recentRecords: PlayResult[];
  pvpHistory: PvpLocalRecord[];
  clearedMissionIds: string[];
  claimedQuestKeys: string[];
  onStartMission: (mission: ArcadeMissionDef, chart: Chart) => void;
  onClaimQuest: (questKey: string, rewardXp: number, title: string) => void;
}) {
  const clearedSet = useMemo(() => new Set(clearedMissionIds), [clearedMissionIds]);
  const dailyQuests = useMemo(
    () => buildDailyQuests(recentRecords, pvpHistory, claimedQuestKeys),
    [claimedQuestKeys, pvpHistory, recentRecords]
  );

  const highestClassCleared = ARCADE_MISSIONS.filter((m) => clearedSet.has(m.id)).length;

  return (
    <div className="space-y-7">
      {/* Hero Banner */}
      <div className="bv-panel relative overflow-hidden border-[var(--bv-border-strong)] p-6 sm:p-8">
        <div className="pointer-events-none absolute -right-14 -top-14 h-56 w-56 rounded-full bg-[#9B6CFF]/18 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-16 left-20 h-48 w-48 rounded-full bg-[#00D9FF]/14 blur-3xl" />

        <div className="relative z-10 flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FFE066]/45 bg-[#FFE066]/15 px-3 py-1 font-display text-[11px] font-black tracking-wider text-[#FFE066]">
              <Target className="h-3.5 w-3.5" /> DJ LICENSE & DAILY QUESTS
            </span>
            <h1 className="text-2xl font-black tracking-tight text-[var(--bv-text)] sm:text-3xl">
              아케이드 미션 & 승급 라이선스
            </h1>
            <p className="max-w-2xl text-xs leading-relaxed text-[var(--bv-text-muted)] sm:text-sm">
              일일 리듬 퀘스트를 달성해 보너스 경험치를 획득하고, CLASS I부터 GRANDMASTER까지 6단계 공식
              DJ 라이선스 시험을 통과해 특별 칭호를 해금하세요.
            </p>
          </div>

          <div className="min-w-[230px] rounded-2xl border border-white/10 bg-black/35 p-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[var(--bv-text-muted)]">라이선스 달성률</span>
              <span className="font-display font-black text-[#00D9FF]">
                {highestClassCleared} / {ARCADE_MISSIONS.length}
              </span>
            </div>
            <div className="mt-2">
              <ProgressBar
                value={highestClassCleared}
                max={ARCADE_MISSIONS.length}
                heightClass="h-2.5"
              />
            </div>
            <div className="mt-2 text-[11px] text-[var(--bv-text-subtle)]">
              2개 이상 클리어 시 <strong className="text-[#C1A3FF]">라이선스 스페셜리스트</strong> 칭호 해금!
            </div>
          </div>
        </div>
      </div>

      {/* Section 1: Daily Rhythm Quests */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-[var(--bv-text)]">
            <Flame className="h-5 w-5 text-[#FFBE3B]" />
            오늘의 일일 리듬 퀘스트
          </h2>
          <span className="text-xs text-[var(--bv-text-subtle)]">매일 자정 초기화</span>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {dailyQuests.map((q, idx) => (
            <motion.div
              key={q.key}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: idx * 0.04 }}
            >
              <Card className="flex h-full flex-col justify-between space-y-4 p-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-lg bg-[#9B6CFF]/15 px-2 py-0.5 font-display text-[10px] font-black text-[#C1A3FF]">
                      +{q.rewardXp} XP
                    </span>
                    {q.claimed ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#2DE0A0]">
                        <CheckCircle2 className="h-3.5 w-3.5" /> 수령 완료
                      </span>
                    ) : (
                      <span className="font-display text-xs font-bold text-[var(--bv-secondary)]">
                        {q.progress} / {q.target}
                      </span>
                    )}
                  </div>
                  <h3 className="mt-2.5 text-sm font-extrabold text-[var(--bv-text)]">{q.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--bv-text-muted)]">
                    {q.description}
                  </p>
                </div>

                <div className="space-y-2.5">
                  <ProgressBar value={q.progress} max={q.target} heightClass="h-1.5" />
                  <Button
                    size="sm"
                    variant={q.completed && !q.claimed ? 'primary' : 'secondary'}
                    disabled={!q.completed || q.claimed}
                    className="w-full"
                    icon={
                      q.claimed ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <Gift className="h-3.5 w-3.5" />
                      )
                    }
                    onClick={() => {
                      sharedAudioEngine.playVictorySfx(true);
                      onClaimQuest(q.key, q.rewardXp, q.title);
                    }}
                  >
                    {q.claimed ? '보상 지급됨' : q.completed ? `보상 받기 (+${q.rewardXp} XP)` : '진행 중'}
                  </Button>
                </div>
              </Card>
            </motion.div>
          ))}
        </div>
      </section>

      {/* Section 2: 6-Class Arcade License Trials */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-[var(--bv-text)]">
            <Trophy className="h-5 w-5 text-[#00D9FF]" />
            공식 DJ 라이선스 승급 시험
          </h2>
          <span className="text-xs text-[var(--bv-text-muted)]">
            모든 통과 조건을 한 번의 플레이에서 동시에 만족해야 합격합니다.
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {ARCADE_MISSIONS.map((m, idx) => {
            const chart = charts.find((c) => c.id === m.chartId);
            const cleared = clearedSet.has(m.id);
            const prevCleared = idx === 0 || clearedSet.has(ARCADE_MISSIONS[idx - 1].id);

            return (
              <motion.div
                key={m.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.05 }}
              >
                <Card
                  className="relative flex h-full flex-col justify-between overflow-hidden p-5"
                >
                  <div
                    className="pointer-events-none absolute inset-x-0 top-0 h-1"
                    style={{ backgroundColor: m.accentColor }}
                  />

                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="rounded-lg px-2.5 py-0.5 font-display text-[11px] font-black"
                        style={{
                          backgroundColor: `${m.accentColor}22`,
                          color: m.accentColor,
                        }}
                      >
                        {m.tierLabel}
                      </span>

                      {cleared ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#2DE0A0]/20 px-2.5 py-0.5 font-display text-[10px] font-black text-[#2DE0A0]">
                          <Award className="h-3.5 w-3.5" /> LICENSE CLEARED
                        </span>
                      ) : (
                        <span className="font-display text-xs font-bold text-[#FFE066]">
                          보상 +{m.rewardXp} XP
                        </span>
                      )}
                    </div>

                    <div>
                      <h3 className="font-display text-lg font-black text-[var(--bv-text)]">
                        {m.title}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--bv-text-muted)]">
                        {m.subtitle}
                      </p>
                    </div>

                    {/* Assigned Track Box */}
                    {chart && (
                      <div className="flex items-center gap-3 rounded-2xl bg-[var(--bv-bg-elevated)] p-3">
                        <img
                          src={chart.thumbnailUrl}
                          alt={chart.title}
                          className="h-12 w-16 shrink-0 rounded-xl object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-extrabold text-[var(--bv-text)]">
                            {chart.title}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <DifficultyBadge difficulty={chart.difficulty} rating={chart.levelRating} />
                            <span className="font-display text-[10px] font-bold text-[#00D9FF]">
                              {chart.keyCount}K · {chart.bpm} BPM
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Pass Requirements */}
                    <div className="space-y-1.5 rounded-2xl border border-white/8 bg-black/25 p-3 text-[11px]">
                      <div className="flex items-center gap-1.5 font-bold text-[var(--bv-text)]">
                        <Sparkles className="h-3.5 w-3.5 text-[#00D9FF]" />
                        합격 조건
                      </div>
                      <p className="text-[var(--bv-text-muted)]">{formatMissionObjective(m)}</p>
                      {(m.gaugeMode === 'hard' || m.hardJudge) && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {m.gaugeMode === 'hard' && (
                            <span className="inline-flex items-center gap-1 rounded bg-[#FF1E56]/20 px-1.5 py-0.5 font-display text-[9px] font-black text-[#FF8CA8]">
                              <ShieldAlert className="h-3 w-3" /> HARD GAUGE
                            </span>
                          )}
                          {m.hardJudge && (
                            <span className="inline-flex items-center gap-1 rounded bg-[#FFE066]/15 px-1.5 py-0.5 font-display text-[9px] font-black text-[#FFE066]">
                              HARD JUDGE
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 pt-1">
                    <Button
                      className="w-full"
                      variant={cleared ? 'secondary' : 'primary'}
                      disabled={!chart}
                      icon={
                        !prevCleared && !cleared ? (
                          <Lock className="h-3.5 w-3.5" />
                        ) : (
                          <Play className="h-4 w-4 fill-current" />
                        )
                      }
                      onClick={() => {
                        if (!chart) return;
                        sharedAudioEngine.playClickSfx(true);
                        onStartMission(m, chart);
                      }}
                    >
                      {cleared ? '기록 경신 재도전' : '미션 스테이지 도전'}
                    </Button>
                  </div>
                </Card>
              </motion.div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
