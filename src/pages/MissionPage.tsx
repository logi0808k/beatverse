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
      {/* Header */}
      <div className="bv-panel flex flex-col gap-4 p-6 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-white">미션 & 라이선스</h1>
        </div>

        <div className="min-w-[220px] rounded-xl border border-white/10 bg-black/35 p-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-white/65">라이선스 진행도</span>
            <span className="font-display font-bold text-white">
              {highestClassCleared} / {ARCADE_MISSIONS.length}
            </span>
          </div>
          <div className="mt-2">
            <ProgressBar
              value={highestClassCleared}
              max={ARCADE_MISSIONS.length}
              heightClass="h-2"
            />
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
                    <div className="space-y-1.5 rounded-xl border border-white/[0.08] bg-black/25 p-3 text-[11px]">
                      <div className="font-bold text-white">통과 기준</div>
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
