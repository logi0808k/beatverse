import { afterEach, describe, expect, it } from 'vitest';
import { validateAndRepairChart } from '../server/chartValidator.js';
import { extractYouTubeId } from '../server/youtubeService.js';
import {
  extractSuggestedModelFromError,
  generateChartWithGemini,
  normalizeAudioMimeType,
  resetCachedGeminiModel,
  verifyGeminiKeyAndModel,
} from '../server/geminiChartService.js';
import {
  updateAuthenticatedProfile,
  validateAvatarPayload,
  validateProfilePatch,
} from '../server/profileService.js';

describe('server shared modules', () => {
  afterEach(() => {
    resetCachedGeminiModel();
  });

  it('validates and repairs charts identically on backend server', () => {
    const res = validateAndRepairChart(
      [
        { lane: 0, timeMs: 1000, durationMs: 0, type: 'tap' },
        { lane: 0, timeMs: 1010, durationMs: 0, type: 'tap' },
        { lane: 9, timeMs: 2000, durationMs: 0, type: 'tap' },
        { lane: 1, timeMs: 3000, durationMs: 400, type: 'hold' },
      ],
      { keyCount: 4, durationMs: 12000, bpm: 120, difficulty: 'normal' },
      true
    );
    expect(res.report.valid).toBe(true);
    expect(res.report.repairedCount).toBeGreaterThanOrEqual(2);
    expect(res.notes.length).toBeGreaterThanOrEqual(2);
  });

  it('extracts YouTube IDs in server youtubeService', () => {
    expect(extractYouTubeId('https://youtu.be/abcDEF12345')).toBe('abcDEF12345');
    expect(extractYouTubeId('invalid')).toBeNull();
  });

  it('extracts suggested replacement model from Google 404 deprecation error', () => {
    const msg =
      'This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite for the latest features and improvements';
    expect(extractSuggestedModelFromError(msg, 'gemini-2.5-flash')).toBe('gemini-3.5-flash-lite');
    expect(normalizeAudioMimeType('audio/x-wav')).toBe('audio/wav');
    expect(normalizeAudioMimeType('audio/mp3; charset=binary')).toBe('audio/mpeg');
  });

  it('automatically falls back from deprecated gemini-2.5-flash to gemini-3.5-flash-lite and skips thought parts', async () => {
    const calledUrls: string[] = [];
    const mockFetch = async (url: string) => {
      calledUrls.push(url);
      if (url.includes('gemini-2.5-flash:')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 404,
              message:
                'This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite for the latest features',
            },
          }),
          { status: 404 }
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, text: 'Internal reasoning...' },
                  {
                    text: JSON.stringify({
                      metadata: {
                        title: 'Pulse',
                        artist: 'Tester',
                        bpm: 120,
                        durationSec: 12,
                        difficulty: 'normal',
                        timeSignature: '4/4',
                        styleSummary: 'Clean 4K',
                      },
                      musicalAnalysis: {
                        mood: 'energetic',
                        drumCharacter: 'punchy kick',
                        melodyShiftSummary: 'steady build',
                        climaxRangeMs: [5000, 10000],
                      },
                      notes: [
                        { lane: 0, timeMs: 1000, durationMs: 0, type: 'tap' },
                        { lane: 1, timeMs: 1500, durationMs: 0, type: 'tap' },
                        { lane: 2, timeMs: 2000, durationMs: 0, type: 'tap' },
                        { lane: 3, timeMs: 2500, durationMs: 0, type: 'tap' },
                        { lane: 1, timeMs: 3000, durationMs: 0, type: 'tap' },
                        { lane: 2, timeMs: 3500, durationMs: 0, type: 'tap' },
                        { lane: 0, timeMs: 4000, durationMs: 400, type: 'hold' },
                        { lane: 3, timeMs: 4500, durationMs: 0, type: 'tap' },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    };

    const res = await generateChartWithGemini(
      {
        title: 'Pulse',
        artist: 'Tester',
        keyCount: 4,
        difficulty: 'normal',
        analysis: {
          durationMs: 12000,
          durationSec: 12,
          estimatedBpm: 120,
          musicStartMs: 0,
          musicEndMs: 11500,
          beatTimesMs: [1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500],
          onsets: [],
          sections: [],
          repeatRegions: [],
        },
      },
      { geminiApiKey: 'test-key', geminiModel: 'gemini-2.5-flash' },
      mockFetch as unknown as typeof fetch
    );

    expect(calledUrls[0]).toContain('gemini-2.5-flash:generateContent');
    expect(calledUrls[1]).toContain('gemini-3.5-flash-lite:generateContent');
    expect(res.model).toBe('gemini-3.5-flash-lite');
    expect(res.notes.length).toBeGreaterThanOrEqual(8);
  });

  it('verifyGeminiKeyAndModel probes generateContent and switches on 404', async () => {
    const mockFetch = async (url: string) => {
      if (url.includes('gemini-2.5-flash:')) {
        return new Response('Please update your code to use models/gemini-3.5-flash-lite', {
          status: 404,
        });
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), {
        status: 200,
      });
    };

    const probe = await verifyGeminiKeyAndModel(
      { geminiApiKey: 'test-key', geminiModel: 'gemini-2.5-flash' },
      mockFetch as unknown as typeof fetch
    );
    expect(probe.ok).toBe(true);
    expect(probe.model).toBe('gemini-3.5-flash-lite');
  });

  it('validates profile patches strictly and strips privileged columns', () => {
    const patch = validateProfilePatch({
      username: '  BeatMaster  ',
      bio: 'Hello BEATVERSE',
      level: 99,
      total_xp: 999999,
      is_admin: true,
    } as Record<string, unknown>);

    expect(patch.username).toBe('BeatMaster');
    expect(patch.bio).toBe('Hello BEATVERSE');
    expect('level' in patch).toBe(false);
    expect('total_xp' in patch).toBe(false);
    expect('is_admin' in patch).toBe(false);

    expect(() => validateProfilePatch({ username: 'a' })).toThrow(/2자 이상/);
    expect(() => validateAvatarPayload({ dataBase64: '', mimeType: 'application/pdf' })).toThrow(
      /이미지 형식/
    );
  });

  it('bootstraps missing profile row and updates username/bio via server endpoint', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';

    const calls: string[] = [];
    const mockFetch = async (url: string, init?: RequestInit) => {
      const method = init?.method || 'GET';
      calls.push(`${method} ${url}`);
      if (url.endsWith('/auth/v1/user')) {
        return new Response(
          JSON.stringify({ id: 'user-123', email: 'player@test.com', user_metadata: { username: 'oldname' } }),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('/rest/v1/profiles?id=eq.user-123')) {
        return new Response(JSON.stringify([]), { status: 200 }); // Missing profile row!
      }
      if (method === 'POST' && url.endsWith('/rest/v1/profiles')) {
        return new Response(JSON.stringify([{ id: 'user-123', username: 'oldname', bio: '' }]), {
          status: 201,
        });
      }
      if (method === 'POST' && url.includes('/rest/v1/user_skins')) {
        return new Response(null, { status: 204 });
      }
      if (method === 'PATCH' && url.includes('/rest/v1/profiles?id=eq.user-123')) {
        const body = JSON.parse(String(init?.body || '{}'));
        return new Response(
          JSON.stringify([{ id: 'user-123', username: body.username, bio: body.bio }]),
          { status: 200 }
        );
      }
      return new Response('Not found', { status: 404 });
    };

    try {
      const res = await updateAuthenticatedProfile(
        { headers: { authorization: 'Bearer mock-jwt-token' } },
        { username: 'NewHero', bio: 'Updated bio' },
        mockFetch as unknown as typeof fetch
      );
      expect(res.profile.username).toBe('NewHero');
      expect(res.profile.bio).toBe('Updated bio');
      expect(calls.some((c) => c.startsWith('POST https://example.supabase.co/rest/v1/profiles'))).toBe(
        true
      );
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });
});
