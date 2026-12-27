import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth } from './contexts/AuthContext';
import { useToast } from './contexts/ToastContext';
import {
  appendPvpHistory,
  hasSeenBetaNotice,
  loadLocalRecords,
  loadPvpHistory,
  markBetaNoticeSeen,
} from './lib/localStore';
import { PvpSocketClient } from './lib/pvpClient';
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
  PvpLocalRecord,
  PvpMatchResult,
  PvpPlayerProgress,
  PvpPublicRoomSummary,
  PvpRoomState,
} from './types/pvp';
import { AppShell } from './components/layout/AppShell';
import { LoadingScreen } from './components/layout/LoadingScreen';
import { AuthModal } from './components/ui/AuthModal';
import { BetaNoticeModal } from './components/beta/BetaNoticeModal';
import { BugReportModal } from './components/beta/BugReportModal';
import { GamePlayView } from './components/game/GamePlayView';
import { ResultView } from './components/game/ResultView';
import { PvpResultModal } from './components/pvp/PvpResultModal';
import { HomePage } from './pages/HomePage';
import { PlayPage } from './pages/PlayPage';
import { PvpPage } from './pages/PvpPage';
import { SongDetailPage } from './pages/SongDetailPage';
import { StudioPage } from './pages/StudioPage';
import { CommunityPage } from './pages/CommunityPage';
import { RankingPage } from './pages/RankingPage';
import { ProfilePage } from './pages/ProfilePage';
import { SettingsPage } from './pages/SettingsPage';
import { AdminBetaPage } from './pages/AdminBetaPage';

function parseHashRoute(): { route: AppRoute; param: string | null } {
  const hash = window.location.hash.replace(/^#\/?/, '');
  if (!hash || hash === 'home') return { route: 'home', param: null };
  const [seg, rest] = hash.split('/');
  if (seg === 'song' && rest) return { route: 'song', param: decodeURIComponent(rest) };
  if (seg === 'creator' && rest) return { route: 'profile', param: decodeURIComponent(rest) };
  if (seg === 'pvp') return { route: 'pvp', param: rest ? decodeURIComponent(rest).toUpperCase() : null };
  if (['play', 'studio', 'community', 'ranking', 'profile', 'settings', 'admin'].includes(seg)) {
    return { route: seg as AppRoute, param: null };
  }
  return { route: 'home', param: null };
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
  const [studioInitialChart, setStudioInitialChart] = useState<Chart | null>(null);

  // Solo gameplay state
  const [playingChart, setPlayingChart] = useState<Chart | null>(null);
  const [playingAudioBuffer, setPlayingAudioBuffer] = useState<AudioBuffer | null>(null);
  const [playResult, setPlayResult] = useState<PlayResult | null>(null);

  // Open Beta modals
  const [betaNoticeOpen, setBetaNoticeOpen] = useState<boolean>(() => !hasSeenBetaNotice());
  const [bugReportOpen, setBugReportOpen] = useState(false);

  // Real-time 1:1 PvP state
  const pvpClientRef = useRef<PvpSocketClient | null>(null);
  const [pvpConnected, setPvpConnected] = useState(false);
  const [pvpClientId, setPvpClientId] = useState<string | null>(null);
  const [pvpPublicRooms, setPvpPublicRooms] = useState<PvpPublicRoomSummary[]>([]);
  const [pvpRoom, setPvpRoom] = useState<PvpRoomState | null>(null);
  const [pvpPlayingChart, setPvpPlayingChart] = useState<Chart | null>(null);
  const [pvpOpponentProgress, setPvpOpponentProgress] = useState<PvpPlayerProgress>(EMPTY_PROGRESS);
  const [pvpWaitingResult, setPvpWaitingResult] = useState(false);
  const [pvpMatchResult, setPvpMatchResult] = useState<PvpMatchResult | null>(null);
  const [pvpHistory, setPvpHistory] = useState<PvpLocalRecord[]>(() => loadPvpHistory());

  const chartsRef = useRef<Chart[]>([]);
  chartsRef.current = charts;
  const pvpClientIdRef = useRef<string | null>(null);
  pvpClientIdRef.current = pvpClientId;
  const pvpRoomRef = useRef<PvpRoomState | null>(null);
  pvpRoomRef.current = pvpRoom;
  const shouldKeepPvpSocket = route === 'pvp' || Boolean(pvpRoom) || Boolean(pvpPlayingChart);

  const navigate = useCallback((nextRoute: AppRoute, hashOverride?: string) => {
    if (nextRoute !== 'profile') setViewingCreatorId(null);
    setRoute(nextRoute);
    const targetHash = hashOverride ?? `#/${nextRoute}`;
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
  }, []);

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
      } else if (ev.type === 'disconnected') {
        setPvpConnected(false);
      } else if (ev.type === 'welcome') {
        const hadRoom = Boolean(pvpRoomRef.current);
        setPvpClientId(ev.clientId);
        setPvpPublicRooms(ev.publicRooms);
        if (hadRoom) {
          // Socket reconnected after server restart or drop -> clear stale room state cleanly
          setPvpRoom(null);
          setPvpPlayingChart(null);
          setPvpWaitingResult(false);
          setPvpMatchResult(null);
          pushToast('info', '대전 서버에 재연결되었습니다', '이전 방 연결이 초기화되어 PvP 로비로 이동했습니다.');
        }
      } else if (ev.type === 'room_list') {
        setPvpPublicRooms(ev.rooms);
      } else if (ev.type === 'room_state') {
        setPvpRoom(ev.room);
      } else if (ev.type === 'left_room') {
        setPvpRoom(null);
        setPvpPlayingChart(null);
        setPvpMatchResult(null);
        setPvpWaitingResult(false);
        setPvpPublicRooms(ev.publicRooms);
      } else if (ev.type === 'match_start') {
        setPvpMatchResult(null);
        setPvpWaitingResult(false);
        setPvpOpponentProgress(EMPTY_PROGRESS);
        const found =
          chartsRef.current.find((c) => c.id === ev.chart.chartId) ??
          (await fetchChartWithNotes(ev.chart.chartId));
        if (found && found.notes.length > 0) {
          setPvpPlayingChart(found);
        } else {
          pushToast('error', '대전 곡을 불러오지 못했습니다', '공식 곡 또는 공개된 맵을 선택해 주세요.');
        }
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
          const nextHist = appendPvpHistory({
            matchId: ev.result.matchId,
            chartTitle: ev.result.chart.title,
            difficulty: ev.result.chart.difficulty,
            opponentName: opp?.username || 'Opponent',
            myScore: me.score,
            opponentScore: opp?.score ?? 0,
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

  const handleStartPlay = useCallback(
    async (chart: Chart, customBuffer?: AudioBuffer | null) => {
      let runnable = chart;
      if (chart.notes.length === 0) {
        const fetched = await fetchChartWithNotes(chart.id);
        if (fetched) runnable = fetched;
      }
      if (runnable.notes.length === 0) {
        pushToast('warning', '노트가 없는 맵입니다', '스튜디오에서 노트를 추가한 뒤 플레이하세요.');
        return;
      }
      setPlayResult(null);
      setPlayingAudioBuffer(customBuffer ?? null);
      setPlayingChart(runnable);
    },
    [pushToast]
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
          timingStats: {
            avgAbsErrorMs: snap.avgAbsErrorMs,
            meanSignedErrorMs: snap.meanSignedErrorMs,
            fastCount: snap.fastCount,
            lateCount: snap.lateCount,
          },
        });
        setPlayResult(saved.result);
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
    [playingChart, pushToast, refreshProfile, updateLocalProfileState, user?.id]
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
    ? charts.filter((c) => c.songId === selectedChart.songId)
    : [];

  const pvpMe = pvpRoom?.players.find((p) => p.clientId === pvpClientId);
  const pvpOpp = pvpRoom?.players.find((p) => p.clientId !== pvpClientId);

  return (
    <>
      <AppShell
        route={route}
        onNavigate={(r) => navigate(r)}
        onOpenBugReport={() => setBugReportOpen(true)}
        onOpenBetaNotice={() => setBetaNoticeOpen(true)}
      >
        {loading ? (
          <LoadingScreen progress={72} label="BEATVERSE 플랫폼과 곡 목록을 준비 중입니다..." />
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={`${route}:${viewingCreatorId ?? ''}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
            >
              {route === 'home' && (
                <HomePage
                  charts={charts}
                  recentRecords={recentRecords}
                  onSelectChart={handleOpenSongDetail}
                  onQuickPlay={handleStartPlay}
                  onNavigate={(r) => navigate(r)}
                />
              )}

              {route === 'play' && (
                <PlayPage
                  charts={charts}
                  likedIds={likedIds}
                  onSelectChart={handleOpenSongDetail}
                  onQuickPlay={handleStartPlay}
                />
              )}

              {route === 'pvp' && (
                <PvpPage
                  charts={charts}
                  connected={pvpConnected}
                  myClientId={pvpClientId}
                  room={pvpRoom}
                  publicRooms={pvpPublicRooms}
                  history={pvpHistory}
                  initialInviteCode={pvpInviteCode}
                  onCreateRoom={(opts) => pvpClientRef.current?.createRoom(opts)}
                  onJoinRoom={(opts) => pvpClientRef.current?.joinRoom(opts)}
                  onLeaveRoom={() => pvpClientRef.current?.leaveRoom()}
                  onSelectChart={(c) => pvpClientRef.current?.selectChart(c)}
                  onToggleReady={() => pvpClientRef.current?.toggleReady()}
                  onStartMatch={() => pvpClientRef.current?.startMatch()}
                  onRefreshRooms={() => pvpClientRef.current?.listRooms()}
                  onSendChat={(text) => pvpClientRef.current?.sendChat(text)}
                />
              )}

              {route === 'song' && selectedChart && (
                <SongDetailPage
                  chart={selectedChart}
                  siblingCharts={siblingCharts}
                  liked={likedIds.includes(selectedChart.id)}
                  favorited={favoriteIds.includes(selectedChart.id)}
                  onToggleLike={handleToggleLike}
                  onToggleFavorite={handleToggleFavorite}
                  onSelectChart={handleOpenSongDetail}
                  onPlay={handleStartPlay}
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
                  onTestPlay={(c, buf) => handleStartPlay(c, buf)}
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
                  onQuickPlay={handleStartPlay}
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
                />
              )}

              {route === 'settings' && <SettingsPage />}

              {route === 'admin' && <AdminBetaPage />}
            </motion.div>
          </AnimatePresence>
        )}
      </AppShell>

      {/* Solo Gameplay */}
      {playingChart && !playResult && (
        <GamePlayView
          chart={playingChart}
          customAudioBuffer={playingAudioBuffer}
          onExit={() => {
            setPlayingChart(null);
            setPlayingAudioBuffer(null);
          }}
          onComplete={handleFinishPlay}
        />
      )}

      {/* Real-time 1:1 PvP Gameplay */}
      {pvpPlayingChart && !pvpMatchResult && (
        <GamePlayView
          chart={pvpPlayingChart}
          pvpConfig={{
            myName: pvpMe?.username || profile.username,
            opponentName: pvpOpp?.username || '상대방',
            opponentProgress: pvpOpponentProgress,
            opponentConnected: pvpOpp?.connected ?? false,
            opponentFinished: pvpOpp?.finished ?? false,
            waitingForOpponentResult: pvpWaitingResult,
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
          totalXpAfter={profile.totalXp}
          onRetry={() => {
            setPlayResult(null);
          }}
          onBackHome={() => {
            setPlayResult(null);
            setPlayingChart(null);
            setPlayingAudioBuffer(null);
            loadCatalog();
          }}
        />
      )}

      {/* PvP Result Modal */}
      {pvpMatchResult && pvpClientId && (
        <PvpResultModal
          result={pvpMatchResult}
          myClientId={pvpClientId}
          onRematch={() => {
            setPvpMatchResult(null);
            pvpClientRef.current?.resetRematch();
          }}
          onLeaveRoom={() => {
            setPvpMatchResult(null);
            pvpClientRef.current?.leaveRoom();
          }}
        />
      )}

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
    </>
  );
}
