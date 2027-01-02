import type {
  Chart,
  ChartNote,
  ChartValidationReport,
  HitSamplePoint,
  JudgementCounts,
  JudgementType,
} from '../types/game';

export interface HudSnapshot {
  timeMs: number;
  durationMs: number;
  score: number;
  accuracy: number;
  combo: number;
  maxCombo: number;
  lastJudgement: JudgementType | null;
  lastJudgementSeq: number;
  counts: JudgementCounts;
  paused: boolean;
  ended: boolean;
  failed: boolean;
  health: number; // 0..100
  damageSeq: number;
  progressRatio: number;
  milestone: number | null;
  // Phase 2 real-time diagnostics
  fps: number;
  lastDeltaMs: number | null;
  avgAbsErrorMs: number;
  meanSignedErrorMs: number;
  unstableRate: number;
  hitTimeline?: HitSamplePoint[];
  fastCount: number;
  lateCount: number;
  visibleNotes: number;
  totalNotes: number;
  activeHoldCount: number;
  pressedLanes?: number[];
  lastJudgementLane?: number | null;
}

export interface EngineRunConfig {
  chart: Chart;
  audioOffsetMs: number;
  judgeOffsetMs: number;
  noteSpeed: number; // 1..5
  scrollDirection: 'down' | 'up';
  judgeLinePos: number; // 0.68..0.9
  noteScale: number;
  keyBindings: string[];
  effectsEnabled: boolean;
  playbackRate?: number;
  enableFail?: boolean;
  hardGauge?: boolean;
  autoPlay?: boolean;
  showFastLate?: boolean;
  showSyncDebug?: boolean;
  windows: {
    perfectMs: number;
    goodMs: number;
    offbeatMs: number;
    missMs: number;
  };
  skins: {
    note: string;
    judgeLine: string;
    laneBg: string;
    judgeEffect: string;
    comboEffect: string;
    uiTheme: string;
  };
  getExternalTimeMs: () => number;
  onHudUpdate: (snap: HudSnapshot) => void;
  onJudgementSfx: (j: JudgementType) => void;
  onMilestoneSfx?: (combo: number) => void;
  onFailSfx?: () => void;
  onFinish: (finalSnap: HudSnapshot, playedNotes: ChartNote[], report?: ChartValidationReport) => void;
}
