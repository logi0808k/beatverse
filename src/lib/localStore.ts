import { DEFAULT_KEY_BINDINGS } from '../data/keyLayouts';
import { isLegacyBuiltinId } from './builtinCharts';
import {
  DEFAULT_JUDGEMENT_WINDOWS,
  type Chart,
  type GameSettings,
  type PlayResult,
} from '../types/game';

import type { PvpLocalRecord } from '../types/pvp';

const KEYS = {
  settings: 'beatverse.settings.v1',
  drafts: 'beatverse.drafts.v1',
  localRecords: 'beatverse.localRecords.v1',
  localAchievements: 'beatverse.localAchievements.v1',
  localFavorites: 'beatverse.localFavorites.v1',
  localLikes: 'beatverse.localLikes.v1',
  localTotalXp: 'beatverse.localTotalXp.v1',
  localCumulativeCombo: 'beatverse.localCumulativeCombo.v1',
  betaNoticeAck: 'beatverse.betaNoticeAck.v1',
  submittedFeedback: 'beatverse.submittedFeedback.v1',
  pvpHistory: 'beatverse.pvpHistory.v1',
  pvpLadderLp: 'beatverse.pvpLadderLp.v1',
  clearedMissions: 'beatverse.clearedMissions.v1',
  claimedQuests: 'beatverse.claimedQuests.v1',
  playlists: 'beatverse.playlists.v1',
  followedCreators: 'beatverse.followedCreators.v1',
  recentSearches: 'beatverse.recentSearches.v1',
  searchHistoryEnabled: 'beatverse.searchHistoryEnabled.v1',
  personalizationEnabled: 'beatverse.personalizationEnabled.v1',
  dismissedChartIds: 'beatverse.dismissedCharts.v1',
  mutedCreatorIds: 'beatverse.mutedCreators.v1',
  bugReceiptCodes: 'beatverse.bugReceiptCodes.v1',
} as const;

export interface UserPlaylist {
  id: string;
  name: string;
  description: string;
  chartIds: string[];
  createdAt: string;
  updatedAt: string;
}

export const DEFAULT_SETTINGS: GameSettings = {
  keyCount: 4,
  keyBindings: {
    4: [...DEFAULT_KEY_BINDINGS[4]],
    6: [...DEFAULT_KEY_BINDINGS[6]],
    7: [...DEFAULT_KEY_BINDINGS[7]],
    8: [...DEFAULT_KEY_BINDINGS[8]],
  },
  noteSpeed: 2.6,
  scrollDirection: 'down',
  judgeLinePos: 0.82,
  noteScale: 1.0,
  showVideo: true,
  videoDim: 0.58,
  videoScale: 1.0,
  videoOffsetY: 0,
  effectsEnabled: true,
  animationsEnabled: true,
  musicVolume: 0.72,
  sfxVolume: 0.55,
  audioOffsetMs: 0,
  judgeOffsetMs: 0,
  judgementWindows: { ...DEFAULT_JUDGEMENT_WINDOWS },
  theme: 'dark',
  uiScale: 1.0,
  stageAspect: 'auto',
  laneEffector: 'none',
  gaugeMode: 'standard',
  showFastLate: true,
  uiSfxEnabled: true,
  djTitleId: 'title_rookie',
  djPlateId: 'plate_violet',
  equippedSkins: {
    note: 'default',
    judgeLine: 'default',
    laneBg: 'default',
    judgeEffect: 'default',
    comboEffect: 'default',
    uiTheme: 'default',
  },
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function hasSeenBetaNotice(): boolean {
  return readJson<boolean>(KEYS.betaNoticeAck, false);
}

export function markBetaNoticeSeen(): void {
  writeJson(KEYS.betaNoticeAck, true);
}

export function hasSubmittedFeedback(playSessionId: string): boolean {
  const list = readJson<string[]>(KEYS.submittedFeedback, []);
  return list.includes(playSessionId);
}

export function markFeedbackSubmitted(playSessionId: string): void {
  const list = readJson<string[]>(KEYS.submittedFeedback, []);
  if (!list.includes(playSessionId)) {
    writeJson(KEYS.submittedFeedback, [playSessionId, ...list].slice(0, 150));
  }
}

export function loadPvpHistory(): PvpLocalRecord[] {
  return readJson<PvpLocalRecord[]>(KEYS.pvpHistory, []);
}

export function appendPvpHistory(record: PvpLocalRecord): PvpLocalRecord[] {
  const existing = loadPvpHistory().filter((r) => r.matchId !== record.matchId);
  const next = [record, ...existing].slice(0, 80);
  writeJson(KEYS.pvpHistory, next);
  return next;
}

export function loadLadderLp(): number {
  const val = readJson<number>(KEYS.pvpLadderLp, 1050);
  return Number.isFinite(val) ? Math.max(0, Math.round(val)) : 1050;
}

export function saveLadderLp(lp: number): number {
  const clean = Math.max(0, Math.round(lp));
  writeJson(KEYS.pvpLadderLp, clean);
  return clean;
}

export function loadClearedMissions(): string[] {
  return readJson<string[]>(KEYS.clearedMissions, []);
}

export function markMissionCleared(missionId: string): string[] {
  const next = Array.from(new Set([...loadClearedMissions(), missionId]));
  writeJson(KEYS.clearedMissions, next);
  return next;
}

export function loadClaimedQuests(): string[] {
  return readJson<string[]>(KEYS.claimedQuests, []);
}

export function markQuestClaimed(questKey: string): string[] {
  const next = Array.from(new Set([...loadClaimedQuests(), questKey])).slice(-120);
  writeJson(KEYS.claimedQuests, next);
  return next;
}

export function loadLocalSettings(): GameSettings {
  const saved = readJson<Partial<GameSettings>>(KEYS.settings, {});
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    keyBindings: {
      ...DEFAULT_SETTINGS.keyBindings,
      ...(saved.keyBindings ?? {}),
    },
    judgementWindows: {
      ...DEFAULT_SETTINGS.judgementWindows,
      ...(saved.judgementWindows ?? {}),
    },
    equippedSkins: {
      ...DEFAULT_SETTINGS.equippedSkins,
      ...(saved.equippedSkins ?? {}),
    },
  };
}

export function saveLocalSettings(settings: GameSettings): void {
  writeJson(KEYS.settings, settings);
}

export function loadDraftCharts(): Chart[] {
  return readJson<Chart[]>(KEYS.drafts, []);
}

export function saveDraftChart(chart: Chart): Chart[] {
  const list = loadDraftCharts();
  const idx = list.findIndex((c) => c.id === chart.id);
  const next = { ...chart, updatedAt: new Date().toISOString() };
  if (idx >= 0) list[idx] = next;
  else list.unshift(next);
  writeJson(KEYS.drafts, list);
  return list;
}

export function deleteDraftChart(chartId: string): Chart[] {
  const next = loadDraftCharts().filter((c) => c.id !== chartId);
  writeJson(KEYS.drafts, next);
  return next;
}

export function loadLocalRecords(): PlayResult[] {
  return readJson<PlayResult[]>(KEYS.localRecords, []).filter(
    (r) => r.source !== 'builtin' && !isLegacyBuiltinId(r.chartId) && !isLegacyBuiltinId(r.songId)
  );
}

export function appendLocalRecord(record: PlayResult): PlayResult[] {
  const list = [record, ...loadLocalRecords()].slice(0, 200);
  writeJson(KEYS.localRecords, list);
  return list;
}

export function loadLocalTotalXp(): number {
  return readJson<number>(KEYS.localTotalXp, 0);
}

export function saveLocalTotalXp(xp: number): void {
  writeJson(KEYS.localTotalXp, Math.max(0, Math.floor(xp)));
}

export function loadLocalAchievements(): string[] {
  return readJson<string[]>(KEYS.localAchievements, []);
}

export function saveLocalAchievements(ids: string[]): void {
  writeJson(KEYS.localAchievements, Array.from(new Set(ids)));
}

export function loadLocalCumulativeCombo(): number {
  return readJson<number>(KEYS.localCumulativeCombo, 0);
}

export function saveLocalCumulativeCombo(total: number): void {
  writeJson(KEYS.localCumulativeCombo, Math.max(0, Math.floor(total)));
}

export function loadLocalFavorites(): string[] {
  return readJson<string[]>(KEYS.localFavorites, []);
}

export function toggleLocalFavorite(chartId: string): string[] {
  const set = new Set(loadLocalFavorites());
  if (set.has(chartId)) set.delete(chartId);
  else set.add(chartId);
  const arr = Array.from(set);
  writeJson(KEYS.localFavorites, arr);
  return arr;
}

export function loadLocalLikes(): string[] {
  return readJson<string[]>(KEYS.localLikes, []);
}

export function toggleLocalLike(chartId: string): string[] {
  const set = new Set(loadLocalLikes());
  if (set.has(chartId)) set.delete(chartId);
  else set.add(chartId);
  const arr = Array.from(set);
  writeJson(KEYS.localLikes, arr);
  return arr;
}

const DEFAULT_PLAYLISTS: UserPlaylist[] = [
  {
    id: 'pl_warmup',
    name: '워밍업 & 즐겨 찾는 곡',
    description: '가볍게 손 풀기 좋은 나만의 플레이리스트',
    chartIds: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pl_practice',
    name: '집중 연습 & 고난이도 도전',
    description: '풀콤보 및 S+ 랭크 목표 연습 목록',
    chartIds: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

export function loadPlaylists(): UserPlaylist[] {
  const saved = readJson<UserPlaylist[] | null>(KEYS.playlists, null);
  if (!saved || !Array.isArray(saved) || saved.length === 0) {
    return DEFAULT_PLAYLISTS.map((p) => ({ ...p, chartIds: [...p.chartIds] }));
  }
  return saved;
}

export function createPlaylist(name: string, description = ''): UserPlaylist[] {
  const cleanName = name.trim().slice(0, 40) || '새 플레이리스트';
  const now = new Date().toISOString();
  const nextItem: UserPlaylist = {
    id: `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    description: description.trim().slice(0, 100),
    chartIds: [],
    createdAt: now,
    updatedAt: now,
  };
  const next = [nextItem, ...loadPlaylists()].slice(0, 25);
  writeJson(KEYS.playlists, next);
  return next;
}

export function deletePlaylist(playlistId: string): UserPlaylist[] {
  const filtered = loadPlaylists().filter((p) => p.id !== playlistId);
  const next = filtered.length > 0 ? filtered : DEFAULT_PLAYLISTS;
  writeJson(KEYS.playlists, next);
  return next;
}

export function toggleChartInPlaylist(
  playlistId: string,
  chartId: string
): { playlists: UserPlaylist[]; added: boolean } {
  const list = loadPlaylists();
  let added = false;
  const now = new Date().toISOString();
  const next = list.map((pl) => {
    if (pl.id !== playlistId) return pl;
    const exists = pl.chartIds.includes(chartId);
    added = !exists;
    const chartIds = exists
      ? pl.chartIds.filter((id) => id !== chartId)
      : [chartId, ...pl.chartIds];
    return { ...pl, chartIds, updatedAt: now };
  });
  writeJson(KEYS.playlists, next);
  return { playlists: next, added };
}

export function loadFollowedCreators(): string[] {
  return readJson<string[]>(KEYS.followedCreators, []);
}

export function toggleFollowedCreator(creatorId: string): {
  followedIds: string[];
  following: boolean;
} {
  const set = new Set(loadFollowedCreators());
  let following = false;
  if (set.has(creatorId)) {
    set.delete(creatorId);
  } else {
    set.add(creatorId);
    following = true;
  }
  const followedIds = Array.from(set);
  writeJson(KEYS.followedCreators, followedIds);
  return { followedIds, following };
}

export function isSearchHistoryEnabled(): boolean {
  return readJson<boolean>(KEYS.searchHistoryEnabled, true);
}

export function setSearchHistoryEnabled(enabled: boolean): boolean {
  writeJson(KEYS.searchHistoryEnabled, enabled);
  return enabled;
}

export function loadRecentSearchQueries(): string[] {
  return readJson<string[]>(KEYS.recentSearches, []);
}

export function pushRecentSearchQuery(query: string): string[] {
  if (!isSearchHistoryEnabled()) return loadRecentSearchQueries();
  const clean = query.trim().slice(0, 60);
  if (!clean) return loadRecentSearchQueries();
  const prev = loadRecentSearchQueries().filter(
    (q) => q.toLowerCase() !== clean.toLowerCase()
  );
  const next = [clean, ...prev].slice(0, 8);
  writeJson(KEYS.recentSearches, next);
  return next;
}

export function removeRecentSearchQuery(query: string): string[] {
  const target = query.trim().toLowerCase();
  const next = loadRecentSearchQueries().filter((q) => q.toLowerCase() !== target);
  writeJson(KEYS.recentSearches, next);
  return next;
}

export function clearRecentSearchQueries(): string[] {
  writeJson(KEYS.recentSearches, []);
  return [];
}

export function isPersonalizationEnabled(): boolean {
  return readJson<boolean>(KEYS.personalizationEnabled, true);
}

export function setPersonalizationEnabled(enabled: boolean): boolean {
  writeJson(KEYS.personalizationEnabled, enabled);
  return enabled;
}

export function loadDismissedChartIds(): string[] {
  return readJson<string[]>(KEYS.dismissedChartIds, []);
}

export function dismissRecommendedChart(chartId: string): string[] {
  const next = Array.from(new Set([chartId, ...loadDismissedChartIds()])).slice(0, 200);
  writeJson(KEYS.dismissedChartIds, next);
  return next;
}

export function resetDismissedRecommendations(): void {
  writeJson(KEYS.dismissedChartIds, []);
  writeJson(KEYS.mutedCreatorIds, []);
}

export function loadMutedCreatorIds(): string[] {
  return readJson<string[]>(KEYS.mutedCreatorIds, []);
}

export function muteRecommendedCreator(creatorId: string): string[] {
  const next = Array.from(new Set([creatorId, ...loadMutedCreatorIds()])).slice(0, 100);
  writeJson(KEYS.mutedCreatorIds, next);
  return next;
}

export interface LocalBugReceipt {
  id: string;
  receiptCode: string;
  title: string;
  createdAt: string;
}

export function loadBugReceipts(): LocalBugReceipt[] {
  return readJson<LocalBugReceipt[]>(KEYS.bugReceiptCodes, []);
}

export function appendBugReceipt(item: LocalBugReceipt): LocalBugReceipt[] {
  const next = [item, ...loadBugReceipts().filter((x) => x.id !== item.id)].slice(0, 25);
  writeJson(KEYS.bugReceiptCodes, next);
  return next;
}
