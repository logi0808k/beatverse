import type { JudgementCounts, KeyCount } from '../types/game';
import type {
  PvpChartSummary,
  PvpJudgeMode,
  PvpMatchResult,
  PvpPickMode,
  PvpPlayerProgress,
  PvpPublicRoomSummary,
  PvpRoomMode,
  PvpRoomState,
} from '../types/pvp';

export type PvpServerEvent =
  | { type: 'connected' }
  | { type: 'disconnected' }
  | {
      type: 'welcome';
      clientId: string;
      publicRooms: PvpPublicRoomSummary[];
      onlineCount?: number;
      queueCount?: number;
      reboundRoom?: boolean;
    }
  | {
      type: 'pong';
      clientTs: number;
      serverTs: number;
      onlineCount?: number;
      queueCount?: number;
    }
  | {
      type: 'lobby_stats';
      onlineCount: number;
      queueCount: number;
    }
  | {
      type: 'queue_status';
      queued: boolean;
      preferredKeys?: KeyCount | 'all';
      onlineCount?: number;
      queueCount?: number;
    }
  | {
      type: 'room_list';
      rooms: PvpPublicRoomSummary[];
      onlineCount?: number;
      queueCount?: number;
    }
  | { type: 'room_state'; room: PvpRoomState }
  | { type: 'left_room'; publicRooms: PvpPublicRoomSummary[] }
  | {
      type: 'match_start';
      roomId: string;
      mode?: PvpRoomMode;
      judgeMode?: PvpJudgeMode;
      rouletteWinner?: 'host' | 'guest' | null;
      chart: PvpChartSummary;
      startAtEpochMs: number;
    }
  | {
      type: 'match_go';
      roomId: string;
      startAtEpochMs: number;
    }
  | {
      type: 'match_aborted';
      roomId: string;
      reason: string;
    }
  | { type: 'opponent_progress'; clientId: string; progress: PvpPlayerProgress }
  | { type: 'match_result'; result: PvpMatchResult }
  | { type: 'emote_burst'; clientId: string; username: string; emoteId: string }
  | { type: 'error'; code: string; message: string };

function resolveWsUrl(): string {
  const apiBase = import.meta.env.VITE_API_BASE_URL?.trim();
  if (apiBase) {
    const parsed = new URL(apiBase);
    const proto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${parsed.host}/ws/pvp`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/pvp`;
}

function getOrCreateSessionToken(): string {
  try {
    const existing = sessionStorage.getItem('beatverse.pvp.reconnectToken');
    if (existing && existing.length >= 12) return existing;
    const next = `pvp_tok_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
    sessionStorage.setItem('beatverse.pvp.reconnectToken', next);
    return next;
  } catch {
    return `pvp_tok_${Math.random().toString(36).slice(2)}`;
  }
}

export class PvpSocketClient {
  private ws: WebSocket | null = null;
  private listeners = new Set<(ev: PvpServerEvent) => void>();
  private closedManually = false;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private reconnectToken = getOrCreateSessionToken();
  private lastPingMs: number | null = null;
  private serverOffsetMs = 0;

  onEvent(cb: (ev: PvpServerEvent) => void): () => void {
    this.listeners.add(cb);
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      cb({ type: 'connected' });
    }
    return () => this.listeners.delete(cb);
  }

  isOpen(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  getPingMs(): number | null {
    return this.lastPingMs;
  }

  getServerOffsetMs(): number {
    return this.serverOffsetMs;
  }

  private emit(ev: PvpServerEvent) {
    for (const cb of this.listeners) cb(ev);
  }

  connect() {
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    this.closedManually = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const ws = new WebSocket(resolveWsUrl());
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempts = 0;
      this.emit({ type: 'connected' });
      // Bind persistent session token for seamless Wi-Fi / Render proxy blip recovery
      this.send({ type: 'bind_session', reconnectToken: this.reconnectToken });
      this.startPingLoop();
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as PvpServerEvent;
        if (!msg || typeof msg.type !== 'string') return;
        if (msg.type === 'pong') {
          const now = Date.now();
          const rtt = Math.max(1, now - msg.clientTs);
          this.lastPingMs = rtt;
          this.serverOffsetMs = msg.serverTs - (msg.clientTs + rtt / 2);
        }
        this.emit(msg);
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = () => {
      this.stopPingLoop();
      this.ws = null;
      this.emit({ type: 'disconnected' });
      if (!this.closedManually) {
        const backoffMs = Math.min(5000, 1200 + this.reconnectAttempts * 800);
        this.reconnectAttempts += 1;
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          if (!this.closedManually && this.listeners.size > 0) {
            this.connect();
          }
        }, backoffMs);
      }
    };

    ws.onerror = () => {
      // Handled gracefully by onclose auto-reconnect without spamming noisy error toasts
    };
  }

  private startPingLoop() {
    this.stopPingLoop();
    const firePing = () => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'ping', clientTs: Date.now() }));
      }
    };
    firePing();
    // 12s JSON keepalive prevents Render / Cloudflare / mobile NAT idle WebSocket drops!
    this.pingTimer = window.setInterval(firePing, 12000);
  }

  private stopPingLoop() {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  disconnect() {
    this.closedManually = true;
    this.stopPingLoop();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  private send(payload: Record<string, unknown>) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.emit({
        type: 'error',
        code: 'NOT_CONNECTED',
        message: '대전 서버에 연결 중입니다. 1~2초 후 다시 시도해 주세요.',
      });
      this.connect();
      return;
    }
    this.ws.send(JSON.stringify(payload));
  }

  listRooms() {
    this.send({ type: 'list_rooms' });
  }

  joinQueue(opts: {
    username: string;
    level: number;
    lp: number;
    title: string;
    plateId: string;
    preferredKeys: KeyCount | 'all';
    chartPool: PvpChartSummary[];
  }) {
    this.send({ type: 'join_queue', ...opts });
  }

  leaveQueue() {
    this.send({ type: 'leave_queue' });
  }

  queueVsAi(opts: {
    username: string;
    level: number;
    lp: number;
    title: string;
    plateId: string;
    botTier?: string;
    preferredKeys?: KeyCount;
    chart?: PvpChartSummary;
    chartPool?: PvpChartSummary[];
  }) {
    this.send({ type: 'queue_vs_ai', ...opts });
  }

  createRoom(opts: {
    roomName: string;
    isPublic: boolean;
    pickMode?: PvpPickMode;
    judgeMode?: PvpJudgeMode;
    username: string;
    level: number;
    lp?: number;
    title?: string;
    plateId?: string;
    chart: PvpChartSummary;
  }) {
    this.send({ type: 'create_room', ...opts });
  }

  joinRoom(opts: {
    code?: string;
    roomId?: string;
    username: string;
    level: number;
    lp?: number;
    title?: string;
    plateId?: string;
  }) {
    this.send({ type: 'join_room', ...opts });
  }

  leaveRoom() {
    this.send({ type: 'leave_room' });
  }

  selectChart(chart: PvpChartSummary) {
    this.send({ type: 'select_chart', chart });
  }

  suggestChart(chart: PvpChartSummary) {
    this.send({ type: 'suggest_chart', chart });
  }

  setRoomRule(opts: { pickMode?: PvpPickMode; judgeMode?: PvpJudgeMode }) {
    this.send({ type: 'set_room_rule', ...opts });
  }

  addAiBot(botTier: string) {
    this.send({ type: 'add_ai_bot', botTier });
  }

  removeAiBot() {
    this.send({ type: 'remove_ai_bot' });
  }

  toggleReady() {
    this.send({ type: 'toggle_ready' });
  }

  startMatch(opts?: { autoAddBot?: boolean; botTier?: string }) {
    this.send({ type: 'start_match', ...(opts ?? {}) });
  }

  abortMatchLoad(reason?: string) {
    this.send({ type: 'abort_match_load', reason });
  }

  notifyMatchLoaded() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'match_loaded' }));
    }
  }

  sendProgress(progress: PvpPlayerProgress) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'progress_update', ...progress }));
    }
  }

  finishMatch(counts: JudgementCounts, maxCombo: number) {
    this.send({ type: 'finish_match', counts, maxCombo });
  }

  forfeitMatch() {
    this.send({ type: 'forfeit_match' });
  }

  resetRematch() {
    this.send({ type: 'reset_rematch' });
  }

  sendChat(text: string) {
    this.send({ type: 'chat_message', text });
  }

  sendEmote(emoteId: string) {
    this.send({ type: 'send_emote', emoteId });
  }
}
