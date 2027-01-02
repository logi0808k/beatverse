export type KeyCount = 4 | 6 | 7 | 8;

export type DifficultyKey = 'easy' | 'normal' | 'hard' | 'expert';

export type ScrollDirection = 'down' | 'up';

export type LaneEffector = 'none' | 'mirror' | 'random' | 'half_random';

export type GaugeMode = 'standard' | 'hard' | 'no_fail';

export type JudgementType = 'PERFECT' | 'GOOD' | 'OFFBEAT' | 'MISS';

export type NoteType = 'tap' | 'hold';

export type ChartSource = 'builtin' | 'manual' | 'ai' | 'dsp';

export type Visibility = 'public' | 'unlisted' | 'private';

export interface ChartNote {
  id: string;
  lane: number; // 0 .. keyCount - 1
  timeMs: number; // relative to chart audio timeline (0 = song startTimeSec)
  durationMs: number; // 0 for tap note, > 0 for hold note
  type: NoteType;
  accent?: boolean; // strong beat / snare highlight
}

export interface SynthPatternSpec {
  id: string;
  bpm: number;
  durationSec: number;
  rootMidi: number;
  scale: 'minor' | 'major' | 'dorian' | 'phrygian';
  style: 'synthwave' | 'futurebass' | 'cyberpunk' | 'dnb';
  energyCurve: number[];
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  coverUrl: string;
  youtubeUrl?: string;
  youtubeId?: string;
  mediaUrl?: string;
  mediaHasVideo?: boolean;
  durationSec: number;
  bpm: number;
  tags: string[];
  synthSpec?: SynthPatternSpec;
  isBuiltin?: boolean;
  createdAt: string;
}

export interface Chart {
  id: string;
  songId: string;
  song?: Song;
  creatorId: string;
  creatorName: string;
  creatorAvatarUrl?: string;
  creatorIsAdmin?: boolean;
  title: string;
  description: string;
  difficulty: DifficultyKey;
  levelRating: number; // 1..20 numeric difficulty
  keyCount: KeyCount;
  bpm: number;
  startTimeSec: number;
  endTimeSec: number;
  source: ChartSource;
  visibility: Visibility;
  version: number;
  thumbnailUrl: string;
  youtubeUrl?: string;
  youtubeId?: string;
  mediaUrl?: string;
  mediaHasVideo?: boolean;
  tags: string[];
  notes: ChartNote[];
  noteCount: number;
  playCount: number;
  likeCount: number;
  favoriteCount: number;
  commentCount: number;
  featured?: boolean;
  isOfficial?: boolean;
  isVerified?: boolean;
  isBuiltin?: boolean;
  updatedAt: string;
  createdAt: string;
}

export function isOfficialChart(
  chart?: Pick<Chart, 'isOfficial' | 'isVerified' | 'creatorIsAdmin' | 'isBuiltin' | 'source'> | null
): boolean {
  if (!chart) return false;
  return Boolean(
    chart.isOfficial ||
      chart.isVerified ||
      chart.creatorIsAdmin ||
      chart.isBuiltin ||
      chart.source === 'builtin'
  );
}

export interface JudgementWindows {
  perfectMs: number;
  goodMs: number;
  offbeatMs: number;
  missMs: number;
}

export interface JudgementWeights {
  PERFECT: number;
  GOOD: number;
  OFFBEAT: number;
  MISS: number;
}

export const DEFAULT_JUDGEMENT_WINDOWS: JudgementWindows = {
  perfectMs: 45,
  goodMs: 95,
  offbeatMs: 145,
  missMs: 190,
};

export const DEFAULT_JUDGEMENT_WEIGHTS: JudgementWeights = {
  PERFECT: 1.0,
  GOOD: 0.7,
  OFFBEAT: 0.3,
  MISS: 0.0,
};

export interface JudgementCounts {
  PERFECT: number;
  GOOD: number;
  OFFBEAT: number;
  MISS: number;
}

export type SkinCategory =
  | 'note'
  | 'judgeLine'
  | 'laneBg'
  | 'judgeEffect'
  | 'comboEffect'
  | 'uiTheme';

export type GearThemeStyle =
  | 'classic_default'
  | 'cyber_circuit'
  | 'synthwave'
  | 'industrial'
  | 'frost_crystal'
  | 'astral_gold'
  | 'pastel_ribbon'
  | 'crimson_lacquer'
  | 'matrix_hud'
  | 'street_graffiti'
  | 'gothic_sanctuary';

export interface SkinGearDesign {
  style: GearThemeStyle;
  framePrimary: string;
  frameSecondary: string;
  frameBorder: string;
  frameAccent: string;
  frameAccentAlt: string;
  keyDeckBg: string;
  keyCapColors: string[];
  keyCapText: string;
  motifColor: string;
  motifOpacity: number;
  railWidth: number;
}

export interface SkinPalette {
  id: string;
  name: string;
  subtitle?: string;
  description: string;
  unlockLevel: number;
  unlockHint: string;
  rarity: 'common' | 'rare' | 'epic' | 'legendary';
  categories: SkinCategory[];
  gear: SkinGearDesign;
  colors: {
    notePrimary: string;
    noteSecondary: string;
    noteHold: string;
    noteAccent: string;
    judgeLine: string;
    judgeGlow: string;
    laneBg: string;
    laneDivider: string;
    lanePress: string;
    perfect: string;
    good: string;
    offbeat: string;
    miss: string;
    comboPrimary: string;
    comboGlow: string;
    uiAccent: string;
  };
  noteShape: 'rounded' | 'bar' | 'diamond' | 'pill' | 'sharp';
}

export interface EquippedSkins {
  note: string;
  judgeLine: string;
  laneBg: string;
  judgeEffect: string;
  comboEffect: string;
  uiTheme: string;
}

export interface GameSettings {
  keyCount: KeyCount;
  keyBindings: Record<KeyCount, string[]>;
  noteSpeed: number; // 1.0 .. 5.0 (maps to scroll px/s)
  scrollDirection: ScrollDirection;
  judgeLinePos: number; // 0.68 .. 0.90 (fraction from top for downscroll)
  noteScale: number; // 0.7 .. 1.3
  showVideo: boolean;
  videoDim: number; // 0 .. 0.95
  videoScale: number; // 0.7 .. 1.6
  videoOffsetY: number; // -20 .. 20 (%)
  effectsEnabled: boolean;
  animationsEnabled: boolean;
  musicVolume: number; // 0 .. 1
  sfxVolume: number; // 0 .. 1
  audioOffsetMs: number; // -300 .. +300
  judgeOffsetMs: number; // -150 .. +150
  judgementWindows: JudgementWindows;
  theme: 'dark' | 'light';
  uiScale: number; // 0.85 .. 1.15
  stageAspect: 'auto' | 'compact' | 'wide';
  laneEffector?: LaneEffector;
  gaugeMode?: GaugeMode;
  showFastLate?: boolean;
  uiSfxEnabled?: boolean;
  djTitleId?: string;
  djPlateId?: string;
  equippedSkins: EquippedSkins;
}

export interface HitSamplePoint {
  /** Normalized song timeline position (0..1) */
  ratio: number;
  /** Signed timing error in ms (negative = FAST, positive = LATE; 0 for auto-miss without tap) */
  deltaMs: number;
  judgement: JudgementType;
}

export interface PlayResult {
  id: string;
  chartId: string;
  songId: string;
  chartTitle: string;
  artist: string;
  difficulty: DifficultyKey;
  keyCount: KeyCount;
  score: number;
  maxScore: number;
  accuracy: number; // 0..100
  grade: 'S+' | 'S' | 'A' | 'B' | 'C' | 'D' | 'F';
  maxCombo: number;
  totalJudgements: number;
  counts: JudgementCounts;
  cleared: boolean;
  failed?: boolean;
  progressRatio?: number;
  fullCombo: boolean;
  allPerfect: boolean;
  durationPlayedSec: number;
  source: ChartSource;
  xpEarned: number;
  xpBreakdown: { label: string; amount: number }[];
  previousBestScore: number | null;
  isNewBest: boolean;
  levelBefore: number;
  levelAfter: number;
  unlockedSkins: string[];
  unlockedAchievements: string[];
  verifiedByServer: boolean;
  isTestPlay?: boolean;
  avgAbsErrorMs?: number;
  meanSignedErrorMs?: number;
  unstableRate?: number;
  hitTimeline?: HitSamplePoint[];
  fastCount?: number;
  lateCount?: number;
  playedAt: string;
}

export interface AchievementDef {
  id: string;
  code: string;
  title: string;
  description: string;
  xpReward: number;
  icon: string;
  category: 'play' | 'combo' | 'skill' | 'ai' | 'creator';
}

export interface ChartValidationIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  noteId?: string;
  timeMs?: number;
}

export interface ChartValidationReport {
  valid: boolean;
  score: number; // 0..100 quality score
  noteCount: number;
  holdCount: number;
  chordCount: number;
  densityPerSec: number;
  peakDensityPerSec: number;
  bpmAlignmentRatio: number; // 0..1
  errors: ChartValidationIssue[];
  warnings: ChartValidationIssue[];
  repairedCount: number;
}

export type AppRoute =
  | 'home'
  | 'play'
  | 'pvp'
  | 'mission'
  | 'collection'
  | 'song'
  | 'studio'
  | 'community'
  | 'ranking'
  | 'profile'
  | 'settings'
  | 'admin';
