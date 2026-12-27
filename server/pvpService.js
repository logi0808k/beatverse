import crypto from 'node:crypto';
import { sanitizeSensitiveText } from './betaService.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(existingCodes) {
  for (let attempt = 0; attempt < 30; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) {
      code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    if (!existingCodes.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

export function computeCanonicalScore(counts, maxCombo) {
  const perfect = Math.max(0, Math.floor(Number(counts?.PERFECT) || 0));
  const good = Math.max(0, Math.floor(Number(counts?.GOOD) || 0));
  const offbeat = Math.max(0, Math.floor(Number(counts?.OFFBEAT) || 0));
  const miss = Math.max(0, Math.floor(Number(counts?.MISS) || 0));
  const total = perfect + good + offbeat + miss;
  if (total <= 0) {
    return {
      score: 0,
      accuracy: 0,
      maxCombo: 0,
      counts: { PERFECT: 0, GOOD: 0, OFFBEAT: 0, MISS: 0 },
    };
  }
  const actualHits = perfect + good + offbeat;
  const safeCombo = Math.max(0, Math.min(actualHits, Math.floor(Number(maxCombo) || 0)));
  const weighted = perfect * 1.0 + good * 0.7 + offbeat * 0.3;
  const accuracy = Math.round((weighted / total) * 10000) / 100;
  const score = Math.round((weighted / total) * 900_000 + (safeCombo / total) * 100_000);
  return {
    score: Math.max(0, Math.min(1_000_000, score)),
    accuracy,
    maxCombo: safeCombo,
    counts: { PERFECT: perfect, GOOD: good, OFFBEAT: offbeat, MISS: miss },
  };
}

/**
 * In-memory authoritative real-time 1:1 PvP room manager.
 * Works with any WebSocket transport exposing `send(str)` and `readyState === 1`.
 */
export class PvpRoomManager {
  constructor() {
    /** @type {Map<string, object>} roomId -> room */
    this.rooms = new Map();
    /** @type {Map<string, string>} code -> roomId */
    this.codeToRoomId = new Map();
    /** @type {Map<object, { clientId: string, roomId: string | null }>} ws -> meta */
    this.clients = new Map();
  }

  registerClient(ws) {
    const clientId = `pvp_${crypto.randomUUID().slice(0, 10)}`;
    this.clients.set(ws, { clientId, roomId: null, lastChatAt: 0 });
    this.send(ws, { type: 'welcome', clientId, publicRooms: this.getPublicRoomList() });
    return clientId;
  }

  getStats() {
    return {
      activeRooms: this.rooms.size,
      connectedPlayers: this.clients.size,
      publicRooms: this.getPublicRoomList(),
    };
  }

  getPublicRoomList() {
    const list = [];
    for (const room of this.rooms.values()) {
      if (!room.isPublic) continue;
      list.push({
        id: room.id,
        code: room.code,
        name: room.name,
        hostName: room.players[0]?.username || 'Host',
        chartId: room.chart.chartId,
        chartTitle: room.chart.title,
        difficulty: room.chart.difficulty,
        keyCount: room.chart.keyCount,
        bpm: room.chart.bpm,
        playerCount: room.players.length,
        maxPlayers: 2,
        status: room.status,
        createdAt: room.createdAt,
      });
    }
    return list.sort((a, b) => (a.status === 'lobby' ? -1 : 1) - (b.status === 'lobby' ? -1 : 1));
  }

  serializeRoom(room) {
    return {
      id: room.id,
      code: room.code,
      name: room.name,
      isPublic: room.isPublic,
      hostId: room.hostId,
      status: room.status, // 'lobby' | 'countdown' | 'playing' | 'finished'
      chart: room.chart,
      startAtEpochMs: room.startAtEpochMs || null,
      players: room.players.map((p) => ({
        clientId: p.clientId,
        username: p.username,
        level: p.level,
        ready: p.ready,
        connected: p.connected,
        finished: p.finished,
        forfeited: p.forfeited,
        progress: p.progress,
      })),
      chat: room.chat.slice(-24),
      lastResult: room.lastResult || null,
    };
  }

  handleMessage(ws, raw) {
    const meta = this.clients.get(ws);
    if (!meta) return;
    let msg;
    try {
      if (typeof raw === 'string') msg = JSON.parse(raw);
      else if (Buffer.isBuffer(raw)) msg = JSON.parse(raw.toString('utf8'));
      else if (raw && typeof raw === 'object') msg = raw;
      else return;
    } catch {
      this.sendError(ws, 'INVALID_JSON', '올바르지 않은 메시지 형식입니다.');
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'list_rooms':
        this.send(ws, { type: 'room_list', rooms: this.getPublicRoomList() });
        break;
      case 'create_room':
        this.handleCreateRoom(ws, meta, msg);
        break;
      case 'join_room':
        this.handleJoinRoom(ws, meta, msg);
        break;
      case 'leave_room':
        this.leaveCurrentRoom(ws, meta, false);
        break;
      case 'select_chart':
        this.handleSelectChart(ws, meta, msg);
        break;
      case 'toggle_ready':
        this.handleToggleReady(ws, meta);
        break;
      case 'start_match':
        this.handleStartMatch(ws, meta);
        break;
      case 'progress_update':
        this.handleProgressUpdate(ws, meta, msg);
        break;
      case 'finish_match':
        this.handleFinishMatch(ws, meta, msg);
        break;
      case 'forfeit_match':
        this.handleForfeit(ws, meta);
        break;
      case 'reset_rematch':
        this.handleResetRematch(ws, meta);
        break;
      case 'chat_message':
        this.handleChat(ws, meta, msg);
        break;
      default:
        break;
    }
  }

  handleDisconnect(ws) {
    const meta = this.clients.get(ws);
    if (!meta) return;
    this.leaveCurrentRoom(ws, meta, true);
    this.clients.delete(ws);
  }

  handleCreateRoom(ws, meta, msg) {
    if (meta.roomId) this.leaveCurrentRoom(ws, meta, false);
    if (this.rooms.size >= 200) {
      this.sendError(ws, 'MAX_ROOMS_REACHED', '현재 생성 가능한 최대 대전 방 수에 도달했습니다. 잠시 후 다시 시도해 주세요.');
      return;
    }

    const rawChartId = String(msg?.chart?.chartId || '');
    if (rawChartId.startsWith('draft_')) {
      this.sendError(ws, 'LOCAL_DRAFT_UNSUPPORTED', '로컬 임시 저장 맵은 커뮤니티에 게시한 뒤 PvP에서 선택할 수 있습니다.');
      return;
    }

    const roomId = `room_${crypto.randomUUID().slice(0, 10)}`;
    const code = generateRoomCode(this.codeToRoomId);
    const username = sanitizeSensitiveText(msg.username || 'Player').slice(0, 24) || 'Player';
    const level = Math.max(1, Math.min(200, Math.floor(Number(msg.level) || 1)));
    const name =
      sanitizeSensitiveText(msg.roomName || `${username}의 대전 방`).slice(0, 48) ||
      `${username}의 대전 방`;

    const chart = this.sanitizeChartSummary(msg.chart);
    const room = {
      id: roomId,
      code,
      name,
      isPublic: msg.isPublic !== false,
      hostId: meta.clientId,
      status: 'lobby',
      chart,
      startAtEpochMs: null,
      finishTimeout: null,
      players: [
        {
          ws,
          clientId: meta.clientId,
          username,
          level,
          ready: false,
          connected: true,
          finished: false,
          forfeited: false,
          finalStats: null,
          progress: this.emptyProgress(),
        },
      ],
      chat: [
        {
          id: `sys_${Date.now()}`,
          sender: 'SYSTEM',
          text: `대전 방이 생성되었습니다. 초대 코드: ${code}`,
          at: new Date().toISOString(),
        },
      ],
      lastResult: null,
      createdAt: new Date().toISOString(),
    };

    this.rooms.set(roomId, room);
    this.codeToRoomId.set(code, roomId);
    meta.roomId = roomId;

    this.broadcastRoom(room);
    this.broadcastPublicLobbyList();
  }

  handleJoinRoom(ws, meta, msg) {
    if (meta.roomId) this.leaveCurrentRoom(ws, meta, false);

    const rawCode = String(msg.code || '').trim().toUpperCase();
    const roomId = msg.roomId || this.codeToRoomId.get(rawCode);
    const room = roomId ? this.rooms.get(roomId) : null;

    if (!room) {
      this.sendError(ws, 'ROOM_NOT_FOUND', '해당 초대 코드 또는 대전 방을 찾을 수 없습니다.');
      return;
    }
    if (room.players.length >= 2) {
      this.sendError(ws, 'ROOM_FULL', '이미 2명이 가득 찬 방입니다.');
      return;
    }
    if (room.status !== 'lobby') {
      this.sendError(ws, 'MATCH_IN_PROGRESS', '이미 대전이 진행 중인 방입니다.');
      return;
    }

    const username = sanitizeSensitiveText(msg.username || 'Challenger').slice(0, 24) || 'Challenger';
    const level = Math.max(1, Math.min(200, Math.floor(Number(msg.level) || 1)));

    room.players.push({
      ws,
      clientId: meta.clientId,
      username,
      level,
      ready: false,
      connected: true,
      finished: false,
      forfeited: false,
      finalStats: null,
      progress: this.emptyProgress(),
    });
    meta.roomId = room.id;

    room.chat.push({
      id: `sys_${Date.now()}`,
      sender: 'SYSTEM',
      text: `${username}님이 입장했습니다.`,
      at: new Date().toISOString(),
    });

    this.broadcastRoom(room);
    this.broadcastPublicLobbyList();
  }

  handleSelectChart(ws, meta, msg) {
    const room = this.getRoomForClient(meta);
    if (!room) return;
    if (room.hostId !== meta.clientId) {
      this.sendError(ws, 'HOST_ONLY', '곡 변경은 방장만 할 수 있습니다.');
      return;
    }
    if (room.status !== 'lobby') {
      this.sendError(ws, 'NOT_IN_LOBBY', '대기실 상태에서만 곡을 변경할 수 있습니다.');
      return;
    }
    if (String(msg?.chart?.chartId || '').startsWith('draft_')) {
      this.sendError(ws, 'LOCAL_DRAFT_UNSUPPORTED', '로컬 임시 저장 맵은 커뮤니티에 게시한 뒤 PvP에서 선택할 수 있습니다.');
      return;
    }

    room.chart = this.sanitizeChartSummary(msg.chart);
    // Reset readiness so opponent always approves newly chosen chart
    for (const p of room.players) p.ready = false;
    room.chat.push({
      id: `sys_${Date.now()}`,
      sender: 'SYSTEM',
      text: `곡이 변경되었습니다: ${room.chart.title} (${room.chart.difficulty.toUpperCase()} · ${room.chart.keyCount}K)`,
      at: new Date().toISOString(),
    });

    this.broadcastRoom(room);
    this.broadcastPublicLobbyList();
  }

  handleToggleReady(ws, meta) {
    const room = this.getRoomForClient(meta);
    if (!room || room.status !== 'lobby') return;
    const player = room.players.find((p) => p.clientId === meta.clientId);
    if (!player) return;
    player.ready = !player.ready;
    this.broadcastRoom(room);
  }

  handleStartMatch(ws, meta) {
    const room = this.getRoomForClient(meta);
    if (!room) return;
    if (room.hostId !== meta.clientId) {
      this.sendError(ws, 'HOST_ONLY', '대전 시작은 방장만 할 수 있습니다.');
      return;
    }
    if (room.status !== 'lobby') return;
    if (room.players.length < 2) {
      this.sendError(ws, 'NEED_OPPONENT', '대전하려면 상대 플레이어가 입장해야 합니다.');
      return;
    }
    if (!room.players.every((p) => p.ready)) {
      this.sendError(ws, 'NOT_ALL_READY', '두 플레이어 모두 준비 완료(READY) 상태여야 합니다.');
      return;
    }

    room.status = 'playing';
    room.lastResult = null;
    room.startAtEpochMs = Date.now() + 2600;
    this.clearFinishTimeout(room);

    for (const p of room.players) {
      p.finished = false;
      p.forfeited = false;
      p.finalStats = null;
      p.progress = this.emptyProgress();
    }

    this.broadcastRoom(room);
    this.broadcastToRoom(room, {
      type: 'match_start',
      roomId: room.id,
      chart: room.chart,
      startAtEpochMs: room.startAtEpochMs,
    });
    this.broadcastPublicLobbyList();
  }

  handleProgressUpdate(ws, meta, msg) {
    const room = this.getRoomForClient(meta);
    if (!room || room.status !== 'playing') return;
    const player = room.players.find((p) => p.clientId === meta.clientId);
    if (!player || player.finished) return;

    const score = Math.max(0, Math.min(1_000_000, Math.round(Number(msg.score) || 0)));
    const accuracy = Math.max(0, Math.min(100, Math.round((Number(msg.accuracy) || 0) * 100) / 100));
    const combo = Math.max(0, Math.min(50000, Math.floor(Number(msg.combo) || 0)));
    const maxCombo = Math.max(combo, Math.min(50000, Math.floor(Number(msg.maxCombo) || 0)));
    const progressRatio = Math.max(0, Math.min(1, Number(msg.progressRatio) || 0));

    player.progress = {
      score,
      accuracy,
      combo,
      maxCombo,
      progressRatio,
      lastJudgement: typeof msg.lastJudgement === 'string' ? msg.lastJudgement.slice(0, 12) : null,
    };

    // Relay lightweight update directly to opponent
    for (const peer of room.players) {
      if (peer.clientId !== meta.clientId && peer.connected) {
        this.send(peer.ws, {
          type: 'opponent_progress',
          clientId: player.clientId,
          progress: player.progress,
        });
      }
    }
  }

  handleFinishMatch(ws, meta, msg) {
    const room = this.getRoomForClient(meta);
    if (!room || room.status !== 'playing') return;
    const player = room.players.find((p) => p.clientId === meta.clientId);
    if (!player || player.finished) return;

    const canonical = computeCanonicalScore(msg.counts, msg.maxCombo);
    player.finished = true;
    player.finalStats = canonical;
    player.progress = {
      score: canonical.score,
      accuracy: canonical.accuracy,
      combo: player.progress.combo,
      maxCombo: canonical.maxCombo,
      progressRatio: 1,
      lastJudgement: player.progress.lastJudgement,
    };

    this.broadcastRoom(room);
    this.checkMatchCompletion(room);
  }

  handleForfeit(ws, meta) {
    const room = this.getRoomForClient(meta);
    if (!room || room.status !== 'playing') return;
    const player = room.players.find((p) => p.clientId === meta.clientId);
    if (!player || player.finished) return;

    player.finished = true;
    player.forfeited = true;
    player.finalStats = {
      score: player.progress.score,
      accuracy: player.progress.accuracy,
      maxCombo: player.progress.maxCombo,
      counts: { PERFECT: 0, GOOD: 0, OFFBEAT: 0, MISS: 0 },
    };

    room.chat.push({
      id: `sys_${Date.now()}`,
      sender: 'SYSTEM',
      text: `${player.username}님이 대전을 기권했습니다.`,
      at: new Date().toISOString(),
    });

    this.finalizeMatch(room);
  }

  handleResetRematch(ws, meta) {
    const room = this.getRoomForClient(meta);
    if (!room || room.status !== 'finished') return;
    room.status = 'lobby';
    room.startAtEpochMs = null;
    for (const p of room.players) {
      p.ready = false;
      p.finished = false;
      p.forfeited = false;
      p.finalStats = null;
      p.progress = this.emptyProgress();
    }
    this.broadcastRoom(room);
    this.broadcastPublicLobbyList();
  }

  handleChat(ws, meta, msg) {
    const room = this.getRoomForClient(meta);
    if (!room) return;
    const now = Date.now();
    if (now - (meta.lastChatAt || 0) < 400) return;
    meta.lastChatAt = now;
    const player = room.players.find((p) => p.clientId === meta.clientId);
    if (!player) return;
    const text = sanitizeSensitiveText(msg.text || '').slice(0, 140);
    if (!text) return;

    room.chat.push({
      id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sender: player.username,
      clientId: player.clientId,
      text,
      at: new Date().toISOString(),
    });
    if (room.chat.length > 40) room.chat.shift();
    this.broadcastRoom(room);
  }

  checkMatchCompletion(room) {
    const activeDone = room.players.every((p) => p.finished || !p.connected);
    if (activeDone) {
      this.finalizeMatch(room);
      return;
    }
    // Start 12s grace timer once first player finishes so match never hangs forever
    if (!room.finishTimeout) {
      room.finishTimeout = setTimeout(() => {
        if (room.status === 'playing') {
          this.finalizeMatch(room);
        }
      }, 12000);
    }
  }

  finalizeMatch(room) {
    this.clearFinishTimeout(room);
    if (room.status === 'finished') return;
    room.status = 'finished';

    const results = room.players.map((p) => {
      const stats = p.finalStats ?? {
        score: p.progress.score,
        accuracy: p.progress.accuracy,
        maxCombo: p.progress.maxCombo,
        counts: { PERFECT: 0, GOOD: 0, OFFBEAT: 0, MISS: 0 },
      };
      return {
        clientId: p.clientId,
        username: p.username,
        level: p.level,
        score: stats.score,
        accuracy: stats.accuracy,
        maxCombo: stats.maxCombo,
        counts: stats.counts,
        forfeited: p.forfeited || !p.connected,
      };
    });

    let winnerId = null;
    let isDraw = false;
    if (results.length >= 2) {
      const [a, b] = results;
      if (a.forfeited && !b.forfeited) winnerId = b.clientId;
      else if (b.forfeited && !a.forfeited) winnerId = a.clientId;
      else if (a.score > b.score) winnerId = a.clientId;
      else if (b.score > a.score) winnerId = b.clientId;
      else if (a.accuracy > b.accuracy) winnerId = a.clientId;
      else if (b.accuracy > a.accuracy) winnerId = b.clientId;
      else isDraw = true;
    } else if (results.length === 1) {
      winnerId = results[0].clientId;
    }

    const matchResult = {
      matchId: `m_${crypto.randomUUID().slice(0, 10)}`,
      roomId: room.id,
      chart: room.chart,
      winnerId,
      isDraw,
      players: results,
      finishedAt: new Date().toISOString(),
    };

    room.lastResult = matchResult;
    this.broadcastRoom(room);
    this.broadcastToRoom(room, { type: 'match_result', result: matchResult });
    this.broadcastPublicLobbyList();
  }

  leaveCurrentRoom(ws, meta, isDisconnect) {
    const room = this.getRoomForClient(meta);
    meta.roomId = null;
    if (!room) return;

    const idx = room.players.findIndex((p) => p.clientId === meta.clientId);
    if (idx === -1) return;
    const leaving = room.players[idx];

    if (room.status === 'playing') {
      leaving.connected = false;
      leaving.forfeited = true;
      leaving.finished = true;
      room.chat.push({
        id: `sys_${Date.now()}`,
        sender: 'SYSTEM',
        text: isDisconnect
          ? `${leaving.username}님의 연결이 끊겼습니다.`
          : `${leaving.username}님이 대전에서 나갔습니다.`,
        at: new Date().toISOString(),
      });
      this.finalizeMatch(room);
    }

    room.players.splice(idx, 1);

    if (room.players.length === 0) {
      this.clearFinishTimeout(room);
      this.codeToRoomId.delete(room.code);
      this.rooms.delete(room.id);
    } else {
      if (room.hostId === meta.clientId) {
        room.hostId = room.players[0].clientId;
        room.chat.push({
          id: `sys_${Date.now()}`,
          sender: 'SYSTEM',
          text: `${room.players[0].username}님이 새 방장이 되었습니다.`,
          at: new Date().toISOString(),
        });
      }
      if (room.status === 'finished') {
        room.status = 'lobby';
        room.startAtEpochMs = null;
      }
      if (room.status === 'lobby') {
        for (const p of room.players) {
          p.ready = false;
          p.finished = false;
          p.forfeited = false;
          p.finalStats = null;
        }
      }
      this.broadcastRoom(room);
    }

    if (!isDisconnect) {
      this.send(ws, { type: 'left_room', publicRooms: this.getPublicRoomList() });
    }
    this.broadcastPublicLobbyList();
  }

  getRoomForClient(meta) {
    return meta.roomId ? this.rooms.get(meta.roomId) || null : null;
  }

  sanitizeChartSummary(raw) {
    const c = raw && typeof raw === 'object' ? raw : {};
    return {
      chartId: String(c.chartId || 'chart_neon-horizon_4k_normal').slice(0, 120),
      title: sanitizeSensitiveText(c.title || 'Neon Horizon').slice(0, 140),
      artist: sanitizeSensitiveText(c.artist || 'BEATVERSE Sound Lab').slice(0, 120),
      difficulty: ['easy', 'normal', 'hard', 'expert'].includes(c.difficulty) ? c.difficulty : 'normal',
      keyCount: [4, 6, 7, 8].includes(Number(c.keyCount)) ? Number(c.keyCount) : 4,
      bpm: Math.max(40, Math.min(300, Number(c.bpm) || 128)),
      noteCount: Math.max(1, Math.min(20000, Number(c.noteCount) || 179)),
      thumbnailUrl: typeof c.thumbnailUrl === 'string' ? c.thumbnailUrl.slice(0, 500) : '',
    };
  }

  emptyProgress() {
    return { score: 0, accuracy: 100, combo: 0, maxCombo: 0, progressRatio: 0, lastJudgement: null };
  }

  clearFinishTimeout(room) {
    if (room.finishTimeout) {
      clearTimeout(room.finishTimeout);
      room.finishTimeout = null;
    }
  }

  send(ws, payload) {
    if (ws && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify(payload));
      } catch {
        // socket closed mid-send
      }
    }
  }

  sendError(ws, code, message) {
    this.send(ws, { type: 'error', code, message });
  }

  broadcastToRoom(room, payload) {
    for (const p of room.players) {
      if (p.connected) this.send(p.ws, payload);
    }
  }

  broadcastRoom(room) {
    this.broadcastToRoom(room, { type: 'room_state', room: this.serializeRoom(room) });
  }

  broadcastPublicLobbyList() {
    const rooms = this.getPublicRoomList();
    for (const [ws, meta] of this.clients.entries()) {
      if (!meta.roomId) {
        this.send(ws, { type: 'room_list', rooms });
      }
    }
  }
}
