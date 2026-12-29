import crypto from 'node:crypto';
import { sanitizeSensitiveText } from './betaService.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const AI_BOT_CONFIGS = {
  rookie: {
    username: 'DJ NOVA [AI]',
    title: '네온 아케이드 트레이너',
    lp: 1060,
    level: 4,
    plateId: 'plate_violet',
    weights: { PERFECT: 0.62, GOOD: 0.25, OFFBEAT: 0.08, MISS: 0.05 },
  },
  gold: {
    username: 'DJ PULSE [AI]',
    title: '골드 비트 스트라이커',
    lp: 1420,
    level: 12,
    plateId: 'plate_cyan',
    weights: { PERFECT: 0.79, GOOD: 0.15, OFFBEAT: 0.04, MISS: 0.02 },
  },
  diamond: {
    username: 'DJ VORTEX [AI]',
    title: '다이아몬드 싱크로나이저',
    lp: 1920,
    level: 22,
    plateId: 'plate_crimson',
    weights: { PERFECT: 0.9, GOOD: 0.08, OFFBEAT: 0.012, MISS: 0.008 },
  },
  master: {
    username: 'DJ EL:ENA [AI]',
    title: '그랜드마스터 오버로드',
    lp: 2480,
    level: 38,
    plateId: 'plate_gold',
    weights: { PERFECT: 0.965, GOOD: 0.031, OFFBEAT: 0.003, MISS: 0.001 },
  },
};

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
 * Authoritative real-time DJMAX-inspired 1:1 PvP Arena Manager:
 * - Open Match Rooms (Public / 6-digit Invite Code, Host Pick or Dual DJ Roulette, Standard/Hard Judge)
 * - Ladder Quick Matchmaking Queue (Auto-pairing + instant AI Rival challenge)
 * - Synchronized VS Loading Barrier (`match_loaded` -> `match_go`)
 * - Seamless Reconnect Session Rebinding (`reconnectToken`) + Real-Time Ping/Pong Telemetry
 * - Server-Simulated Real-Time AI Rival Bots
 */
export class PvpRoomManager {
  constructor() {
    /** @type {Map<string, object>} roomId -> room */
    this.rooms = new Map();
    /** @type {Map<string, string>} code -> roomId */
    this.codeToRoomId = new Map();
    /** @type {Map<object, object>} ws -> client meta */
    this.clients = new Map();
    /** @type {Map<string, object>} reconnectToken -> suspended session snapshot */
    this.suspendedTokens = new Map();
    /** @type {Map<string, object>} clientId -> queue entry */
    this.matchQueue = new Map();
  }

  registerClient(ws) {
    const clientId = `pvp_${crypto.randomUUID().slice(0, 10)}`;
    this.clients.set(ws, {
      clientId,
      roomId: null,
      reconnectToken: null,
      lastChatAt: 0,
      lastEmoteAt: 0,
    });
    this.send(ws, {
      type: 'welcome',
      clientId,
      publicRooms: this.getPublicRoomList(),
      onlineCount: this.clients.size,
      queueCount: this.matchQueue.size,
    });
    return clientId;
  }

  getStats() {
    return {
      activeRooms: this.rooms.size,
      connectedPlayers: this.clients.size,
      queuedPlayers: this.matchQueue.size,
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
        mode: room.mode || 'open',
        pickMode: room.pickMode || 'host',
        judgeMode: room.judgeMode || 'standard',
        hostName: room.players[0]?.username || 'Host',
        hostLp: room.players[0]?.lp || 1050,
        chartId: room.chart.chartId,
        chartTitle: room.chart.title,
        difficulty: room.chart.difficulty,
        keyCount: room.chart.keyCount,
        bpm: room.chart.bpm,
        playerCount: room.players.length,
        maxPlayers: 2,
        hasBot: room.players.some((p) => Boolean(p.isBot)),
        status: room.status,
        createdAt: room.createdAt,
      });
    }
    return list.sort((a, b) => (a.status === 'lobby' ? -1 : 1) - (b.status === 'lobby' ? -1 : 1));
  }

  serializeChartSummary(chart, includeSnapshot = false) {
    const base = {
      chartId: chart.chartId,
      title: chart.title,
      artist: chart.artist,
      difficulty: chart.difficulty,
      keyCount: chart.keyCount,
      bpm: chart.bpm,
      noteCount: chart.noteCount,
      durationSec: chart.durationSec || 90,
      thumbnailUrl: chart.thumbnailUrl || '',
      youtubeId: chart.youtubeId || undefined,
      youtubeUrl: chart.youtubeUrl || undefined,
      startTimeSec: chart.startTimeSec ?? 0,
      endTimeSec: chart.endTimeSec ?? (chart.durationSec || 90),
    };
    if (includeSnapshot && Array.isArray(chart.notesSnapshot) && chart.notesSnapshot.length > 0) {
      return { ...base, notesSnapshot: chart.notesSnapshot };
    }
    return base;
  }

  serializeRoom(room) {
    return {
      id: room.id,
      code: room.code,
      name: room.name,
      isPublic: room.isPublic,
      mode: room.mode || 'open',
      pickMode: room.pickMode || 'host',
      judgeMode: room.judgeMode || 'standard',
      hostId: room.hostId,
      status: room.status,
      chart: this.serializeChartSummary(room.chart, false),
      guestChart: room.guestChart ? this.serializeChartSummary(room.guestChart, false) : null,
      rouletteWinner: room.rouletteWinner || null,
      startAtEpochMs: room.startAtEpochMs || null,
      allLoaded: Boolean(room.allLoaded),
      seriesWins: { ...(room.seriesWins || {}) },
      players: room.players.map((p) => ({
        clientId: p.clientId,
        username: p.username,
        level: p.level,
        lp: p.lp || 1050,
        title: p.title || '신입 비트러너',
        plateId: p.plateId || 'plate_violet',
        isBot: Boolean(p.isBot),
        botTier: p.botTier || undefined,
        ready: p.ready,
        loaded: Boolean(p.loaded),
        connected: p.connected,
        finished: p.finished,
        forfeited: p.forfeited,
        winsInRoom: Number(room.seriesWins?.[p.clientId] || 0),
        progress: p.progress,
      })),
      chat: room.chat.slice(-30),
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
      case 'ping':
        this.send(ws, {
          type: 'pong',
          clientTs: Number(msg.clientTs) || Date.now(),
          serverTs: Date.now(),
          onlineCount: this.clients.size,
          queueCount: this.matchQueue.size,
        });
        break;
      case 'bind_session':
        this.handleBindSession(ws, meta, msg);
        break;
      case 'list_rooms':
        this.send(ws, {
          type: 'room_list',
          rooms: this.getPublicRoomList(),
          onlineCount: this.clients.size,
          queueCount: this.matchQueue.size,
        });
        break;
      case 'join_queue':
        this.handleJoinQueue(ws, meta, msg);
        break;
      case 'leave_queue':
        this.handleLeaveQueue(ws, meta);
        break;
      case 'queue_vs_ai':
        this.handleQueueVsAi(ws, meta, msg);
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
      case 'suggest_chart':
        this.handleSuggestChart(ws, meta, msg);
        break;
      case 'set_room_rule':
        this.handleSetRoomRule(ws, meta, msg);
        break;
      case 'add_ai_bot':
        this.handleAddAiBot(ws, meta, msg);
        break;
      case 'remove_ai_bot':
        this.handleRemoveAiBot(ws, meta);
        break;
      case 'toggle_ready':
        this.handleToggleReady(ws, meta);
        break;
      case 'start_match':
        this.handleStartMatch(ws, meta, msg);
        break;
      case 'abort_match_load':
        this.handleAbortMatchLoad(ws, meta, msg);
        break;
      case 'match_loaded':
        this.handleMatchLoaded(ws, meta);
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
      case 'send_emote':
        this.handleSendEmote(ws, meta, msg);
        break;
      default:
        break;
    }
  }

  handleBindSession(ws, meta, msg) {
    const token = typeof msg.reconnectToken === 'string' ? msg.reconnectToken.trim().slice(0, 80) : '';
    if (!token) return;
    meta.reconnectToken = token;

    const suspended = this.suspendedTokens.get(token);
    if (!suspended) return;

    if (suspended.graceTimer) clearTimeout(suspended.graceTimer);
    this.suspendedTokens.delete(token);

    const room = suspended.roomId ? this.rooms.get(suspended.roomId) : null;
    if (room) {
      const player = room.players.find((p) => p.clientId === suspended.clientId);
      if (player) {
        meta.clientId = suspended.clientId;
        meta.roomId = room.id;
        player.ws = ws;
        player.connected = true;
        this.send(ws, {
          type: 'welcome',
          clientId: meta.clientId,
          publicRooms: this.getPublicRoomList(),
          onlineCount: this.clients.size,
          queueCount: this.matchQueue.size,
          reboundRoom: true,
        });
        this.broadcastRoom(room);
      }
    }
  }

  handleDisconnect(ws) {
    const meta = this.clients.get(ws);
    if (!meta) return;

    // Remove from matchmaking queue immediately
    if (this.matchQueue.has(meta.clientId)) {
      this.matchQueue.delete(meta.clientId);
      this.broadcastQueueStats();
    }

    // If browser client registered a reconnectToken and is inside an active room, give a 7s grace window
    const room = this.getRoomForClient(meta);
    if (meta.reconnectToken && room) {
      const player = room.players.find((p) => p.clientId === meta.clientId);
      if (player) {
        player.connected = false;
        this.broadcastRoom(room);
        const token = meta.reconnectToken;
        const snapshotMeta = { ...meta };
        this.clients.delete(ws);

        const graceTimer = setTimeout(() => {
          this.suspendedTokens.delete(token);
          this.leaveCurrentRoom(null, snapshotMeta, true);
        }, 7000);

        this.suspendedTokens.set(token, {
          clientId: meta.clientId,
          roomId: room.id,
          graceTimer,
        });
        return;
      }
    }

    this.leaveCurrentRoom(ws, meta, true);
    this.clients.delete(ws);
  }

  sanitizePlayerIdentity(msg, fallbackName = 'Player') {
    const username = sanitizeSensitiveText(msg.username || fallbackName).slice(0, 24) || fallbackName;
    const level = Math.max(1, Math.min(200, Math.floor(Number(msg.level) || 1)));
    const lp = Math.max(0, Math.min(9999, Math.floor(Number(msg.lp) || 1050)));
    const title = sanitizeSensitiveText(msg.title || '신입 비트러너').slice(0, 36) || '신입 비트러너';
    const plateId =
      typeof msg.plateId === 'string' && /^plate_[a-z0-9_]+$/i.test(msg.plateId)
        ? msg.plateId
        : 'plate_violet';
    return { username, level, lp, title, plateId };
  }

  handleJoinQueue(ws, meta, msg) {
    if (meta.roomId) this.leaveCurrentRoom(ws, meta, false);

    const identity = this.sanitizePlayerIdentity(msg, 'Challenger');
    const preferredKeys = [4, 6, 7, 8].includes(Number(msg.preferredKeys))
      ? Number(msg.preferredKeys)
      : 'all';
    const rawPool = Array.isArray(msg.chartPool) ? msg.chartPool.slice(0, 24) : [];
    const chartPool = rawPool
      .filter((c) => c && !String(c.chartId || '').startsWith('draft_'))
      .map((c) => this.sanitizeChartSummary(c));

    // Try to pair immediately with an already-queued human opponent
    for (const [otherId, other] of this.matchQueue.entries()) {
      if (otherId === meta.clientId) continue;
      if (!other.ws || other.ws.readyState !== 1) {
        this.matchQueue.delete(otherId);
        continue;
      }
      const keysCompatible =
        preferredKeys === 'all' ||
        other.preferredKeys === 'all' ||
        preferredKeys === other.preferredKeys;
      if (!keysCompatible) continue;

      this.matchQueue.delete(otherId);
      const targetKeys =
        preferredKeys !== 'all'
          ? preferredKeys
          : other.preferredKeys !== 'all'
            ? other.preferredKeys
            : 4;
      const avgLp = (identity.lp + other.identity.lp) / 2;
      const mergedPool = [...chartPool, ...other.chartPool];
      const chosenChart = this.pickLadderChart(mergedPool, targetKeys, avgLp);

      this.launchLadderRoom(
        { ws: other.ws, meta: other.meta, identity: other.identity },
        { ws, meta, identity },
        chosenChart
      );
      this.broadcastQueueStats();
      return;
    }

    this.matchQueue.set(meta.clientId, {
      ws,
      meta,
      identity,
      preferredKeys,
      chartPool,
      joinedAt: Date.now(),
    });
    this.send(ws, {
      type: 'queue_status',
      queued: true,
      preferredKeys,
      onlineCount: this.clients.size,
      queueCount: this.matchQueue.size,
    });
    this.broadcastQueueStats();
  }

  handleLeaveQueue(ws, meta) {
    this.matchQueue.delete(meta.clientId);
    this.send(ws, {
      type: 'queue_status',
      queued: false,
      onlineCount: this.clients.size,
      queueCount: this.matchQueue.size,
    });
    this.broadcastQueueStats();
  }

  handleQueueVsAi(ws, meta, msg) {
    this.matchQueue.delete(meta.clientId);
    if (meta.roomId) this.leaveCurrentRoom(ws, meta, false);

    const identity = this.sanitizePlayerIdentity(msg, 'Challenger');
    const botKey = AI_BOT_CONFIGS[msg.botTier] ? msg.botTier : this.pickBotTierForLp(identity.lp);
    const preferredKeys = [4, 6, 7, 8].includes(Number(msg.preferredKeys))
      ? Number(msg.preferredKeys)
      : 4;
    const rawPool = Array.isArray(msg.chartPool) ? msg.chartPool.slice(0, 24) : [];
    const chartPool = rawPool
      .filter((c) => c && !String(c.chartId || '').startsWith('draft_'))
      .map((c) => this.sanitizeChartSummary(c));
    const chosenChart = msg.chart
      ? this.sanitizeChartSummary(msg.chart)
      : this.pickLadderChart(chartPool, preferredKeys, identity.lp);

    this.send(ws, {
      type: 'queue_status',
      queued: false,
      onlineCount: this.clients.size,
      queueCount: this.matchQueue.size,
    });

    // Create private Ladder vs AI room and start immediately
    const room = this.createRoomObject({
      hostWs: ws,
      hostMeta: meta,
      identity,
      roomName: `LADDER MATCH · vs ${AI_BOT_CONFIGS[botKey].username}`,
      isPublic: false,
      mode: 'ladder',
      chart: chosenChart,
    });

    this.attachAiBotToRoom(room, botKey);
    room.players[0].ready = true;
    this.broadcastRoom(room);
    this.beginMatchExecution(room);
  }

  pickBotTierForLp(lp) {
    if (lp >= 2050) return 'master';
    if (lp >= 1650) return 'diamond';
    if (lp >= 1200) return 'gold';
    return 'rookie';
  }

  pickLadderChart(pool, keyCount, avgLp) {
    const preferredDiffs =
      avgLp >= 1900
        ? ['expert', 'hard']
        : avgLp >= 1450
          ? ['hard', 'normal']
          : avgLp >= 1150
            ? ['normal', 'hard']
            : ['easy', 'normal'];

    const keyFiltered = pool.filter((c) => !keyCount || c.keyCount === keyCount);
    const source = keyFiltered.length > 0 ? keyFiltered : pool;
    if (source.length > 0) {
      const tierMatches = source.filter((c) => preferredDiffs.includes(c.difficulty));
      const pickFrom = tierMatches.length > 0 ? tierMatches : source;
      return pickFrom[crypto.randomInt(0, pickFrom.length)];
    }
    return this.sanitizeChartSummary({});
  }

  launchLadderRoom(p1, p2, chart) {
    const room = this.createRoomObject({
      hostWs: p1.ws,
      hostMeta: p1.meta,
      identity: p1.identity,
      roomName: `LADDER · ${p1.identity.username} vs ${p2.identity.username}`,
      isPublic: false,
      mode: 'ladder',
      chart,
    });

    room.players.push({
      ws: p2.ws,
      clientId: p2.meta.clientId,
      ...p2.identity,
      isBot: false,
      ready: true,
      loaded: false,
      connected: true,
      finished: false,
      forfeited: false,
      finalStats: null,
      latestCounts: null,
      progress: this.emptyProgress(),
    });
    p2.meta.roomId = room.id;
    room.players[0].ready = true;

    for (const pl of [p1, p2]) {
      this.send(pl.ws, {
        type: 'queue_status',
        queued: false,
        onlineCount: this.clients.size,
        queueCount: this.matchQueue.size,
      });
    }

    this.broadcastRoom(room);
    this.beginMatchExecution(room);
  }

  createRoomObject({ hostWs, hostMeta, identity, roomName, isPublic, mode = 'open', chart }) {
    const roomId = `room_${crypto.randomUUID().slice(0, 10)}`;
    const code = generateRoomCode(this.codeToRoomId);
    const room = {
      id: roomId,
      code,
      name: roomName,
      isPublic,
      mode,
      pickMode: 'host',
      judgeMode: 'standard',
      hostId: hostMeta.clientId,
      status: 'lobby',
      chart,
      guestChart: null,
      rouletteWinner: null,
      startAtEpochMs: null,
      allLoaded: false,
      loadTimeout: null,
      finishTimeout: null,
      botSimTimer: null,
      seriesWins: {},
      players: [
        {
          ws: hostWs,
          clientId: hostMeta.clientId,
          ...identity,
          isBot: false,
          ready: false,
          loaded: false,
          connected: true,
          finished: false,
          forfeited: false,
          finalStats: null,
          latestCounts: null,
          progress: this.emptyProgress(),
        },
      ],
      chat: [
        {
          id: `sys_${Date.now()}`,
          sender: 'SYSTEM',
          text:
            mode === 'ladder'
              ? `⚡ LADDER MATCH 성사! 스테이지: ${chart.title}`
              : `대전 방이 생성되었습니다. 초대 코드: ${code}`,
          at: new Date().toISOString(),
        },
      ],
      lastResult: null,
      createdAt: new Date().toISOString(),
    };

    this.rooms.set(roomId, room);
    this.codeToRoomId.set(code, roomId);
    hostMeta.roomId = roomId;
    return room;
  }

  handleCreateRoom(ws, meta, msg) {
    this.matchQueue.delete(meta.clientId);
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

    const identity = this.sanitizePlayerIdentity(msg, 'Player');
    const name =
      sanitizeSensitiveText(msg.roomName || `${identity.username}의 오픈 매치`).slice(0, 48) ||
      `${identity.username}의 오픈 매치`;
    const chart = this.sanitizeChartSummary(msg.chart);

    const room = this.createRoomObject({
      hostWs: ws,
      hostMeta: meta,
      identity,
      roomName: name,
      isPublic: msg.isPublic !== false,
      mode: 'open',
      chart,
    });
    if (msg.pickMode === 'roulette') room.pickMode = 'roulette';
    if (msg.judgeMode === 'hard') room.judgeMode = 'hard';

    this.broadcastRoom(room);
    this.broadcastPublicLobbyList();
  }

  handleJoinRoom(ws, meta, msg) {
    this.matchQueue.delete(meta.clientId);
    if (meta.roomId) this.leaveCurrentRoom(ws, meta, false);

    const rawCode = String(msg.code || '').trim().toUpperCase();
    const roomId = msg.roomId || this.codeToRoomId.get(rawCode);
    const room = roomId ? this.rooms.get(roomId) : null;

    if (!room) {
      this.sendError(ws, 'ROOM_NOT_FOUND', '해당 초대 코드 또는 대전 방을 찾을 수 없습니다.');
      return;
    }
    // If an AI bot is occupying Slot 2 in lobby, automatically swap out the bot for the real human challenger!
    const botIdx = room.players.findIndex((p) => p.isBot);
    if (room.status === 'lobby' && botIdx !== -1) {
      room.players.splice(botIdx, 1);
    }
    if (room.players.length >= 2) {
      this.sendError(ws, 'ROOM_FULL', '이미 2명이 가득 찬 방입니다.');
      return;
    }
    if (room.status !== 'lobby') {
      this.sendError(ws, 'MATCH_IN_PROGRESS', '이미 대전이 진행 중인 방입니다.');
      return;
    }

    const identity = this.sanitizePlayerIdentity(msg, 'Challenger');

    room.players.push({
      ws,
      clientId: meta.clientId,
      ...identity,
      isBot: false,
      ready: false,
      loaded: false,
      connected: true,
      finished: false,
      forfeited: false,
      finalStats: null,
      latestCounts: null,
      progress: this.emptyProgress(),
    });
    meta.roomId = room.id;

    room.chat.push({
      id: `sys_${Date.now()}`,
      sender: 'SYSTEM',
      text: `${identity.username}님이 입장했습니다.`,
      at: new Date().toISOString(),
    });

    this.broadcastRoom(room);
    this.broadcastPublicLobbyList();
  }

  attachAiBotToRoom(room, botTier = 'gold') {
    const cfg = AI_BOT_CONFIGS[botTier] || AI_BOT_CONFIGS.gold;
    const botId = `bot_${botTier}_${crypto.randomBytes(3).toString('hex')}`;
    room.players.push({
      ws: null,
      clientId: botId,
      username: cfg.username,
      level: cfg.level,
      lp: cfg.lp,
      title: cfg.title,
      plateId: cfg.plateId,
      isBot: true,
      botTier,
      ready: true,
      loaded: true,
      connected: true,
      finished: false,
      forfeited: false,
      finalStats: null,
      latestCounts: null,
      progress: this.emptyProgress(),
    });
    room.chat.push({
      id: `sys_${Date.now()}`,
      sender: cfg.username,
      clientId: botId,
      text: '⚡ AI 라이벌 접속 완료! 언제든 READY 후 시작하세요!',
      at: new Date().toISOString(),
    });
  }

  handleAddAiBot(ws, meta, msg) {
    const room = this.getRoomForClient(meta);
    if (!room || room.status !== 'lobby') return;
    if (room.hostId !== meta.clientId) {
      this.sendError(ws, 'HOST_ONLY', 'AI 라이벌 소환은 방장만 할 수 있습니다.');
      return;
    }
    const existingBotIdx = room.players.findIndex((p) => p.isBot);
    if (existingBotIdx !== -1) {
      room.players.splice(existingBotIdx, 1);
    }
    if (room.players.length >= 2) {
      this.sendError(ws, 'ROOM_FULL', '이미 상대 플레이어가 입장해 있습니다.');
      return;
    }
    const botTier = AI_BOT_CONFIGS[msg?.botTier] ? msg.botTier : 'gold';
    this.attachAiBotToRoom(room, botTier);
    this.broadcastRoom(room);
    this.broadcastPublicLobbyList();
  }

  handleRemoveAiBot(ws, meta) {
    const room = this.getRoomForClient(meta);
    if (!room || room.status !== 'lobby' || room.hostId !== meta.clientId) return;
    const botIdx = room.players.findIndex((p) => p.isBot);
    if (botIdx === -1) return;
    room.players.splice(botIdx, 1);
    this.broadcastRoom(room);
    this.broadcastPublicLobbyList();
  }

  handleSetRoomRule(ws, meta, msg) {
    const room = this.getRoomForClient(meta);
    if (!room || room.status !== 'lobby') return;
    if (room.hostId !== meta.clientId) {
      this.sendError(ws, 'HOST_ONLY', '방 규칙 변경은 방장만 가능합니다.');
      return;
    }
    if (msg.pickMode === 'host' || msg.pickMode === 'roulette') {
      room.pickMode = msg.pickMode;
    }
    if (msg.judgeMode === 'standard' || msg.judgeMode === 'hard') {
      room.judgeMode = msg.judgeMode;
    }
    for (const p of room.players) {
      if (!p.isBot) p.ready = false;
    }
    room.chat.push({
      id: `sys_${Date.now()}`,
      sender: 'SYSTEM',
      text: `방 규칙 변경: ${room.pickMode === 'roulette' ? '양측 선곡 랜덤 룰렛' : '방장 지정 선곡'} · ${
        room.judgeMode === 'hard' ? 'HARD 판정' : 'STANDARD 판정'
      }`,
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
    room.rouletteWinner = null;
    for (const p of room.players) {
      if (!p.isBot) p.ready = false;
    }
    room.chat.push({
      id: `sys_${Date.now()}`,
      sender: 'SYSTEM',
      text: `곡이 변경되었습니다: ${room.chart.title} (${room.chart.difficulty.toUpperCase()} · ${room.chart.keyCount}K)`,
      at: new Date().toISOString(),
    });

    this.broadcastRoom(room);
    this.broadcastPublicLobbyList();
  }

  handleSuggestChart(ws, meta, msg) {
    const room = this.getRoomForClient(meta);
    if (!room || room.status !== 'lobby') return;
    if (String(msg?.chart?.chartId || '').startsWith('draft_')) {
      this.sendError(ws, 'LOCAL_DRAFT_UNSUPPORTED', '로컬 임시 저장 맵은 PvP에서 선택할 수 없습니다.');
      return;
    }
    const player = room.players.find((p) => p.clientId === meta.clientId);
    if (!player) return;

    room.guestChart = this.sanitizeChartSummary(msg.chart);
    room.chat.push({
      id: `sys_${Date.now()}`,
      sender: 'SYSTEM',
      text: `${player.username}님의 추천 선곡 등록: ${room.guestChart.title} (${room.guestChart.difficulty.toUpperCase()} · ${room.guestChart.keyCount}K)`,
      at: new Date().toISOString(),
    });
    this.broadcastRoom(room);
  }

  handleToggleReady(ws, meta) {
    const room = this.getRoomForClient(meta);
    if (!room || room.status !== 'lobby') return;
    const player = room.players.find((p) => p.clientId === meta.clientId);
    if (!player || player.isBot) return;
    player.ready = !player.ready;
    this.broadcastRoom(room);
  }

  handleStartMatch(ws, meta, msg = {}) {
    const room = this.getRoomForClient(meta);
    if (!room) return;
    if (room.hostId !== meta.clientId) {
      this.sendError(ws, 'HOST_ONLY', '대전 시작은 방장만 할 수 있습니다.');
      return;
    }
    if (room.status !== 'lobby') return;

    // Allow solo host in an Open Room to click "AI 라이벌과 바로 시작" atomically in 1 click
    if (room.players.length < 2 && msg?.autoAddBot) {
      const botTier = AI_BOT_CONFIGS[msg.botTier]
        ? msg.botTier
        : this.pickBotTierForLp(room.players[0]?.lp || 1050);
      this.attachAiBotToRoom(room, botTier);
    }

    if (room.players.length < 2) {
      this.sendError(ws, 'NEED_OPPONENT', '대전하려면 상대 플레이어가 입장하거나 AI 라이벌을 소환해야 합니다.');
      return;
    }

    // Host clicking MATCH START implicitly readies the Host; only non-host challengers must be READY
    const challengersReady = room.players.every(
      (p) => p.clientId === room.hostId || p.ready || p.isBot
    );
    if (!challengersReady) {
      this.sendError(ws, 'NOT_ALL_READY', '상대 플레이어가 준비 완료(READY) 상태여야 시작할 수 있습니다.');
      return;
    }
    for (const p of room.players) {
      if (p.clientId === room.hostId) p.ready = true;
    }

    // DJMAX Open Match Roulette: if pickMode === 'roulette' and guestChart is set, spin 50/50!
    if (room.pickMode === 'roulette' && room.guestChart) {
      const pickGuest = crypto.randomInt(0, 2) === 1;
      room.rouletteWinner = pickGuest ? 'guest' : 'host';
      if (pickGuest) {
        room.chart = room.guestChart;
      }
    } else {
      room.rouletteWinner = 'host';
    }

    this.beginMatchExecution(room);
  }

  handleAbortMatchLoad(_ws, meta, msg = {}) {
    const room = this.getRoomForClient(meta);
    if (!room || room.status !== 'playing') return;
    this.clearRoomTimers(room);
    room.status = 'lobby';
    room.allLoaded = false;
    room.startAtEpochMs = null;
    for (const p of room.players) {
      p.loaded = Boolean(p.isBot);
      p.finished = false;
      p.forfeited = false;
      p.progress = this.emptyProgress();
    }
    const reason = sanitizeSensitiveText(msg?.reason || '선택한 곡의 노트 데이터를 불러올 수 없어 대기실로 돌아왔습니다.').slice(0, 140);
    room.chat.push({
      id: `sys_${Date.now()}`,
      sender: 'SYSTEM',
      text: `⚠️ ${reason}`,
      at: new Date().toISOString(),
    });
    this.broadcastRoom(room);
    this.broadcastToRoom(room, {
      type: 'match_aborted',
      roomId: room.id,
      reason,
    });
    this.broadcastPublicLobbyList();
  }

  beginMatchExecution(room) {
    room.status = 'playing';
    room.lastResult = null;
    room.allLoaded = false;
    room.startAtEpochMs = Date.now() + 2800;
    this.clearRoomTimers(room);

    for (const p of room.players) {
      p.finished = false;
      p.forfeited = false;
      p.loaded = Boolean(p.isBot);
      p.finalStats = null;
      p.latestCounts = null;
      p.progress = this.emptyProgress();
    }

    this.broadcastRoom(room);
    this.broadcastToRoom(room, {
      type: 'match_start',
      roomId: room.id,
      mode: room.mode || 'open',
      judgeMode: room.judgeMode || 'standard',
      rouletteWinner: room.rouletteWinner,
      chart: this.serializeChartSummary(room.chart, true),
      startAtEpochMs: room.startAtEpochMs,
    });
    this.broadcastPublicLobbyList();

    // Load barrier fallback: if a client hasn't sent `match_loaded` within 6.5s, release barrier anyway
    room.loadTimeout = setTimeout(() => {
      if (room.status === 'playing' && !room.allLoaded) {
        this.releaseMatchGo(room);
      }
    }, 6500);
  }

  handleMatchLoaded(ws, meta) {
    const room = this.getRoomForClient(meta);
    if (!room || room.status !== 'playing' || room.allLoaded) return;
    const player = room.players.find((p) => p.clientId === meta.clientId);
    if (!player) return;
    player.loaded = true;
    this.broadcastRoom(room);

    const everyoneReady = room.players.every((p) => p.loaded || !p.connected || p.isBot);
    if (everyoneReady) {
      this.releaseMatchGo(room);
    }
  }

  releaseMatchGo(room) {
    if (room.allLoaded || room.status !== 'playing') return;
    if (room.loadTimeout) {
      clearTimeout(room.loadTimeout);
      room.loadTimeout = null;
    }
    room.allLoaded = true;
    room.startAtEpochMs = Date.now() + 2300; // Gives 2.3s for crisp VS splash + synced 3-2-1 start
    this.broadcastRoom(room);
    this.broadcastToRoom(room, {
      type: 'match_go',
      roomId: room.id,
      startAtEpochMs: room.startAtEpochMs,
    });

    // If room contains an AI Rival bot, start real-time note-by-note simulation synced to startAtEpochMs!
    const bot = room.players.find((p) => p.isBot);
    if (bot) {
      this.startBotSimulation(room, bot);
    }
  }

  startBotSimulation(room, bot) {
    if (room.botSimTimer) clearInterval(room.botSimTimer);
    const cfg = AI_BOT_CONFIGS[bot.botTier] || AI_BOT_CONFIGS.gold;
    const totalNotes = Math.max(
      20,
      Array.isArray(room.chart.notesSnapshot) && room.chart.notesSnapshot.length > 0
        ? room.chart.notesSnapshot.length
        : Number(room.chart.noteCount) || 160
    );
    const keyCount = Math.max(4, Math.min(8, Number(room.chart.keyCount) || 4));
    const snapshotNotes = Array.isArray(room.chart.notesSnapshot) ? room.chart.notesSnapshot : null;
    const durationMs = Math.max(15000, (Number(room.chart.durationSec) || 75) * 1000);
    const gameplayStartEpoch = (room.startAtEpochMs || Date.now()) + 2250; // after 3-2-1 countdown

    let resolvedNotes = 0;
    let combo = 0;
    let maxCombo = 0;
    let health = 100;
    let judgementSeq = 0;
    const counts = { PERFECT: 0, GOOD: 0, OFFBEAT: 0, MISS: 0 };

    room.botSimTimer = setInterval(() => {
      if (room.status !== 'playing' || bot.finished) {
        clearInterval(room.botSimTimer);
        room.botSimTimer = null;
        return;
      }

      const elapsed = Date.now() - gameplayStartEpoch;
      if (elapsed < 0) return;

      const ratio = Math.max(0, Math.min(1, elapsed / durationMs));
      const targetNotes = snapshotNotes
        ? snapshotNotes.filter((n) => n.timeMs <= elapsed).length
        : Math.min(totalNotes, Math.floor(ratio * totalNotes));

      let lastJ = bot.progress.lastJudgement;
      const hitLanes = [];
      while (resolvedNotes < targetNotes) {
        const noteLane = snapshotNotes?.[resolvedNotes]
          ? snapshotNotes[resolvedNotes].lane % keyCount
          : resolvedNotes % keyCount;
        resolvedNotes += 1;
        judgementSeq += 1;
        const r = Math.random();
        if (r < cfg.weights.PERFECT) {
          counts.PERFECT += 1;
          combo += 1;
          health = Math.min(100, health + 1.4);
          lastJ = 'PERFECT';
          hitLanes.push(noteLane);
        } else if (r < cfg.weights.PERFECT + cfg.weights.GOOD) {
          counts.GOOD += 1;
          combo += 1;
          health = Math.min(100, health + 0.6);
          lastJ = 'GOOD';
          hitLanes.push(noteLane);
        } else if (r < cfg.weights.PERFECT + cfg.weights.GOOD + cfg.weights.OFFBEAT) {
          counts.OFFBEAT += 1;
          combo = 0;
          health = Math.max(8, health - 3.5);
          lastJ = 'OFFBEAT';
          hitLanes.push(noteLane);
        } else {
          counts.MISS += 1;
          combo = 0;
          health = Math.max(8, health - 7);
          lastJ = 'MISS';
        }
        if (combo > maxCombo) maxCombo = combo;
      }

      const activeHoldLanes = snapshotNotes
        ? snapshotNotes
            .filter(
              (n) =>
                n.type === 'hold' &&
                n.durationMs > 0 &&
                n.timeMs <= elapsed &&
                n.timeMs + n.durationMs >= elapsed
            )
            .map((n) => n.lane % keyCount)
            .slice(0, 4)
        : [];

      const liveCanonical = computeCanonicalScore(counts, maxCombo);
      const weightedSoFar = counts.PERFECT * 1.0 + counts.GOOD * 0.7 + counts.OFFBEAT * 0.3;
      const proportionalScore = Math.min(
        1_000_000,
        Math.round(
          (weightedSoFar / totalNotes) * 900_000 + (maxCombo / totalNotes) * 100_000
        )
      );

      bot.latestCounts = { ...counts };
      bot.progress = {
        score: proportionalScore,
        accuracy: resolvedNotes > 0 ? liveCanonical.accuracy : 100,
        combo,
        maxCombo,
        progressRatio: Math.round(ratio * 1000) / 1000,
        lastJudgement: lastJ,
        judgementSeq,
        health: Math.round(health),
        activeLanes: Array.from(new Set([...activeHoldLanes, ...hitLanes.slice(-2)])),
        lastHitLanes: hitLanes.slice(-4),
        fullComboAlive: counts.MISS === 0 && counts.OFFBEAT === 0,
      };

      for (const peer of room.players) {
        if (!peer.isBot && peer.connected) {
          this.send(peer.ws, {
            type: 'opponent_progress',
            clientId: bot.clientId,
            progress: bot.progress,
          });
        }
      }

      if (ratio >= 1 && resolvedNotes >= totalNotes) {
        clearInterval(room.botSimTimer);
        room.botSimTimer = null;
        const finalCanonical = computeCanonicalScore(counts, maxCombo);
        bot.finished = true;
        bot.finalStats = finalCanonical;
        bot.progress = {
          ...bot.progress,
          score: finalCanonical.score,
          accuracy: finalCanonical.accuracy,
          maxCombo: finalCanonical.maxCombo,
          progressRatio: 1,
        };
        this.broadcastRoom(room);
        this.checkMatchCompletion(room);
      }
    }, 240);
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

    if (msg.counts && typeof msg.counts === 'object') {
      player.latestCounts = {
        PERFECT: Math.max(0, Math.floor(Number(msg.counts.PERFECT) || 0)),
        GOOD: Math.max(0, Math.floor(Number(msg.counts.GOOD) || 0)),
        OFFBEAT: Math.max(0, Math.floor(Number(msg.counts.OFFBEAT) || 0)),
        MISS: Math.max(0, Math.floor(Number(msg.counts.MISS) || 0)),
      };
    }

    const sanitizeLaneList = (arr) =>
      Array.isArray(arr)
        ? arr
            .map((v) => Math.floor(Number(v)))
            .filter((v) => Number.isFinite(v) && v >= 0 && v <= 7)
            .slice(0, 8)
        : undefined;

    player.progress = {
      score,
      accuracy,
      combo,
      maxCombo,
      progressRatio,
      lastJudgement: typeof msg.lastJudgement === 'string' ? msg.lastJudgement.slice(0, 12) : null,
      judgementSeq: Number.isFinite(Number(msg.judgementSeq))
        ? Math.max(0, Math.floor(Number(msg.judgementSeq)))
        : undefined,
      health: Number.isFinite(Number(msg.health))
        ? Math.max(0, Math.min(100, Math.round(Number(msg.health))))
        : undefined,
      activeLanes: sanitizeLaneList(msg.activeLanes),
      lastHitLanes: sanitizeLaneList(msg.lastHitLanes),
      fullComboAlive:
        typeof msg.fullComboAlive === 'boolean' ? msg.fullComboAlive : undefined,
    };

    // If opponent already finished, keep extending grace timer while this player is actively progressing!
    if (room.finishTimeout) {
      clearTimeout(room.finishTimeout);
      room.finishTimeout = setTimeout(() => {
        if (room.status === 'playing') {
          this.finalizeMatch(room);
        }
      }, 22000);
    }

    for (const peer of room.players) {
      if (peer.clientId !== meta.clientId && peer.connected && !peer.isBot) {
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
      fullComboAlive: canonical.counts.MISS === 0 && canonical.counts.OFFBEAT === 0,
    };

    // If playing against an AI bot that still has >2s left on an unknown YouTube duration, finish bot smoothly within 900ms
    const bot = room.players.find((p) => p.isBot && !p.finished);
    if (bot) {
      setTimeout(() => {
        if (room.status === 'playing' && !bot.finished) {
          this.completeBotRemainingNotes(room, bot);
        }
      }, 850);
    }

    this.broadcastRoom(room);
    this.checkMatchCompletion(room);
  }

  completeBotRemainingNotes(room, bot) {
    if (room.botSimTimer) {
      clearInterval(room.botSimTimer);
      room.botSimTimer = null;
    }
    const cfg = AI_BOT_CONFIGS[bot.botTier] || AI_BOT_CONFIGS.gold;
    const totalNotes = Math.max(20, Number(room.chart.noteCount) || 160);
    const counts = bot.latestCounts
      ? { ...bot.latestCounts }
      : { PERFECT: 0, GOOD: 0, OFFBEAT: 0, MISS: 0 };
    let done = counts.PERFECT + counts.GOOD + counts.OFFBEAT + counts.MISS;
    let combo = bot.progress.combo || 0;
    let maxCombo = bot.progress.maxCombo || 0;

    while (done < totalNotes) {
      done += 1;
      const r = Math.random();
      if (r < cfg.weights.PERFECT) {
        counts.PERFECT += 1;
        combo += 1;
      } else if (r < cfg.weights.PERFECT + cfg.weights.GOOD) {
        counts.GOOD += 1;
        combo += 1;
      } else if (r < cfg.weights.PERFECT + cfg.weights.GOOD + cfg.weights.OFFBEAT) {
        counts.OFFBEAT += 1;
        combo = 0;
      } else {
        counts.MISS += 1;
        combo = 0;
      }
      if (combo > maxCombo) maxCombo = combo;
    }

    const finalCanonical = computeCanonicalScore(counts, maxCombo);
    bot.finished = true;
    bot.finalStats = finalCanonical;
    bot.progress = {
      ...bot.progress,
      score: finalCanonical.score,
      accuracy: finalCanonical.accuracy,
      maxCombo: finalCanonical.maxCombo,
      progressRatio: 1,
    };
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
      counts: player.latestCounts || { PERFECT: 0, GOOD: 0, OFFBEAT: 0, MISS: 0 },
    };

    const bot = room.players.find((p) => p.isBot && !p.finished);
    if (bot) {
      this.completeBotRemainingNotes(room, bot);
    }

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
    this.clearRoomTimers(room);
    room.status = 'lobby';
    room.startAtEpochMs = null;
    room.allLoaded = false;
    room.rouletteWinner = null;
    for (const p of room.players) {
      p.ready = Boolean(p.isBot);
      p.loaded = Boolean(p.isBot);
      p.finished = false;
      p.forfeited = false;
      p.finalStats = null;
      p.latestCounts = null;
      p.progress = this.emptyProgress();
    }
    this.broadcastRoom(room);
    this.broadcastPublicLobbyList();
  }

  handleChat(ws, meta, msg) {
    const room = this.getRoomForClient(meta);
    if (!room) return;
    const now = Date.now();
    if (now - (meta.lastChatAt || 0) < 350) return;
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

  handleSendEmote(ws, meta, msg) {
    const room = this.getRoomForClient(meta);
    if (!room) return;
    const now = Date.now();
    if (now - (meta.lastEmoteAt || 0) < 700) return;
    meta.lastEmoteAt = now;
    const player = room.players.find((p) => p.clientId === meta.clientId);
    if (!player) return;
    const emoteId = String(msg.emoteId || '').replace(/[^a-z0-9_]/gi, '').slice(0, 24);
    if (!emoteId) return;

    this.broadcastToRoom(room, {
      type: 'emote_burst',
      clientId: player.clientId,
      username: player.username,
      emoteId,
    });
  }

  checkMatchCompletion(room) {
    const activeDone = room.players.every((p) => p.finished || !p.connected);
    if (activeDone) {
      this.finalizeMatch(room);
      return;
    }
    if (!room.finishTimeout) {
      room.finishTimeout = setTimeout(() => {
        if (room.status === 'playing') {
          this.finalizeMatch(room);
        }
      }, 32000);
    }
  }

  finalizeMatch(room) {
    this.clearRoomTimers(room);
    if (room.status === 'finished') return;
    room.status = 'finished';

    const results = room.players.map((p) => {
      const fallbackCanonical = p.latestCounts
        ? computeCanonicalScore(p.latestCounts, p.progress.maxCombo)
        : null;
      const stats = p.finalStats ?? fallbackCanonical ?? {
        score: p.progress.score,
        accuracy: p.progress.accuracy,
        maxCombo: p.progress.maxCombo,
        counts: { PERFECT: 0, GOOD: 0, OFFBEAT: 0, MISS: 0 },
      };
      return {
        clientId: p.clientId,
        username: p.username,
        level: p.level,
        lp: p.lp || 1050,
        title: p.title || '신입 비트러너',
        plateId: p.plateId || 'plate_violet',
        isBot: Boolean(p.isBot),
        score: stats.score,
        accuracy: stats.accuracy,
        maxCombo: stats.maxCombo,
        counts: stats.counts,
        forfeited: p.forfeited || (!p.connected && !p.isBot),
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

    if (winnerId && !isDraw) {
      room.seriesWins[winnerId] = Number(room.seriesWins[winnerId] || 0) + 1;
    }

    const bot = room.players.find((p) => p.isBot);
    if (bot) {
      room.chat.push({
        id: `bot_gg_${Date.now()}`,
        sender: bot.username,
        clientId: bot.clientId,
        text: winnerId === bot.clientId ? '👑 GG! 다음 판에 다시 도전해 보세요!' : '👏 대단한 실력이네요! GG WP!',
        at: new Date().toISOString(),
      });
    }

    const matchResult = {
      matchId: `m_${crypto.randomUUID().slice(0, 10)}`,
      roomId: room.id,
      mode: room.mode || 'open',
      judgeMode: room.judgeMode || 'standard',
      chart: this.serializeChartSummary(room.chart, false),
      winnerId,
      isDraw,
      players: results,
      seriesWins: { ...room.seriesWins },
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

    // If only an AI bot remains in the room, close the room cleanly!
    const remainingHumans = room.players.filter((p) => !p.isBot);
    if (remainingHumans.length === 0) {
      this.clearRoomTimers(room);
      this.codeToRoomId.delete(room.code);
      this.rooms.delete(room.id);
    } else {
      if (room.hostId === meta.clientId) {
        room.hostId = remainingHumans[0].clientId;
        room.chat.push({
          id: `sys_${Date.now()}`,
          sender: 'SYSTEM',
          text: `${remainingHumans[0].username}님이 새 방장이 되었습니다.`,
          at: new Date().toISOString(),
        });
      }
      if (room.status === 'finished') {
        room.status = 'lobby';
        room.startAtEpochMs = null;
      }
      if (room.status === 'lobby') {
        for (const p of room.players) {
          p.ready = Boolean(p.isBot);
          p.loaded = Boolean(p.isBot);
          p.finished = false;
          p.forfeited = false;
          p.finalStats = null;
          p.latestCounts = null;
        }
      }
      this.broadcastRoom(room);
    }

    if (!isDisconnect && ws) {
      this.send(ws, {
        type: 'left_room',
        publicRooms: this.getPublicRoomList(),
      });
    }
    this.broadcastPublicLobbyList();
  }

  getRoomForClient(meta) {
    return meta.roomId ? this.rooms.get(meta.roomId) || null : null;
  }

  sanitizeChartSummary(raw) {
    const c = raw && typeof raw === 'object' ? raw : {};
    let notesSnapshot = undefined;
    if (Array.isArray(c.notesSnapshot) && c.notesSnapshot.length > 0 && c.notesSnapshot.length <= 5000) {
      notesSnapshot = c.notesSnapshot.map((n, i) => ({
        id: String(n.id || `n_${i}`).slice(0, 40),
        lane: Math.max(0, Math.min(7, Math.floor(Number(n.lane) || 0))),
        timeMs: Math.max(0, Math.round(Number(n.timeMs) || 0)),
        durationMs: Math.max(0, Math.round(Number(n.durationMs) || 0)),
        type: n.type === 'hold' ? 'hold' : 'tap',
        accent: Boolean(n.accent),
      }));
    }

    const startTimeSec = Math.max(0, Number(c.startTimeSec) || 0);
    const endTimeSec = Math.max(
      startTimeSec + 10,
      Number(c.endTimeSec) || startTimeSec + (Number(c.durationSec) || 90)
    );

    return {
      chartId: String(c.chartId || 'chart_neon-horizon_4k_normal').slice(0, 120),
      title: sanitizeSensitiveText(c.title || 'Neon Horizon').slice(0, 140),
      artist: sanitizeSensitiveText(c.artist || 'BEATVERSE Sound Lab').slice(0, 120),
      difficulty: ['easy', 'normal', 'hard', 'expert'].includes(c.difficulty) ? c.difficulty : 'normal',
      keyCount: [4, 6, 7, 8].includes(Number(c.keyCount)) ? Number(c.keyCount) : 4,
      bpm: Math.max(40, Math.min(300, Number(c.bpm) || 128)),
      noteCount: notesSnapshot
        ? notesSnapshot.length
        : Math.max(1, Math.min(20000, Number(c.noteCount) || 179)),
      durationSec: Math.max(12, Math.min(900, Math.round(endTimeSec - startTimeSec))),
      thumbnailUrl: typeof c.thumbnailUrl === 'string' ? c.thumbnailUrl.slice(0, 500) : '',
      youtubeId: typeof c.youtubeId === 'string' ? c.youtubeId.slice(0, 32) : undefined,
      youtubeUrl: typeof c.youtubeUrl === 'string' ? c.youtubeUrl.slice(0, 300) : undefined,
      startTimeSec,
      endTimeSec,
      notesSnapshot,
    };
  }

  emptyProgress() {
    return {
      score: 0,
      accuracy: 100,
      combo: 0,
      maxCombo: 0,
      progressRatio: 0,
      lastJudgement: null,
      fullComboAlive: true,
    };
  }

  clearRoomTimers(room) {
    if (room.finishTimeout) {
      clearTimeout(room.finishTimeout);
      room.finishTimeout = null;
    }
    if (room.loadTimeout) {
      clearTimeout(room.loadTimeout);
      room.loadTimeout = null;
    }
    if (room.botSimTimer) {
      clearInterval(room.botSimTimer);
      room.botSimTimer = null;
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
      if (p.connected && !p.isBot && p.ws) {
        this.send(p.ws, payload);
      }
    }
  }

  broadcastRoom(room) {
    this.broadcastToRoom(room, { type: 'room_state', room: this.serializeRoom(room) });
  }

  broadcastPublicLobbyList() {
    const rooms = this.getPublicRoomList();
    for (const [ws, meta] of this.clients.entries()) {
      if (!meta.roomId) {
        this.send(ws, {
          type: 'room_list',
          rooms,
          onlineCount: this.clients.size,
          queueCount: this.matchQueue.size,
        });
      }
    }
  }

  broadcastQueueStats() {
    for (const [ws, meta] of this.clients.entries()) {
      if (!meta.roomId) {
        this.send(ws, {
          type: 'lobby_stats',
          onlineCount: this.clients.size,
          queueCount: this.matchQueue.size,
        });
      }
    }
  }
}
