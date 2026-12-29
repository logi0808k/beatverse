import { describe, expect, it } from 'vitest';
import { parseImportedChartJson } from '../src/lib/chartJsonImporter';

describe('Studio JSON Chart Importer (chartJsonImporter)', () => {
  it('imports a standard BEATVERSE Chart JSON and extracts YouTube ID & thumbnail', () => {
    const raw = JSON.stringify({
      title: 'Neon Horizon Custom',
      bpm: 138,
      keyCount: 6,
      difficulty: 'hard',
      levelRating: 14,
      youtubeUrl: 'https://youtu.be/2ips2mM7Zqw',
      startTimeSec: 0,
      endTimeSec: 40,
      tags: ['kpop', '6k'],
      song: { artist: 'BigBang' },
      notes: [
        { id: 'n1', lane: 0, timeMs: 1000, durationMs: 0, type: 'tap' },
        { id: 'n2', lane: 5, timeMs: 2000, durationMs: 600, type: 'hold' },
      ],
    });

    const res = parseImportedChartJson(raw, { creatorName: 'Tester' });
    expect(res.detectedFormat).toBe('beatverse_chart');
    expect(res.chart.title).toBe('Neon Horizon Custom');
    expect(res.chart.song?.artist).toBe('BigBang');
    expect(res.chart.keyCount).toBe(6);
    expect(res.chart.difficulty).toBe('hard');
    expect(res.chart.youtubeId).toBe('2ips2mM7Zqw');
    expect(res.chart.thumbnailUrl).toContain('2ips2mM7Zqw');
    expect(res.chart.notes).toHaveLength(2);
    expect(res.chart.notes[1].type).toBe('hold');
  });

  it('imports custom bare note arrays and converts fractional second timestamps to ms', () => {
    const raw = JSON.stringify([
      { column: 0, time: 1.25 },
      { column: 2, time: 2.5, length: 0.75 },
    ]);

    const res = parseImportedChartJson(raw, { fallbackTitle: 'My_Uploaded_Map' });
    expect(res.detectedFormat).toBe('custom_notes');
    expect(res.chart.title).toBe('My_Uploaded_Map');
    expect(res.chart.notes).toHaveLength(2);
    expect(res.chart.notes[0].timeMs).toBe(1250);
    expect(res.chart.notes[1].timeMs).toBe(2500);
    expect(res.chart.notes[1].type).toBe('hold');
    expect(res.chart.notes[1].durationMs).toBe(750);
  });

  it('auto-repairs out-of-range lanes and expands endTimeSec when notes exceed duration', () => {
    const raw = JSON.stringify({
      title: 'Repair Test',
      keyCount: 4,
      endTimeSec: 5,
      notes: [
        { lane: 9, timeMs: 12000, durationMs: 0, type: 'tap' },
      ],
    });

    const res = parseImportedChartJson(raw, { autoRepair: true });
    expect(res.chart.notes[0].lane).toBeLessThan(4);
    expect(res.chart.endTimeSec).toBeGreaterThanOrEqual(14);
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it('throws clear Korean validation errors for invalid JSON or missing notes', () => {
    expect(() => parseImportedChartJson('')).toThrow(/비어 있습니다/);
    expect(() => parseImportedChartJson('{ broken json')).toThrow(/유효한 JSON 형식이 아닙니다/);
    expect(() => parseImportedChartJson('{"title": "No Notes"}')).toThrow(/notes/);
  });
});
