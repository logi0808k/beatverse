import { describe, expect, it } from 'vitest';
import { generateChartFromAnalysis } from '../src/lib/chartGenerator';
import type { AudioAnalysisSummary } from '../src/types/ai';

const mockAnalysis: AudioAnalysisSummary = {
  fileName: 'mock.wav',
  durationSec: 60,
  durationMs: 60000,
  sampleRate: 44100,
  estimatedBpm: 128,
  bpmConfidence: 0.92,
  timeSignature: '4/4',
  musicStartMs: 500,
  musicEndMs: 59000,
  averageEnergy: 0.65,
  peakEnergy: 1.0,
  beatTimesMs: Array.from({ length: 120 }, (_, i) => Math.round(500 + i * (60000 / 128))),
  strongBeatsMs: Array.from({ length: 60 }, (_, i) => Math.round(500 + i * 2 * (60000 / 128))),
  weakBeatsMs: Array.from({ length: 60 }, (_, i) => Math.round(500 + (i * 2 + 1) * (60000 / 128))),
  onsets: Array.from({ length: 80 }, (_, i) => ({
    timeMs: Math.round(500 + i * 700),
    strength: 0.8,
    band: i % 2 === 0 ? 'kick' : 'snare',
  })),
  sections: [
    { name: 'intro', startMs: 0, endMs: 10000, energy: 0.35, mood: '도입부' },
    { name: 'verse', startMs: 10000, endMs: 25000, energy: 0.62, mood: '리드미컬' },
    { name: 'climax', startMs: 25000, endMs: 42000, energy: 0.92, mood: '클라이맥스' },
    { name: 'break', startMs: 42000, endMs: 50000, energy: 0.38, mood: '브레이크' },
    { name: 'outro', startMs: 50000, endMs: 60000, energy: 0.4, mood: '마무리' },
  ],
  energyEnvelope: Array(60).fill(0.65),
  repeatRegions: [],
};

describe('independent multi-difficulty chartGenerator', () => {
  it('generates valid charts with escalating density across Easy → Normal → Hard → Expert', () => {
    const easy = generateChartFromAnalysis(mockAnalysis, 4, 'easy');
    const normal = generateChartFromAnalysis(mockAnalysis, 4, 'normal');
    const hard = generateChartFromAnalysis(mockAnalysis, 4, 'hard');
    const expert = generateChartFromAnalysis(mockAnalysis, 4, 'expert');

    expect(easy.validation.valid).toBe(true);
    expect(normal.validation.valid).toBe(true);
    expect(hard.validation.valid).toBe(true);
    expect(expert.validation.valid).toBe(true);

    expect(easy.notes.length).toBeLessThan(normal.notes.length);
    expect(normal.notes.length).toBeLessThan(hard.notes.length);
    expect(hard.notes.length).toBeLessThan(expert.notes.length);
    // Hard & Expert tuned slightly gentler while remaining distinctly challenging
    expect(hard.validation.densityPerSec).toBeGreaterThanOrEqual(5.0);
    expect(hard.validation.densityPerSec).toBeLessThanOrEqual(10.5);
    expect(expert.validation.densityPerSec).toBeGreaterThanOrEqual(7.8);
    expect(expert.validation.densityPerSec).toBeLessThanOrEqual(14.5);
  });

  it('supports 6K, 7K, and 8K lane ranges safely', () => {
    for (const k of [4, 6, 7, 8] as const) {
      const res = generateChartFromAnalysis(mockAnalysis, k, 'hard');
      expect(res.validation.valid).toBe(true);
      expect(res.notes.every((n) => n.lane >= 0 && n.lane < k)).toBe(true);
    }
  });
});
