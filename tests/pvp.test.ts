import { describe, expect, it } from 'vitest';
import { computeCanonicalScore, PvpRoomManager } from '../server/pvpService.js';

function createMockSocket() {
  const sent: Record<string, unknown>[] = [];
  return {
    readyState: 1,
    sent,
    send(str: string) {
      sent.push(JSON.parse(str));
    },
    lastOf(type: string) {
      for (let i = sent.length - 1; i >= 0; i--) {
        if (sent[i].type === type) return sent[i];
      }
      return null;
    },
  };
}

describe('Real-time 1:1 PvP RoomManager', () => {
  it('runs a full 2-player lifecycle: create -> join -> chart switch -> ready -> start -> live progress -> canonical result -> rematch', () => {
    const mgr = new PvpRoomManager();
    const hostWs = createMockSocket();
    const guestWs = createMockSocket();

    const hostId = mgr.registerClient(hostWs);
    const guestId = mgr.registerClient(guestWs);

    // 1. Host creates room
    mgr.handleMessage(hostWs, {
      type: 'create_room',
      roomName: '4K 결승전',
      isPublic: true,
      username: 'HostAlpha',
      level: 5,
      chart: { chartId: 'chart_neon-horizon_4k_normal', title: 'Neon Horizon', difficulty: 'normal', keyCount: 4, bpm: 128, noteCount: 179 },
    });

    const createdRoom = (hostWs.lastOf('room_state') as { room: { id: string; code: string; players: unknown[] } }).room;
    expect(createdRoom.code).toHaveLength(6);
    expect(createdRoom.players).toHaveLength(1);
    expect(mgr.getPublicRoomList()).toHaveLength(1);

    // 2. Guest joins by invite code
    mgr.handleMessage(guestWs, {
      type: 'join_room',
      code: createdRoom.code.toLowerCase(),
      username: 'GuestBeta',
      level: 3,
    });
    expect((guestWs.lastOf('room_state') as { room: { players: unknown[] } }).room.players).toHaveLength(2);

    // 3. Cannot start before both READY
    mgr.handleMessage(hostWs, { type: 'start_match' });
    expect(hostWs.lastOf('error')?.code).toBe('NOT_ALL_READY');

    // 4. Both toggle READY, then host changes chart -> resets READY safely
    mgr.handleMessage(hostWs, { type: 'toggle_ready' });
    mgr.handleMessage(guestWs, { type: 'toggle_ready' });
    mgr.handleMessage(hostWs, {
      type: 'select_chart',
      chart: { chartId: 'chart_cyber-drift_4k_hard', title: 'Cyber Drift', difficulty: 'hard', keyCount: 4, bpm: 150, noteCount: 250 },
    });
    const afterChange = (guestWs.lastOf('room_state') as { room: { players: { ready: boolean }[] } }).room;
    expect(afterChange.players.every((p) => !p.ready)).toBe(true);

    // 5. Both READY -> Host starts match
    mgr.handleMessage(hostWs, { type: 'toggle_ready' });
    mgr.handleMessage(guestWs, { type: 'toggle_ready' });
    mgr.handleMessage(hostWs, { type: 'start_match' });
    expect(hostWs.lastOf('match_start')).not.toBeNull();
    expect(guestWs.lastOf('match_start')).not.toBeNull();

    // 6. Real-time progress relay (clamped server-side!)
    mgr.handleMessage(hostWs, {
      type: 'progress_update',
      score: 9999999, // spoof attempt -> server clamps to 1,000,000
      accuracy: 98.5,
      combo: 42,
      maxCombo: 42,
      progressRatio: 0.5,
      lastJudgement: 'PERFECT',
    });
    const relayed = guestWs.lastOf('opponent_progress') as { progress: { score: number; combo: number } };
    expect(relayed.progress.score).toBe(1_000_000);
    expect(relayed.progress.combo).toBe(42);

    // 7. Finish match -> server computes canonical score from judgement counts
    mgr.handleMessage(hostWs, {
      type: 'finish_match',
      counts: { PERFECT: 90, GOOD: 10, OFFBEAT: 0, MISS: 0 },
      maxCombo: 100,
    });
    mgr.handleMessage(guestWs, {
      type: 'finish_match',
      counts: { PERFECT: 70, GOOD: 20, OFFBEAT: 5, MISS: 5 },
      maxCombo: 60,
    });

    const resultEv = hostWs.lastOf('match_result') as {
      result: { winnerId: string; isDraw: boolean; players: { clientId: string; score: number }[] };
    };
    expect(resultEv.result.isDraw).toBe(false);
    expect(resultEv.result.winnerId).toBe(hostId);
    expect(resultEv.result.players.find((p) => p.clientId === hostId)?.score).toBe(
      computeCanonicalScore({ PERFECT: 90, GOOD: 10, OFFBEAT: 0, MISS: 0 }, 100).score
    );
    expect(resultEv.result.players.find((p) => p.clientId === guestId)?.score).toBeLessThan(
      resultEv.result.players.find((p) => p.clientId === hostId)!.score
    );

    // 8. Rematch returns cleanly to lobby
    mgr.handleMessage(hostWs, { type: 'reset_rematch' });
    expect((guestWs.lastOf('room_state') as { room: { status: string } }).room.status).toBe('lobby');
  });

  it('awards victory to opponent on mid-match disconnect and promotes remaining player to host', () => {
    const mgr = new PvpRoomManager();
    const hostWs = createMockSocket();
    const guestWs = createMockSocket();
    mgr.registerClient(hostWs);
    const guestId = mgr.registerClient(guestWs);

    mgr.handleMessage(hostWs, { type: 'create_room', roomName: 'Disconnect Test', username: 'Host' });
    const code = (hostWs.lastOf('room_state') as { room: { code: string } }).room.code;
    mgr.handleMessage(guestWs, { type: 'join_room', code, username: 'Guest' });
    mgr.handleMessage(hostWs, { type: 'toggle_ready' });
    mgr.handleMessage(guestWs, { type: 'toggle_ready' });
    mgr.handleMessage(hostWs, { type: 'start_match' });

    // Host disconnects mid-match
    mgr.handleDisconnect(hostWs);

    const matchRes = guestWs.lastOf('match_result') as { result: { winnerId: string } };
    expect(matchRes.result.winnerId).toBe(guestId);

    const roomAfter = (guestWs.lastOf('room_state') as { room: { hostId: string; players: unknown[] } }).room;
    expect(roomAfter.hostId).toBe(guestId);
    expect(roomAfter.players).toHaveLength(1);
  });

  it('rejects local draft charts and resets room to lobby if one player leaves after match finished', () => {
    const mgr = new PvpRoomManager();
    const hostWs = createMockSocket();
    const guestWs = createMockSocket();
    const newcomerWs = createMockSocket();
    mgr.registerClient(hostWs);
    mgr.registerClient(guestWs);
    mgr.registerClient(newcomerWs);

    // Reject local draft chart on room creation
    mgr.handleMessage(hostWs, {
      type: 'create_room',
      roomName: 'Draft Test',
      username: 'Host',
      chart: { chartId: 'draft_local_123', title: 'Local Draft' },
    });
    expect(hostWs.lastOf('error')?.code).toBe('LOCAL_DRAFT_UNSUPPORTED');

    // Create valid room, play, finish, then guest leaves -> room must return to 'lobby' so newcomer can join
    mgr.handleMessage(hostWs, { type: 'create_room', roomName: 'PostFinish', username: 'Host' });
    const code = (hostWs.lastOf('room_state') as { room: { code: string } }).room.code;
    mgr.handleMessage(guestWs, { type: 'join_room', code, username: 'Guest' });
    mgr.handleMessage(hostWs, { type: 'toggle_ready' });
    mgr.handleMessage(guestWs, { type: 'toggle_ready' });
    mgr.handleMessage(hostWs, { type: 'start_match' });
    mgr.handleMessage(hostWs, { type: 'finish_match', counts: { PERFECT: 10, GOOD: 0, OFFBEAT: 0, MISS: 0 }, maxCombo: 10 });
    mgr.handleMessage(guestWs, { type: 'finish_match', counts: { PERFECT: 5, GOOD: 5, OFFBEAT: 0, MISS: 0 }, maxCombo: 10 });

    mgr.handleMessage(guestWs, { type: 'leave_room' });
    expect((hostWs.lastOf('room_state') as { room: { status: string } }).room.status).toBe('lobby');

    mgr.handleMessage(newcomerWs, { type: 'join_room', code, username: 'NewChallenger' });
    expect((newcomerWs.lastOf('room_state') as { room: { players: unknown[] } }).room.players).toHaveLength(2);
  });

  it('pairs two players automatically via DJMAX Ladder Queue and runs match_loaded -> match_go sync barrier', () => {
    const mgr = new PvpRoomManager();
    const p1Ws = createMockSocket();
    const p2Ws = createMockSocket();
    mgr.registerClient(p1Ws);
    mgr.registerClient(p2Ws);

    // P1 enters Ladder Queue
    mgr.handleMessage(p1Ws, {
      type: 'join_queue',
      username: 'LadderAlpha',
      level: 8,
      lp: 1410,
      title: '골드 챌린저',
      plateId: 'plate_gold',
      preferredKeys: 4,
      chartPool: [
        { chartId: 'chart_aurora-pulse_4k_normal', title: 'Aurora Pulse', difficulty: 'normal', keyCount: 4, bpm: 140, noteCount: 210 },
      ],
    });
    expect((p1Ws.lastOf('queue_status') as { queued: boolean }).queued).toBe(true);

    // P2 enters Ladder Queue -> instant match!
    mgr.handleMessage(p2Ws, {
      type: 'join_queue',
      username: 'LadderBravo',
      level: 9,
      lp: 1450,
      preferredKeys: 'all',
      chartPool: [],
    });

    expect(p1Ws.lastOf('match_start')).not.toBeNull();
    expect(p2Ws.lastOf('match_start')).not.toBeNull();
    expect(p1Ws.lastOf('match_go')).toBeNull(); // Barrier holds until both loaded!

    mgr.handleMessage(p1Ws, { type: 'match_loaded' });
    expect(p1Ws.lastOf('match_go')).toBeNull();

    mgr.handleMessage(p2Ws, { type: 'match_loaded' });
    expect(p1Ws.lastOf('match_go')).not.toBeNull();
    expect(p2Ws.lastOf('match_go')).not.toBeNull();
  });

  it('spawns AI Rival bot, swaps bot out cleanly when a real human joins in lobby, and recovers dropped reconnectToken sessions', () => {
    const mgr = new PvpRoomManager();
    const hostWs = createMockSocket();
    const humanWs = createMockSocket();
    const reboundWs = createMockSocket();
    const hostId = mgr.registerClient(hostWs);
    mgr.registerClient(humanWs);

    mgr.handleMessage(hostWs, { type: 'bind_session', reconnectToken: 'tok_persistent_host_12345' });
    mgr.handleMessage(hostWs, {
      type: 'create_room',
      roomName: 'Open Arena',
      username: 'HostDJ',
      pickMode: 'roulette',
      judgeMode: 'hard',
    });
    const code = (hostWs.lastOf('room_state') as { room: { code: string } }).room.code;

    // Add AI Rival Bot -> room has 2 players (1 human + 1 bot)
    mgr.handleMessage(hostWs, { type: 'add_ai_bot', botTier: 'diamond' });
    const withBot = (hostWs.lastOf('room_state') as { room: { players: { isBot: boolean }[] } }).room;
    expect(withBot.players).toHaveLength(2);
    expect(withBot.players[1].isBot).toBe(true);

    // Real human joins by code -> AI bot automatically steps aside!
    mgr.handleMessage(humanWs, { type: 'join_room', code, username: 'RealFriend' });
    const withHuman = (hostWs.lastOf('room_state') as { room: { players: { username: string; isBot: boolean }[] } }).room;
    expect(withHuman.players).toHaveLength(2);
    expect(withHuman.players.some((p) => p.isBot)).toBe(false);
    expect(withHuman.players[1].username).toBe('RealFriend');

    // Ping / Pong telemetry & Emote stamp broadcast
    mgr.handleMessage(hostWs, { type: 'ping', clientTs: 1000 });
    expect(hostWs.lastOf('pong')).not.toBeNull();
    mgr.handleMessage(hostWs, { type: 'send_emote', emoteId: 'lets_go' });
    expect((humanWs.lastOf('emote_burst') as { emoteId: string }).emoteId).toBe('lets_go');

    // Host experiences momentary Wi-Fi drop -> reconnects with same token within 7s -> keeps room & hostId!
    mgr.handleDisconnect(hostWs);
    mgr.registerClient(reboundWs);
    mgr.handleMessage(reboundWs, { type: 'bind_session', reconnectToken: 'tok_persistent_host_12345' });
    const reboundWelcome = reboundWs.lastOf('welcome') as { clientId: string; reboundRoom: boolean };
    expect(reboundWelcome.clientId).toBe(hostId);
    expect(reboundWelcome.reboundRoom).toBe(true);
  });

  it('allows Open Room host to start immediately when guest/bot is ready without redundant host READY, supports 1-click solo autoAddBot start, relays live lane telemetry, and recovers via abort_match_load', () => {
    const mgr = new PvpRoomManager();
    const hostWs = createMockSocket();
    const guestWs = createMockSocket();
    mgr.registerClient(hostWs);
    mgr.registerClient(guestWs);

    // Case A: Open Room with human guest — Host does NOT need to toggle_ready once Guest is ready
    mgr.handleMessage(hostWs, {
      type: 'create_room',
      roomName: '오픈 대기실 테스트',
      isPublic: true,
      username: 'OpenHost',
      chart: {
        chartId: 'chart_neon-horizon_4k_normal',
        title: 'Neon Horizon',
        difficulty: 'normal',
        keyCount: 4,
        bpm: 128,
        noteCount: 2,
        notesSnapshot: [
          { id: 'n1', lane: 0, timeMs: 600, durationMs: 0, type: 'tap' },
          { id: 'n2', lane: 2, timeMs: 900, durationMs: 250, type: 'hold' },
        ],
      },
    });
    const code = (hostWs.lastOf('room_state') as { room: { code: string } }).room.code;
    mgr.handleMessage(guestWs, { type: 'join_room', code, username: 'OpenGuest' });

    // Guest has NOT clicked READY yet -> rejected with NOT_ALL_READY
    mgr.handleMessage(hostWs, { type: 'start_match' });
    expect(hostWs.lastOf('error')?.code).toBe('NOT_ALL_READY');

    // Guest clicks READY -> Host clicks MATCH START directly (without Host clicking READY) -> starts!
    mgr.handleMessage(guestWs, { type: 'toggle_ready' });
    mgr.handleMessage(hostWs, { type: 'start_match' });
    expect(hostWs.lastOf('match_start')).not.toBeNull();
    expect(guestWs.lastOf('match_start')).not.toBeNull();

    // Relay live DJMAX opponent stage telemetry (judgementSeq, health, activeLanes, lastHitLanes)
    mgr.handleMessage(hostWs, {
      type: 'progress_update',
      score: 125400,
      accuracy: 99.12,
      combo: 28,
      maxCombo: 28,
      progressRatio: 0.32,
      lastJudgement: 'PERFECT',
      judgementSeq: 28,
      health: 94,
      activeLanes: [1, 3, 99], // out-of-range lane 99 must be filtered out
      lastHitLanes: [0, 2, -1],
      fullComboAlive: true,
    });
    const oppTelemetry = guestWs.lastOf('opponent_progress') as {
      progress: {
        judgementSeq: number;
        health: number;
        activeLanes: number[];
        lastHitLanes: number[];
      };
    };
    expect(oppTelemetry.progress.judgementSeq).toBe(28);
    expect(oppTelemetry.progress.health).toBe(94);
    expect(oppTelemetry.progress.activeLanes).toEqual([1, 3]);
    expect(oppTelemetry.progress.lastHitLanes).toEqual([0, 2]);

    // Abort broken chart load -> cleanly resets room to 'lobby' and emits match_aborted
    mgr.handleMessage(hostWs, {
      type: 'abort_match_load',
      reason: '선택된 채보 노트를 불러올 수 없습니다.',
    });
    expect(hostWs.lastOf('match_aborted')).not.toBeNull();
    expect(guestWs.lastOf('match_aborted')).not.toBeNull();
    expect((hostWs.lastOf('room_state') as { room: { status: string } }).room.status).toBe('lobby');

    // Case B: Guest leaves -> Solo Host uses 1-click autoAddBot start in Open Room
    mgr.handleMessage(guestWs, { type: 'leave_room' });
    const soloHostWs = createMockSocket();
    mgr.registerClient(soloHostWs);
    mgr.handleMessage(soloHostWs, {
      type: 'create_room',
      roomName: '1인 즉시 시작 테스트',
      isPublic: true,
      username: 'SoloOpenHost',
    });
    mgr.handleMessage(soloHostWs, {
      type: 'start_match',
      autoAddBot: true,
      botTier: 'gold',
    });
    const soloStart = soloHostWs.lastOf('match_start') as {
      roomId: string;
      mode: string;
    };
    const soloRoomState = soloHostWs.lastOf('room_state') as {
      room: { status: string; players: { isBot: boolean }[] };
    };
    expect(soloStart).not.toBeNull();
    expect(soloStart.mode).toBe('open');
    expect(soloRoomState.room.status).toBe('playing');
    expect(soloRoomState.room.players).toHaveLength(2);
    expect(soloRoomState.room.players.some((p) => p.isBot)).toBe(true);

    // Host finishes loading -> bot is pre-loaded -> match_go fires immediately!
    mgr.handleMessage(soloHostWs, { type: 'match_loaded' });
    expect(soloHostWs.lastOf('match_go')).not.toBeNull();
    mgr.handleMessage(soloHostWs, { type: 'leave_room' });
  });
});
