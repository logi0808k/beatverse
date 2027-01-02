import type { Chart, DifficultyKey } from '../types/game';
import type { PvpChartSummary } from '../types/pvp';

export type PvpTierId =
  | 'iron'
  | 'bronze'
  | 'silver'
  | 'gold'
  | 'platinum'
  | 'diamond'
  | 'master'
  | 'grandmaster';

export interface PvpTierMeta {
  id: PvpTierId;
  name: string;
  shortLabel: string;
  minLp: number;
  nextLp: number | null;
  color: string;
  glow: string;
  bgGradient: string;
}

export const PVP_TIERS: PvpTierMeta[] = [
  {
    id: 'iron',
    name: 'IRON',
    shortLabel: 'IRN',
    minLp: 0,
    nextLp: 1000,
    color: '#94A3B8',
    glow: 'rgba(148, 163, 184, 0.35)',
    bgGradient: 'linear-gradient(135deg, #334155 0%, #1E293B 100%)',
  },
  {
    id: 'bronze',
    name: 'BRONZE',
    shortLabel: 'BRZ',
    minLp: 1000,
    nextLp: 1150,
    color: '#E09152',
    glow: 'rgba(224, 145, 82, 0.35)',
    bgGradient: 'linear-gradient(135deg, #7C3F18 0%, #3E1E0B 100%)',
  },
  {
    id: 'silver',
    name: 'SILVER',
    shortLabel: 'SLV',
    minLp: 1150,
    nextLp: 1350,
    color: '#CBD5E1',
    glow: 'rgba(203, 213, 225, 0.38)',
    bgGradient: 'linear-gradient(135deg, #475569 0%, #1E293B 100%)',
  },
  {
    id: 'gold',
    name: 'GOLD',
    shortLabel: 'GLD',
    minLp: 1350,
    nextLp: 1550,
    color: '#FFE066',
    glow: 'rgba(255, 224, 102, 0.42)',
    bgGradient: 'linear-gradient(135deg, #855D08 0%, #3B2804 100%)',
  },
  {
    id: 'platinum',
    name: 'PLATINUM',
    shortLabel: 'PLT',
    minLp: 1550,
    nextLp: 1800,
    color: '#2DE0A0',
    glow: 'rgba(45, 224, 160, 0.42)',
    bgGradient: 'linear-gradient(135deg, #0D6E52 0%, #073328 100%)',
  },
  {
    id: 'diamond',
    name: 'DIAMOND',
    shortLabel: 'DIA',
    minLp: 1800,
    nextLp: 2100,
    color: '#00D9FF',
    glow: 'rgba(0, 217, 255, 0.48)',
    bgGradient: 'linear-gradient(135deg, #0369A1 0%, #0C2545 100%)',
  },
  {
    id: 'master',
    name: 'MASTER',
    shortLabel: 'MST',
    minLp: 2100,
    nextLp: 2400,
    color: '#C1A3FF',
    glow: 'rgba(193, 163, 255, 0.5)',
    bgGradient: 'linear-gradient(135deg, #6D28D9 0%, #2B0F54 100%)',
  },
  {
    id: 'grandmaster',
    name: 'GRANDMASTER',
    shortLabel: 'GM',
    minLp: 2400,
    nextLp: null,
    color: '#FF3B6B',
    glow: 'rgba(255, 59, 107, 0.55)',
    bgGradient: 'linear-gradient(135deg, #BE123C 0%, #3B0718 100%)',
  },
];

export const INITIAL_LADDER_LP = 1050;

export function getTierByLp(lp: number): {
  tier: PvpTierMeta;
  divisionLabel: string;
  progressPct: number;
  lpToNext: number;
} {
  const safeLp = Math.max(0, Math.round(lp));
  let tier = PVP_TIERS[0];
  for (const t of PVP_TIERS) {
    if (safeLp >= t.minLp) tier = t;
  }

  if (tier.nextLp === null) {
    return {
      tier,
      divisionLabel: `${tier.name} TOP`,
      progressPct: 100,
      lpToNext: 0,
    };
  }

  const span = Math.max(1, tier.nextLp - tier.minLp);
  const offset = safeLp - tier.minLp;
  const ratio = Math.max(0, Math.min(1, offset / span));
  const div = ratio >= 0.67 ? 'I' : ratio >= 0.34 ? 'II' : 'III';

  return {
    tier,
    divisionLabel: `${tier.name} ${div}`,
    progressPct: Math.round(ratio * 100),
    lpToNext: Math.max(0, tier.nextLp - safeLp),
  };
}

export function calculateLpChange(params: {
  myLp: number;
  opponentLp: number;
  outcome: 'win' | 'loss' | 'draw';
  isBotMatch?: boolean;
  accuracy: number;
  fullCombo?: boolean;
}): { delta: number; nextLp: number; promoted: boolean } {
  const { myLp, opponentLp, outcome, isBotMatch = false, accuracy, fullCombo = false } = params;
  const expected = 1 / (1 + Math.pow(10, (opponentLp - myLp) / 400));
  const actual = outcome === 'win' ? 1 : outcome === 'draw' ? 0.5 : 0;
  const k = 36;

  let rawDelta = Math.round(k * (actual - expected));
  if (outcome === 'win') {
    rawDelta = Math.max(14, rawDelta);
    if (accuracy >= 96) rawDelta += 4;
    if (fullCombo) rawDelta += 3;
    if (isBotMatch) rawDelta = Math.max(10, Math.round(rawDelta * 0.65));
  } else if (outcome === 'loss') {
    rawDelta = Math.min(-8, rawDelta);
    if (accuracy >= 94) rawDelta += 3;
    if (isBotMatch) rawDelta = Math.max(-8, Math.round(rawDelta * 0.4));
  } else {
    rawDelta = accuracy >= 93 ? 3 : 1;
  }

  const beforeTier = getTierByLp(myLp).tier.id;
  const nextLp = Math.max(0, myLp + rawDelta);
  const afterTier = getTierByLp(nextLp).tier.id;
  const promoted =
    PVP_TIERS.findIndex((t) => t.id === afterTier) >
    PVP_TIERS.findIndex((t) => t.id === beforeTier);

  return { delta: rawDelta, nextLp, promoted };
}

export type AiRivalTierKey = 'rookie' | 'gold' | 'diamond' | 'master';

export interface AiRivalPreset {
  id: AiRivalTierKey;
  username: string;
  title: string;
  lp: number;
  level: number;
  plateId: string;
  targetAccuracyLabel: string;
  recommendedDiff: DifficultyKey;
  description: string;
}

export const AI_RIVAL_PRESETS: AiRivalPreset[] = [
  {
    id: 'rookie',
    username: 'DJ NOVA [AI]',
    title: '네온 아케이드 트레이너',
    lp: 1060,
    level: 4,
    plateId: 'plate_violet',
    targetAccuracyLabel: '~84%',
    recommendedDiff: 'easy',
    description: '입문자용 리듬 페이스메이커 · 기본기 대결',
  },
  {
    id: 'gold',
    username: 'DJ PULSE [AI]',
    title: '골드 비트 스트라이커',
    lp: 1420,
    level: 12,
    plateId: 'plate_cyan',
    targetAccuracyLabel: '~91%',
    recommendedDiff: 'normal',
    description: '안정적인 콤보 유지력을 가진 중급 라이벌',
  },
  {
    id: 'diamond',
    username: 'DJ VORTEX [AI]',
    title: '다이아몬드 싱크로나이저',
    lp: 1920,
    level: 22,
    plateId: 'plate_crimson',
    targetAccuracyLabel: '~96%',
    recommendedDiff: 'hard',
    description: '고밀도 패턴에서도 흔들리지 않는 상급 라이벌',
  },
  {
    id: 'master',
    username: 'DJ EL:ENA [AI]',
    title: '그랜드마스터 오버로드',
    lp: 2480,
    level: 38,
    plateId: 'plate_gold',
    targetAccuracyLabel: '~98.8%',
    recommendedDiff: 'expert',
    description: '극한의 PERFECT 정밀도를 자랑하는 최상위 AI 보스',
  },
];

export interface PvpEmoteDef {
  id: string;
  emoji: string;
  label: string;
  color: string;
}

export const PVP_EMOTES: PvpEmoteDef[] = [
  { id: 'lets_go', emoji: '⚡', label: "LET'S GO!", color: '#00D9FF' },
  { id: 'fire', emoji: '🔥', label: '불타오른다!', color: '#FF6B4A' },
  { id: 'nice', emoji: '👏', label: 'NICE PLAY!', color: '#2DE0A0' },
  { id: 'respect', emoji: '🎵', label: 'RESPECT!', color: '#FFE066' },
  { id: 'oops', emoji: '😱', label: '손 꼬였어!', color: '#C1A3FF' },
  { id: 'gg', emoji: '👑', label: 'GG WP!', color: '#FF85B3' },
];

export interface DjPlateTheme {
  id: string;
  name: string;
  unlockLevel: number;
  gradient: string;
  borderColor: string;
  accentColor: string;
}

export const DJ_PLATES: DjPlateTheme[] = [
  {
    id: 'plate_violet',
    name: '네온 시그니처',
    unlockLevel: 1,
    gradient: 'linear-gradient(125deg, rgba(155,108,255,0.34) 0%, rgba(21,21,33,0.92) 65%, rgba(0,217,255,0.2) 100%)',
    borderColor: 'rgba(155,108,255,0.45)',
    accentColor: '#C1A3FF',
  },
  {
    id: 'plate_cyan',
    name: '사이버 스트림',
    unlockLevel: 2,
    gradient: 'linear-gradient(125deg, rgba(0,217,255,0.34) 0%, rgba(15,25,38,0.92) 65%, rgba(45,224,160,0.24) 100%)',
    borderColor: 'rgba(0,217,255,0.48)',
    accentColor: '#00D9FF',
  },
  {
    id: 'plate_crimson',
    name: '오버드라이브 레드',
    unlockLevel: 4,
    gradient: 'linear-gradient(125deg, rgba(255,42,95,0.36) 0%, rgba(28,13,22,0.94) 65%, rgba(255,140,82,0.22) 100%)',
    borderColor: 'rgba(255,59,107,0.5)',
    accentColor: '#FF6F95',
  },
  {
    id: 'plate_gold',
    name: '마스터 프레스티지',
    unlockLevel: 6,
    gradient: 'linear-gradient(125deg, rgba(255,224,102,0.34) 0%, rgba(29,24,14,0.94) 65%, rgba(155,108,255,0.24) 100%)',
    borderColor: 'rgba(255,224,102,0.5)',
    accentColor: '#FFE066',
  },
  {
    id: 'plate_aurora',
    name: '오로라 신디사이저',
    unlockLevel: 8,
    gradient: 'linear-gradient(125deg, rgba(45,224,160,0.32) 0%, rgba(14,26,32,0.92) 55%, rgba(155,108,255,0.32) 100%)',
    borderColor: 'rgba(45,224,160,0.48)',
    accentColor: '#2DE0A0',
  },
];

export interface DjTitleDef {
  id: string;
  label: string;
  requirementText: string;
  minLevel?: number;
  achievementId?: string;
  missionCount?: number;
  questCount?: number;
  minLp?: number;
}

export const DJ_TITLES: DjTitleDef[] = [
  { id: 'title_rookie', label: '신입 비트러너', requirementText: '기본 지급', minLevel: 1 },
  { id: 'title_drifter', label: '네온 드리프터', requirementText: '레벨 3 달성', minLevel: 3 },
  { id: 'title_combo', label: '플로우 싱크로나이저', requirementText: '100 콤보 업적 달성', achievementId: 'combo_100' },
  { id: 'title_fc', label: '풀 콤보 헌터', requirementText: 'FULL COMBO 업적 달성', achievementId: 'full_combo' },
  { id: 'title_mission', label: '퀘스트 헌터', requirementText: '일일 퀘스트 2회 완료', questCount: 2 },
  { id: 'title_creator', label: '사운드 아키텍트', requirementText: '레벨 5 달성 또는 맵 게시', minLevel: 5 },
  { id: 'title_gold_arena', label: '아레나 골드 챌린저', requirementText: 'PvP 래더 1,350 LP 달성', minLp: 1350 },
  { id: 'title_overdrive', label: '오버드라이브 마스터', requirementText: 'EXPERT 클리어 또는 Lv.10', achievementId: 'expert_clear', minLevel: 10 },
];

export function getPlateById(id?: string): DjPlateTheme {
  return DJ_PLATES.find((p) => p.id === id) ?? DJ_PLATES[0];
}

export function toPvpChartSummary(c: Chart, includeNotes = false): PvpChartSummary {
  return {
    chartId: c.id,
    title: c.title,
    artist: c.song?.artist || c.creatorName,
    difficulty: c.difficulty,
    keyCount: c.keyCount,
    bpm: c.bpm,
    noteCount: c.noteCount,
    durationSec: Math.max(15, Math.round(c.endTimeSec - c.startTimeSec)),
    thumbnailUrl: c.thumbnailUrl,
    youtubeId: c.youtubeId || c.song?.youtubeId,
    youtubeUrl: c.youtubeUrl || c.song?.youtubeUrl,
    mediaUrl: c.mediaUrl || c.song?.mediaUrl,
    mediaHasVideo: c.mediaHasVideo ?? c.song?.mediaHasVideo,
    startTimeSec: c.startTimeSec,
    endTimeSec: c.endTimeSec,
    notesSnapshot: includeNotes && c.notes.length > 0 && c.notes.length <= 4000 ? c.notes : undefined,
  };
}
