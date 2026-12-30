import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_CHARTS, BUILTIN_SONGS } from '../src/lib/builtinCharts';
import { generateChartFromAnalysis } from '../src/lib/chartGenerator';
import { validateAndRepairChart } from '../src/lib/chartValidator';
import { calculateAccuracy, calculateGrade, calculateScore, countTotalJudgements } from '../src/engine/scoring';
import { extractYouTubeId } from '../src/lib/youtube';
import { isOfficialChart, type Chart } from '../src/types/game';
import { matchesSourceScope, scoreSearchRelevance } from '../src/lib/recommendations';

describe('Phase 2 regression & stress tests', () => {
  it('removes legacy pre-seeded built-in songs and marks admin-published charts as official & verified', () => {
    expect(BUILTIN_SONGS.length).toBe(0);
    expect(BUILTIN_CHARTS.length).toBe(0);

    const base: Chart = {
      id: '11111111-1111-4111-8111-111111111111',
      songId: '22222222-2222-4222-8222-222222222222',
      creatorId: '33333333-3333-4333-8333-333333333333',
      creatorName: 'admin',
      creatorIsAdmin: true,
      isOfficial: true,
      isVerified: true,
      isBuiltin: false,
      title: 'Admin Original Track',
      description: 'Official release',
      difficulty: 'normal',
      levelRating: 8,
      keyCount: 4,
      bpm: 132,
      startTimeSec: 0,
      endTimeSec: 60,
      source: 'ai',
      visibility: 'public',
      version: 1,
      thumbnailUrl: '',
      tags: ['pop'],
      notes: [],
      noteCount: 120,
      playCount: 10,
      likeCount: 5,
      favoriteCount: 2,
      commentCount: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const communityChart: Chart = {
      ...base,
      id: '44444444-4444-4444-8444-444444444444',
      creatorName: 'user1',
      creatorIsAdmin: false,
      isOfficial: false,
      isVerified: false,
    };

    expect(isOfficialChart(base)).toBe(true);
    expect(matchesSourceScope(base, 'official')).toBe(true);
    expect(matchesSourceScope(base, 'community')).toBe(false);
    expect(scoreSearchRelevance(base, '공식 오리지널 인증')).toBeGreaterThan(100);

    expect(isOfficialChart(communityChart)).toBe(false);
    expect(matchesSourceScope(communityChart, 'official')).toBe(false);
    expect(matchesSourceScope(communityChart, 'community')).toBe(true);
  });

  it('handles high-density 1200-note Expert stress chart quickly', () => {
    const denseNotes = Array.from({ length: 1200 }, (_, i) => ({
      id: `d_${i}`,
      lane: i % 8,
      timeMs: 1000 + i * 95,
      durationMs: 0,
      type: 'tap' as const,
      accent: i % 8 === 0,
    }));
    const t0 = performance.now();
    const res = validateAndRepairChart(
      denseNotes,
      { keyCount: 8, durationMs: 130000, bpm: 158, difficulty: 'expert' },
      false
    );
    const elapsedMs = performance.now() - t0;
    expect(res.report.noteCount).toBe(1200);
    expect(elapsedMs).toBeLessThan(500);
  });

  it('scores mixed tap + hold + chord judgements accurately', () => {
    const notes = [
      { id: 'c1', lane: 0, timeMs: 1000, durationMs: 0, type: 'tap' as const },
      { id: 'c2', lane: 3, timeMs: 1000, durationMs: 0, type: 'tap' as const }, // chord
      { id: 'h1', lane: 1, timeMs: 2000, durationMs: 600, type: 'hold' as const }, // 2 judgements
    ];
    const total = countTotalJudgements(notes);
    expect(total).toBe(4);
    const counts = { PERFECT: 2, GOOD: 1, OFFBEAT: 1, MISS: 0 };
    expect(calculateAccuracy(counts)).toBe(75);
    expect(calculateScore(counts, total, 4)).toBe(775000);
    expect(calculateGrade(75, true)).toBe('C');
  });

  it('handles YouTube live and embed URLs safely', () => {
    expect(extractYouTubeId('https://www.youtube.com/live/5qap5aO4i9A?feature=share')).toBe('5qap5aO4i9A');
    expect(extractYouTubeId('https://youtube-nocookie.com/embed/5qap5aO4i9A')).toBe('5qap5aO4i9A');
  });

  it('verifies generated charts align cleanly with their BPM grid', () => {
    const bpm = 128;
    const beatMs = 60000 / bpm;
    const beats = Array.from({ length: 64 }, (_, i) => Math.round(i * beatMs));
    const gen = generateChartFromAnalysis(
      {
        fileName: 'grid.wav',
        durationSec: 32,
        durationMs: 32000,
        sampleRate: 44100,
        estimatedBpm: bpm,
        bpmConfidence: 0.95,
        timeSignature: '4/4',
        musicStartMs: 0,
        musicEndMs: 31000,
        averageEnergy: 0.72,
        peakEnergy: 1,
        beatTimesMs: beats,
        strongBeatsMs: beats.filter((_, i) => i % 4 === 0),
        weakBeatsMs: beats.filter((_, i) => i % 4 !== 0),
        onsets: beats.map((t, i) => ({
          timeMs: t,
          strength: i % 4 === 0 ? 0.9 : 0.65,
          band: i % 2 === 0 ? 'kick' : 'snare',
        })),
        sections: [{ name: 'climax', startMs: 0, endMs: 32000, energy: 0.78, mood: '고조' }],
        energyEnvelope: Array(32).fill(0.75),
        repeatRegions: [],
      },
      4,
      'normal'
    );
    const quarter = beatMs / 4;
    let aligned = 0;
    for (const n of gen.notes) {
      const rem = n.timeMs % quarter;
      if (Math.min(rem, quarter - rem) <= 15) aligned++;
    }
    expect(gen.notes.length).toBeGreaterThan(20);
    expect(aligned / gen.notes.length).toBeGreaterThan(0.9);
  });

  it('removes 공식 DJ 라이선스 승급 시험 section from MissionPage while keeping daily quests', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../src/pages/MissionPage.tsx'),
      'utf8'
    );
    expect(src).not.toContain('공식 DJ 라이선스 승급 시험');
    expect(src).toContain('오늘의 일일 리듬 퀘스트');
  });

  it('removes 1:1 ladder matchmaking from PvpPage and disables red low-HP vignette in No Fail mode', () => {
    const pvpSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/pages/PvpPage.tsx'),
      'utf8'
    );
    expect(pvpSrc).not.toContain('1:1 래더 매칭');
    expect(pvpSrc).not.toContain('래더 매치');
    expect(pvpSrc).toContain('오픈 대기실');
    expect(pvpSrc).toContain('AI 대전');

    const gameplaySrc = fs.readFileSync(
      path.resolve(__dirname, '../src/components/game/GamePlayView.tsx'),
      'utf8'
    );
    expect(gameplaySrc).toContain("activeGauge === 'no_fail'");
    expect(gameplaySrc).toContain('!isNoFailActive');

    const engineSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/engine/RhythmEngine.ts'),
      'utf8'
    );
    expect(engineSrc).toContain('if (this.cfg.enableFail === false)');
  });
});
