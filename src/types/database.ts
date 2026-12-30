import type { ChartNote } from './game';

export interface UserProfile {
  id: string;
  username: string;
  avatarUrl: string | null;
  bio: string | null;
  level: number;
  totalXp: number;
  currentXp: number;
  xpToNextLevel: number;
  totalPlays: number;
  totalClears: number;
  bestScore: number;
  averageAccuracy: number;
  maxComboEver: number;
  unlockedSkinsCount: number;
  createdAt: string;
  isAdmin?: boolean;
  warningCount?: number;
  isBanned?: boolean;
  bannedUntil?: string | null;
  banReason?: string;
  isLocalGuest?: boolean;
}

export interface CommentItem {
  id: string;
  chartId: string;
  userId: string;
  username: string;
  avatarUrl: string | null;
  content: string;
  createdAt: string;
}

export interface RankingEntry {
  rank: number;
  userId: string;
  username: string;
  avatarUrl: string | null;
  level: number;
  totalXp: number;
  bestScore: number;
  averageAccuracy: number;
  publishedCharts: number;
  totalLikesReceived: number;
  value: number;
}

export interface ChartVersionItem {
  id: string;
  chartId: string;
  version: number;
  summary: string;
  noteCount: number;
  createdAt: string;
  notesSnapshot?: ChartNote[];
}
