import type { AchievementDef, PlayResult } from '../types/game';

export const ACHIEVEMENTS: AchievementDef[] = [
  {
    id: 'first_play',
    code: 'FIRST_PLAY',
    title: '첫 비트',
    description: 'BEATVERSE에서 첫 곡을 끝까지 플레이하세요.',
    xpReward: 100,
    icon: 'Play',
    category: 'play',
  },
  {
    id: 'first_clear',
    code: 'FIRST_CLEAR',
    title: '첫 클리어',
    description: '정확도 60% 이상으로 곡을 클리어하세요.',
    xpReward: 150,
    icon: 'CheckCircle2',
    category: 'play',
  },
  {
    id: 'combo_100',
    code: 'COMBO_100',
    title: '리듬을 타다',
    description: '한 곡에서 100 콤보 이상 달성하세요.',
    xpReward: 200,
    icon: 'Flame',
    category: 'combo',
  },
  {
    id: 'combo_300',
    code: 'COMBO_300',
    title: '플로우 상태',
    description: '한 곡에서 300 콤보 이상 달성하세요.',
    xpReward: 350,
    icon: 'Zap',
    category: 'combo',
  },
  {
    id: 'combo_1000',
    code: 'COMBO_1000',
    title: '천재의 집중력',
    description: '누적 또는 단일 1,000 콤보를 달성하세요.',
    xpReward: 600,
    icon: 'Crown',
    category: 'combo',
  },
  {
    id: 'full_combo',
    code: 'FULL_COMBO',
    title: '풀 콤보',
    description: 'MISS 없이 모든 노트를 성공적으로 처리하세요.',
    xpReward: 300,
    icon: 'Sparkles',
    category: 'skill',
  },
  {
    id: 'expert_clear',
    code: 'EXPERT_CLEAR',
    title: '마스터 도전',
    description: '전문가(EXPERT) 난이도 곡을 클리어하세요.',
    xpReward: 450,
    icon: 'Trophy',
    category: 'skill',
  },
  {
    id: 'easy_all_clear',
    code: 'EASY_ALL_CLEAR',
    title: '워밍업 완료',
    description: '쉬움(EASY) 난이도 곡을 3곡 이상 클리어하세요.',
    xpReward: 250,
    icon: 'Award',
    category: 'play',
  },
  {
    id: 'ai_map_play',
    code: 'AI_MAP_PLAY',
    title: 'AI와 합주',
    description: 'AI가 생성한 맵을 플레이해 완료하세요.',
    xpReward: 200,
    icon: 'Cpu',
    category: 'ai',
  },
  {
    id: 'publish_map',
    code: 'PUBLISH_MAP',
    title: '차트 크리에이터',
    description: '직접 제작한 맵을 커뮤니티에 게시하세요.',
    xpReward: 400,
    icon: 'Upload',
    category: 'creator',
  },
];

export interface AchievementEvalContext {
  result?: PlayResult;
  existingIds: string[];
  clearedEasyBuiltinIds: string[];
  requiredEasyBuiltinIds: string[];
  cumulativeComboCount: number;
  publishedChartsCount: number;
}

export function evaluateNewAchievements(ctx: AchievementEvalContext): AchievementDef[] {
  const owned = new Set(ctx.existingIds);
  const unlocked: AchievementDef[] = [];

  const check = (id: string, condition: boolean) => {
    if (!owned.has(id) && condition) {
      const def = ACHIEVEMENTS.find((a) => a.id === id);
      if (def) unlocked.push(def);
    }
  };

  if (ctx.result) {
    check('first_play', true);
    check('first_clear', ctx.result.cleared);
    check('combo_100', ctx.result.maxCombo >= 100);
    check('combo_300', ctx.result.maxCombo >= 300);
    check('combo_1000', ctx.result.maxCombo >= 1000 || ctx.cumulativeComboCount >= 1000);
    check('full_combo', ctx.result.fullCombo);
    check('expert_clear', ctx.result.difficulty === 'expert' && ctx.result.cleared);
    check('ai_map_play', ctx.result.source === 'ai');
  }

  check(
    'easy_all_clear',
    ctx.requiredEasyBuiltinIds.length > 0
      ? ctx.requiredEasyBuiltinIds.every((id) => ctx.clearedEasyBuiltinIds.includes(id))
      : ctx.clearedEasyBuiltinIds.length >= 3
  );
  check('publish_map', ctx.publishedChartsCount >= 1);

  return unlocked;
}
