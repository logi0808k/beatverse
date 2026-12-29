import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  Bot,
  CheckCircle2,
  Copy,
  Crown,
  Dices,
  Flame,
  Globe,
  History,
  Lock,
  LogOut,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Swords,
  Trophy,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { useToast } from '../contexts/ToastContext';
import { KEY_COUNT_OPTIONS } from '../data/keyLayouts';
import { sharedAudioEngine } from '../lib/audioSynth';
import {
  AI_RIVAL_PRESETS,
  DJ_TITLES,
  PVP_EMOTES,
  PVP_TIERS,
  getPlateById,
  getTierByLp,
  type AiRivalTierKey,
} from '../lib/pvpLadder';
import { formatNumber, formatRelativeDate } from '../lib/utils';
import { fetchChartWithNotes } from '../services/repository';
import type { Chart, KeyCount } from '../types/game';
import type {
  PvpChartSummary,
  PvpEmoteBurst,
  PvpJudgeMode,
  PvpLocalRecord,
  PvpPickMode,
  PvpPublicRoomSummary,
  PvpRoomState,
} from '../types/pvp';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Badge, DifficultyBadge } from '../components/ui/Badge';

const PRESET_CHAT = ['안녕하세요! 잘 부탁드려요 🎵', 'READY 완료!', '갓곡 가시죠 🔥', 'GG WP! 👏', '한 판 더 해요!'];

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
    startTimeSec: c.startTimeSec,
    endTimeSec: c.endTimeSec,
    notesSnapshot: includeNotes && c.notes.length > 0 && c.notes.length <= 4000 ? c.notes : undefined,
  };
}

export function PvpPage({
  charts,
  connected,
  pingMs,
  onlineCount,
  queueCount,
  isQueued,
  queueElapsedSec,
  myClientId,
  ladderLp,
  room,
  publicRooms,
  emoteBursts,
  history,
  initialInviteCode,
  onJoinQueue,
  onLeaveQueue,
  onQueueVsAi,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onSelectChart,
  onSuggestChart,
  onSetRoomRule,
  onAddAiBot,
  onRemoveAiBot,
  onToggleReady,
  onStartMatch,
  onRefreshRooms,
  onSendChat,
  onSendEmote,
}: {
  charts: Chart[];
  connected: boolean;
  pingMs: number | null;
  onlineCount: number;
  queueCount: number;
  isQueued: boolean;
  queueElapsedSec: number;
  myClientId: string | null;
  ladderLp: number;
  room: PvpRoomState | null;
  publicRooms: PvpPublicRoomSummary[];
  emoteBursts: PvpEmoteBurst[];
  history: PvpLocalRecord[];
  initialInviteCode?: string | null;
  onJoinQueue: (opts: {
    username: string;
    level: number;
    lp: number;
    title: string;
    plateId: string;
    preferredKeys: KeyCount | 'all';
    chartPool: PvpChartSummary[];
  }) => void;
  onLeaveQueue: () => void;
  onQueueVsAi: (opts: {
    username: string;
    level: number;
    lp: number;
    title: string;
    plateId: string;
    botTier: AiRivalTierKey;
    preferredKeys: KeyCount;
    chart?: PvpChartSummary;
    chartPool: PvpChartSummary[];
  }) => void;
  onCreateRoom: (opts: {
    roomName: string;
    isPublic: boolean;
    pickMode: PvpPickMode;
    judgeMode: PvpJudgeMode;
    username: string;
    level: number;
    lp: number;
    title: string;
    plateId: string;
    chart: PvpChartSummary;
  }) => void;
  onJoinRoom: (opts: {
    code?: string;
    roomId?: string;
    username: string;
    level: number;
    lp: number;
    title: string;
    plateId: string;
  }) => void;
  onLeaveRoom: () => void;
  onSelectChart: (chart: PvpChartSummary) => void;
  onSuggestChart: (chart: PvpChartSummary) => void;
  onSetRoomRule: (opts: { pickMode?: PvpPickMode; judgeMode?: PvpJudgeMode }) => void;
  onAddAiBot: (botTier: AiRivalTierKey) => void;
  onRemoveAiBot: () => void;
  onToggleReady: () => void;
  onStartMatch: (opts?: { autoAddBot?: boolean; botTier?: AiRivalTierKey }) => void;
  onRefreshRooms: () => void;
  onSendChat: (text: string) => void;
  onSendEmote: (emoteId: string) => void;
}) {
  const { profile, user } = useAuth();
  const { settings } = useSettings();
  const { pushToast } = useToast();

  const pvpEligibleCharts = useMemo(
    () => charts.filter((c) => !c.id.startsWith('draft_')),
    [charts]
  );

  const defaultChart =
    pvpEligibleCharts.find((c) => c.keyCount === 4 && c.difficulty === 'normal') ??
    pvpEligibleCharts[0];

  const [arenaTab, setArenaTab] = useState<'ladder' | 'open' | 'records'>(
    initialInviteCode ? 'open' : 'ladder'
  );
  const [nickname, setNickname] = useState(profile.username);
  const [nicknameEdited, setNicknameEdited] = useState(false);
  const [preferredKeys, setPreferredKeys] = useState<KeyCount | 'all'>('all');
  const [selectedBotTier, setSelectedBotTier] = useState<AiRivalTierKey>('gold');

  // Open match creation state
  const [roomName, setRoomName] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [createPickMode, setCreatePickMode] = useState<PvpPickMode>('host');
  const [createJudgeMode, setCreateJudgeMode] = useState<PvpJudgeMode>('standard');
  const [selectedChartId, setSelectedChartId] = useState(defaultChart?.id ?? '');
  const [joinCode, setJoinCode] = useState(initialInviteCode ?? '');
  const [chatText, setChatText] = useState('');
  const [chartSearch, setChartSearch] = useState('');
  const [roomKeyFilter, setRoomKeyFilter] = useState<KeyCount | 'all'>('all');
  const [creatingRoom, setCreatingRoom] = useState(false);

  const buildSummaryWithNotes = async (target: Chart): Promise<PvpChartSummary> => {
    if (target.notes && target.notes.length > 0) {
      return toPvpChartSummary(target, true);
    }
    const loaded = await fetchChartWithNotes(target.id).catch(() => null);
    return toPvpChartSummary(loaded && loaded.notes.length > 0 ? loaded : target, true);
  };

  const myTitleLabel = useMemo(() => {
    const found = DJ_TITLES.find((t) => t.id === settings.djTitleId);
    return found?.label ?? '신입 비트러너';
  }, [settings.djTitleId]);
  const myPlateId = settings.djPlateId || 'plate_violet';
  const myPlate = getPlateById(myPlateId);
  const myTier = useMemo(() => getTierByLp(ladderLp), [ladderLp]);

  useEffect(() => {
    if (initialInviteCode) {
      setJoinCode(initialInviteCode);
      setArenaTab('open');
    }
  }, [initialInviteCode]);

  useEffect(() => {
    if ((!nicknameEdited || (user && !profile.isLocalGuest)) && profile.username) {
      setNickname(profile.username);
    }
  }, [nicknameEdited, profile.isLocalGuest, profile.username, user]);

  useEffect(() => {
    if (!selectedChartId && defaultChart?.id) {
      setSelectedChartId(defaultChart.id);
    }
  }, [defaultChart?.id, selectedChartId]);

  const recordSummary = useMemo(() => {
    const wins = history.filter((h) => h.outcome === 'win').length;
    const losses = history.filter((h) => h.outcome === 'loss').length;
    const draws = history.filter((h) => h.outcome === 'draw').length;
    const total = wins + losses + draws;
    const winRate = total > 0 ? Math.round((wins / total) * 100) : 0;
    let streak = 0;
    for (const h of history) {
      if (h.outcome === 'win') streak += 1;
      else break;
    }
    return { wins, losses, draws, total, winRate, streak };
  }, [history]);

  const filteredCharts = useMemo(() => {
    const q = chartSearch.trim().toLowerCase();
    return pvpEligibleCharts
      .filter((c) => {
        if (roomKeyFilter !== 'all' && c.keyCount !== roomKeyFilter) return false;
        if (!q) return true;
        return (
          c.title.toLowerCase().includes(q) ||
          (c.song?.artist || '').toLowerCase().includes(q) ||
          `${c.keyCount}k`.includes(q)
        );
      })
      .slice(0, 32);
  }, [chartSearch, pvpEligibleCharts, roomKeyFilter]);

  const chartPoolPayload = useMemo(
    () => pvpEligibleCharts.slice(0, 24).map((c) => toPvpChartSummary(c, false)),
    [pvpEligibleCharts]
  );

  const effectiveName =
    user && !profile.isLocalGuest
      ? profile.username
      : nickname.trim() || profile.username || 'Player';

  const handleStartLadderQueue = () => {
    sharedAudioEngine.playClickSfx(true);
    onJoinQueue({
      username: effectiveName,
      level: profile.level,
      lp: ladderLp,
      title: myTitleLabel,
      plateId: myPlateId,
      preferredKeys,
      chartPool: chartPoolPayload,
    });
  };

  const handleInstantAiLadder = (botTier: AiRivalTierKey) => {
    sharedAudioEngine.playMatchFoundSfx();
    const chosenKey: KeyCount = preferredKeys === 'all' ? 4 : preferredKeys;
    onQueueVsAi({
      username: effectiveName,
      level: profile.level,
      lp: ladderLp,
      title: myTitleLabel,
      plateId: myPlateId,
      botTier,
      preferredKeys: chosenKey,
      chartPool: chartPoolPayload,
    });
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (creatingRoom) return;
    const chosen = pvpEligibleCharts.find((c) => c.id === selectedChartId) ?? defaultChart;
    if (!chosen) return;
    setCreatingRoom(true);
    sharedAudioEngine.playClickSfx(true);
    try {
      const summary = await buildSummaryWithNotes(chosen);
      onCreateRoom({
        roomName: roomName.trim() || `${effectiveName}의 오픈 매치`,
        isPublic,
        pickMode: createPickMode,
        judgeMode: createJudgeMode,
        username: effectiveName,
        level: profile.level,
        lp: ladderLp,
        title: myTitleLabel,
        plateId: myPlateId,
        chart: summary,
      });
    } finally {
      setCreatingRoom(false);
    }
  };

  const handleJoinByCode = (e: FormEvent) => {
    e.preventDefault();
    const clean = joinCode.trim().toUpperCase();
    if (clean.length < 4) {
      pushToast('warning', '초대 코드를 입력해 주세요', '6자리 방 코드를 입력하면 즉시 입장합니다.');
      return;
    }
    onJoinRoom({
      code: clean,
      username: effectiveName,
      level: profile.level,
      lp: ladderLp,
      title: myTitleLabel,
      plateId: myPlateId,
    });
  };

  const copyInviteLink = (code: string) => {
    const url = `${window.location.origin}/#/pvp/${code}`;
    navigator.clipboard
      ?.writeText(url)
      .then(() => pushToast('success', '초대 링크 복사 완료', `코드 ${code} · 친구에게 공유해 대결하세요!`))
      .catch(() => pushToast('info', `초대 코드: ${code}`, url));
  };

  const handleChatSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!chatText.trim()) return;
    onSendChat(chatText.trim());
    setChatText('');
  };

  // =========================================================================
  // VIEW A: DJMAX-STYLE VERSUS WAITING ROOM (Inside an active room)
  // =========================================================================
  if (room && myClientId) {
    const isHost = room.hostId === myClientId;
    const me = room.players.find((p) => p.clientId === myClientId);
    const challenger = room.players.find((p) => p.clientId !== room.hostId);
    const challengersReady =
      room.players.length === 2 &&
      room.players.every((p) => p.clientId === room.hostId || p.ready || p.isBot);
    const hasBot = room.players.some((p) => p.isBot);

    return (
      <div className="space-y-5">
        {/* Top Room Control Header */}
        <Card className="relative overflow-hidden border-[var(--bv-border-strong)] p-5">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge className="bg-[#00D9FF]/15 font-display text-[#00D9FF]">
                  <Swords className="h-3 w-3" />
                  {room.mode === 'ladder' ? 'LADDER ARENA' : 'OPEN MATCH ROOM'}
                </Badge>
                <Badge className="bg-white/8 text-[var(--bv-text-muted)]">
                  {room.isPublic ? (
                    <>
                      <Globe className="h-3 w-3" /> PUBLIC
                    </>
                  ) : (
                    <>
                      <Lock className="h-3 w-3" /> PRIVATE
                    </>
                  )}
                </Badge>
                <span className="rounded-lg border border-[#9B6CFF]/45 bg-[#9B6CFF]/15 px-2.5 py-0.5 font-display text-xs font-black tracking-widest text-[#D2BAFF]">
                  CODE · {room.code}
                </span>
                {pingMs !== null && (
                  <span
                    className={`rounded-lg bg-black/40 px-2 py-0.5 font-display text-[11px] font-bold ${
                      pingMs < 65 ? 'text-[#2DE0A0]' : pingMs < 130 ? 'text-[#FFE066]' : 'text-[#FF7A9C]'
                    }`}
                  >
                    PING {pingMs}ms
                  </span>
                )}
              </div>
              <h1 className="mt-2 text-2xl font-black text-[var(--bv-text)]">{room.name}</h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isHost && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onSetRoomRule({
                        pickMode: room.pickMode === 'host' ? 'roulette' : 'host',
                      })
                    }
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                      room.pickMode === 'roulette'
                        ? 'border-[#FFE066]/55 bg-[#FFE066]/15 text-[#FFE066]'
                        : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)] hover:text-white'
                    }`}
                  >
                    <Dices className="h-3.5 w-3.5" />
                    {room.pickMode === 'roulette' ? '양측 랜덤 룰렛' : '방장 지정 선곡'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSetRoomRule({
                        judgeMode: room.judgeMode === 'hard' ? 'standard' : 'hard',
                      })
                    }
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                      room.judgeMode === 'hard'
                        ? 'border-[#FF3B6B]/55 bg-[#FF1E56]/20 text-[#FF8CA8]'
                        : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)] hover:text-white'
                    }`}
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    {room.judgeMode === 'hard' ? 'HARD 판정' : 'STANDARD 판정'}
                  </button>
                </>
              )}
              <Button
                size="sm"
                variant="secondary"
                icon={<Copy className="h-3.5 w-3.5" />}
                onClick={() => copyInviteLink(room.code)}
              >
                초대 링크
              </Button>
              <Button
                size="sm"
                variant="danger"
                icon={<LogOut className="h-3.5 w-3.5" />}
                onClick={onLeaveRoom}
              >
                방 나가기
              </Button>
            </div>
          </div>
        </Card>

        {/* DJMAX Dual Battle Player Plates + Floating Emote Stamps */}
        <div className="grid gap-4 md:grid-cols-2">
          {[
            { slot: 'PLAYER 1 · HOST STAGE', player: room.players[0], accent: '#9B6CFF' },
            { slot: 'PLAYER 2 · CHALLENGER STAGE', player: room.players[1], accent: '#00D9FF' },
          ].map(({ slot, player, accent }) => {
            const plate = getPlateById(player?.plateId);
            const pTier = getTierByLp(player?.lp ?? 1050);
            const latestEmote = player
              ? [...emoteBursts].reverse().find((b) => b.clientId === player.clientId)
              : undefined;
            const emoteDef = latestEmote
              ? PVP_EMOTES.find((e) => e.id === latestEmote.emoteId)
              : undefined;

            return (
              <div
                key={slot}
                className="relative flex min-h-[184px] flex-col justify-between overflow-hidden rounded-3xl border-2 p-5 transition"
                style={{
                  background: player ? plate.gradient : 'var(--bv-panel)',
                  borderColor:
                    player && (player.ready || player.clientId === room.hostId)
                      ? '#2DE0A0'
                      : player
                        ? plate.borderColor
                        : 'var(--bv-border)',
                  boxShadow:
                    player && (player.ready || player.clientId === room.hostId)
                      ? '0 0 28px rgba(45,224,160,0.22)'
                      : undefined,
                }}
              >
                {/* Floating DJ Emote Stamp Bubble */}
                <AnimatePresence>
                  {emoteDef && latestEmote && (
                    <motion.div
                      key={latestEmote.id}
                      initial={{ opacity: 0, scale: 0.5, y: 16 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.8, y: -12 }}
                      className="pointer-events-none absolute right-5 top-12 z-20 inline-flex items-center gap-1.5 rounded-2xl border border-white/25 bg-black/85 px-3.5 py-2 text-xs font-black text-white shadow-2xl"
                    >
                      <span className="text-lg">{emoteDef.emoji}</span>
                      <span style={{ color: emoteDef.color }}>{emoteDef.label}</span>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="flex items-center justify-between text-xs">
                  <span className="font-display text-[10px] font-black tracking-widest" style={{ color: accent }}>
                    {slot}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {player && player.winsInRoom > 0 && (
                      <span className="rounded-full bg-[#00D9FF]/20 px-2 py-0.5 font-display text-[10px] font-black text-[#00D9FF]">
                        {player.winsInRoom} WIN
                      </span>
                    )}
                    {player && room.hostId === player.clientId && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#FFE066]/20 px-2.5 py-0.5 font-display text-[10px] font-black text-[#FFE066]">
                        <Crown className="h-3 w-3" /> HOST
                      </span>
                    )}
                    {player?.isBot && isHost && (
                      <button
                        type="button"
                        onClick={onRemoveAiBot}
                        title="AI 라이벌 내보내기"
                        className="rounded-lg bg-white/10 p-1 text-white/70 transition hover:bg-[#FF4F7D]/30 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {player ? (
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <div
                        className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl font-display text-xl font-black text-white shadow-lg"
                        style={{ background: pTier.tier.bgGradient }}
                      >
                        {player.isBot ? (
                          <Bot className="h-7 w-7 text-[#00D9FF]" />
                        ) : (
                          player.username.slice(0, 1).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold" style={{ color: plate.accentColor }}>
                          {player.title || '신입 비트러너'}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="truncate text-lg font-black text-white">
                            {player.username}
                          </span>
                          {player.clientId === myClientId && (
                            <span className="rounded bg-[#00D9FF]/20 px-1.5 py-0.5 font-display text-[10px] font-bold text-[#00D9FF]">
                              YOU
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                          <span
                            className="rounded px-2 py-0.5 font-display text-[10px] font-black"
                            style={{
                              backgroundColor: `${pTier.tier.color}24`,
                              color: pTier.tier.color,
                            }}
                          >
                            {pTier.divisionLabel} · {player.lp} LP
                          </span>
                          <span className="font-display text-white/65">Lv.{player.level}</span>
                        </div>
                      </div>
                    </div>

                    <div
                      className={`shrink-0 rounded-2xl px-4 py-2 font-display text-xs font-black tracking-wider ${
                        player.ready || player.clientId === room.hostId
                          ? 'bg-[#2DE0A0] text-[#071510] shadow-[0_0_20px_rgba(45,224,160,0.45)]'
                          : 'border border-white/15 bg-black/35 text-white/55'
                      }`}
                    >
                      {player.clientId === room.hostId
                        ? 'HOST READY'
                        : player.ready
                          ? 'READY!'
                          : 'STANDBY'}
                    </div>
                  </div>
                ) : (
                  <div className="my-auto space-y-3 py-2 text-center">
                    <p className="text-xs text-[var(--bv-text-muted)]">
                      상대 플레이어 대기 중 · 초대 코드{' '}
                      <strong className="font-display text-[#00D9FF]">{room.code}</strong>
                    </p>
                    {isHost && (
                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        {AI_RIVAL_PRESETS.map((bot) => (
                          <button
                            key={bot.id}
                            type="button"
                            onClick={() => {
                              sharedAudioEngine.playClickSfx(true);
                              onAddAiBot(bot.id);
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-[#00D9FF]/35 bg-[#00D9FF]/10 px-2.5 py-1.5 text-[11px] font-bold text-[#00D9FF] transition hover:bg-[#00D9FF]/22"
                          >
                            <Bot className="h-3.5 w-3.5" />
                            {bot.username.replace(' [AI]', '')} ({bot.targetAccuracyLabel})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {hasBot && player?.isBot && (
                  <div className="mt-2 text-[10px] text-white/55">
                    • 다른 실제 유저가 방에 입장하면 AI 라이벌은 자동으로 자리를 비워줍니다.
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* DJ Emote Quick Stamp Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-panel)] px-4 py-2.5">
          <span className="text-xs font-bold text-[var(--bv-text-muted)]">DJ 감정표현 스탬프</span>
          <div className="flex flex-wrap gap-1.5">
            {PVP_EMOTES.map((em) => (
              <button
                key={em.id}
                type="button"
                onClick={() => {
                  sharedAudioEngine.playClickSfx(false);
                  onSendEmote(em.id);
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-bold text-white transition hover:scale-105 hover:border-white/30 hover:bg-white/15 active:scale-95"
              >
                <span>{em.emoji}</span>
                <span className="hidden sm:inline">{em.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Stage Selection + Ready/Start + Chat */}
        <div className="grid gap-5 lg:grid-cols-3">
          <Card className="space-y-4 p-5 lg:col-span-2">
            {/* Active Stage Jacket Banner */}
            <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
              <div className="flex items-center gap-3.5">
                <div className="relative h-16 w-24 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-black/40">
                  {room.chart.thumbnailUrl ? (
                    <img
                      src={room.chart.thumbnailUrl}
                      alt={room.chart.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="bv-gradient-bg h-full w-full opacity-55" />
                  )}
                  <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 font-display text-[10px] font-black text-[#00D9FF]">
                    {room.chart.keyCount}K
                  </span>
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-[#C1A3FF]">
                    <span>{room.pickMode === 'roulette' ? 'HOST PICK (룰렛 후보 1)' : 'SELECTED STAGE'}</span>
                    <DifficultyBadge difficulty={room.chart.difficulty} />
                  </div>
                  <h2 className="truncate text-xl font-black text-[var(--bv-text)]">
                    {room.chart.title}
                  </h2>
                  <p className="truncate text-xs text-[var(--bv-text-muted)]">
                    {room.chart.artist} · {room.chart.bpm} BPM · 노트 {room.chart.noteCount}개
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!isHost ? (
                  <Button
                    size="lg"
                    variant={me?.ready ? 'secondary' : 'play'}
                    icon={<CheckCircle2 className="h-4 w-4" />}
                    onClick={() => {
                      sharedAudioEngine.playClickSfx(!me?.ready);
                      onToggleReady();
                    }}
                  >
                    {me?.ready ? '준비 해제' : 'READY!'}
                  </Button>
                ) : room.players.length < 2 ? (
                  <>
                    <Button
                      size="lg"
                      variant="play"
                      icon={<Bot className="h-4 w-4" />}
                      onClick={() => {
                        sharedAudioEngine.playMatchFoundSfx();
                        onStartMatch({ autoAddBot: true, botTier: selectedBotTier });
                      }}
                    >
                      AI 라이벌과 바로 시작
                    </Button>
                    <Button
                      size="lg"
                      variant="secondary"
                      icon={<Play className="h-4 w-4 fill-current" />}
                      onClick={() => {
                        pushToast(
                          'info',
                          '상대 플레이어 대기 중입니다',
                          '친구가 초대 코드로 입장한 뒤 시작하거나, [AI 라이벌과 바로 시작]을 눌러 즉시 대결할 수 있습니다!'
                        );
                      }}
                    >
                      2인 대기 중
                    </Button>
                  </>
                ) : (
                  <Button
                    size="lg"
                    variant={challengersReady ? 'play' : 'secondary'}
                    icon={<Play className="h-4 w-4 fill-current" />}
                    onClick={() => {
                      if (!challengersReady) {
                        pushToast(
                          'warning',
                          '상대방 준비 대기 중',
                          `${challenger?.username || '챌린저'}님이 READY 버튼을 누르면 즉시 시작됩니다!`
                        );
                        return;
                      }
                      sharedAudioEngine.playMatchFoundSfx();
                      onStartMatch();
                    }}
                  >
                    {challengersReady ? 'MATCH START' : '상대 READY 대기'}
                  </Button>
                )}
              </div>
            </div>

            {/* Challenger Pick Banner (Roulette / Suggestion) */}
            {room.guestChart && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#00D9FF]/35 bg-[#00D9FF]/8 px-3.5 py-2.5 text-xs">
                <div className="min-w-0">
                  <span className="font-display text-[10px] font-black text-[#00D9FF]">
                    {room.pickMode === 'roulette'
                      ? '🎲 CHALLENGER PICK (룰렛 후보 2 · 50% 확률 추첨)'
                      : '💡 챌린저 희망 선곡'}
                  </span>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2">
                    <strong className="truncate text-[var(--bv-text)]">{room.guestChart.title}</strong>
                    <DifficultyBadge difficulty={room.guestChart.difficulty} />
                    <span className="font-display text-[11px] text-[#00D9FF]">
                      {room.guestChart.keyCount}K · {room.guestChart.bpm} BPM
                    </span>
                  </div>
                </div>
                {isHost && room.pickMode === 'host' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onSelectChart(room.guestChart!)}
                  >
                    이 곡으로 채택
                  </Button>
                )}
              </div>
            )}

            {/* Track Selector (Both Host AND Guest can pick — Guest sets Roulette/Suggested track!) */}
            <div className="space-y-2.5 border-t border-[var(--bv-border)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-[var(--bv-text)]">
                  {isHost
                    ? '스테이지 선곡 브라우저'
                    : room.pickMode === 'roulette'
                      ? '내 룰렛 후보곡 선택 (50:50 랜덤 추첨)'
                      : '방장에게 희망곡 추천하기'}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['all', ...KEY_COUNT_OPTIONS] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setRoomKeyFilter(k)}
                      className={`rounded-lg px-2 py-1 font-display text-[10px] font-bold ${
                        roomKeyFilter === k
                          ? 'bg-[var(--bv-secondary-soft)] text-[var(--bv-secondary)]'
                          : 'bg-white/5 text-[var(--bv-text-muted)]'
                      }`}
                    >
                      {k === 'all' ? 'ALL' : `${k}K`}
                    </button>
                  ))}
                  <input
                    value={chartSearch}
                    onChange={(e) => setChartSearch(e.target.value)}
                    placeholder="곡 검색..."
                    className="w-36 rounded-lg border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-2.5 py-1 text-xs text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                  />
                </div>
              </div>

              <div className="grid max-h-56 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                {filteredCharts.map((c) => {
                  const active = isHost
                    ? c.id === room.chart.chartId
                    : c.id === room.guestChart?.chartId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={async () => {
                        sharedAudioEngine.playClickSfx(false);
                        const summary = await buildSummaryWithNotes(c);
                        if (isHost) onSelectChart(summary);
                        else onSuggestChart(summary);
                      }}
                      className={`flex items-center justify-between rounded-xl border p-2.5 text-left text-xs transition ${
                        active
                          ? 'border-[var(--bv-secondary)] bg-[var(--bv-secondary-soft)]'
                          : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] hover:border-white/25'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="truncate font-bold text-[var(--bv-text)]">{c.title}</div>
                        <div className="text-[10px] text-[var(--bv-text-subtle)]">
                          {c.keyCount}K · {c.bpm} BPM · {c.noteCount}노트
                        </div>
                      </div>
                      <DifficultyBadge difficulty={c.difficulty} />
                    </button>
                  );
                })}
              </div>
            </div>
          </Card>

          {/* Lobby Live Chat */}
          <Card className="flex h-[390px] flex-col p-4">
            <h3 className="text-xs font-bold text-[var(--bv-text)]">아레나 라운지 채팅</h3>
            <div className="my-2.5 flex-1 space-y-2 overflow-y-auto rounded-xl bg-black/30 p-3 text-xs">
              {room.chat.map((c) => (
                <div key={c.id} className="leading-relaxed">
                  {c.sender === 'SYSTEM' ? (
                    <span className="text-[11px] text-[#00D9FF]">• {c.text}</span>
                  ) : (
                    <>
                      <strong className="text-[var(--bv-text)]">{c.sender}: </strong>
                      <span className="text-[var(--bv-text-muted)]">{c.text}</span>
                    </>
                  )}
                </div>
              ))}
            </div>
            <div className="mb-2 flex flex-wrap gap-1">
              {PRESET_CHAT.map((msg) => (
                <button
                  key={msg}
                  type="button"
                  onClick={() => onSendChat(msg)}
                  className="rounded-lg bg-white/6 px-2 py-0.5 text-[10px] text-[var(--bv-text-muted)] transition hover:bg-white/15 hover:text-[var(--bv-text)]"
                >
                  {msg}
                </button>
              ))}
            </div>
            <form onSubmit={handleChatSubmit} className="flex gap-1.5">
              <input
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                placeholder="메시지 전송..."
                maxLength={140}
                className="min-w-0 flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-1.5 text-xs text-[var(--bv-text)] outline-none"
              />
              <Button size="icon" type="submit" aria-label="전송">
                <Send className="h-3.5 w-3.5" />
              </Button>
            </form>
          </Card>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW B: DJMAX ARENA MAIN HUB (LADDER MATCH / OPEN MATCH / TIERS & RECORDS)
  // =========================================================================
  return (
    <div className="space-y-6">
      {/* Arena Hero & Player DJ Plate Banner */}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="bv-panel relative flex flex-col justify-between overflow-hidden border-[var(--bv-border-strong)] p-6 lg:col-span-2">
          <div className="pointer-events-none absolute -right-12 -top-12 h-56 w-56 rounded-full bg-[#9B6CFF]/15 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-16 left-16 h-48 w-48 rounded-full bg-[#00D9FF]/12 blur-3xl" />

          <div className="relative z-10 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00D9FF]/45 bg-[#00D9FF]/15 px-3 py-1 font-display text-[11px] font-black tracking-wider text-[#00D9FF]">
                <Swords className="h-3.5 w-3.5" /> BEATVERSE ONLINE VERSUS ARENA
              </span>
              <Badge
                className={
                  connected
                    ? 'bg-[#2DE0A0]/15 text-[#2DE0A0]'
                    : 'bg-[#FF4F7D]/15 text-[#FF88A8]'
                }
              >
                {connected ? (
                  <>
                    <Wifi className="h-3 w-3" /> ONLINE {pingMs !== null ? `· ${pingMs}ms` : ''}
                  </>
                ) : (
                  <>
                    <WifiOff className="h-3 w-3" /> 재연결 중...
                  </>
                )}
              </Badge>
              <span className="rounded-full bg-white/6 px-2.5 py-1 text-[11px] font-semibold text-[var(--bv-text-muted)]">
                접속자 <strong className="text-white">{Math.max(1, onlineCount)}</strong>명 · 매칭 대기{' '}
                <strong className="text-[#00D9FF]">{queueCount}</strong>명
              </span>
            </div>

            <h1 className="text-2xl font-black tracking-tight text-[var(--bv-text)] sm:text-3xl">
              DJ ARENA · LADDER & OPEN MATCH
            </h1>
            <p className="max-w-2xl text-xs leading-relaxed text-[var(--bv-text-muted)] sm:text-sm">
              실시간 1:1 래더 승급전으로 티어를 올리거나 오픈 매치 대기실에서 양측 랜덤 룰렛·하드 판정 대결을
              즐기세요. 대기 상대가 없을 때도 4단계 AI 라이벌과 즉시 실전 대결이 가능합니다.
            </p>
          </div>

          {/* Arena Mode Tabs */}
          <div className="relative z-10 mt-5 flex flex-wrap gap-2">
            {(
              [
                { id: 'ladder', label: 'LADDER MATCH (래더 매치)', icon: Radar },
                { id: 'open', label: 'OPEN MATCH (오픈 대기실)', icon: Users },
                { id: 'records', label: 'TIERS & HISTORY (티어·전적)', icon: Trophy },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = arenaTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    sharedAudioEngine.playClickSfx(false);
                    setArenaTab(t.id);
                  }}
                  className={`inline-flex items-center gap-2 rounded-2xl border px-4 py-2.5 text-xs font-extrabold transition ${
                    active
                      ? 'bv-gradient-bg border-white/25 text-white shadow-[var(--bv-glow-primary)]'
                      : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)] hover:border-white/25 hover:text-[var(--bv-text)]'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* My DJ Battle Plate & Ladder Tier Card */}
        <div
          className="relative flex flex-col justify-between overflow-hidden rounded-3xl border-2 p-5"
          style={{
            background: myPlate.gradient,
            borderColor: myPlate.borderColor,
            boxShadow: `0 0 32px ${myTier.tier.glow}`,
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-bold" style={{ color: myPlate.accentColor }}>
                {myTitleLabel}
              </div>
              <div className="mt-0.5 text-xl font-black text-white">{effectiveName}</div>
              <div className="mt-1 font-display text-xs text-white/70">Lv.{profile.level}</div>
            </div>
            <div
              className="rounded-2xl px-3 py-2 text-right font-display shadow-lg"
              style={{ background: myTier.tier.bgGradient }}
            >
              <div className="text-[10px] font-extrabold text-white/75">LADDER TIER</div>
              <div className="text-sm font-black" style={{ color: myTier.tier.color }}>
                {myTier.divisionLabel}
              </div>
            </div>
          </div>

          <div className="my-4 space-y-1.5">
            <div className="flex justify-between text-xs">
              <span className="font-display font-black text-white">{formatNumber(ladderLp)} LP</span>
              <span className="text-[11px] text-white/70">
                {myTier.lpToNext > 0 ? `승급까지 ${myTier.lpToNext} LP` : 'TOP RANK'}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-black/45">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${myTier.progressPct}%`,
                  backgroundColor: myTier.tier.color,
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-black/35 p-2.5 text-center text-[11px]">
            <div>
              <div className="text-white/55">승리</div>
              <div className="font-display font-black text-[#2DE0A0]">{recordSummary.wins}</div>
            </div>
            <div>
              <div className="text-white/55">패배</div>
              <div className="font-display font-black text-[#FF7A9C]">{recordSummary.losses}</div>
            </div>
            <div>
              <div className="text-white/55">승률</div>
              <div className="font-display font-black text-[#00D9FF]">{recordSummary.winRate}%</div>
            </div>
            <div>
              <div className="text-white/55">연승</div>
              <div className="inline-flex items-center gap-0.5 font-display font-black text-[#FFE066]">
                <Flame className="h-3 w-3" />
                {recordSummary.streak}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* TAB 1: LADDER MATCH (Auto-Matchmaking + Instant AI Rivals) */}
      {arenaTab === 'ladder' && (
        <div className="grid gap-5 lg:grid-cols-5">
          {/* Quick Ladder Queue Radar Card */}
          <Card className="flex flex-col justify-between space-y-5 p-6 lg:col-span-3">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-display text-xs font-black tracking-wider text-[#C1A3FF]">
                  <Sparkles className="h-4 w-4" /> RANKED LADDER MATCHMAKING
                </span>
                {(!user || profile.isLocalGuest) && (
                  <input
                    value={nickname}
                    onChange={(e) => {
                      setNicknameEdited(true);
                      setNickname(e.target.value);
                    }}
                    maxLength={24}
                    placeholder="표시 닉네임"
                    className="w-36 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-2.5 py-1 text-xs text-[var(--bv-text)] outline-none"
                  />
                )}
              </div>
              <h2 className="text-xl font-extrabold text-[var(--bv-text)]">
                실시간 1:1 래더 매칭 탐색
              </h2>
              <p className="text-xs leading-relaxed text-[var(--bv-text-muted)]">
                선호 키 모드를 선택하고 매칭을 시작하면 대기 중인 온라인 플레이어와 즉시 매칭되며, 내 LP
                티어에 적합한 난이도의 스테이지가 자동 추첨됩니다.
              </p>
            </div>

            {/* Preferred Key Selector */}
            <div className="space-y-2">
              <span className="text-xs font-semibold text-[var(--bv-text-muted)]">선호 키 모드</span>
              <div className="grid grid-cols-5 gap-2">
                {(['all', ...KEY_COUNT_OPTIONS] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    disabled={isQueued}
                    onClick={() => setPreferredKeys(k)}
                    className={`rounded-xl border py-2.5 font-display text-xs font-black transition ${
                      preferredKeys === k
                        ? 'border-[#00D9FF] bg-[#00D9FF]/18 text-[#00D9FF] shadow-[0_0_18px_rgba(0,217,255,0.22)]'
                        : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] text-[var(--bv-text-muted)] hover:text-white'
                    }`}
                  >
                    {k === 'all' ? 'ALL' : `${k}K`}
                  </button>
                ))}
              </div>
            </div>

            {/* Active Radar / Launch Button */}
            {isQueued ? (
              <div className="space-y-4 rounded-2xl border border-[#00D9FF]/45 bg-[#00D9FF]/8 p-5 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border-2 border-[#00D9FF] bg-[#00D9FF]/15 shadow-[0_0_28px_rgba(0,217,255,0.4)]">
                  <Radar className="h-7 w-7 animate-spin text-[#00D9FF]" />
                </div>
                <div>
                  <div className="font-display text-lg font-black text-white">
                    상대 DJ 탐색 중... {String(Math.floor(queueElapsedSec / 60)).padStart(2, '0')}:
                    {String(queueElapsedSec % 60).padStart(2, '0')}
                  </div>
                  <p className="mt-1 text-xs text-[var(--bv-text-muted)]">
                    다른 탭(곡 목록·컬렉션·스킨)을 둘러보셔도 매칭이 잡히면 즉시 대전이 시작됩니다!
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2.5">
                  <Button
                    size="sm"
                    onClick={() => handleInstantAiLadder(selectedBotTier)}
                    icon={<Bot className="h-4 w-4" />}
                  >
                    기다리지 않고 AI 라이벌과 즉시 시작
                  </Button>
                  <Button size="sm" variant="danger" onClick={onLeaveQueue}>
                    매칭 취소
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                size="lg"
                disabled={!connected}
                className="h-14 w-full text-base font-black tracking-wide"
                icon={<Swords className="h-5 w-5" />}
                onClick={handleStartLadderQueue}
              >
                {connected ? 'LADDER MATCH 시작 (실시간 매칭)' : '대전 서버 연결 대기 중...'}
              </Button>
            )}
          </Card>

          {/* Instant AI Rival Challenge Card */}
          <Card className="flex flex-col justify-between space-y-4 p-6 lg:col-span-2">
            <div>
              <span className="inline-flex items-center gap-1.5 font-display text-[11px] font-black tracking-wider text-[#00D9FF]">
                <Bot className="h-4 w-4" /> AI RIVAL ARENA
              </span>
              <h2 className="mt-1 text-lg font-extrabold text-[var(--bv-text)]">
                AI 라이벌 즉시 랭크전
              </h2>
              <p className="mt-1 text-xs text-[var(--bv-text-muted)]">
                접속 중인 상대가 없어도 티어별 AI DJ와 실시간 페이스메이커 대결 및 LP 승급전을 바로 플레이할 수
                있습니다.
              </p>
            </div>

            <div className="space-y-2">
              {AI_RIVAL_PRESETS.map((bot) => {
                const bTier = getTierByLp(bot.lp);
                const active = selectedBotTier === bot.id;
                return (
                  <button
                    key={bot.id}
                    type="button"
                    onClick={() => setSelectedBotTier(bot.id)}
                    className={`flex w-full items-center justify-between rounded-2xl border p-3 text-left transition ${
                      active
                        ? 'border-[#00D9FF] bg-[#00D9FF]/12'
                        : 'border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] hover:border-white/25'
                    }`}
                  >
                    <div className="min-w-0 pr-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-black text-[var(--bv-text)]">
                          {bot.username}
                        </span>
                        <span
                          className="rounded px-1.5 py-0.5 font-display text-[9px] font-black"
                          style={{
                            backgroundColor: `${bTier.tier.color}24`,
                            color: bTier.tier.color,
                          }}
                        >
                          {bTier.tier.name}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-[var(--bv-text-muted)]">
                        {bot.description}
                      </div>
                    </div>
                    <span className="shrink-0 font-display text-xs font-bold text-[#00D9FF]">
                      {bot.targetAccuracyLabel}
                    </span>
                  </button>
                );
              })}
            </div>

            <Button
              variant="secondary"
              disabled={!connected}
              className="w-full"
              icon={<Play className="h-4 w-4 fill-current" />}
              onClick={() => handleInstantAiLadder(selectedBotTier)}
            >
              선택한 AI 라이벌과 즉시 대전
            </Button>
          </Card>
        </div>
      )}

      {/* TAB 2: OPEN MATCH (Create Custom Room / Invite Code / Room List) */}
      {arenaTab === 'open' && (
        <div className="space-y-6">
          <div className="grid gap-5 lg:grid-cols-2">
            {/* Create Open Room */}
            <Card className="space-y-4 p-6">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-[var(--bv-text)]">
                <Plus className="h-4 w-4 text-[var(--bv-primary)]" />
                오픈 매치 방 만들기
              </h2>
              <form onSubmit={handleCreate} className="space-y-3.5 text-xs">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[var(--bv-text-muted)]">표시 닉네임</span>
                    <input
                      value={effectiveName}
                      disabled={Boolean(user && !profile.isLocalGuest)}
                      onChange={(e) => {
                        setNicknameEdited(true);
                        setNickname(e.target.value);
                      }}
                      maxLength={24}
                      className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)] disabled:opacity-70"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[var(--bv-text-muted)]">방 제목</span>
                    <input
                      value={roomName}
                      onChange={(e) => setRoomName(e.target.value)}
                      placeholder="예: 4K 룰렛 매치 한 판!"
                      maxLength={48}
                      className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[var(--bv-text-muted)]">초기 스테이지 선곡</span>
                  <select
                    value={selectedChartId}
                    onChange={(e) => setSelectedChartId(e.target.value)}
                    className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2.5 text-xs text-[var(--bv-text)] outline-none"
                  >
                    {pvpEligibleCharts.slice(0, 48).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title} — {c.difficulty.toUpperCase()} ({c.keyCount}K · {c.bpm} BPM)
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <span className="text-[var(--bv-text-muted)]">선곡 방식</span>
                    <div className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--bv-bg-elevated)] p-1">
                      <button
                        type="button"
                        onClick={() => setCreatePickMode('host')}
                        className={`rounded-lg py-1.5 font-bold ${
                          createPickMode === 'host'
                            ? 'bg-[var(--bv-primary)] text-white'
                            : 'text-[var(--bv-text-muted)]'
                        }`}
                      >
                        방장 선곡
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreatePickMode('roulette')}
                        className={`rounded-lg py-1.5 font-bold ${
                          createPickMode === 'roulette'
                            ? 'bg-[var(--bv-primary)] text-white'
                            : 'text-[var(--bv-text-muted)]'
                        }`}
                      >
                        랜덤 룰렛
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[var(--bv-text-muted)]">판정 난이도</span>
                    <div className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--bv-bg-elevated)] p-1">
                      <button
                        type="button"
                        onClick={() => setCreateJudgeMode('standard')}
                        className={`rounded-lg py-1.5 font-bold ${
                          createJudgeMode === 'standard'
                            ? 'bg-[#00D9FF]/25 text-[#00D9FF]'
                            : 'text-[var(--bv-text-muted)]'
                        }`}
                      >
                        STANDARD
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreateJudgeMode('hard')}
                        className={`rounded-lg py-1.5 font-bold ${
                          createJudgeMode === 'hard'
                            ? 'bg-[#FF1E56]/25 text-[#FF8CA8]'
                            : 'text-[var(--bv-text-muted)]'
                        }`}
                      >
                        HARD 판정
                      </button>
                    </div>
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2 pt-1 text-[var(--bv-text-muted)]">
                  <input
                    type="checkbox"
                    checked={isPublic}
                    onChange={(e) => setIsPublic(e.target.checked)}
                    className="accent-[#9B6CFF]"
                  />
                  공개 대기실 목록에 표시 (해제 시 6자리 초대 코드 전용 비공개 방)
                </label>

                <Button
                  type="submit"
                  loading={creatingRoom}
                  disabled={!connected || creatingRoom}
                  className="w-full"
                  icon={<Plus className="h-4 w-4" />}
                >
                  오픈 매치 방 생성
                </Button>
              </form>
            </Card>

            {/* Join by 6-digit Code */}
            <Card className="flex flex-col justify-between space-y-4 p-6">
              <div className="space-y-3">
                <h2 className="flex items-center gap-2 text-base font-extrabold text-[var(--bv-text)]">
                  <Swords className="h-4 w-4 text-[#00D9FF]" />
                  6자리 초대 코드로 바로 입장
                </h2>
                <p className="text-xs leading-relaxed text-[var(--bv-text-muted)]">
                  친구가 공유한 초대 코드를 입력하면 비공개 커스텀 방에도 즉시 합류할 수 있습니다.
                </p>
                <form onSubmit={handleJoinByCode} className="flex gap-2 pt-2">
                  <input
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="예: BV7K9Q"
                    maxLength={8}
                    className="flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-4 py-3 font-display text-base font-bold uppercase tracking-widest text-[var(--bv-text)] outline-none focus:border-[var(--bv-secondary)]"
                  />
                  <Button type="submit" size="lg" disabled={!connected}>
                    입장
                  </Button>
                </form>
              </div>

              <div className="space-y-2 rounded-2xl bg-[var(--bv-bg-elevated)] p-4 text-xs text-[var(--bv-text-muted)]">
                <div className="flex items-center gap-1.5 font-bold text-[var(--bv-text)]">
                  <Activity className="h-3.5 w-3.5 text-[#00D9FF]" /> DJ ARENA 핵심 기능
                </div>
                <ul className="space-y-1 text-[11px]">
                  <li>• <strong>동기화 VS 로딩 배리어</strong>: 양측 영상·채보 로딩이 모두 완료된 뒤 동시에 3-2-1 카운트다운이 시작됩니다.</li>
                  <li>• <strong>양측 랜덤 룰렛</strong>: 방장과 도전자가 각자 1곡씩 고르면 50:50 슬롯 추첨으로 대전 곡이 결정됩니다.</li>
                  <li>• <strong>끊김 자동 복구</strong>: 일시적인 모바일/와이파이 전환 시 7초 이내 세션을 자동 복구합니다.</li>
                </ul>
              </div>
            </Card>
          </div>

          {/* Public Open Match Rooms */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-[var(--bv-text)]">
                <Users className="h-4 w-4 text-[var(--bv-secondary)]" />
                실시간 오픈 매치 방 목록 ({publicRooms.length})
              </h2>
              <Button
                size="sm"
                variant="ghost"
                icon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={onRefreshRooms}
              >
                목록 새로고침
              </Button>
            </div>

            {publicRooms.length === 0 ? (
              <Card className="p-10 text-center text-sm text-[var(--bv-text-muted)]">
                현재 열려 있는 공개 방이 없습니다. 새 오픈 매치 방을 만들거나 래더 매치를 시작해 보세요!
              </Card>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {publicRooms.map((r) => {
                  const joinable = r.status === 'lobby' && (r.playerCount < r.maxPlayers || r.hasBot);
                  const hostTier = getTierByLp(r.hostLp || 1050);
                  return (
                    <Card key={r.id} hoverable={joinable} className="flex flex-col justify-between gap-3 p-4">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-xs font-black text-[#00D9FF]">
                            #{r.code}
                          </span>
                          <div className="flex items-center gap-1">
                            {r.pickMode === 'roulette' && (
                              <Badge className="bg-[#FFE066]/15 text-[#FFE066]">룰렛</Badge>
                            )}
                            {r.judgeMode === 'hard' && (
                              <Badge className="bg-[#FF1E56]/20 text-[#FF8CA8]">HARD</Badge>
                            )}
                            <Badge
                              className={
                                joinable
                                  ? 'bg-[#2DE0A0]/15 text-[#2DE0A0]'
                                  : 'bg-[#FFBE3B]/15 text-[#FFBE3B]'
                              }
                            >
                              {r.status === 'playing'
                                ? '대전 중'
                                : joinable
                                  ? r.hasBot
                                    ? '1/2 (AI 대기)'
                                    : `${r.playerCount}/${r.maxPlayers} 입장 가능`
                                  : '정원 마감'}
                            </Badge>
                          </div>
                        </div>
                        <h3 className="mt-2 truncate text-sm font-extrabold text-[var(--bv-text)]">
                          {r.name}
                        </h3>
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--bv-text-muted)]">
                          <span>방장: {r.hostName}</span>
                          <span
                            className="rounded px-1.5 py-0.5 font-display text-[9px] font-black"
                            style={{
                              backgroundColor: `${hostTier.tier.color}22`,
                              color: hostTier.tier.color,
                            }}
                          >
                            {hostTier.tier.shortLabel}
                          </span>
                        </p>
                      </div>

                      <div className="rounded-xl bg-[var(--bv-bg-elevated)] p-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold text-[var(--bv-text)]">
                            {r.chartTitle}
                          </span>
                          <DifficultyBadge difficulty={r.difficulty} />
                        </div>
                        <div className="mt-1 font-display text-[10px] text-[var(--bv-text-subtle)]">
                          {r.keyCount}K · {r.bpm} BPM
                        </div>
                      </div>

                      <Button
                        size="sm"
                        variant={joinable ? 'primary' : 'secondary'}
                        disabled={!connected || !joinable}
                        onClick={() =>
                          onJoinRoom({
                            roomId: r.id,
                            username: effectiveName,
                            level: profile.level,
                            lp: ladderLp,
                            title: myTitleLabel,
                            plateId: myPlateId,
                          })
                        }
                      >
                        {joinable ? '방 입장하기' : '관전/입장 대기'}
                      </Button>
                    </Card>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: LADDER TIER ROADMAP & MATCH HISTORY */}
      {arenaTab === 'records' && (
        <div className="space-y-6">
          {/* 8-Tier Ladder Roadmap */}
          <Card className="space-y-4 p-6">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-[var(--bv-text)]">
              <Crown className="h-4 w-4 text-[#FFE066]" />
              DJ ARENA 래더 티어 시스템
            </h2>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
              {PVP_TIERS.map((t) => {
                const isCurrent = myTier.tier.id === t.id;
                return (
                  <div
                    key={t.id}
                    className={`rounded-2xl border p-3 text-center transition ${
                      isCurrent ? 'scale-[1.03]' : 'opacity-80'
                    }`}
                    style={{
                      background: isCurrent ? t.bgGradient : 'var(--bv-bg-elevated)',
                      borderColor: isCurrent ? t.color : 'var(--bv-border)',
                      boxShadow: isCurrent ? `0 0 22px ${t.glow}` : undefined,
                    }}
                  >
                    <div className="font-display text-xs font-black" style={{ color: t.color }}>
                      {t.name}
                    </div>
                    <div className="mt-1 font-display text-[10px] text-white/75">
                      {t.minLp}+ LP
                    </div>
                    {isCurrent && (
                      <div className="mt-1.5 rounded-full bg-white/15 py-0.5 font-display text-[9px] font-black text-white">
                        현재 티어
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Match History List */}
          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-[var(--bv-text)]">
              <History className="h-4 w-4 text-[#00D9FF]" />
              최근 1:1 대전 기록 ({history.length})
            </h2>
            {history.length === 0 ? (
              <Card className="p-10 text-center text-sm text-[var(--bv-text-muted)]">
                아직 PvP 대전 기록이 없습니다. 래더 매치 또는 오픈 매치를 플레이하면 LP 변동과 상세 결과가 기록됩니다!
              </Card>
            ) : (
              <Card className="divide-y divide-[var(--bv-border)] overflow-hidden p-0">
                {history.slice(0, 20).map((h) => (
                  <div
                    key={h.matchId}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`w-14 rounded-xl py-1 text-center font-display text-[11px] font-black ${
                          h.outcome === 'win'
                            ? 'bg-[#2DE0A0]/20 text-[#2DE0A0]'
                            : h.outcome === 'loss'
                              ? 'bg-[#FF4F7D]/20 text-[#FF7A9C]'
                              : 'bg-[#FFBE3B]/20 text-[#FFBE3B]'
                        }`}
                      >
                        {h.outcome === 'win' ? 'WIN' : h.outcome === 'loss' ? 'LOSE' : 'DRAW'}
                      </span>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-[var(--bv-text)]">{h.chartTitle}</span>
                          <DifficultyBadge difficulty={h.difficulty} />
                          {h.mode === 'ladder' && (
                            <span className="rounded bg-[#9B6CFF]/20 px-1.5 py-0.5 font-display text-[9px] font-bold text-[#C1A3FF]">
                              LADDER
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[var(--bv-text-muted)]">
                          vs <strong>{h.opponentName}</strong> · {formatRelativeDate(h.playedAt)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      {typeof h.lpDelta === 'number' && (
                        <span
                          className={`font-display text-xs font-black ${
                            h.lpDelta >= 0 ? 'text-[#2DE0A0]' : 'text-[#FF7A9C]'
                          }`}
                        >
                          {h.lpDelta >= 0 ? `+${h.lpDelta}` : h.lpDelta} LP
                        </span>
                      )}
                      <div className="font-display text-xs font-bold">
                        <span className="text-[var(--bv-text)]">{formatNumber(h.myScore)}</span>
                        <span className="mx-1.5 text-[var(--bv-text-subtle)]">:</span>
                        <span className="text-[var(--bv-text-muted)]">
                          {formatNumber(h.opponentScore)}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </Card>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
