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
});
