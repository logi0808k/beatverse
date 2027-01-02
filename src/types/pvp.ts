import type { ChartNote, DifficultyKey, JudgementCounts, KeyCount } from './game';

export type PvpRoomMode = 'open' | 'ladder';
export type PvpPickMode = 'host' | 'roulette';
export type PvpJudgeMode = 'standard' | 'hard';

export interface PvpChartSummary {
  chartId: string;
  title: string;
  artist: string;
  difficulty: DifficultyKey;
  keyCount: KeyCount;
  bpm: number;
  noteCount: number;
  durationSec?: number;
  thumbnailUrl?: string;
  youtubeId?: string;
  youtubeUrl?: string;
  mediaUrl?: string;
  mediaHasVideo?: boolean;
  startTimeSec?: number;
  endTimeSec?: number;
  notesSnapshot?: ChartNote[];
}

export interface PvpPlayerProgress {
  score: number;
  accuracy: number;
  combo: number;
  maxCombo: number;
  progressRatio: number;
  lastJudgement: string | null;
  judgementSeq?: number;
  health?: number;
  activeLanes?: number[];
  lastHitLanes?: number[];
  counts?: JudgementCounts;
  fullComboAlive?: boolean;
}

export interface PvpPlayerState {
  clientId: string;
  username: string;
  level: number;
  lp: number;
  title: string;
  plateId: string;
  isBot?: boolean;
  botTier?: string;
  ready: boolean;
  loaded?: boolean;
  connected: boolean;
  finished: boolean;
  forfeited: boolean;
  winsInRoom: number;
  progress: PvpPlayerProgress;
}

export interface PvpChatEntry {
  id: string;
  sender: string;
  clientId?: string;
  text: string;
  emoteId?: string;
  at: string;
}

export interface PvpPublicRoomSummary {
  id: string;
  code: string;
  name: string;
  mode: PvpRoomMode;
  pickMode: PvpPickMode;
  judgeMode: PvpJudgeMode;
  hostName: string;
  hostLp: number;
  chartId: string;
  chartTitle: string;
  difficulty: DifficultyKey;
  keyCount: KeyCount;
  bpm: number;
  playerCount: number;
  maxPlayers: number;
  hasBot: boolean;
  status: 'lobby' | 'playing' | 'finished';
  createdAt: string;
}

export interface PvpMatchPlayerResult {
  clientId: string;
  username: string;
  level: number;
  lp: number;
  title: string;
  plateId: string;
  isBot?: boolean;
  score: number;
  accuracy: number;
  maxCombo: number;
  counts: JudgementCounts;
  forfeited: boolean;
}

export interface PvpMatchResult {
  matchId: string;
  roomId: string;
  mode: PvpRoomMode;
  judgeMode: PvpJudgeMode;
  chart: PvpChartSummary;
  winnerId: string | null;
  isDraw: boolean;
  players: PvpMatchPlayerResult[];
  seriesWins: Record<string, number>;
  finishedAt: string;
}

export interface PvpRoomState {
  id: string;
  code: string;
  name: string;
  isPublic: boolean;
  mode: PvpRoomMode;
  pickMode: PvpPickMode;
  judgeMode: PvpJudgeMode;
  hostId: string;
  status: 'lobby' | 'playing' | 'finished';
  chart: PvpChartSummary;
  guestChart: PvpChartSummary | null;
  rouletteWinner: 'host' | 'guest' | null;
  startAtEpochMs: number | null;
  allLoaded: boolean;
  players: PvpPlayerState[];
  chat: PvpChatEntry[];
  seriesWins: Record<string, number>;
  lastResult: PvpMatchResult | null;
}

export interface PvpLocalRecord {
  matchId: string;
  mode?: PvpRoomMode;
  chartTitle: string;
  difficulty: DifficultyKey;
  keyCount?: KeyCount;
  opponentName: string;
  opponentLp?: number;
  isBotMatch?: boolean;
  myScore: number;
  opponentScore: number;
  myAccuracy?: number;
  lpDelta?: number;
  lpAfter?: number;
  outcome: 'win' | 'loss' | 'draw';
  playedAt: string;
}

export interface PvpEmoteBurst {
  id: string;
  clientId: string;
  username: string;
  emoteId: string;
  at: number;
}
