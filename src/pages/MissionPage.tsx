import { useMemo } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Flame, Gift } from 'lucide-react';
import { sharedAudioEngine } from '../lib/audioSynth';
import { buildDailyQuests } from '../lib/missions';
import type { PlayResult } from '../types/game';
import type { PvpLocalRecord } from '../types/pvp';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ProgressBar } from '../components/ui/ProgressBar';

export function MissionPage({
  recentRecords,
  pvpHistory,
  claimedQuestKeys,
  onClaimQuest,
}: {
  recentRecords: PlayResult[];
  pvpHistory: PvpLocalRecord[];
  claimedQuestKeys: string[];
  onClaimQuest: (questKey: string, rewardXp: number, title: string) => void;
}) {
  const dailyQuests = useMemo(
    () => buildDailyQuests(recentRecords, pvpHistory, claimedQuestKeys),
    [claimedQuestKeys, pvpHistory, recentRecords]
  );

  const completedDailyCount = dailyQuests.filter((q) => q.completed || q.claimed).length;

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="bv-panel flex flex-col gap-4 p-6 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-white">미션</h1>
        </div>

        <div className="min-w-[220px] rounded-xl border border-white/10 bg-black/35 p-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-white/65">오늘의 퀘스트</span>
            <span className="font-display font-bold text-white">
              {completedDailyCount} / {dailyQuests.length}
            </span>
          </div>
          <div className="mt-2">
            <ProgressBar
              value={completedDailyCount}
              max={Math.max(1, dailyQuests.length)}
              heightClass="h-2"
            />
          </div>
        </div>
      </div>

      {/* Daily Rhythm Quests */}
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
                    {q.claimed
                      ? '보상 지급됨'
                      : q.completed
                        ? `보상 받기 (+${q.rewardXp} XP)`
                        : '진행 중'}
                  </Button>
                </div>
              </Card>
            </motion.div>
          ))}
        </div>
      </section>
    </div>
  );
}
