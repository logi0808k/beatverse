import type { JudgementCounts } from '../types/game';
import type {
  PvpChartSummary,
  PvpMatchResult,
  PvpPlayerProgress,
  PvpPublicRoomSummary,
  PvpRoomState,
} from '../types/pvp';

export type PvpServerEvent =
  | { type: 'connected' }
  | { type: 'disconnected' }
  | { type: 'welcome'; clientId: string; publicRooms: PvpPublicRoomSummary[] }
  | { type: 'room_list'; rooms: PvpPublicRoomSummary[] }
  | { type: 'room_state'; room: PvpRoomState }
  | { type: 'left_room'; publicRooms: PvpPublicRoomSummary[] }
  | { type: 'match_start'; roomId: string; chart: PvpChartSummary; startAtEpochMs: number }
  | { type: 'opponent_progress'; clientId: string; progress: PvpPlayerProgress }
  | { type: 'match_result'; result: PvpMatchResult }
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

export class PvpSocketClient {
  private ws: WebSocket | null = null;
  private listeners = new Set<(ev: PvpServerEvent) => void>();
  private closedManually = false;

  onEvent(cb: (ev: PvpServerEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(ev: PvpServerEvent) {
    for (const cb of this.listeners) cb(ev);
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.closedManually = false;
    const ws = new WebSocket(resolveWsUrl());
    this.ws = ws;

    ws.onopen = () => {
      this.emit({ type: 'connected' });
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as PvpServerEvent;
        if (msg && typeof msg.type === 'string') {
          this.emit(msg);
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = () => {
      this.ws = null;
      this.emit({ type: 'disconnected' });
      if (!this.closedManually) {
        // Try gentle reconnect after 2.5s
        window.setTimeout(() => {
          if (!this.closedManually && this.listeners.size > 0) {
            this.connect();
          }
        }, 2500);
      }
    };

    ws.onerror = () => {
      this.emit({
        type: 'error',
        code: 'WS_CONNECTION_ERROR',
        message: '실시간 대전 서버 연결 중 오류가 발생했습니다.',
      });
    };
  }

  disconnect() {
    this.closedManually = true;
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
        message: '대전 서버에 연결되어 있지 않습니다. 잠시 후 다시 시도해 주세요.',
      });
      return;
    }
    this.ws.send(JSON.stringify(payload));
  }

  listRooms() {
    this.send({ type: 'list_rooms' });
  }

  createRoom(opts: {
    roomName: string;
    isPublic: boolean;
    username: string;
    level: number;
    chart: PvpChartSummary;
  }) {
    this.send({ type: 'create_room', ...opts });
  }

  joinRoom(opts: { code?: string; roomId?: string; username: string; level: number }) {
    this.send({ type: 'join_room', ...opts });
  }

  leaveRoom() {
    this.send({ type: 'leave_room' });
  }

  selectChart(chart: PvpChartSummary) {
    this.send({ type: 'select_chart', chart });
  }

  toggleReady() {
    this.send({ type: 'toggle_ready' });
  }

  startMatch() {
    this.send({ type: 'start_match' });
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
}
