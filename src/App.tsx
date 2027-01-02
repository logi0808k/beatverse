import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth } from './contexts/AuthContext';
import { PreviewPlayerProvider } from './contexts/PreviewPlayerContext';
import { useSettings } from './contexts/SettingsContext';
import { useToast } from './contexts/ToastContext';
import { sharedAudioEngine } from './lib/audioSynth';
import { resolveChartMediaAsset, type LocalMediaAsset } from './lib/localMedia';
import { loadCachedMedia } from './lib/mediaCache';
import { SPRING_FLUID } from './lib/motion';
import {
  appendPvpHistory,
  hasSeenBetaNotice,
  loadClaimedQuests,
  loadClearedMissions,
  loadLadderLp,
  loadLocalAchievements,
  loadLocalRecords,
  loadLocalTotalXp,
  loadPvpHistory,
  markBetaNoticeSeen,
  markMissionCleared,
  markQuestClaimed,
  saveLadderLp,
  saveLocalTotalXp,
} from './lib/localStore';
import {
  evaluateMissionAttempt,
  formatMissionObjective,
  type ArcadeMissionDef,
} from './lib/missions';
import { PvpSocketClient } from './lib/pvpClient';
import { DJ_TITLES, calculateLpChange, toPvpChartSummary } from './lib/pvpLadder';
import { getSongGroupKey, type PlaySearchIntent } from './lib/recommendations';
import { DIFFICULTY_SORT_ORDER } from './lib/studioEditor';
import {
  fetchAllPlayableCharts,
  fetchChartWithNotes,
  fetchRecentPlayRecords,
  getUserLikesAndFavorites,
  recordPlayResult,
  toggleChartFavorite,
  toggleChartLike,
} from './services/repository';
import type { HudSnapshot } from './engine/types';
import type { AppRoute, Chart, PlayResult } from './types/game';
import type {
  PvpChartSummary,
  PvpEmoteBurst,
  PvpJudgeMode,
  PvpLocalRecord,
  PvpMatchResult,
  PvpPlayerProgress,
  PvpPublicRoomSummary,
  PvpRoomMode,
  PvpRoomState,
} from './types/pvp';
import { AppShell } from './components/layout/AppShell';
import { GlobalMiniPlayer } from './components/layout/GlobalMiniPlayer';
import { LoadingScreen } from './components/layout/LoadingScreen';
import { AuthModal } from './components/ui/AuthModal';
import { BetaNoticeModal } from './components/beta/BetaNoticeModal';
import { BugReportModal } from './components/beta/BugReportModal';
import { HomePage } from './pages/HomePage';

const PlayPage = lazy(() =>
  import('./pages/PlayPage').then((m) => ({ default: m.PlayPage }))
);

const GamePlayView = lazy(() =>
  import('./components/game/GamePlayView').then((m) => ({ default: m.GamePlayView }))
);
const ResultView = lazy(() =>
  import('./components/game/ResultView').then((m) => ({ default: m.ResultView }))
);
const PvpResultModal = lazy(() =>
  import('./components/pvp/PvpResultModal').then((m) => ({ default: m.PvpResultModal }))
);
const PvpPage = lazy(() =>
  import('./pages/PvpPage').then((m) => ({ default: m.PvpPage }))
);
const MissionPage = lazy(() =>
  import('./pages/MissionPage').then((m) => ({ default: m.MissionPage }))
);
const CollectionPage = lazy(() =>
  import('./pages/CollectionPage').then((m) => ({ default: m.CollectionPage }))
);
const SongDetailPage = lazy(() =>
  import('./pages/SongDetailPage').then((m) => ({ default: m.SongDetailPage }))
);
const StudioPage = lazy(() =>
  import('./pages/StudioPage').then((m) => ({ default: m.StudioPage }))
);
const CommunityPage = lazy(() =>
  import('./pages/CommunityPage').then((m) => ({ default: m.CommunityPage }))
);
const RankingPage = lazy(() =>
  import('./pages/RankingPage').then((m) => ({ default: m.RankingPage }))
);
const ProfilePage = lazy(() =>
  import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const AdminBetaPage = lazy(() =>
  import('./pages/AdminBetaPage').then((m) => ({ default: m.AdminBetaPage }))
);

function parseHashRoute(): { route: AppRoute; param: string | null } {
  const hash = window.location.hash.replace(/^#\/?/, '');
  const [pathOnly] = hash.split('?');
  if (!pathOnly || pathOnly === 'home') return { route: 'home', param: null };
  const [seg, rest] = pathOnly.split('/');
  if (seg === 'song' && rest) return { route: 'song', param: decodeURIComponent(rest) };
  if (seg === 'creator' && rest) return { route: 'profile', param: decodeURIComponent(rest) };
  if (seg === 'pvp') return { route: 'pvp', param: rest ? decodeURIComponent(rest).toUpperCase() : null };
  if (
    [
      'play',
      'mission',
      'collection',
      'studio',
      'community',
      'ranking',
      'profile',
      'settings',
      'admin',
    ].includes(seg)
  ) {
    return { route: seg as AppRoute, param: null };
  }
  return { route: 'home', param: null };
}

function buildFallbackChartFromPvpSummary(summary: PvpChartSummary): Chart | null {
  if (!summary.notesSnapshot || summary.notesSnapshot.length === 0) return null;
  const now = new Date().toISOString();
  return {
    id: summary.chartId,
    songId: `pvp_${summary.chartId}`,
    song: {
      id: `pvp_${summary.chartId}`,
      title: summary.title,
      artist: summary.artist,
      coverUrl: summary.thumbnailUrl || '',
      youtubeId: summary.youtubeId,
      youtubeUrl: summary.youtubeUrl,
      durationSec: summary.durationSec || 90,
      bpm: summary.bpm,
      tags: ['pvp'],
      createdAt: now,
    },
    creatorId: 'pvp-shared',
    creatorName: summary.artist,
    title: summary.title,
    description: '',
    difficulty: summary.difficulty,
    levelRating: 10,
    keyCount: summary.keyCount,
    bpm: summary.bpm,
    startTimeSec: summary.startTimeSec ?? 0,
    endTimeSec: summary.endTimeSec ?? (summary.durationSec || 90),
    source: 'manual',
    visibility: 'public',
    version: 1,
    thumbnailUrl: summary.thumbnailUrl || '',
    youtubeId: summary.youtubeId,
    youtubeUrl: summary.youtubeUrl,
    mediaUrl: summary.mediaUrl,
    mediaHasVideo: summary.mediaHasVideo,
    tags: ['pvp'],
    notes: summary.notesSnapshot,
    noteCount: summary.notesSnapshot.length,
    playCount: 0,
    likeCount: 0,
    favoriteCount: 0,
    commentCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

const EMPTY_PROGRESS: PvpPlayerProgress = {
  score: 0,
  accuracy: 100,
  combo: 0,
  maxCombo: 0,
  progressRatio: 0,
  lastJudgement: null,
};

export default function App() {
  const { user, profile, refreshProfile, updateLocalProfileState } = useAuth();
  const { settings } = useSettings();
  const { pushToast } = useToast();

  const initialParsed = parseHashRoute();
  const [route, setRoute] = useState<AppRoute>(initialParsed.route);
  const [pvpInviteCode, setPvpInviteCode] = useState<string | null>(
    initialParsed.route === 'pvp' ? initialParsed.param : null
  );
  const [viewingCreatorId, setViewingCreatorId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [charts, setCharts] = useState<Chart[]>([]);
  const [fromSupabase, setFromSupabase] = useState(false);
  const [likedIds, setLikedIds] = useState<string[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [recentRecords, setRecentRecords] = useState<PlayResult[]>(() => loadLocalRecords());

  const [selectedChart, setSelectedChart] = useState<Chart | null>(null);
  const [ambientChart, setAmbientChart] = useState<Chart | null>(null);
  const [studioInitialChart, setStudioInitialChart] = useState<Chart | null>(null);
  const [openStudioAiNonce, setOpenStudioAiNonce] = useState(0);
  const [playSearchIntent, setPlaySearchIntent] = useState<PlaySearchIntent | null>(null);

  // Solo & Mission gameplay state
  const [playingChart, setPlayingChart] = useState<Chart | null>(null);
  const [playingAudioBuffer, setPlayingAudioBuffer] = useState<AudioBuffer | null>(null);
  const [playingLocalMedia, setPlayingLocalMedia] = useState<LocalMediaAsset | null>(null);
  const ownedPlayingMediaUrlRef = useRef<string | null>(null);
  const [playingTestMode, setPlayingTestMode] = useState<boolean>(false);
  const [activeMission, setActiveMission] = useState<ArcadeMissionDef | null>(null);
  const [playResult, setPlayResult] = useState<PlayResult | null>(null);
  const [claimedQuestKeys, setClaimedQuestKeys] = useState<string[]>(() => loadClaimedQuests());

  // Open Beta modals
  const [betaNoticeOpen, setBetaNoticeOpen] = useState<boolean>(() => !hasSeenBetaNotice());
  const [bugReportOpen, setBugReportOpen] = useState(false);

  // Real-time DJMAX-style 1:1 PvP Arena state
  const pvpClientRef = useRef<PvpSocketClient | null>(null);
  const [pvpConnected, setPvpConnected] = useState(false);
  const [pvpPingMs, setPvpPingMs] = useState<number | null>(null);
  const [pvpOnlineCount, setPvpOnlineCount] = useState(1);
  const [pvpQueueCount, setPvpQueueCount] = useState(0);
  const [pvpQueued, setPvpQueued] = useState(false);
  const [pvpQueueElapsedSec, setPvpQueueElapsedSec] = useState(0);
  const [pvpClientId, setPvpClientId] = useState<string | null>(null);
  const [pvpPublicRooms, setPvpPublicRooms] = useState<PvpPublicRoomSummary[]>([]);
  const [pvpRoom, setPvpRoom] = useState<PvpRoomState | null>(null);
  const [pvpEmoteBursts, setPvpEmoteBursts] = useState<PvpEmoteBurst[]>([]);
  const [pvpPlayingChart, setPvpPlayingChart] = useState<Chart | null>(null);
  const [pvpMatchMeta, setPvpMatchMeta] = useState<{
    mode: PvpRoomMode;
    judgeMode: PvpJudgeMode;
    rouletteWinner?: 'host' | 'guest' | null;
    allLoaded: boolean;
  }>({ mode: 'open', judgeMode: 'standard', allLoaded: false });
  const [pvpOpponentProgress, setPvpOpponentProgress] = useState<PvpPlayerProgress>(EMPTY_PROGRESS);
  const [pvpWaitingResult, setPvpWaitingResult] = useState(false);
  const [pvpMatchResult, setPvpMatchResult] = useState<PvpMatchResult | null>(null);
  const [pvpHistory, setPvpHistory] = useState<PvpLocalRecord[]>(() => loadPvpHistory());
  const [ladderLp, setLadderLp] = useState<number>(() => loadLadderLp());
  const [lastLpSummary, setLastLpSummary] = useState<{
    beforeLp: number;
    afterLp: number;
    delta: number;
    promoted: boolean;
  } | null>(null);

  const chartsRef = useRef<Chart[]>([]);
  chartsRef.current = charts;
  const ladderLpRef = useRef(ladderLp);
  ladderLpRef.current = ladderLp;
  const pvpClientIdRef = useRef<string | null>(null);
  pvpClientIdRef.current = pvpClientId;
  const pvpRoomRef = useRef<PvpRoomState | null>(null);
  pvpRoomRef.current = pvpRoom;
  const shouldKeepPvpSocket =
    route === 'pvp' || pvpQueued || Boolean(pvpRoom) || Boolean(pvpPlayingChart);

  useEffect(() => {
    if (!pvpQueued) {
      setPvpQueueElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setPvpQueueElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pvpQueued]);

  const navigate = useCallback((nextRoute: AppRoute, hashOverride?: string) => {
    if (nextRoute !== 'profile') setViewingCreatorId(null);
    setRoute(nextRoute);
    const targetHash = hashOverride ?? `#/${nextRoute}`;
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
  }, []);

  const handleSearchNavigate = useCallback(
    (intent: Omit<PlaySearchIntent, 'id'>) => {
      setPlaySearchIntent({ ...intent, id: Date.now() });
      navigate('play');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [navigate]
  );

  // Global Ctrl+K / Cmd+K shortcut to jump straight to Song Search & Recommendations
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (playingChart || pvpPlayingChart) return;
        if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        e.preventDefault();
        handleSearchNavigate({ tab: 'recommend' });
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [handleSearchNavigate, playingChart, pvpPlayingChart]);

  const loadCatalog = useCallback(async () => {
    const res = await fetchAllPlayableCharts();
    setCharts(res.charts);
    setFromSupabase(res.fromSupabase);
    if (res.error) pushToast('warning', '일부 데이터를 불러오지 못했습니다', res.error);
    const [lf, recs] = await Promise.all([
      getUserLikesAndFavorites(user?.id ?? null),
      fetchRecentPlayRecords(user?.id ?? null, res.charts),
    ]);
    setLikedIds(lf.likes);
    setFavoriteIds(lf.favorites);
    setRecentRecords(recs);
    setLoading(false);
    return res.charts;
  }, [pushToast, user?.id]);

  // Connect PvP WebSocket without re-subscribing on every room_state update
  useEffect(() => {
    if (!shouldKeepPvpSocket) return;
    if (!pvpClientRef.current) {
      pvpClientRef.current = new PvpSocketClient();
    }
    const client = pvpClientRef.current;

    const unsub = client.onEvent(async (ev) => {
      if (ev.type === 'connected') {
        setPvpConnected(true);
        client.listRooms();
      } else if (ev.type === 'disconnected') {
        setPvpConnected(false);
      } else if (ev.type === 'pong') {
        setPvpPingMs(client.getPingMs());
        if (typeof ev.onlineCount === 'number') setPvpOnlineCount(ev.onlineCount);
        if (typeof ev.queueCount === 'number') setPvpQueueCount(ev.queueCount);
      } else if (ev.type === 'lobby_stats') {
        setPvpOnlineCount(ev.onlineCount);
        setPvpQueueCount(ev.queueCount);
      } else if (ev.type === 'queue_status') {
        setPvpQueued(ev.queued);
        if (typeof ev.onlineCount === 'number') setPvpOnlineCount(ev.onlineCount);
        if (typeof ev.queueCount === 'number') setPvpQueueCount(ev.queueCount);
      } else if (ev.type === 'welcome') {
        const hadRoom = Boolean(pvpRoomRef.current);
        setPvpClientId(ev.clientId);
        setPvpPublicRooms(ev.publicRooms);
        if (typeof ev.onlineCount === 'number') setPvpOnlineCount(ev.onlineCount);
        if (typeof ev.queueCount === 'number') setPvpQueueCount(ev.queueCount);
        if (hadRoom && !ev.reboundRoom) {
          setPvpRoom(null);
          setPvpPlayingChart(null);
          setPvpWaitingResult(false);
          setPvpMatchResult(null);
          setPvpQueued(false);
          pushToast('info', '대전 서버에 재연결되었습니다', '이전 방 연결이 초기화되어 아레나 로비로 이동했습니다.');
        }
      } else if (ev.type === 'room_list') {
        setPvpPublicRooms(ev.rooms);
        if (typeof ev.onlineCount === 'number') setPvpOnlineCount(ev.onlineCount);
        if (typeof ev.queueCount === 'number') setPvpQueueCount(ev.queueCount);
      } else if (ev.type === 'room_state') {
        setPvpRoom(ev.room);
        if (ev.room.allLoaded) {
          setPvpMatchMeta((prev) => (prev.allLoaded ? prev : { ...prev, allLoaded: true }));
        }
      } else if (ev.type === 'left_room') {
        setPvpRoom(null);
        setPvpPlayingChart(null);
        setPvpMatchResult(null);
        setPvpWaitingResult(false);
        setPvpPublicRooms(ev.publicRooms);
      } else if (ev.type === 'emote_burst') {
        const burst: PvpEmoteBurst = {
          id: `${ev.clientId}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          clientId: ev.clientId,
          username: ev.username,
          emoteId: ev.emoteId,
          at: Date.now(),
        };
        setPvpEmoteBursts((prev) => [...prev.slice(-8), burst]);
        window.setTimeout(() => {
          setPvpEmoteBursts((prev) => prev.filter((b) => b.id !== burst.id));
        }, 3200);
      } else if (ev.type === 'match_start') {
        sharedAudioEngine.playMatchFoundSfx();
        setPvpQueued(false);
        setPvpMatchResult(null);
        setLastLpSummary(null);
        setPvpWaitingResult(false);
        setPvpOpponentProgress(EMPTY_PROGRESS);
        setPvpMatchMeta({
          mode: ev.mode || 'open',
          judgeMode: ev.judgeMode || 'standard',
          rouletteWinner: ev.rouletteWinner,
          allLoaded: false,
        });
        let found = chartsRef.current.find((c) => c.id === ev.chart.chartId) ?? null;
        if (!found || found.notes.length === 0) {
          const fetched = await fetchChartWithNotes(ev.chart.chartId);
          if (fetched && fetched.notes.length > 0) {
            found = fetched;
          } else if (ev.chart.notesSnapshot && ev.chart.notesSnapshot.length > 0) {
            found = found
              ? {
                  ...found,
                  notes: ev.chart.notesSnapshot,
                  noteCount: ev.chart.notesSnapshot.length,
                }
              : buildFallbackChartFromPvpSummary(ev.chart);
          }
        }
        if (found && found.notes.length > 0) {
          setPvpPlayingChart(found);
        } else {
          pvpClientRef.current?.abortMatchLoad(
            '선택한 맵의 노트 데이터를 불러오지 못해 대기실로 복귀했습니다.'
          );
          pushToast(
            'error',
            '대전 곡을 불러오지 못했습니다',
            '대기실로 돌아왔습니다. 공식 곡 또는 다른 공개 맵을 선택해 주세요.'
          );
        }
      } else if (ev.type === 'match_aborted') {
        setPvpPlayingChart(null);
        setPvpWaitingResult(false);
        pushToast('warning', '대전 시작 취소', ev.reason);
      } else if (ev.type === 'match_go') {
        setPvpMatchMeta((prev) => ({ ...prev, allLoaded: true }));
      } else if (ev.type === 'opponent_progress') {
        setPvpOpponentProgress(ev.progress);
      } else if (ev.type === 'match_result') {
        setPvpWaitingResult(false);
        setPvpPlayingChart(null);
        setPvpMatchResult(ev.result);

        const myId = pvpClientIdRef.current;
        const me = ev.result.players.find((p) => p.clientId === myId);
        const opp = ev.result.players.find((p) => p.clientId !== myId);
        if (me) {
          const outcome: 'win' | 'loss' | 'draw' = ev.result.isDraw
            ? 'draw'
            : ev.result.winnerId === myId
              ? 'win'
              : 'loss';
          const beforeLp = ladderLpRef.current;
          const isFc =
            !me.forfeited &&
            me.counts.MISS === 0 &&
            me.counts.OFFBEAT === 0 &&
            me.counts.PERFECT + me.counts.GOOD > 0;
          const lpCalc = calculateLpChange({
            myLp: beforeLp,
            opponentLp: opp?.lp ?? 1150,
            outcome,
            isBotMatch: Boolean(opp?.isBot),
            accuracy: me.accuracy,
            fullCombo: isFc,
          });
          saveLadderLp(lpCalc.nextLp);
          setLadderLp(lpCalc.nextLp);
          setLastLpSummary({
            beforeLp,
            afterLp: lpCalc.nextLp,
            delta: lpCalc.delta,
            promoted: lpCalc.promoted,
          });

          const nextHist = appendPvpHistory({
            matchId: ev.result.matchId,
            mode: ev.result.mode,
            chartTitle: ev.result.chart.title,
            difficulty: ev.result.chart.difficulty,
            keyCount: ev.result.chart.keyCount,
            opponentName: opp?.username || 'Opponent',
            opponentLp: opp?.lp,
            isBotMatch: Boolean(opp?.isBot),
            myScore: me.score,
            opponentScore: opp?.score ?? 0,
            myAccuracy: me.accuracy,
            lpDelta: lpCalc.delta,
            lpAfter: lpCalc.nextLp,
            outcome,
            playedAt: ev.result.finishedAt,
          });
          setPvpHistory(nextHist);
        }
      } else if (ev.type === 'error') {
        pushToast('warning', 'PvP 안내', ev.message);
      }
    });

    client.connect();
    return () => {
      unsub();
    };
  }, [pushToast, shouldKeepPvpSocket]);

  // Cleanup WebSocket on full unmount
  useEffect(() => {
    return () => {
      pvpClientRef.current?.disconnect();
    };
  }, []);

  // Initial load + deep link resolution
  useEffect(() => {
    loadCatalog().then(async (loadedCharts) => {
      const parsed = parseHashRoute();
      if (parsed.route === 'song' && parsed.param) {
        const hit =
          loadedCharts.find((c) => c.id === parsed.param) ?? (await fetchChartWithNotes(parsed.param));
        if (hit) {
          setSelectedChart(hit);
          setRoute('song');
        } else {
          setRoute('play');
        }
      } else if (window.location.hash.startsWith('#/creator/') && parsed.param) {
        setViewingCreatorId(parsed.param);
        setRoute('profile');
      } else if (parsed.route === 'pvp') {
        setPvpInviteCode(parsed.param);
        setRoute('pvp');
      }
    });
  }, [loadCatalog]);

  // Browser back/forward hash navigation
  useEffect(() => {
    const onHash = async () => {
      const raw = window.location.hash.replace(/^#\/?/, '');
      const parsed = parseHashRoute();
      if (raw.startsWith('song/') && parsed.param) {
        const hit =
          charts.find((c) => c.id === parsed.param) ?? (await fetchChartWithNotes(parsed.param));
        if (hit) {
          setSelectedChart(hit);
          setRoute('song');
          return;
        }
      }
      if (raw.startsWith('creator/') && parsed.param) {
        setViewingCreatorId(parsed.param);
        setRoute('profile');
        return;
      }
      if (parsed.route === 'pvp') {
        setPvpInviteCode(parsed.param);
      }
      setViewingCreatorId(null);
      setRoute(parsed.route);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [charts]);

  const handleOpenSongDetail = useCallback(
    async (chart: Chart) => {
      setSelectedChart(chart);
      navigate('song', `#/song/${encodeURIComponent(chart.id)}`);
      const full = await fetchChartWithNotes(chart.id);
      if (full) setSelectedChart(full);
    },
    [navigate]
  );

  const handleOpenCreator = useCallback(
    (creatorId: string) => {
      setViewingCreatorId(creatorId);
      navigate('profile', `#/creator/${encodeURIComponent(creatorId)}`);
    },
    [navigate]
  );

  const releaseOwnedPlayingMedia = useCallback(() => {
    if (ownedPlayingMediaUrlRef.current) {
      URL.revokeObjectURL(ownedPlayingMediaUrlRef.current);
      ownedPlayingMediaUrlRef.current = null;
    }
  }, []);

  const handleStartPlay = useCallback(
    async (
      chart: Chart,
      customBuffer?: AudioBuffer | null,
      mission?: ArcadeMissionDef | null,
      options?: { isTestPlay?: boolean; localMedia?: LocalMediaAsset | null }
    ) => {
      let runnable = chart;
      if (chart.notes.length === 0) {
        const fetched = await fetchChartWithNotes(chart.id);
        if (fetched) runnable = fetched;
      }
      if (runnable.notes.length === 0) {
        pushToast('warning', '노트가 없는 맵입니다', '스튜디오에서 노트를 추가한 뒤 플레이하세요.');
        return;
      }
      releaseOwnedPlayingMedia();

      let resolvedMedia: LocalMediaAsset | null =
        options?.localMedia ?? resolveChartMediaAsset(runnable);
      if (!resolvedMedia) {
        const cached = await loadCachedMedia([runnable.id, runnable.songId]);
        if (cached) {
          ownedPlayingMediaUrlRef.current = cached.objectUrl;
          resolvedMedia = cached;
        }
      }

      setPlayResult(null);
      setPlayingTestMode(Boolean(options?.isTestPlay));
      setActiveMission(options?.isTestPlay ? null : (mission ?? null));
      setPlayingAudioBuffer(customBuffer ?? null);
      setPlayingLocalMedia(resolvedMedia);
      setPlayingChart(runnable);
    },
    [pushToast, releaseOwnedPlayingMedia]
  );

  const handleClaimQuest = useCallback(
    (questKey: string, rewardXp: number, title: string) => {
      const nextClaimed = markQuestClaimed(questKey);
      setClaimedQuestKeys(nextClaimed);
      const nextXp = loadLocalTotalXp() + rewardXp;
      saveLocalTotalXp(nextXp);
      updateLocalProfileState(nextXp, loadLocalAchievements());
      pushToast('success', `퀘스트 보상 획득! (+${rewardXp} XP)`, title);
    },
    [pushToast, updateLocalProfileState]
  );

  const handleFinishPlay = useCallback(
    async (snap: HudSnapshot, durationPlayedSec: number) => {
      if (!playingChart) return;
      try {
        const saved = await recordPlayResult({
          chart: playingChart,
          counts: snap.counts,
          maxCombo: snap.maxCombo,
          durationPlayedSec,
          userId: user?.id ?? null,
          failed: snap.failed,
          progressRatio: snap.progressRatio,
          isTestPlay: playingTestMode,
          timingStats: {
            avgAbsErrorMs: snap.avgAbsErrorMs,
            meanSignedErrorMs: snap.meanSignedErrorMs,
            unstableRate: snap.unstableRate,
            hitTimeline: snap.hitTimeline,
            fastCount: snap.fastCount,
            lateCount: snap.lateCount,
          },
        });
        setPlayResult(saved.result);

        // Studio test plays never award score, XP, achievements, missions, or recent records
        if (playingTestMode) {
          return;
        }

        // Evaluate Arcade License Mission if active
        if (activeMission) {
          const check = evaluateMissionAttempt(activeMission, saved.result);
          if (check.passed) {
            const wasAlreadyCleared = loadClearedMissions().includes(activeMission.id);
            markMissionCleared(activeMission.id);
            if (!wasAlreadyCleared) {
              const bonusXp = loadLocalTotalXp() + activeMission.rewardXp;
              saveLocalTotalXp(bonusXp);
              if (saved.newLocalXp !== undefined && saved.newLocalAchievements) {
                updateLocalProfileState(
                  saved.newLocalXp + activeMission.rewardXp,
                  saved.newLocalAchievements
                );
              }
            }
            sharedAudioEngine.playVictorySfx(true);
            pushToast(
              'success',
              `🏆 ${activeMission.tierLabel} 라이선스 합격!`,
              `${activeMission.title} 미션을 완벽히 클리어했습니다!`
            );
          } else {
            pushToast(
              'warning',
              `${activeMission.tierLabel} 미션 조건 미달`,
              check.failures[0] || '목표 조건을 다시 확인해 보세요.'
            );
          }
        }

        setRecentRecords((prev) => [
          saved.result,
          ...prev.filter((r) => r.id !== saved.result.id),
        ].slice(0, 60));
        if (user?.id) {
          fetchRecentPlayRecords(user.id, chartsRef.current).then(setRecentRecords).catch(() => {});
        }
        if (saved.newLocalXp !== undefined && saved.newLocalAchievements) {
          updateLocalProfileState(saved.newLocalXp, saved.newLocalAchievements);
        } else {
          await refreshProfile();
        }
      } catch (err) {
        pushToast(
          'error',
          '기록 저장 중 오류가 발생했습니다',
          err instanceof Error ? err.message : undefined
        );
      }
    },
    [activeMission, playingChart, playingTestMode, pushToast, refreshProfile, updateLocalProfileState, user?.id]
  );

  const handleFinishPvpPlay = useCallback(
    async (snap: HudSnapshot, durationPlayedSec: number) => {
      setPvpWaitingResult(true);
      pvpClientRef.current?.finishMatch(snap.counts, snap.maxCombo);
      if (pvpPlayingChart) {
        try {
          const saved = await recordPlayResult({
            chart: pvpPlayingChart,
            counts: snap.counts,
            maxCombo: snap.maxCombo,
            durationPlayedSec,
            userId: user?.id ?? null,
            timingStats: {
              avgAbsErrorMs: snap.avgAbsErrorMs,
              fastCount: snap.fastCount,
              lateCount: snap.lateCount,
            },
          });
          setRecentRecords((prev) => [
            saved.result,
            ...prev.filter((r) => r.id !== saved.result.id),
          ].slice(0, 60));
          if (user?.id) {
            fetchRecentPlayRecords(user.id, chartsRef.current).then(setRecentRecords).catch(() => {});
          }
          if (saved.newLocalXp !== undefined && saved.newLocalAchievements) {
            updateLocalProfileState(saved.newLocalXp, saved.newLocalAchievements);
          } else {
            await refreshProfile();
          }
        } catch {
          // non-blocking for PvP flow
        }
      }
    },
    [pvpPlayingChart, refreshProfile, updateLocalProfileState, user?.id]
  );

  const handleToggleLike = useCallback(
    async (chartId: string) => {
      try {
        const isNowLiked = await toggleChartLike(chartId, user?.id ?? null);
        setLikedIds((prev) =>
          isNowLiked ? Array.from(new Set([...prev, chartId])) : prev.filter((id) => id !== chartId)
        );
      } catch (err) {
        pushToast('error', '좋아요 실패', err instanceof Error ? err.message : undefined);
      }
    },
    [pushToast, user?.id]
  );

  const handleToggleFavorite = useCallback(
    async (chartId: string) => {
      try {
        const isNowFav = await toggleChartFavorite(chartId, user?.id ?? null);
        setFavoriteIds((prev) =>
          isNowFav ? Array.from(new Set([...prev, chartId])) : prev.filter((id) => id !== chartId)
        );
        pushToast('info', isNowFav ? '즐겨찾기에 추가되었습니다' : '즐겨찾기에서 제거되었습니다');
      } catch (err) {
        pushToast('error', '즐겨찾기 실패', err instanceof Error ? err.message : undefined);
      }
    },
    [pushToast, user?.id]
  );

  const siblingCharts = selectedChart
    ? charts
        .filter((c) => getSongGroupKey(c) === getSongGroupKey(selectedChart))
        .sort(
          (a, b) =>
            a.keyCount - b.keyCount ||
            DIFFICULTY_SORT_ORDER[a.difficulty] - DIFFICULTY_SORT_ORDER[b.difficulty] ||
            a.levelRating - b.levelRating
        )
    : [];

  const pvpMe = pvpRoom?.players.find((p) => p.clientId === pvpClientId);
  const pvpOpp = pvpRoom?.players.find((p) => p.clientId !== pvpClientId);

  const handleGlobalInstantAiMatch = useCallback(() => {
    const myTitle =
      DJ_TITLES.find((t) => t.id === settings.djTitleId)?.label ?? '신입 비트러너';
    const eligible = chartsRef.current
      .filter((c) => !c.id.startsWith('draft_'))
      .slice(0, 20)
      .map((c) => toPvpChartSummary(c, false));
    if (eligible.length === 0) {
      pushToast('warning', '대전 가능한 곡이 없습니다', '스튜디오에서 먼저 곡을 게시해 주세요.');
      return;
    }
    pvpClientRef.current?.queueVsAi({
      username: profile.username,
      level: profile.level,
      lp: ladderLpRef.current,
      title: myTitle,
      plateId: settings.djPlateId || 'plate_violet',
      botTier: ladderLpRef.current >= 1700 ? 'diamond' : 'gold',
      preferredKeys: 4,
      chartPool: eligible,
    });
  }, [profile.level, profile.username, pushToast, settings.djPlateId, settings.djTitleId]);

  const handleOpenStudioAi = useCallback(() => {
    setStudioInitialChart(null);
    setOpenStudioAiNonce((n) => n + 1);
    navigate('studio');
  }, [navigate]);

  const handleConsumeStudioInitialChart = useCallback(() => {
    setStudioInitialChart(null);
  }, []);

  return (
    <PreviewPlayerProvider
      suspended={Boolean(playingChart || pvpPlayingChart || route === 'studio')}
    >
      <AppShell
        route={route}
        ambientChart={ambientChart ?? selectedChart ?? charts[0] ?? null}
        ladderLp={ladderLp}
        scrollLocked={Boolean(playingChart || pvpPlayingChart || playResult)}
        pvpQueued={pvpQueued}
        pvpQueueElapsedSec={pvpQueueElapsedSec}
        onCancelQueue={() => pvpClientRef.current?.leaveQueue()}
        onInstantAiMatch={handleGlobalInstantAiMatch}
        onNavigate={(r) => navigate(r)}
        onOpenStudioAi={handleOpenStudioAi}
        onQuickSearch={() => handleSearchNavigate({ tab: 'recommend' })}
        onOpenBugReport={() => setBugReportOpen(true)}
        onOpenBetaNotice={() => setBetaNoticeOpen(true)}
      >
        {loading ? (
          <LoadingScreen progress={72} label="BEATVERSE 플랫폼과 곡 목록을 준비 중입니다..." />
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={`${route}:${viewingCreatorId ?? ''}`}
              initial={{ opacity: 0, y: 10, scale: 0.992 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.996 }}
              transition={SPRING_FLUID}
            >
              <Suspense
                fallback={
                  <div className="space-y-3 py-8">
                    <div className="bv-skeleton h-10 w-56 rounded-xl" />
                    <div className="bv-skeleton h-48 w-full rounded-2xl" />
                  </div>
                }
              >
              {route === 'home' && (
                <HomePage
                  charts={charts}
                  recentRecords={recentRecords}
                  likedIds={likedIds}
                  favoriteIds={favoriteIds}
                  ladderLp={ladderLp}
                  onActiveChartChange={setAmbientChart}
                  onSelectChart={handleOpenSongDetail}
                  onQuickPlay={(c) => handleStartPlay(c)}
                  onNavigate={(r) => navigate(r)}
                  onSearchNavigate={handleSearchNavigate}
                />
              )}

              {route === 'play' && (
                <PlayPage
                  charts={charts}
                  likedIds={likedIds}
                  favoriteIds={favoriteIds}
                  recentRecords={recentRecords}
                  searchIntent={playSearchIntent}
                  onActiveChartChange={setAmbientChart}
                  onToggleLike={handleToggleLike}
                  onToggleFavorite={handleToggleFavorite}
                  onSelectChart={handleOpenSongDetail}
                  onQuickPlay={(c) => handleStartPlay(c)}
                  onEditInStudio={(c) => {
                    setStudioInitialChart(c);
                    navigate('studio');
                  }}
                  onOpenCreator={handleOpenCreator}
                />
              )}

              {route === 'pvp' && (
                <PvpPage
                  charts={charts}
                  connected={pvpConnected}
                  pingMs={pvpPingMs}
                  onlineCount={pvpOnlineCount}
                  queueCount={pvpQueueCount}
                  isQueued={pvpQueued}
                  queueElapsedSec={pvpQueueElapsedSec}
                  myClientId={pvpClientId}
                  ladderLp={ladderLp}
                  room={pvpRoom}
                  publicRooms={pvpPublicRooms}
                  emoteBursts={pvpEmoteBursts}
                  history={pvpHistory}
                  initialInviteCode={pvpInviteCode}
                  onJoinQueue={(opts) => pvpClientRef.current?.joinQueue(opts)}
                  onLeaveQueue={() => pvpClientRef.current?.leaveQueue()}
                  onQueueVsAi={(opts) => pvpClientRef.current?.queueVsAi(opts)}
                  onCreateRoom={(opts) => pvpClientRef.current?.createRoom(opts)}
                  onJoinRoom={(opts) => pvpClientRef.current?.joinRoom(opts)}
                  onLeaveRoom={() => pvpClientRef.current?.leaveRoom()}
                  onSelectChart={(c) => pvpClientRef.current?.selectChart(c)}
                  onSuggestChart={(c) => pvpClientRef.current?.suggestChart(c)}
                  onSetRoomRule={(opts) => pvpClientRef.current?.setRoomRule(opts)}
                  onAddAiBot={(tier) => pvpClientRef.current?.addAiBot(tier)}
                  onRemoveAiBot={() => pvpClientRef.current?.removeAiBot()}
                  onToggleReady={() => pvpClientRef.current?.toggleReady()}
                  onStartMatch={(opts) => pvpClientRef.current?.startMatch(opts)}
                  onRefreshRooms={() => pvpClientRef.current?.listRooms()}
                  onSendChat={(text) => pvpClientRef.current?.sendChat(text)}
                  onSendEmote={(emoteId) => pvpClientRef.current?.sendEmote(emoteId)}
                />
              )}

              {route === 'mission' && (
                <MissionPage
                  recentRecords={recentRecords}
                  pvpHistory={pvpHistory}
                  claimedQuestKeys={claimedQuestKeys}
                  onClaimQuest={handleClaimQuest}
                />
              )}

              {route === 'collection' && (
                <CollectionPage
                  charts={charts}
                  recentRecords={recentRecords}
                  pvpHistory={pvpHistory}
                  ladderLp={ladderLp}
                  claimedQuestCount={claimedQuestKeys.length}
                  onQuickPlay={(c) => handleStartPlay(c)}
                />
              )}

              {route === 'song' && selectedChart && (
                <SongDetailPage
                  chart={selectedChart}
                  siblingCharts={siblingCharts}
                  allCharts={charts}
                  recentRecords={recentRecords}
                  liked={likedIds.includes(selectedChart.id)}
                  favorited={favoriteIds.includes(selectedChart.id)}
                  onToggleLike={handleToggleLike}
                  onToggleFavorite={handleToggleFavorite}
                  onSelectChart={handleOpenSongDetail}
                  onPlay={(c) => handleStartPlay(c)}
                  onEditInStudio={(c) => {
                    setStudioInitialChart(c);
                    navigate('studio');
                  }}
                  onOpenCreator={handleOpenCreator}
                  onBack={() => navigate('play')}
                  onDeleted={() => {
                    loadCatalog();
                    navigate('play');
                  }}
                />
              )}

              {route === 'studio' && (
                <StudioPage
                  initialChart={studioInitialChart}
                  aiTabNonce={openStudioAiNonce}
                  onConsumeInitialChart={handleConsumeStudioInitialChart}
                  onTestPlay={(c, buf, media) =>
                    handleStartPlay(c, buf, null, { isTestPlay: true, localMedia: media })
                  }
                  onOpenSongDetail={handleOpenSongDetail}
                  onCatalogChanged={() => void loadCatalog()}
                  onPublished={(published) => {
                    loadCatalog();
                    setSelectedChart(published);
                    navigate('song', `#/song/${encodeURIComponent(published.id)}`);
                  }}
                />
              )}

              {route === 'community' && (
                <CommunityPage
                  charts={charts}
                  favoriteIds={favoriteIds}
                  fromSupabase={fromSupabase}
                  onSelectChart={handleOpenSongDetail}
                  onQuickPlay={(c) => handleStartPlay(c)}
                  onOpenStudio={() => navigate('studio')}
                />
              )}

              {route === 'ranking' && <RankingPage onOpenCreator={handleOpenCreator} />}

              {route === 'profile' && (
                <ProfilePage
                  charts={charts}
                  favoriteIds={favoriteIds}
                  recentRecords={recentRecords}
                  viewingCreatorId={viewingCreatorId}
                  onClearCreatorView={() => {
                    setViewingCreatorId(null);
                    navigate('profile');
                  }}
                  onSelectChart={handleOpenSongDetail}
                  onNavigate={(r) => navigate(r)}
                />
              )}

              {route === 'settings' && <SettingsPage />}

              {route === 'admin' && <AdminBetaPage />}
              </Suspense>
            </motion.div>
          </AnimatePresence>
        )}
      </AppShell>

      <GlobalMiniPlayer
        onLaunchGame={(c) => handleStartPlay(c)}
        onOpenDetail={handleOpenSongDetail}
      />

      <Suspense fallback={null}>
        {/* Solo & Mission Gameplay */}
        {playingChart && !playResult && (
          <GamePlayView
            chart={playingChart}
            customAudioBuffer={playingAudioBuffer}
            localMedia={playingLocalMedia}
            isTestPlay={playingTestMode}
            missionBanner={
              activeMission
                ? {
                    id: activeMission.id,
                    title: `${activeMission.tierLabel} · ${activeMission.title}`,
                    objectiveText: formatMissionObjective(activeMission),
                    gaugeMode: activeMission.gaugeMode,
                    hardJudge: activeMission.hardJudge,
                  }
                : null
            }
            onExit={() => {
              releaseOwnedPlayingMedia();
              setPlayingChart(null);
              setPlayingAudioBuffer(null);
              setPlayingLocalMedia(null);
              setPlayingTestMode(false);
              setActiveMission(null);
            }}
            onComplete={handleFinishPlay}
          />
        )}

        {/* Real-time 1:1 DJMAX-Style PvP Gameplay */}
        {pvpPlayingChart && !pvpMatchResult && (
          <GamePlayView
            chart={pvpPlayingChart}
            pvpConfig={{
              mode: pvpMatchMeta.mode,
              judgeMode: pvpMatchMeta.judgeMode,
              rouletteWinner: pvpMatchMeta.rouletteWinner,
              meState: pvpMe,
              opponentState: pvpOpp,
              allLoaded: pvpMatchMeta.allLoaded || Boolean(pvpRoom?.allLoaded),
              myName: pvpMe?.username || profile.username,
              opponentName: pvpOpp?.username || '상대방',
              opponentProgress: pvpOpponentProgress,
              opponentConnected: pvpOpp?.connected ?? false,
              opponentFinished: pvpOpp?.finished ?? false,
              waitingForOpponentResult: pvpWaitingResult,
              onMediaLoaded: () => pvpClientRef.current?.notifyMatchLoaded(),
              onProgressPush: (p) => pvpClientRef.current?.sendProgress(p),
              onForfeit: () => {
                pvpClientRef.current?.forfeitMatch();
                setPvpPlayingChart(null);
              },
            }}
            onExit={() => {
              pvpClientRef.current?.forfeitMatch();
              setPvpPlayingChart(null);
            }}
            onComplete={handleFinishPvpPlay}
          />
        )}

        {/* Solo Result */}
        {playingChart && playResult && (
          <ResultView
            result={playResult}
            chart={playingChart}
            totalXpAfter={profile.totalXp}
            allCharts={charts}
            onPlayRecommended={(nextChart) => {
              setPlayResult(null);
              handleStartPlay(nextChart);
            }}
            onRetry={() => {
              setPlayResult(null);
            }}
            onBackHome={() => {
              const wasTestPlay = playingTestMode;
              releaseOwnedPlayingMedia();
              setPlayResult(null);
              setPlayingChart(null);
              setPlayingAudioBuffer(null);
              setPlayingLocalMedia(null);
              setPlayingTestMode(false);
              setActiveMission(null);
              if (!wasTestPlay) {
                loadCatalog();
              }
            }}
          />
        )}

        {/* PvP Result Modal */}
        {pvpMatchResult && pvpClientId && (
          <PvpResultModal
            result={pvpMatchResult}
            myClientId={pvpClientId}
            lpSummary={lastLpSummary}
            onSendEmote={(emoteId) => pvpClientRef.current?.sendEmote(emoteId)}
            onRematch={() => {
              setPvpMatchResult(null);
              setLastLpSummary(null);
              pvpClientRef.current?.resetRematch();
            }}
            onLeaveRoom={() => {
              setPvpMatchResult(null);
              setLastLpSummary(null);
              pvpClientRef.current?.leaveRoom();
            }}
          />
        )}
      </Suspense>

      <AuthModal />
      <BetaNoticeModal
        open={betaNoticeOpen && !playingChart && !pvpPlayingChart}
        onClose={() => {
          markBetaNoticeSeen();
          setBetaNoticeOpen(false);
        }}
        onOpenBugReport={() => {
          markBetaNoticeSeen();
          setBetaNoticeOpen(false);
          setBugReportOpen(true);
        }}
      />
      <BugReportModal
        open={bugReportOpen}
        currentRoute={route}
        onClose={() => setBugReportOpen(false)}
      />
    </PreviewPlayerProvider>
  );
}
