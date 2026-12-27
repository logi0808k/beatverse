import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Copy,
  Crown,
  Globe,
  Lock,
  LogOut,
  Play,
  Plus,
  RefreshCw,
  Send,
  Swords,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { formatNumber, formatRelativeDate } from '../lib/utils';
import type { Chart } from '../types/game';
import type {
  PvpChartSummary,
  PvpLocalRecord,
  PvpPublicRoomSummary,
  PvpRoomState,
} from '../types/pvp';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Badge, DifficultyBadge } from '../components/ui/Badge';

const PRESET_CHAT = ['안녕하세요!', '준비됐습니다!', '화이팅!', 'GG!', '한 판 더!'];

function toChartSummary(c: Chart): PvpChartSummary {
  return {
    chartId: c.id,
    title: c.title,
    artist: c.song?.artist || c.creatorName,
    difficulty: c.difficulty,
    keyCount: c.keyCount,
    bpm: c.bpm,
    noteCount: c.noteCount,
    thumbnailUrl: c.thumbnailUrl,
  };
}

export function PvpPage({
  charts,
  connected,
  myClientId,
  room,
  publicRooms,
  history,
  initialInviteCode,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onSelectChart,
  onToggleReady,
  onStartMatch,
  onRefreshRooms,
  onSendChat,
}: {
  charts: Chart[];
  connected: boolean;
  myClientId: string | null;
  room: PvpRoomState | null;
  publicRooms: PvpPublicRoomSummary[];
  history: PvpLocalRecord[];
  initialInviteCode?: string | null;
  onCreateRoom: (opts: {
    roomName: string;
    isPublic: boolean;
    username: string;
    level: number;
    chart: PvpChartSummary;
  }) => void;
  onJoinRoom: (opts: { code?: string; roomId?: string; username: string; level: number }) => void;
  onLeaveRoom: () => void;
  onSelectChart: (chart: PvpChartSummary) => void;
  onToggleReady: () => void;
  onStartMatch: () => void;
  onRefreshRooms: () => void;
  onSendChat: (text: string) => void;
}) {
  const { profile } = useAuth();
  const { pushToast } = useToast();

  // Only allow built-in or published community charts in PvP (local drafts cannot be loaded by opponent)
  const pvpEligibleCharts = useMemo(
    () => charts.filter((c) => !c.id.startsWith('draft_')),
    [charts]
  );

  const defaultChart =
    pvpEligibleCharts.find((c) => c.keyCount === 4 && c.difficulty === 'normal') ??
    pvpEligibleCharts[0];
  const [nickname, setNickname] = useState(profile.username);
  const [nicknameEdited, setNicknameEdited] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [selectedChartId, setSelectedChartId] = useState(defaultChart?.id ?? '');
  const [joinCode, setJoinCode] = useState(initialInviteCode ?? '');
  const [chatText, setChatText] = useState('');
  const [chartSearch, setChartSearch] = useState('');

  useEffect(() => {
    if (initialInviteCode) setJoinCode(initialInviteCode);
  }, [initialInviteCode]);

  useEffect(() => {
    if (!nicknameEdited && profile.username) {
      setNickname(profile.username);
    }
  }, [nicknameEdited, profile.username]);

  useEffect(() => {
    if (!selectedChartId && defaultChart?.id) {
      setSelectedChartId(defaultChart.id);
    }
  }, [defaultChart?.id, selectedChartId]);

  const recordSummary = useMemo(() => {
    const wins = history.filter((h) => h.outcome === 'win').length;
    const losses = history.filter((h) => h.outcome === 'loss').length;
    const draws = history.filter((h) => h.outcome === 'draw').length;
    return { wins, losses, draws };
  }, [history]);

  const filteredCharts = useMemo(() => {
    const q = chartSearch.trim().toLowerCase();
    if (!q) return pvpEligibleCharts.slice(0, 28);
    return pvpEligibleCharts
      .filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          (c.song?.artist || '').toLowerCase().includes(q) ||
          `${c.keyCount}k`.includes(q)
      )
      .slice(0, 28);
  }, [chartSearch, pvpEligibleCharts]);

  const effectiveName = nickname.trim() || profile.username || 'Player';

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    const chosen = pvpEligibleCharts.find((c) => c.id === selectedChartId) ?? defaultChart;
    if (!chosen) return;
    onCreateRoom({
      roomName: roomName.trim() || `${effectiveName}의 1:1 대전 방`,
      isPublic,
      username: effectiveName,
      level: profile.level,
      chart: toChartSummary(chosen),
    });
  };

  const handleJoinByCode = (e: FormEvent) => {
    e.preventDefault();
    const clean = joinCode.trim().toUpperCase();
    if (clean.length < 4) {
      pushToast('warning', '초대 코드를 입력해 주세요', '6자리 방 코드를 입력하면 바로 입장합니다.');
      return;
    }
    onJoinRoom({ code: clean, username: effectiveName, level: profile.level });
  };

  const copyInviteLink = (code: string) => {
    const url = `${window.location.origin}/#/pvp/${code}`;
    navigator.clipboard
      ?.writeText(url)
      .then(() => pushToast('success', '초대 링크 복사 완료', `코드 ${code} · 친구에게 공유하세요!`))
      .catch(() => pushToast('info', `초대 코드: ${code}`, url));
  };

  const handleChatSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!chatText.trim()) return;
    onSendChat(chatText.trim());
    setChatText('');
  };

  // =========================================================================
  // VIEW A: WAITING ROOM (Inside an active room)
  // =========================================================================
  if (room && myClientId) {
    const isHost = room.hostId === myClientId;
    const me = room.players.find((p) => p.clientId === myClientId);
    const opponent = room.players.find((p) => p.clientId !== myClientId);
    const bothReady = room.players.length === 2 && room.players.every((p) => p.ready);

    return (
      <div className="space-y-6">
        {/* Room Header */}
        <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="bg-[#00D9FF]/15 text-[#00D9FF]">
                <Swords className="h-3 w-3" /> 1:1 PvP 대기실
              </Badge>
              <Badge className="bg-white/8 text-[var(--bv-text-muted)]">
                {room.isPublic ? (
                  <>
                    <Globe className="h-3 w-3" /> 공개 방
                  </>
                ) : (
                  <>
                    <Lock className="h-3 w-3" /> 비공개 방
                  </>
                )}
              </Badge>
              <span className="rounded-lg border border-[#9B6CFF]/40 bg-[#9B6CFF]/15 px-2.5 py-0.5 font-display text-xs font-extrabold tracking-widest text-[#D2BAFF]">
                CODE: {room.code}
              </span>
            </div>
            <h1 className="mt-2 text-2xl font-black text-[var(--bv-text)]">{room.name}</h1>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              icon={<Copy className="h-3.5 w-3.5" />}
              onClick={() => copyInviteLink(room.code)}
            >
              초대 링크 복사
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
        </Card>

        {/* VS Player Slots */}
        <div className="grid gap-4 md:grid-cols-2">
          {[
            { slot: 'PLAYER 1 (HOST)', player: room.players[0], accent: '#9B6CFF' },
            { slot: 'PLAYER 2 (CHALLENGER)', player: room.players[1], accent: '#00D9FF' },
          ].map(({ slot, player, accent }, idx) => (
            <Card
              key={slot}
              className="relative flex min-h-[150px] flex-col justify-between p-5"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-display text-[10px] font-bold tracking-wider" style={{ color: accent }}>
                  {slot}
                </span>
                {player && room.hostId === player.clientId && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FFE066]/15 px-2 py-0.5 text-[10px] font-bold text-[#FFE066]">
                    <Crown className="h-3 w-3" /> 방장
                  </span>
                )}
              </div>

              {player ? (
                <div className="mt-3 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div
                      className="flex h-12 w-12 items-center justify-center rounded-2xl text-lg font-black text-white"
                      style={{
                        background:
                          idx === 0
                            ? 'linear-gradient(135deg,#9B6CFF,#6D5DFC)'
                            : 'linear-gradient(135deg,#00D9FF,#2DE0A0)',
                      }}
                    >
                      {player.username.slice(0, 1).toUpperCase()}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 text-base font-extrabold text-[var(--bv-text)]">
                        {player.username}
                        {player.clientId === myClientId && (
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-[#00D9FF]">
                            나
                          </span>
                        )}
                      </div>
                      <div className="font-display text-xs text-[var(--bv-text-muted)]">
                        Lv.{player.level}
                      </div>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 font-display text-xs font-extrabold ${
                      player.ready
                        ? 'bg-[#2DE0A0]/20 text-[#2DE0A0]'
                        : 'bg-white/6 text-[var(--bv-text-subtle)]'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {player.ready ? 'READY' : '대기 중'}
                  </span>
                </div>
              ) : (
                <div className="my-auto py-4 text-center text-xs text-[var(--bv-text-muted)]">
                  상대 플레이어 입장을 기다리는 중...
                  <div className="mt-1 text-[11px] text-[var(--bv-text-subtle)]">
                    초대 코드 <strong className="font-display text-[#00D9FF]">{room.code}</strong>를
                    공유하거나 새 탭에서 입장해 테스트할 수 있습니다.
                  </div>
                </div>
              )}
            </Card>
          ))}
        </div>

        {/* Selected Song + Ready/Start Controls + Lobby Chat */}
        <div className="grid gap-5 lg:grid-cols-3">
          <Card className="space-y-4 p-5 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[var(--bv-text-subtle)]">현재 선택된 대전 곡</div>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-extrabold text-[var(--bv-text)]">{room.chart.title}</h2>
                  <DifficultyBadge difficulty={room.chart.difficulty} />
                  <span className="font-display text-xs font-bold text-[#00D9FF]">
                    {room.chart.keyCount}K · {room.chart.bpm} BPM
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[var(--bv-text-muted)]">
                  {room.chart.artist} · 노트 {room.chart.noteCount}개
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  size="lg"
                  variant={me?.ready ? 'secondary' : 'outline'}
                  icon={<CheckCircle2 className="h-4 w-4" />}
                  onClick={onToggleReady}
                >
                  {me?.ready ? '준비 취소' : '준비 완료 (READY)'}
                </Button>
                {isHost && (
                  <Button
                    size="lg"
                    disabled={!bothReady}
                    icon={<Play className="h-4 w-4 fill-current" />}
                    onClick={onStartMatch}
                  >
                    대전 시작
                  </Button>
                )}
              </div>
            </div>

            {isHost ? (
              <div className="space-y-2.5 border-t border-[var(--bv-border)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[var(--bv-text)]">방장 곡 / 난이도 변경</span>
                  <input
                    value={chartSearch}
                    onChange={(e) => setChartSearch(e.target.value)}
                    placeholder="곡 제목 / 4K / 8K 검색..."
                    className="rounded-lg border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-2.5 py-1 text-xs text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                  />
                </div>
                <div className="grid max-h-56 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                  {filteredCharts.map((c) => {
                    const active = c.id === room.chart.chartId;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => onSelectChart(toChartSummary(c))}
                        className={`flex items-center justify-between rounded-xl border p-2.5 text-left text-xs transition ${
                          active
                            ? 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)]'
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
            ) : (
              <p className="border-t border-[var(--bv-border)] pt-3 text-xs text-[var(--bv-text-muted)]">
                방장이 곡을 선택하고 양측 모두 READY가 되면 대전이 동시에 시작됩니다.
              </p>
            )}
          </Card>

          {/* Lobby Quick Chat */}
          <Card className="flex h-[340px] flex-col p-4">
            <h3 className="text-xs font-bold text-[var(--bv-text)]">대기실 채팅</h3>
            <div className="my-2.5 flex-1 space-y-2 overflow-y-auto rounded-xl bg-black/25 p-3 text-xs">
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
                placeholder="메시지 입력..."
                maxLength={140}
                className="min-w-0 flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-1.5 text-xs text-[var(--bv-text)] outline-none"
              />
              <Button size="icon" type="submit" aria-label="전송">
                <Send className="h-3.5 w-3.5" />
              </Button>
            </form>
          </Card>
        </div>

        {!opponent && (
          <div className="text-center text-xs text-[var(--bv-text-subtle)]">
            팁: 혼자 테스트할 때는 다른 브라우저 탭에서{' '}
            <code className="text-[#00D9FF]">{`${window.location.origin}/#/pvp/${room.code}`}</code>
            를 열어 2인 대전을 바로 체험해 볼 수 있습니다!
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // VIEW B: LOBBY BROWSER (Create / Join / Public Rooms / Record)
  // =========================================================================
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="flex items-center gap-2 text-2xl font-extrabold text-[var(--bv-text)]">
              <Swords className="h-6 w-6 text-[#00D9FF]" />
              실시간 1:1 PvP 대전
            </h1>
            <Badge
              className={
                connected
                  ? 'bg-[#2DE0A0]/15 text-[#2DE0A0]'
                  : 'bg-[#FF4F7D]/15 text-[#FF88A8]'
              }
            >
              {connected ? (
                <>
                  <Wifi className="h-3 w-3" /> 서버 연결됨
                </>
              ) : (
                <>
                  <WifiOff className="h-3 w-3" /> 연결 중...
                </>
              )}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-[var(--bv-text-muted)]">
            방을 만들거나 6자리 초대 코드로 입장해 다른 플레이어와 실시간 점수를 겨루세요.
          </p>
        </div>

        <div className="flex items-center gap-3 rounded-2xl border border-[var(--bv-border)] bg-[var(--bv-panel)] px-4 py-2.5 text-xs">
          <span className="text-[var(--bv-text-muted)]">내 PvP 전적</span>
          <span className="font-display font-bold text-[#2DE0A0]">{recordSummary.wins}승</span>
          <span className="font-display font-bold text-[#FF4F7D]">{recordSummary.losses}패</span>
          <span className="font-display font-bold text-[#FFBE3B]">{recordSummary.draws}무</span>
        </div>
      </div>

      {/* Player Nickname + Create & Join Cards */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Create Room */}
        <Card className="space-y-4 p-6">
          <h2 className="flex items-center gap-2 text-base font-bold text-[var(--bv-text)]">
            <Plus className="h-4 w-4 text-[var(--bv-primary)]" />
            새 대전 방 만들기
          </h2>
          <form onSubmit={handleCreate} className="space-y-3.5 text-xs">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[var(--bv-text-muted)]">표시 닉네임</span>
                <input
                  value={nickname}
                  onChange={(e) => {
                    setNicknameEdited(true);
                    setNickname(e.target.value);
                  }}
                  maxLength={24}
                  className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[var(--bv-text-muted)]">방 제목</span>
                <input
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder="예: 4K 한 판 하실 분!"
                  maxLength={48}
                  className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2 text-sm text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[var(--bv-text-muted)]">초기 대전 곡</span>
              <select
                value={selectedChartId}
                onChange={(e) => setSelectedChartId(e.target.value)}
                className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-2.5 text-xs text-[var(--bv-text)] outline-none"
              >
                {pvpEligibleCharts.slice(0, 40).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title} — {c.difficulty.toUpperCase()} ({c.keyCount}K · {c.bpm} BPM)
                  </option>
                ))}
              </select>
            </label>

            <div className="flex items-center justify-between pt-1">
              <label className="flex cursor-pointer items-center gap-2 text-[var(--bv-text-muted)]">
                <input
                  type="checkbox"
                  checked={isPublic}
                  onChange={(e) => setIsPublic(e.target.checked)}
                  className="accent-[#9B6CFF]"
                />
                공개 방 목록에 표시 (체크 해제 시 초대 코드로만 입장)
              </label>
            </div>

            <Button type="submit" disabled={!connected} className="w-full" icon={<Plus className="h-4 w-4" />}>
              대전 방 생성
            </Button>
          </form>
        </Card>

        {/* Join by Invite Code */}
        <Card className="flex flex-col justify-between space-y-4 p-6">
          <div className="space-y-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-[var(--bv-text)]">
              <Swords className="h-4 w-4 text-[#00D9FF]" />
              초대 코드로 바로 입장
            </h2>
            <p className="text-xs leading-relaxed text-[var(--bv-text-muted)]">
              친구가 공유한 6자리 초대 코드를 입력하면 비공개 방에도 즉시 입장할 수 있습니다.
            </p>
            <form onSubmit={handleJoinByCode} className="flex gap-2 pt-2">
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="예: BV7K9Q"
                maxLength={8}
                className="flex-1 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-4 py-3 font-display text-base font-bold tracking-widest uppercase text-[var(--bv-text)] outline-none focus:border-[var(--bv-secondary)]"
              />
              <Button type="submit" size="lg" disabled={!connected}>
                입장
              </Button>
            </form>
          </div>

          <div className="rounded-2xl bg-[var(--bv-bg-elevated)] p-4 text-xs text-[var(--bv-text-muted)]">
            <strong className="text-[var(--bv-text)]">대전 규칙 안내</strong>
            <ul className="mt-1.5 space-y-1 text-[11px]">
              <li>• 두 플레이어가 같은 곡을 동시에 시작하며 실시간 점수 게이지가 동기화됩니다.</li>
              <li>• 최종 점수는 판정 횟수(PERFECT/GOOD/OFFBEAT/MISS)를 서버가 재검증해 승패를 결정합니다.</li>
              <li>• 대전 중 이탈하거나 기권하면 상대방이 승리합니다.</li>
            </ul>
          </div>
        </Card>
      </div>

      {/* Public Rooms List */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-bold text-[var(--bv-text)]">
            <Users className="h-4 w-4 text-[var(--bv-secondary)]" />
            공개 대전 방 목록 ({publicRooms.length})
          </h2>
          <Button
            size="sm"
            variant="ghost"
            icon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={onRefreshRooms}
          >
            새로고침
          </Button>
        </div>

        {publicRooms.length === 0 ? (
          <Card className="p-10 text-center text-sm text-[var(--bv-text-muted)]">
            현재 열려 있는 공개 대전 방이 없습니다. 위에서 새 대전 방을 만들어 보세요!
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {publicRooms.map((r) => {
              const joinable = r.status === 'lobby' && r.playerCount < r.maxPlayers;
              return (
                <Card key={r.id} className="flex flex-col justify-between gap-3 p-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-xs font-bold text-[#00D9FF]">
                        #{r.code}
                      </span>
                      <Badge
                        className={
                          joinable
                            ? 'bg-[#2DE0A0]/15 text-[#2DE0A0]'
                            : 'bg-[#FFBE3B]/15 text-[#FFBE3B]'
                        }
                      >
                        {r.status === 'playing'
                          ? '대전 중'
                          : r.playerCount >= 2
                            ? '만석 (2/2)'
                            : '대기 중 (1/2)'}
                      </Badge>
                    </div>
                    <h3 className="mt-1.5 truncate text-base font-bold text-[var(--bv-text)]">
                      {r.name}
                    </h3>
                    <p className="mt-0.5 text-xs text-[var(--bv-text-muted)]">
                      방장 {r.hostName}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <DifficultyBadge difficulty={r.difficulty} />
                      <span className="truncate text-xs text-[var(--bv-text)]">{r.chartTitle}</span>
                      <span className="font-display text-[11px] text-[var(--bv-text-subtle)]">
                        {r.keyCount}K
                      </span>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    disabled={!joinable || !connected}
                    onClick={() =>
                      onJoinRoom({ roomId: r.id, username: effectiveName, level: profile.level })
                    }
                  >
                    {joinable ? '방 입장하기' : '입장 불가'}
                  </Button>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent PvP History */}
      {history.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-bold text-[var(--bv-text)]">최근 PvP 대전 기록</h2>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {history.slice(0, 8).map((h) => (
              <Card key={h.matchId} className="space-y-1.5 p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <span
                    className={`font-display font-black ${
                      h.outcome === 'win'
                        ? 'text-[#2DE0A0]'
                        : h.outcome === 'loss'
                          ? 'text-[#FF4F7D]'
                          : 'text-[#FFBE3B]'
                    }`}
                  >
                    {h.outcome.toUpperCase()}
                  </span>
                  <span className="text-[10px] text-[var(--bv-text-subtle)]">
                    {formatRelativeDate(h.playedAt)}
                  </span>
                </div>
                <div className="truncate font-bold text-[var(--bv-text)]">{h.chartTitle}</div>
                <div className="text-[11px] text-[var(--bv-text-muted)]">vs {h.opponentName}</div>
                <div className="font-display text-xs text-[var(--bv-text)]">
                  {formatNumber(h.myScore)} : {formatNumber(h.opponentScore)}
                </div>
              </Card>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
