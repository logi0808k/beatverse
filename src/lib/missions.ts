import type { GaugeMode, PlayResult } from '../types/game';
import type { PvpLocalRecord } from '../types/pvp';

export interface ArcadeMissionDef {
  id: string;
  tierLabel: string;
  title: string;
  subtitle: string;
  chartId: string;
  accentColor: string;
  rewardXp: number;
  gaugeMode?: GaugeMode;
  hardJudge?: boolean;
  criteria: {
    minAccuracy: number;
    minMaxCombo?: number;
    maxMiss?: number;
  };
}

export const ARCADE_MISSIONS: ArcadeMissionDef[] = [
  {
    id: 'lic_1_rookie',
    tierLabel: 'CLASS I',
    title: 'NEON ROOKIE',
    subtitle: '정확한 4K 기본 박자 감각을 증명하는 첫 라이선스 시험',
    chartId: 'chart_neon-horizon_4k_easy',
    accentColor: '#2DE0A0',
    rewardXp: 180,
    criteria: {
      minAccuracy: 82,
    },
  },
  {
    id: 'lic_2_pulse',
    tierLabel: 'CLASS II',
    title: 'FLOW SYNCHRONIZER',
    subtitle: '흔들림 없는 콤보 유지력과 88% 이상의 정밀도를 달성하세요',
    chartId: 'chart_aurora-pulse_4k_normal',
    accentColor: '#00D9FF',
    rewardXp: 260,
    criteria: {
      minAccuracy: 88,
      minMaxCombo: 80,
    },
  },
  {
    id: 'lic_3_synapse',
    tierLabel: 'CLASS III',
    title: 'SIX-LANE SYNAPSE',
    subtitle: '6키 확장 레인 적응력을 검증하는 멀티키 미션',
    chartId: 'chart_aurora-pulse_6k_normal',
    accentColor: '#9B6CFF',
    rewardXp: 340,
    criteria: {
      minAccuracy: 86,
      maxMiss: 18,
    },
  },
  {
    id: 'lic_4_cyber',
    tierLabel: 'CLASS IV',
    title: 'CYBER OVERDRIVE',
    subtitle: '체력 감소량이 증가하는 HARD 게이지에서 150 BPM 고속 패턴을 돌파하세요',
    chartId: 'chart_cyber-drift_4k_hard',
    accentColor: '#FFBE3B',
    rewardXp: 450,
    gaugeMode: 'hard',
    criteria: {
      minAccuracy: 90,
      maxMiss: 15,
    },
  },
  {
    id: 'lic_5_virtuoso',
    tierLabel: 'CLASS V',
    title: 'EIGHT-KEY VIRTUOSO',
    subtitle: '8키 전 레인 동시 처리 능력을 시험하는 상급 마스터 관문',
    chartId: 'chart_cyber-drift_8k_hard',
    accentColor: '#FF6F95',
    rewardXp: 560,
    criteria: {
      minAccuracy: 85,
    },
  },
  {
    id: 'lic_6_overlord',
    tierLabel: 'CLASS VI',
    title: 'GRANDMASTER TRIAL',
    subtitle: 'HARD 게이지 + HARD 판정으로 172 BPM 전문가 채보를 제압하는 최종 승급전',
    chartId: 'chart_quantum-rush_4k_expert',
    accentColor: '#FF3B6B',
    rewardXp: 800,
    gaugeMode: 'hard',
    hardJudge: true,
    criteria: {
      minAccuracy: 92,
      maxMiss: 12,
    },
  },
];

export function formatMissionObjective(m: ArcadeMissionDef): string {
  const parts: string[] = [`정확도 ${m.criteria.minAccuracy}% 이상 클리어`];
  if (m.criteria.minMaxCombo) parts.push(`${m.criteria.minMaxCombo} 콤보 이상`);
  if (m.criteria.maxMiss !== undefined) parts.push(`MISS ${m.criteria.maxMiss}회 이하`);
  if (m.gaugeMode === 'hard') parts.push('HARD 게이지');
  if (m.hardJudge) parts.push('HARD 판정');
  return parts.join(' · ');
}

export function evaluateMissionAttempt(
  mission: ArcadeMissionDef,
  result: PlayResult
): { passed: boolean; failures: string[] } {
  const failures: string[] = [];
  if (!result.cleared || result.failed) {
    failures.push('스테이지 완주 실패 (체력 소진 또는 클리어 기준 미달)');
  }
  if (result.accuracy < mission.criteria.minAccuracy) {
    failures.push(
      `정확도 부족 (${result.accuracy.toFixed(2)}% / 목표 ${mission.criteria.minAccuracy}%)`
    );
  }
  if (mission.criteria.minMaxCombo && result.maxCombo < mission.criteria.minMaxCombo) {
    failures.push(`최고 콤보 부족 (${result.maxCombo} / 목표 ${mission.criteria.minMaxCombo})`);
  }
  if (mission.criteria.maxMiss !== undefined && result.counts.MISS > mission.criteria.maxMiss) {
    failures.push(`MISS 허용치 초과 (${result.counts.MISS}회 / 허용 ${mission.criteria.maxMiss}회 이하)`);
  }
  return {
    passed: failures.length === 0,
    failures,
  };
}

export interface DailyQuestItem {
  key: string;
  title: string;
  description: string;
  progress: number;
  target: number;
  rewardXp: number;
  completed: boolean;
  claimed: boolean;
}

export function buildDailyQuests(
  records: PlayResult[],
  pvpHistory: PvpLocalRecord[],
  claimedKeys: string[]
): DailyQuestItem[] {
  const now = new Date();
  const dayTag = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;

  const isToday = (iso: string) => {
    const d = new Date(iso);
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  };

  const todayPlays = records.filter((r) => isToday(r.playedAt));
  const todayClears = todayPlays.filter((r) => r.cleared);
  const highAccClears = todayClears.filter((r) => r.accuracy >= 92);
  const multiKeyClears = todayClears.filter((r) => r.keyCount >= 6);
  const todayPvp = pvpHistory.filter((p) => isToday(p.playedAt));
  const claimedSet = new Set(claimedKeys);

  const defs = [
    {
      id: 'daily_clear_2',
      title: '오늘의 사운드 체크',
      description: '오늘 아무 곡이나 2회 이상 클리어하세요.',
      progress: Math.min(2, todayClears.length),
      target: 2,
      rewardXp: 120,
    },
    {
      id: 'daily_acc_92',
      title: '정밀 싱크로나이즈',
      description: '정확도 92.00% 이상으로 곡을 1회 클리어하세요.',
      progress: Math.min(1, highAccClears.length),
      target: 1,
      rewardXp: 160,
    },
    {
      id: 'daily_multikey',
      title: '멀티 레인 챌린지',
      description: '6K, 7K 또는 8K 모드 곡을 1회 클리어하세요.',
      progress: Math.min(1, multiKeyClears.length),
      target: 1,
      rewardXp: 180,
    },
    {
      id: 'daily_pvp_1',
      title: '아레나 듀얼리스트',
      description: 'PvP 아레나(래더 또는 오픈 매치)를 1회 플레이하세요.',
      progress: Math.min(1, todayPvp.length),
      target: 1,
      rewardXp: 200,
    },
  ];

  return defs.map((q) => {
    const key = `${dayTag}:${q.id}`;
    return {
      key,
      title: q.title,
      description: q.description,
      progress: q.progress,
      target: q.target,
      rewardXp: q.rewardXp,
      completed: q.progress >= q.target,
      claimed: claimedSet.has(key),
    };
  });
}
