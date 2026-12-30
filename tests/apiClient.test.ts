import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestGeminiChartGeneration } from '../src/services/apiClient';
import type { YouTubeAiChartGenerationRequest } from '../src/types/ai';

const SAMPLE_PAYLOAD: YouTubeAiChartGenerationRequest = {
  mode: 'youtube_url',
  title: 'Test Track',
  artist: 'Test Artist',
  youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  youtubeId: 'dQw4w9WgXcQ',
  durationSec: 120,
  keyCount: 4,
  difficulty: 'normal',
};

describe('requestGeminiChartGeneration external AbortSignal handling', () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      vi.stubGlobal('window', originalWindow);
    }
    vi.stubGlobal('fetch', originalFetch);
    vi.restoreAllMocks();
  });

  it('rejects immediately with AbortError if signal is already aborted without calling fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const ac = new AbortController();
    ac.abort();

    await expect(requestGeminiChartGeneration(SAMPLE_PAYLOAD, ac.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('aborts an in-flight request cleanly as AbortError rather than timeout error', async () => {
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('Aborted', 'AbortError')),
          { once: true }
        );
      });
    });

    const ac = new AbortController();
    const promise = requestGeminiChartGeneration(SAMPLE_PAYLOAD, ac.signal);
    setTimeout(() => ac.abort(), 15);

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('resolves generated chart payload when request completes normally', async () => {
    const mockRes = {
      provider: 'gemini',
      metadata: {
        title: 'Test Track',
        artist: 'Test Artist',
        bpm: 128,
        durationSec: 120,
        difficulty: 'normal',
        timeSignature: '4/4',
        styleSummary: 'ok',
      },
      musicalAnalysis: {
        mood: 'bright',
        drumCharacter: '4-on-the-floor',
        melodyShiftSummary: 'steady',
        climaxRangeMs: [40000, 75000],
        breakRangeMs: null,
      },
      notes: [],
      validation: {
        score: 95,
        totalNotes: 0,
        holdCount: 0,
        chordCount: 0,
        densityPerSec: 0,
        bpmAlignmentRatio: 1,
        repairedCount: 0,
        issues: [],
      },
      retried: false,
      warnings: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(mockRes), { status: 200 }))
    );

    const ac = new AbortController();
    const res = await requestGeminiChartGeneration(SAMPLE_PAYLOAD, ac.signal);
    expect(res.provider).toBe('gemini');
    expect(res.metadata.bpm).toBe(128);
  });
});
