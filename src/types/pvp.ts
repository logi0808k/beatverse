import type { DifficultyKey, JudgementCounts, KeyCount } from './game';

export interface PvpChartSummary {
  chartId: string;
  title: string;
  artist: string;
  difficulty: DifficultyKey;
  keyCount: KeyCount;
  bpm: number;
  noteCount: number;
  thumbnailUrl?: string;
}

export interface PvpPlayerProgress {
  score: number;
  accuracy: number;
  combo: number;
  maxCombo: number;
  progressRatio: number;
  lastJudgement: string | null;
}

export interface PvpPlayerState {
  clientId: string;
  username: string;
  level: number;
  ready: boolean;
  connected: boolean;
  finished: boolean;
  forfeited: boolean;
  progress: PvpPlayerProgress;
}

export interface PvpChatEntry {
  id: string;
  sender: string;
  clientId?: string;
  text: string;
  at: string;
}

export interface PvpPublicRoomSummary {
  id: string;
  code: string;
  name: string;
  hostName: string;
  chartId: string;
  chartTitle: string;
  difficulty: DifficultyKey;
  keyCount: KeyCount;
  bpm: number;
  playerCount: number;
  maxPlayers: number;
  status: 'lobby' | 'playing' | 'finished';
  createdAt: string;
}

export interface PvpMatchPlayerResult {
  clientId: string;
  username: string;
  level: number;
  score: number;
  accuracy: number;
  maxCombo: number;
  counts: JudgementCounts;
  forfeited: boolean;
}

export interface PvpMatchResult {
  matchId: string;
  roomId: string;
  chart: PvpChartSummary;
  winnerId: string | null;
  isDraw: boolean;
  players: PvpMatchPlayerResult[];
  finishedAt: string;
}

export interface PvpRoomState {
  id: string;
  code: string;
  name: string;
  isPublic: boolean;
  hostId: string;
  status: 'lobby' | 'playing' | 'finished';
  chart: PvpChartSummary;
  startAtEpochMs: number | null;
  players: PvpPlayerState[];
  chat: PvpChatEntry[];
  lastResult: PvpMatchResult | null;
}

export interface PvpLocalRecord {
  matchId: string;
  chartTitle: string;
  difficulty: DifficultyKey;
  opponentName: string;
  myScore: number;
  opponentScore: number;
  outcome: 'win' | 'loss' | 'draw';
  playedAt: string;
}
