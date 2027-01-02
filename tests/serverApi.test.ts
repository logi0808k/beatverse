import { afterEach, describe, expect, it } from 'vitest';
import { validateAndRepairChart } from '../server/chartValidator.js';
import { extractYouTubeId } from '../server/youtubeService.js';
import {
  buildSyntheticAnalysisFromBlueprint,
  DEFAULT_GEMINI_CHART_MODEL,
  DEFAULT_GEMINI_MODEL,
  densifySparseHighDifficultyChart,
  diversifyRepetitivePatterns,
  ensureFullSongCoverage,
  extractSuggestedModelFromError,
  FALLBACK_GEMINI_MODELS,
  generateChartFromYouTubeWithGemini,
  generateChartWithGemini,
  getGeminiPipelineStatus,
  normalizeAudioMimeType,
  normalizeYouTubeWatchUri,
  planSongChunks,
  relieveHardClimaxClumps,
  resetCachedGeminiModel,
  resolveEffectiveChartModel,
  resolveGeminiThinkingConfig,
  verifyGeminiKeyAndModel,
} from '../server/geminiChartService.js';
import {
  checkEmailRegistered,
  checkUsernameAvailability,
  normalizeSupabaseProjectUrl,
  precheckSignupCredentials,
  resolveSupabaseServerUrl,
  updateAuthenticatedProfile,
  validateAvatarPayload,
  validateProfilePatch,
} from '../server/profileService.js';
import {
  deleteChartAuthorized,
  updateChartAuthorized,
  uploadChartMediaAuthorized,
  validateChartMediaPayload,
} from '../server/chartService.js';
import {
  isBanActive,
  resolveCommentReportAction,
  resolveMapReportAction,
  setUserBanStatus,
  submitCommentReport,
} from '../server/moderationService.js';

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

  it('runs Hybrid Mode (gemini-helium MINIMAL analysis + gemini-3.5-flash-lite fast chart synthesis) and auto-fails over on Helium timeout', async () => {
    expect(DEFAULT_GEMINI_MODEL).toBe('gemini-helium');
    expect(DEFAULT_GEMINI_CHART_MODEL).toBe('gemini-3.5-flash-lite');
    expect(FALLBACK_GEMINI_MODELS[0]).toBe('gemini-helium');
    expect(resolveEffectiveChartModel({ geminiModel: 'gemini-helium' })).toBe('gemini-3.5-flash-lite');
    expect(
      resolveEffectiveChartModel({
        geminiModel: 'gemini-helium',
        geminiChartModel: 'gemini-3.8-flash',
      })
    ).toBe('gemini-3.8-flash');
    expect(resolveEffectiveChartModel({ geminiModel: 'gemini-2.5-flash' })).toBe('gemini-2.5-flash');

    expect(resolveGeminiThinkingConfig('gemini-helium', { mode: 'probe' })).toEqual({
      thinkingLevel: 'MINIMAL',
      includeThoughts: false,
    });
    expect(resolveGeminiThinkingConfig('gemini-helium', { mode: 'blueprint' })).toEqual({
      thinkingLevel: 'MINIMAL',
      includeThoughts: false,
    });
    expect(resolveGeminiThinkingConfig('gemini-helium', { mode: 'chart' })).toEqual({
      thinkingLevel: 'MINIMAL',
      includeThoughts: false,
    });
    expect(
      resolveGeminiThinkingConfig('gemini-helium', {
        mode: 'blueprint',
        configuredThinkingLevel: 'high',
      })
    ).toEqual({
      thinkingLevel: 'HIGH',
      includeThoughts: false,
    });
    expect(resolveGeminiThinkingConfig('gemini-2.5-flash', { mode: 'chart' })).toBeUndefined();

    expect(getGeminiPipelineStatus({ geminiModel: 'gemini-helium' })).toEqual({
      geminiModel: 'gemini-helium',
      geminiChartModel: 'gemini-3.5-flash-lite',
      hybridMode: true,
      thinkingLevel: 'MINIMAL',
    });

    const captured: { url: string; body: Record<string, unknown> }[] = [];
    const mockFetch = async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      captured.push({ url, body });
      const parts = body?.contents?.[0]?.parts ?? [];
      const firstText = parts.find((p: { text?: string }) => typeof p?.text === 'string')?.text || '';
      if (firstText === 'Reply with ok.') {
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }),
          { status: 200 }
        );
      }
      // Stage 1 YouTube blueprint response
      if (parts.some((p: { fileData?: unknown }) => Boolean(p?.fileData))) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        bpm: 132,
                        bpmConfidence: 0.92,
                        detectedDurationSec: 20,
                        firstBeatSec: 0.8,
                        musicEndSec: 19.2,
                        timeSignature: '4/4',
                        mood: 'energetic',
                        drumCharacter: 'punchy',
                        melodyShiftSummary: 'bright climb',
                        styleSummary: 'Helium listened blueprint',
                        sections: [
                          { name: 'intro', startSec: 0, endSec: 6, energy: 0.45, rhythmDensity: 'steady', mood: 'intro' },
                          { name: 'climax', startSec: 6, endSec: 20, energy: 0.92, rhythmDensity: 'explosive', mood: 'climax' },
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
      }
      // Stage 2 Fast chart note synthesis response
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      metadata: {
                        title: 'Helium Hybrid Groove',
                        artist: 'Tester',
                        bpm: 132,
                        durationSec: 20,
                        difficulty: 'normal',
                        timeSignature: '4/4',
                        styleSummary: 'Hybrid 4K',
                      },
                      musicalAnalysis: {
                        mood: 'bright',
                        drumCharacter: 'crisp kick',
                        melodyShiftSummary: 'dynamic climb',
                        climaxRangeMs: [6000, 18000],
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

    const probe = await verifyGeminiKeyAndModel(
      { geminiApiKey: 'test-key' },
      mockFetch as unknown as typeof fetch
    );
    expect(probe.ok).toBe(true);
    expect(probe.model).toBe('gemini-helium');
    expect(captured[0].url).toContain('gemini-helium:generateContent');
    expect(
      (captured[0].body.generationConfig as { thinkingConfig?: { thinkingLevel?: string } })
        ?.thinkingConfig?.thinkingLevel
    ).toBe('MINIMAL');

    // Full YouTube Hybrid run: Stage 1 hits gemini-helium (MINIMAL), Stage 2 hits gemini-3.5-flash-lite!
    const ytRes = await generateChartFromYouTubeWithGemini(
      {
        title: 'Helium Hybrid Groove',
        artist: 'Tester',
        youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        youtubeId: 'dQw4w9WgXcQ',
        durationSec: 20,
        durationKnown: true,
        keyCount: 4,
        difficulty: 'normal',
      },
      { geminiApiKey: 'test-key', geminiModel: 'gemini-helium' },
      mockFetch as unknown as typeof fetch
    );
    expect(captured[1].url).toContain('gemini-helium:generateContent');
    expect(
      (captured[1].body.generationConfig as { thinkingConfig?: { thinkingLevel?: string } })
        ?.thinkingConfig?.thinkingLevel
    ).toBe('MINIMAL');
    expect(captured[2].url).toContain('gemini-3.5-flash-lite:generateContent');
    expect(ytRes.model).toBe('gemini-helium + gemini-3.5-flash-lite');

    // Transient AbortError timeout on Helium automatically fails over to fast Flash-Lite instead of dying!
    resetCachedGeminiModel();
    const failoverUrls: string[] = [];
    const timeoutFetch = async (url: string) => {
      failoverUrls.push(url);
      if (url.includes('gemini-helium:')) {
        const abortErr = new Error('The operation was aborted.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      return mockFetch(url, { body: JSON.stringify({ contents: [{ parts: [{ text: 'chart' }] }] }) });
    };
    const recovered = await generateChartWithGemini(
      {
        title: 'Timeout Recovery',
        artist: 'Tester',
        keyCount: 4,
        difficulty: 'normal',
        analysis: {
          durationMs: 12000,
          durationSec: 12,
          estimatedBpm: 128,
          musicStartMs: 0,
          musicEndMs: 11500,
          beatTimesMs: [1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500],
          onsets: [],
          sections: [],
          repeatRegions: [],
        },
      },
      { geminiApiKey: 'test-key', geminiModel: 'gemini-helium', geminiChartModel: 'gemini-helium' },
      timeoutFetch as unknown as typeof fetch
    );
    expect(failoverUrls[0]).toContain('gemini-helium:generateContent');
    expect(failoverUrls[1]).toContain('gemini-3.5-flash-lite:generateContent');
    expect(recovered.model).toBe('gemini-3.5-flash-lite');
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
      if (method === 'GET' && url.includes('/rest/v1/profiles?username=ilike.')) {
        return new Response(JSON.stringify([]), { status: 200 }); // Username available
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

  it('splits a full 3:50 (230s) song into multiple chunks and guarantees notes through the outro', async () => {
    const durationMs = 230_000;
    const bpm = 136;
    const beatMs = 60000 / bpm;
    const beatTimesMs: number[] = [];
    for (let t = 1000; t < durationMs - 500; t += beatMs) {
      beatTimesMs.push(Math.round(t));
    }

    const analysis = {
      durationMs,
      durationSec: 230,
      estimatedBpm: bpm,
      musicStartMs: 1000,
      musicEndMs: 228_500,
      beatTimesMs,
      onsets: beatTimesMs.map((t, i) => ({
        timeMs: t,
        strength: 0.85,
        band: i % 2 === 0 ? 'kick' : 'snare',
      })),
      sections: [
        { name: 'intro', startMs: 0, endMs: 30000, energy: 0.45, mood: 'intro' },
        { name: 'verse', startMs: 30000, endMs: 90000, energy: 0.65, mood: 'verse' },
        { name: 'climax', startMs: 90000, endMs: 170000, energy: 0.9, mood: 'climax' },
        { name: 'outro', startMs: 170000, endMs: 230000, energy: 0.55, mood: 'outro' },
      ],
      repeatRegions: [],
    };

    const chunks = planSongChunks(analysis);
    expect(chunks.length).toBeGreaterThanOrEqual(5);
    expect(chunks[0].startMs).toBe(1000);
    expect(chunks[chunks.length - 1].endMs).toBeGreaterThanOrEqual(228_000);

    // Simulate Gemini truncating / returning sparse notes on some chunks
    let callCount = 0;
    const mockFetch = async () => {
      const idx = callCount++;
      const chunk = chunks[Math.min(idx, chunks.length - 1)];
      const sampleNotes =
        idx === 0
          ? [
              { lane: 0, timeMs: 1500, durationMs: 0, type: 'tap' },
              { lane: 1, timeMs: 2500, durationMs: 0, type: 'tap' },
            ]
          : idx % 2 === 1
            ? [
                { lane: 2, timeMs: chunk.startMs + 1000, durationMs: 0, type: 'tap' },
                { lane: 3, timeMs: chunk.startMs + 2000, durationMs: 0, type: 'tap' },
              ]
            : [];

      const payload =
        idx === 0
          ? {
              metadata: {
                title: 'Bang Bang Bang',
                artist: 'BigBang',
                bpm: 136,
                durationSec: 230,
                difficulty: 'normal',
                timeSignature: '4/4',
                styleSummary: 'Full length test',
              },
              musicalAnalysis: {
                mood: 'high energy',
                drumCharacter: '4-on-the-floor',
                melodyShiftSummary: 'explosive chorus',
                climaxRangeMs: [90000, 170000],
              },
              notes: sampleNotes,
            }
          : { notes: sampleNotes };

      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
        }),
        { status: 200 }
      );
    };

    const res = await generateChartWithGemini(
      {
        title: 'Bang Bang Bang',
        artist: 'BigBang',
        keyCount: 4,
        difficulty: 'normal',
        analysis,
      },
      { geminiApiKey: 'test-key', geminiModel: 'gemini-3.5-flash-lite' },
      mockFetch as unknown as typeof fetch
    );

    expect(callCount).toBe(chunks.length);
    expect(res.metadata.durationSec).toBe(230);
    expect(res.notes.length).toBeGreaterThan(250);
    const lastNoteMs = res.notes[res.notes.length - 1].timeMs;
    expect(lastNoteMs).toBeGreaterThan(220_000);

    // Verify no giant dead stretch anywhere in the 230s song
    let maxGapMs = 0;
    for (let i = 1; i < res.notes.length; i++) {
      maxGapMs = Math.max(maxGapMs, res.notes[i].timeMs - res.notes[i - 1].timeMs);
    }
    expect(maxGapMs).toBeLessThan(6500);

    // Direct test on ensureFullSongCoverage helper
    const cov = ensureFullSongCoverage([{ lane: 0, timeMs: 1200, durationMs: 0, type: 'tap' }], {
      analysis,
      keyCount: 4,
      difficulty: 'normal',
    });
    expect(cov.filledGaps).toBeGreaterThanOrEqual(1);
    expect(cov.notes[cov.notes.length - 1].timeMs).toBeGreaterThan(220_000);
  });

  it('strictly blocks other users from deleting charts and allows ONLY owner or admin', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';

    const chartId = '11111111-2222-4333-8444-555555555555';
    const ownerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const otherUserId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const adminUserId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

    let deleteCalls = 0;
    const makeMockFetch = (actingUserId: string, isAdmin: boolean) => async (url: string, init?: RequestInit) => {
      const method = init?.method || 'GET';
      if (url.endsWith('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: actingUserId, email: 'u@test.com' }), { status: 200 });
      }
      if (method === 'GET' && url.includes('/rest/v1/charts?')) {
        return new Response(JSON.stringify([{ id: chartId, creator_id: ownerId, title: 'My Song' }]), {
          status: 200,
        });
      }
      if (method === 'GET' && url.includes('/rest/v1/profiles?')) {
        return new Response(JSON.stringify([{ id: actingUserId, is_admin: isAdmin }]), { status: 200 });
      }
      if (method === 'DELETE' && url.includes('/rest/v1/charts?')) {
        deleteCalls += 1;
        return new Response(null, { status: 204 });
      }
      return new Response('Not found', { status: 404 });
    };

    try {
      // 1. Unauthenticated -> 401
      await expect(
        deleteChartAuthorized({ headers: {} }, chartId, makeMockFetch(otherUserId, false) as unknown as typeof fetch)
      ).rejects.toMatchObject({ status: 401 });
      expect(deleteCalls).toBe(0);

      // 2. Other non-admin user -> 403 DELETE_FORBIDDEN (never calls DELETE!)
      await expect(
        deleteChartAuthorized(
          { headers: { authorization: 'Bearer other-jwt' } },
          chartId,
          makeMockFetch(otherUserId, false) as unknown as typeof fetch
        )
      ).rejects.toMatchObject({ status: 403, code: 'DELETE_FORBIDDEN' });
      expect(deleteCalls).toBe(0);

      // 3. Chart creator (owner) -> Allowed!
      const ownerRes = await deleteChartAuthorized(
        { headers: { authorization: 'Bearer owner-jwt' } },
        chartId,
        makeMockFetch(ownerId, false) as unknown as typeof fetch
      );
      expect(ownerRes).toEqual({ deleted: true, chartId, byAdmin: false });
      expect(deleteCalls).toBe(1);

      // 4. Verified Admin (non-owner) -> Allowed!
      const adminRes = await deleteChartAuthorized(
        { headers: { authorization: 'Bearer admin-jwt' } },
        chartId,
        makeMockFetch(adminUserId, true) as unknown as typeof fetch
      );
      expect(adminRes).toEqual({ deleted: true, chartId, byAdmin: true });
      expect(deleteCalls).toBe(2);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });

  it('authorizes chart updates via service_role (avoiding RLS recursion), strips counters, and increments versions safely', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';

    const chartId = '11111111-2222-4333-8444-555555555555';
    const ownerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const otherUserId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const adminUserId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

    const patchBodies: Record<string, unknown>[] = [];
    const insertedVersions: Record<string, unknown>[] = [];
    let noteDeleteCount = 0;
    let noteInsertBatches = 0;

    const makeMockFetch =
      (actingUserId: string, isAdmin: boolean) => async (url: string, init?: RequestInit) => {
        const method = init?.method || 'GET';
        if (url.endsWith('/auth/v1/user')) {
          return new Response(JSON.stringify({ id: actingUserId, email: 'u@test.com' }), { status: 200 });
        }
        if (method === 'GET' && url.includes('/rest/v1/charts?')) {
          return new Response(
            JSON.stringify([
              {
                id: chartId,
                creator_id: ownerId,
                version: 2,
                key_count: 4,
                bpm: 128,
                start_time_sec: 0,
                end_time_sec: 90,
                note_count: 100,
              },
            ]),
            { status: 200 }
          );
        }
        if (method === 'GET' && url.includes('/rest/v1/profiles?')) {
          return new Response(JSON.stringify([{ id: actingUserId, is_admin: isAdmin }]), { status: 200 });
        }
        if (method === 'GET' && url.includes('/rest/v1/chart_versions?')) {
          return new Response(JSON.stringify([{ version: 3 }]), { status: 200 });
        }
        if (method === 'PATCH' && url.includes('/rest/v1/charts?')) {
          patchBodies.push(JSON.parse(String(init?.body || '{}')));
          return new Response(null, { status: 204 });
        }
        if (method === 'DELETE' && url.includes('/rest/v1/chart_notes?')) {
          noteDeleteCount += 1;
          return new Response(null, { status: 204 });
        }
        if (method === 'POST' && url.endsWith('/rest/v1/chart_notes')) {
          noteInsertBatches += 1;
          return new Response(null, { status: 204 });
        }
        if (method === 'POST' && url.endsWith('/rest/v1/chart_versions')) {
          insertedVersions.push(JSON.parse(String(init?.body || '{}')));
          return new Response(null, { status: 204 });
        }
        return new Response('Not found', { status: 404 });
      };

    try {
      // 1. Non-owner non-admin -> 403 UPDATE_FORBIDDEN
      await expect(
        updateChartAuthorized(
          { headers: { authorization: 'Bearer other-jwt' } },
          chartId,
          { title: 'Hacked' },
          makeMockFetch(otherUserId, false) as unknown as typeof fetch
        )
      ).rejects.toMatchObject({ status: 403, code: 'UPDATE_FORBIDDEN' });
      expect(patchBodies.length).toBe(0);

      // 2. Owner full notes + metadata update strips spoofed counters and bumps version above max stored (3 -> 4)
      const ownerRes = await updateChartAuthorized(
        { headers: { authorization: 'Bearer owner-jwt' } },
        chartId,
        {
          title: 'Updated Track',
          description: 'Better sync',
          difficulty: 'hard',
          levelRating: 13,
          play_count: 999999,
          featured: true,
          notes: [
            { lane: 0, timeMs: 1000, durationMs: 0, type: 'tap' },
            { lane: 3, timeMs: 1500, durationMs: 400, type: 'hold', accent: true },
          ],
          versionSummary: '싱크 개선',
        },
        makeMockFetch(ownerId, false) as unknown as typeof fetch
      );

      expect(ownerRes).toEqual({
        updated: true,
        chartId,
        version: 4,
        noteCount: 2,
        byAdmin: false,
      });
      expect(patchBodies[0]).toMatchObject({
        title: 'Updated Track',
        difficulty: 'hard',
        level_rating: 13,
        note_count: 2,
        version: 4,
      });
      expect(patchBodies[0]).not.toHaveProperty('play_count');
      expect(patchBodies[0]).not.toHaveProperty('featured');
      expect(noteDeleteCount).toBe(1);
      expect(noteInsertBatches).toBe(1);
      expect(insertedVersions[0]).toMatchObject({
        chart_id: chartId,
        version: 4,
        summary: '싱크 개선',
        note_count: 2,
      });

      // 3. Verified admin metadata-only update succeeds without wiping notes
      const adminRes = await updateChartAuthorized(
        { headers: { authorization: 'Bearer admin-jwt' } },
        chartId,
        { title: 'Admin Edited Title', visibility: 'public' },
        makeMockFetch(adminUserId, true) as unknown as typeof fetch
      );
      expect(adminRes).toEqual({
        updated: true,
        chartId,
        version: 2,
        noteCount: 100,
        byAdmin: true,
      });
      expect(noteDeleteCount).toBe(1);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });

  it('generates a full-length Gemini chart directly from YouTube URL without MP3 upload', async () => {
    let calls = 0;
    const mockFetch = async () => {
      calls += 1;
      if (calls === 1) {
        // Stage 1: blueprint (BPM + section map)
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        bpm: 136,
                        timeSignature: '4/4',
                        mood: '폭발적인 일렉트로 힙합',
                        drumCharacter: '강렬한 4박 킥과 스네어',
                        melodyShiftSummary: '후렴구에서 에너지 급상승',
                        styleSummary: 'YouTube 링크 기반 풀트랙 4K 채보',
                        sections: [
                          { name: 'intro', startSec: 0, endSec: 20, energy: 0.45, mood: '도입' },
                          { name: 'verse', startSec: 20, endSec: 70, energy: 0.65, mood: '벌스' },
                          { name: 'climax', startSec: 70, endSec: 135, energy: 0.92, mood: '클라이맥스' },
                          { name: 'outro', startSec: 135, endSec: 180, energy: 0.55, mood: '마무리' },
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
      }

      // Stage 2+: chunk note generation
      const bodyPayload =
        calls === 2
          ? {
              metadata: {
                title: 'Bang Bang Bang',
                artist: 'BigBang',
                bpm: 136,
                durationSec: 180,
                difficulty: 'normal',
                timeSignature: '4/4',
                styleSummary: 'YouTube AI Chart',
              },
              musicalAnalysis: {
                mood: 'energetic',
                drumCharacter: 'kick',
                melodyShiftSummary: 'chorus',
                climaxRangeMs: [70000, 135000],
              },
              notes: [
                { lane: 0, timeMs: 1200, durationMs: 0, type: 'tap' },
                { lane: 2, timeMs: 1640, durationMs: 0, type: 'tap' },
              ],
            }
          : { notes: [] };

      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(bodyPayload) }] } }],
        }),
        { status: 200 }
      );
    };

    const res = await generateChartFromYouTubeWithGemini(
      {
        mode: 'youtube_url',
        title: 'Bang Bang Bang',
        artist: 'BigBang',
        youtubeUrl: 'https://youtu.be/2ips2mM7Zqw',
        durationSec: 180,
        keyCount: 4,
        difficulty: 'normal',
      },
      { geminiApiKey: 'test-key', geminiModel: 'gemini-3.5-flash-lite' },
      mockFetch as unknown as typeof fetch
    );

    expect(res.metadata.bpm).toBe(136);
    expect(res.metadata.durationSec).toBe(180);
    expect(res.notes.length).toBeGreaterThan(200);
    expect(res.notes[res.notes.length - 1].timeMs).toBeGreaterThan(170_000);
  });

  it('handles comment reporting, force-delete + warn + ban, map report actions, and blocks banning admins', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';

    const commentId = '11111111-1111-4111-8111-111111111111';
    const chartId = '22222222-2222-4222-8222-222222222222';
    const badUserId = '33333333-3333-4333-8333-333333333333';
    const adminUserId = '44444444-4444-4444-8444-444444444444';
    const reportId = '55555555-5555-4555-8555-555555555555';

    const log: string[] = [];
    const mockFetch = async (url: string, init?: RequestInit) => {
      const method = init?.method || 'GET';
      log.push(`${method} ${url}`);

      if (url.endsWith('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: adminUserId, email: 'admin@test.com' }), { status: 200 });
      }
      if (method === 'GET' && url.includes('/rest/v1/comments?')) {
        return new Response(
          JSON.stringify([{ id: commentId, chart_id: chartId, user_id: badUserId, content: 'http://spam.bad 욕설' }]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes('/rest/v1/comment_reports?comment_id=')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (method === 'POST' && url.endsWith('/rest/v1/comment_reports')) {
        return new Response(JSON.stringify([{ id: reportId }]), { status: 201 });
      }
      if (method === 'GET' && url.includes(`/rest/v1/comment_reports?id=eq.${reportId}`)) {
        return new Response(
          JSON.stringify([
            {
              id: reportId,
              comment_id: commentId,
              chart_id: chartId,
              comment_author_id: badUserId,
              comment_snapshot: 'http://spam.bad 욕설',
              reason: 'spam_link',
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes(`/rest/v1/reports?id=eq.${reportId}`)) {
        return new Response(
          JSON.stringify([
            {
              id: reportId,
              chart_id: chartId,
              reason: 'inappropriate',
              charts: { id: chartId, title: 'Bad Map', creator_id: badUserId },
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes(`/rest/v1/profiles?id=eq.${badUserId}`)) {
        return new Response(
          JSON.stringify([{ id: badUserId, username: 'troll', warning_count: 1, is_admin: false }]),
          { status: 200 }
        );
      }
      if (method === 'GET' && url.includes(`/rest/v1/profiles?id=eq.${adminUserId}`)) {
        return new Response(
          JSON.stringify([{ id: adminUserId, username: 'admin', warning_count: 0, is_admin: true }]),
          { status: 200 }
        );
      }
      if (method === 'POST' && url.endsWith('/rest/v1/user_warnings')) {
        return new Response(JSON.stringify([{ id: 'w-1' }]), { status: 201 });
      }
      if (method === 'PATCH' && url.includes('/rest/v1/profiles?')) {
        return new Response(
          JSON.stringify([{ id: badUserId, is_banned: true, banned_until: null, ban_reason: 'spam' }]),
          { status: 200 }
        );
      }
      if (method === 'DELETE' || method === 'PATCH') {
        return new Response(null, { status: 204 });
      }
      return new Response('Not found', { status: 404 });
    };

    try {
      // 1. Report abusive/link comment
      const rep = await submitCommentReport(
        { headers: { authorization: 'Bearer user-jwt' } },
        commentId,
        { reason: 'spam_link', details: '외부 광고 링크 포함' },
        mockFetch as unknown as typeof fetch
      );
      expect(rep.id).toBe(reportId);

      // 2. Admin force-deletes comment + warns + bans author
      const cAction = await resolveCommentReportAction(
        reportId,
        { action: 'delete_and_ban', reason: '욕설 및 스팸 링크', banDays: 7 },
        { adminUserId, adminLabel: 'admin' },
        mockFetch as unknown as typeof fetch
      );
      expect(cAction.ok).toBe(true);
      expect(cAction.adminAction).toContain('댓글 강제 삭제');
      expect(cAction.adminAction).toContain('작성자 경고');
      expect(cAction.adminAction).toContain('7일 정지');
      expect(log.some((l) => l.startsWith('DELETE https://example.supabase.co/rest/v1/comments?'))).toBe(true);

      // 3. Admin resolves map report by deleting chart + warning creator
      const mAction = await resolveMapReportAction(
        reportId,
        { action: 'delete_and_warn', reason: '부적절한 맵' },
        { adminUserId, adminLabel: 'admin' },
        mockFetch as unknown as typeof fetch
      );
      expect(mAction.chartDeleted).toBe(true);
      expect(mAction.adminAction).toContain('맵 삭제');
      expect(mAction.adminAction).toContain('제작자 경고');

      // 4. Safeguard: cannot ban admin account!
      await expect(
        setUserBanStatus(
          { userId: adminUserId, banned: true, reason: 'test' },
          mockFetch as unknown as typeof fetch
        )
      ).rejects.toMatchObject({ status: 400, code: 'CANNOT_BAN_ADMIN' });

      // 5. Ban expiration helper check
      expect(isBanActive({ is_banned: true, banned_until: null })).toBe(true);
      expect(isBanActive({ is_banned: true, banned_until: new Date(Date.now() + 60000).toISOString() })).toBe(true);
      expect(isBanActive({ is_banned: true, banned_until: new Date(Date.now() - 60000).toISOString() })).toBe(false);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });

  it('blocks duplicate nicknames case-insensitively on check and profile rename without wildcard false positives', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';

    const existingUsers = [
      { id: 'u-admin', username: 'admin' },
      { id: 'u-other', username: 'BeatX1' },
    ];

    let patchCalled = false;
    const mockFetch = async (url: string, init?: RequestInit) => {
      const method = init?.method || 'GET';
      if (url.endsWith('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: 'u-other', email: 'other@test.com' }), {
          status: 200,
        });
      }
      if (method === 'GET' && url.includes('/rest/v1/profiles?id=eq.u-other')) {
        return new Response(JSON.stringify([{ id: 'u-other', username: 'BeatX1', bio: '' }]), {
          status: 200,
        });
      }
      if (method === 'GET' && url.includes('/rest/v1/profiles?username=ilike.')) {
        return new Response(JSON.stringify(existingUsers), { status: 200 });
      }
      if (method === 'PATCH' && url.includes('/rest/v1/profiles?id=eq.u-other')) {
        patchCalled = true;
        return new Response(JSON.stringify([{ id: 'u-other', username: 'beatx1', bio: '' }]), {
          status: 200,
        });
      }
      return new Response('Not found', { status: 404 });
    };

    try {
      // Exact & case-insensitive duplicates of 'admin' must be blocked
      const exact = await checkUsernameAvailability('admin', {}, mockFetch as unknown as typeof fetch);
      expect(exact.available).toBe(false);
      expect(exact.code).toBe('USERNAME_TAKEN');

      const mixed = await checkUsernameAvailability('  AdMiN  ', {}, mockFetch as unknown as typeof fetch);
      expect(mixed.available).toBe(false);
      expect(mixed.code).toBe('USERNAME_TAKEN');

      // Short / invalid names rejected before DB query
      const tooShort = await checkUsernameAvailability('a', {}, mockFetch as unknown as typeof fetch);
      expect(tooShort.available).toBe(false);
      expect(tooShort.code).toBe('INVALID_USERNAME');

      // Wildcard character '_' must NOT cause false positive against 'BeatX1'
      const underscoreName = await checkUsernameAvailability(
        'Beat_1',
        {},
        mockFetch as unknown as typeof fetch
      );
      expect(underscoreName.available).toBe(true);

      // Same user keeping/re-casing own nickname is allowed
      const selfOk = await checkUsernameAvailability(
        'beatx1',
        { excludeUserId: 'u-other' },
        mockFetch as unknown as typeof fetch
      );
      expect(selfOk.available).toBe(true);

      // Profile rename to 'ADMIN' (owned by u-admin) must fail 409 without hitting PATCH
      await expect(
        updateAuthenticatedProfile(
          { headers: { authorization: 'Bearer other-jwt' } },
          { username: 'ADMIN' },
          mockFetch as unknown as typeof fetch
        )
      ).rejects.toMatchObject({ status: 409, code: 'USERNAME_TAKEN' });
      expect(patchCalled).toBe(false);

      // Profile rename to own casing succeeds
      const renamed = await updateAuthenticatedProfile(
        { headers: { authorization: 'Bearer other-jwt' } },
        { username: 'beatx1' },
        mockFetch as unknown as typeof fetch
      );
      expect(renamed.profile.username).toBe('beatx1');
      expect(patchCalled).toBe(true);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });

  it('rejects duplicate sign-ups with existing email (RPC + GoTrue fallback) and guides user to login', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';

    const mockFetchFallback = async (url: string) => {
      // Simulate migration 008 RPC not yet installed -> 404, triggers GoTrue admin fallback
      if (url.endsWith('/rest/v1/rpc/check_email_registered')) {
        return new Response('Function not found', { status: 404 });
      }
      if (url.includes('/auth/v1/admin/users')) {
        return new Response(
          JSON.stringify({
            users: [{ id: 'u-admin', email: 'kang1014rt@gmail.com' }],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/rest/v1/profiles?username=ilike.')) {
        return new Response(JSON.stringify([{ id: 'u-admin', username: 'admin' }]), {
          status: 200,
        });
      }
      return new Response('Not found', { status: 404 });
    };

    try {
      // Existing email detected case-insensitively via GoTrue Admin fallback
      const emailRes = await checkEmailRegistered(
        '  Kang1014rt@Gmail.com ',
        mockFetchFallback as unknown as typeof fetch
      );
      expect(emailRes.registered).toBe(true);

      // Even if BOTH email and nickname already exist, EMAIL_ALREADY_EXISTS wins so UI redirects to Login!
      const existingBoth = await precheckSignupCredentials(
        { email: 'kang1014rt@gmail.com', username: 'admin' },
        mockFetchFallback as unknown as typeof fetch
      );
      expect(existingBoth.ok).toBe(false);
      expect(existingBoth.emailRegistered).toBe(true);
      expect(existingBoth.code).toBe('EMAIL_ALREADY_EXISTS');

      // New email + duplicate nickname -> USERNAME_TAKEN
      const dupNickOnly = await precheckSignupCredentials(
        { email: 'brandnew@beatverse.app', username: 'Admin' },
        mockFetchFallback as unknown as typeof fetch
      );
      expect(dupNickOnly.ok).toBe(false);
      expect(dupNickOnly.emailRegistered).toBe(false);
      expect(dupNickOnly.code).toBe('USERNAME_TAKEN');

      // Brand-new email + brand-new nickname -> allowed!
      const fresh = await precheckSignupCredentials(
        { email: 'brandnew@beatverse.app', username: 'NewStar' },
        mockFetchFallback as unknown as typeof fetch
      );
      expect(fresh.ok).toBe(true);
      expect(fresh.emailRegistered).toBe(false);
      expect(fresh.usernameAvailable).toBe(true);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });

  it('normalizes malformed SUPABASE_URL values to prevent PGRST125 Invalid path specified in request URL', () => {
    expect(normalizeSupabaseProjectUrl('https://abcdefg.supabase.co/rest/v1/')).toBe(
      'https://abcdefg.supabase.co'
    );
    expect(normalizeSupabaseProjectUrl('"https://abcdefg.supabase.co/auth/v1/callback"')).toBe(
      'https://abcdefg.supabase.co'
    );
    expect(
      normalizeSupabaseProjectUrl('https://supabase.com/dashboard/project/abcdefg/settings/api')
    ).toBe('https://abcdefg.supabase.co');
    expect(
      resolveSupabaseServerUrl('https://beatverse-beta.onrender.com', 'https://abcdefg.supabase.co/')
    ).toBe('https://abcdefg.supabase.co');
  });

  it('normalizes YouTube URLs to canonical watch?v= URI and passes fileData for direct audio listening', async () => {
    expect(normalizeYouTubeWatchUri('https://youtu.be/2ips2mM7Zqw?si=SPG3W3suR4amAhRz&t=15')).toBe(
      'https://www.youtube.com/watch?v=2ips2mM7Zqw'
    );
    expect(normalizeYouTubeWatchUri('https://www.youtube.com/shorts/abcDEF12345')).toBe(
      'https://www.youtube.com/watch?v=abcDEF12345'
    );
    expect(normalizeYouTubeWatchUri('not-a-youtube-link')).toBeNull();

    const capturedBodies: Array<Record<string, unknown>> = [];
    let callIdx = 0;
    const mockFetch = async (_url: string, init?: RequestInit) => {
      callIdx += 1;
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      capturedBodies.push(parsedBody);

      if (callIdx === 1) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        bpm: 136,
                        bpmConfidence: 0.94,
                        detectedDurationSec: 120,
                        firstBeatSec: 7.5,
                        musicEndSec: 114,
                        timeSignature: '4/4',
                        mood: '폭발적인 댄스 팝',
                        drumCharacter: '묵직한 킥과 트랩 스네어',
                        melodyShiftSummary: '7.5초 MV 인트로 이후 본 비트 진입',
                        styleSummary: 'YouTube 직접 청취 풀트랙 채보',
                        sections: [
                          {
                            name: 'intro',
                            startSec: 7.5,
                            endSec: 24,
                            energy: 0.48,
                            rhythmDensity: 'sparse',
                            mood: '인트로',
                          },
                          {
                            name: 'climax',
                            startSec: 24,
                            endSec: 84,
                            energy: 0.94,
                            rhythmDensity: 'explosive',
                            mood: '드랍 & 코러스',
                          },
                          {
                            name: 'outro',
                            startSec: 84,
                            endSec: 114,
                            energy: 0.52,
                            rhythmDensity: 'steady',
                            mood: '아웃트로',
                          },
                        ],
                        keyMoments: [
                          { timeSec: 23.2, kind: 'drum_fill', intensity: 0.9 },
                          { timeSec: 24.0, kind: 'drop', intensity: 1.0 },
                          { timeSec: 60.0, kind: 'break_stop', intensity: 0.85 },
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
      }

      const chunkPayload =
        callIdx === 2
          ? {
              metadata: {
                title: 'Bang Bang Bang',
                artist: 'BigBang',
                bpm: 136,
                durationSec: 120,
                difficulty: 'normal',
                timeSignature: '4/4',
                styleSummary: 'Direct Audio AI Chart',
              },
              musicalAnalysis: {
                mood: 'high energy',
                drumCharacter: 'kick/snare',
                melodyShiftSummary: 'drop at 24s',
                climaxRangeMs: [24000, 84000],
              },
              notes: [
                { lane: 0, timeMs: 7500, durationMs: 0, type: 'tap' },
                { lane: 2, timeMs: 7941, durationMs: 0, type: 'tap' },
              ],
            }
          : { notes: [] };

      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(chunkPayload) }] } }],
        }),
        { status: 200 }
      );
    };

    const res = await generateChartFromYouTubeWithGemini(
      {
        mode: 'youtube_url',
        title: 'Bang Bang Bang',
        artist: 'BigBang',
        youtubeUrl: 'https://youtu.be/2ips2mM7Zqw?si=SPG3W3suR4amAhRz',
        durationSec: 180,
        durationKnown: false, // Allows Gemini's detectedDurationSec (120s) to take effect
        keyCount: 4,
        difficulty: 'normal',
      },
      { geminiApiKey: 'test-key', geminiModel: 'gemini-3.5-flash-lite' },
      mockFetch as unknown as typeof fetch
    );

    // Stage 1 call MUST send canonical fileData.fileUri without tracking params
    const stage1Parts = (
      capturedBodies[0]?.contents as Array<{ parts: Array<Record<string, unknown>> }>
    )[0].parts;
    expect(stage1Parts[0]).toEqual({
      fileData: {
        mimeType: 'video/mp4',
        fileUri: 'https://www.youtube.com/watch?v=2ips2mM7Zqw',
      },
    });

    expect(res.listeningMode).toBe('youtube_direct_audio');
    expect(res.metadata.durationSec).toBe(120);
    expect(res.firstBeatSec).toBe(7.5);
    expect(res.musicEndSec).toBe(114);
    expect(res.keyMomentsCount).toBe(3);
    expect(Array.isArray(res.energyEnvelope)).toBe(true);
    expect(res.energyEnvelope?.length).toBe(60);
    // Zero phantom notes during the 0~7.5s silent MV intro!
    expect(res.notes[0].timeMs).toBeGreaterThanOrEqual(7200);
    expect(res.notes[res.notes.length - 1].timeMs).toBeLessThanOrEqual(114500);

    // Direct helper check for keyMoments drum_fill boost & break_stop suppression
    const synth = buildSyntheticAnalysisFromBlueprint({
      title: 'Test',
      durationSec: 60,
      bpm: 120,
      firstBeatSec: 5,
      musicEndSec: 55,
      timeSignature: '4/4',
      sections: [],
      keyMoments: [{ timeSec: 20, kind: 'drum_fill', intensity: 0.95 }],
      directAudioListened: true,
    });
    expect(synth.musicStartMs).toBe(5000);
    expect(synth.musicEndMs).toBe(55000);
    expect(synth.bpmConfidence).toBe(0.9);
  });

  it('gracefully falls back to metadata blueprint when a YouTube video is unlisted/restricted, while rejecting invalid API keys immediately', async () => {
    let attempts = 0;
    const restrictedVideoFetch = async (_url: string, init?: RequestInit) => {
      attempts += 1;
      const body = JSON.parse(String(init?.body || '{}'));
      const firstPart = body?.contents?.[0]?.parts?.[0];

      // Simulate YouTube video being unlisted/private when fileData is present
      if (firstPart?.fileData) {
        return new Response(
          JSON.stringify({
            error: {
              code: 400,
              message: 'Unable to access private or unlisted YouTube video.',
            },
          }),
          { status: 400 }
        );
      }

      if (attempts === 2) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        bpm: 128,
                        firstBeatSec: 1.0,
                        musicEndSec: 58,
                        timeSignature: '4/4',
                        mood: '신스 팝',
                        drumCharacter: '정박 킥',
                        melodyShiftSummary: '안정적 전개',
                        styleSummary: '폴백 생성',
                        sections: [
                          { name: 'intro', startSec: 0, endSec: 15, energy: 0.45, mood: '도입' },
                          { name: 'climax', startSec: 15, endSec: 58, energy: 0.88, mood: '후렴' },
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
      }

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      metadata: {
                        title: 'Unlisted Song',
                        artist: 'Indie',
                        bpm: 128,
                        durationSec: 60,
                        difficulty: 'easy',
                        timeSignature: '4/4',
                        styleSummary: 'Fallback',
                      },
                      musicalAnalysis: {
                        mood: 'calm',
                        drumCharacter: 'kick',
                        melodyShiftSummary: 'steady',
                        climaxRangeMs: [15000, 58000],
                      },
                      notes: [{ lane: 1, timeMs: 1200, durationMs: 0, type: 'tap' }],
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

    const fallbackRes = await generateChartFromYouTubeWithGemini(
      {
        mode: 'youtube_url',
        title: 'Unlisted Song',
        artist: 'Indie',
        youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        durationSec: 60,
        durationKnown: true,
        keyCount: 4,
        difficulty: 'easy',
      },
      { geminiApiKey: 'valid-key', geminiModel: 'gemini-3.5-flash-lite' },
      restrictedVideoFetch as unknown as typeof fetch
    );

    expect(fallbackRes.listeningMode).toBe('metadata_fallback');
    expect(fallbackRes.notes.length).toBeGreaterThan(20);
    expect(fallbackRes.warnings.some((w: string) => w.includes('추정 모드'))).toBe(true);

    // Invalid API key must NOT silently swallow 400 API_KEY_INVALID into metadata fallback
    let badKeyCalls = 0;
    const badKeyFetch = async () => {
      badKeyCalls += 1;
      return new Response(
        JSON.stringify({
          error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. API_KEY_INVALID' },
        }),
        { status: 400 }
      );
    };

    await expect(
      generateChartFromYouTubeWithGemini(
        {
          mode: 'youtube_url',
          title: 'Song',
          artist: 'Artist',
          youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          durationSec: 60,
          keyCount: 4,
          difficulty: 'normal',
        },
        { geminiApiKey: 'bad-key', geminiModel: 'gemini-3.5-flash-lite' },
        badKeyFetch as unknown as typeof fetch
      )
    ).rejects.toThrow(/API key not valid/);
    expect(badKeyCalls).toBe(1);
  });

  it('breaks repetitive Gemini lane loops outside repeatRegions while preserving timing and intentional loops', () => {
    // 4 consecutive identical 0-1-2-3 staircase bars (16 notes)
    const loopNotes = Array.from({ length: 16 }, (_, i) => ({
      lane: i % 4,
      timeMs: 1000 + i * 125,
      durationMs: 0,
      type: 'tap' as const,
      accent: i % 4 === 0,
    }));

    const diversified = diversifyRepetitivePatterns(loopNotes, {
      keyCount: 4,
      difficulty: 'hard',
      repeatRegions: [],
      isRepetitiveTrack: false,
    });
    expect(diversified.mutatedCount).toBeGreaterThan(0);
    // Exact timing sync MUST remain 100% unchanged
    expect(diversified.notes.map((n) => n.timeMs)).toEqual(loopNotes.map((n) => n.timeMs));
    // Verify the 4 bars are no longer identical verbatim copies of [0,1,2,3]
    const barSigs = [0, 1, 2, 3].map((b) =>
      diversified.notes
        .slice(b * 4, b * 4 + 4)
        .map((n) => n.lane)
        .join(',')
    );
    expect(new Set(barSigs).size).toBeGreaterThan(1);

    // Consecutive identical chords (0+3 x 4) must diversify on 3rd+ occurrence
    const chordSpam = [0, 1, 2, 3].flatMap((i) => [
      { lane: 0, timeMs: 1000 + i * 250, durationMs: 0, type: 'tap' as const },
      { lane: 3, timeMs: 1000 + i * 250, durationMs: 0, type: 'tap' as const },
    ]);
    const chordDiv = diversifyRepetitivePatterns(chordSpam, {
      keyCount: 4,
      difficulty: 'expert',
      repeatRegions: [],
      isRepetitiveTrack: false,
    });
    expect(chordDiv.mutatedCount).toBeGreaterThan(0);

    // Intentionally repetitive track must NOT be mutated
    const keptTrack = diversifyRepetitivePatterns(loopNotes, {
      keyCount: 4,
      difficulty: 'hard',
      repeatRegions: [],
      isRepetitiveTrack: true,
    });
    expect(keptTrack.mutatedCount).toBe(0);
    expect(keptTrack.notes.map((n) => n.lane)).toEqual(loopNotes.map((n) => n.lane));

    // Explicit repeatRegion covering the whole span must preserve motif coherence
    const keptRegion = diversifyRepetitivePatterns(loopNotes, {
      keyCount: 4,
      difficulty: 'hard',
      repeatRegions: [{ startMs: 900, endMs: 4000, label: 'loop hook' }],
      isRepetitiveTrack: false,
    });
    expect(keptRegion.mutatedCount).toBe(0);
  });

  it('tightens sparse gaps ONLY for hard and expert, leaves easy/normal untouched, and shrinks chunk windows for high density', async () => {
    const analysis = {
      durationMs: 20000,
      durationSec: 20,
      estimatedBpm: 128,
      musicStartMs: 500,
      musicEndMs: 19500,
      beatTimesMs: Array.from({ length: 40 }, (_, i) => Math.round(500 + i * (60000 / 128))),
      onsets: [],
      sections: [{ name: 'climax', startMs: 0, endMs: 20000, energy: 0.9, mood: 'intense' }],
      repeatRegions: [],
      keyMoments: [{ timeMs: 9000, kind: 'break_stop', intensity: 0.9 }],
    };

    // Sparse quarter-note draft (only ~2 notes/sec)
    const sparse = Array.from({ length: 38 }, (_, i) => ({
      lane: i % 4,
      timeMs: Math.round(600 + i * 470),
      durationMs: 0,
      type: 'tap' as const,
    }));

    const easyRes = densifySparseHighDifficultyChart(sparse, { analysis, keyCount: 4, difficulty: 'easy' });
    const normalRes = densifySparseHighDifficultyChart(sparse, { analysis, keyCount: 4, difficulty: 'normal' });
    const hardRes = densifySparseHighDifficultyChart(sparse, { analysis, keyCount: 4, difficulty: 'hard' });
    const expertRes = densifySparseHighDifficultyChart(sparse, { analysis, keyCount: 4, difficulty: 'expert' });

    expect(easyRes.addedCount).toBe(0);
    expect(normalRes.addedCount).toBe(0);
    expect(hardRes.addedCount).toBeGreaterThan(40);
    expect(expertRes.addedCount).toBeGreaterThan(hardRes.addedCount);

    // Ensure validated expert chart has zero errors and balanced high-tier spacing
    const expertValid = validateAndRepairChart(
      expertRes.notes,
      { keyCount: 4, durationMs: 20000, bpm: 128, difficulty: 'expert' },
      true
    );
    expect(expertValid.report.valid).toBe(true);
    expect(expertValid.report.densityPerSec).toBeGreaterThanOrEqual(7.5);
    expect(expertValid.report.densityPerSec).toBeLessThanOrEqual(15.0);

    // Verify chunk sizing gives tighter windows for hard/expert on long songs
    const longAnalysis = { durationMs: 200000, musicStartMs: 0, musicEndMs: 199000 };
    expect(planSongChunks(longAnalysis, 'expert').length).toBeGreaterThan(
      planSongChunks(longAnalysis, 'hard').length
    );
    expect(planSongChunks(longAnalysis, 'hard').length).toBeGreaterThan(
      planSongChunks(longAnalysis, 'normal').length
    );

    // Verify Gemini prompt instructs anti-repetition & tight spacing on non-repetitive expert song
    let capturedPrompt = '';
    const promptCaptureFetch = async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      capturedPrompt = body?.contents?.[0]?.parts?.[0]?.text || '';
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      metadata: {
                        title: 'Hyper',
                        artist: 'Tester',
                        bpm: 128,
                        durationSec: 20,
                        difficulty: 'expert',
                        timeSignature: '4/4',
                        styleSummary: 'Dense',
                      },
                      musicalAnalysis: {
                        mood: 'intense',
                        drumCharacter: 'fast',
                        melodyShiftSummary: 'evolving',
                        climaxRangeMs: [5000, 18000],
                      },
                      notes: sparse,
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

    await generateChartWithGemini(
      {
        title: 'Hyper',
        artist: 'Tester',
        keyCount: 4,
        difficulty: 'expert',
        analysis,
      },
      { geminiApiKey: 'test-key', geminiModel: 'gemini-3.5-flash-lite' },
      promptCaptureFetch as unknown as typeof fetch
    );

    expect(capturedPrompt).toContain('반복 패턴 금지');
    expect(capturedPrompt).toContain('고난도 촘촘한 간격 필수');
    expect(capturedPrompt).toContain('48ms');
  });

  it('gently relieves clumped Hard climax bursts while leaving Expert untouched and keeping Hard challenging', () => {
    // Construct a 4-second highlight burst with 16th streams + stacked 2-chords (~12 notes/sec)
    const clumped: Array<{ lane: number; timeMs: number; durationMs: number; type: 'tap' | 'hold'; accent: boolean }> = [];
    const step = 115; // ~16th at 130 BPM
    for (let i = 0; i < 32; i++) {
      const t = 10000 + i * step;
      clumped.push({ lane: i % 4, timeMs: t, durationMs: 0, type: 'tap', accent: i % 4 === 0 });
      if (i % 2 === 0) {
        clumped.push({ lane: (i + 2) % 4, timeMs: t, durationMs: 0, type: 'tap', accent: true });
      }
    }

    const hardRes = relieveHardClimaxClumps(clumped, { bpm: 130, difficulty: 'hard', keyCount: 4 });
    const expertRes = relieveHardClimaxClumps(clumped, { bpm: 130, difficulty: 'expert', keyCount: 4 });

    // Expert must remain 100% untouched
    expect(expertRes.relievedCount).toBe(0);
    expect(expertRes.notes.length).toBe(clumped.length);

    // Hard must gently loosen the 12+ NPS clump so peak 1s window <= 8 notes, while still staying lively (>= 5.5 NPS)
    expect(hardRes.relievedCount).toBeGreaterThan(0);
    expect(hardRes.notes.length).toBeLessThan(clumped.length);
    const spanSec = (hardRes.notes[hardRes.notes.length - 1].timeMs - hardRes.notes[0].timeMs) / 1000;
    const avgNps = hardRes.notes.length / spanSec;
    expect(avgNps).toBeGreaterThanOrEqual(5.5);

    let maxIn1s = 0;
    for (let i = 0; i < hardRes.notes.length; i++) {
      const start = hardRes.notes[i].timeMs;
      let count = 0;
      for (let j = i; j < hardRes.notes.length && hardRes.notes[j].timeMs <= start + 1000; j++) {
        count += 1;
      }
      if (count > maxIn1s) maxIn1s = count;
    }
    expect(maxIn1s).toBeLessThanOrEqual(8);
  });

  it('validates and uploads authenticated audio/MP4/poster chart media to Supabase Storage', async () => {
    // Reject unsafe or empty payloads
    expect(() =>
      validateChartMediaPayload({
        buffer: Buffer.from('<script>alert(1)</script>'),
        contentType: 'text/html',
        fileName: 'evil.html',
      })
    ).toThrow(/지원되는 오디오\/영상 형식/);

    expect(() =>
      validateChartMediaPayload({
        buffer: Buffer.alloc(0),
        contentType: 'audio/mpeg',
        fileName: 'empty.mp3',
      })
    ).toThrow(/비어 있습니다/);

    // Extension fallback when browser sends application/octet-stream for .flac or .mp4
    const flacMeta = validateChartMediaPayload({
      buffer: Buffer.from([1, 2, 3, 4]),
      contentType: 'application/octet-stream',
      fileName: 'lossless.flac',
    });
    expect(flacMeta.ext).toBe('flac');
    expect(flacMeta.hasVideo).toBe(false);

    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_URL = 'https://demo.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key';

    const storageCalls: Array<{ url: string; method: string; contentType: string | null }> = [];
    const mockFetch = async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = String(init?.method || 'GET');
      const headers = (init?.headers || {}) as Record<string, string>;
      if (u.endsWith('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', email: 'a@b.c' }), {
          status: 200,
        });
      }
      if (u.includes('/rest/v1/profiles')) {
        return new Response(JSON.stringify([{ id: '11111111-1111-4111-8111-111111111111', is_banned: false }]), {
          status: 200,
        });
      }
      if (u.includes('/storage/v1/')) {
        storageCalls.push({ url: u, method, contentType: headers['Content-Type'] || null });
        return new Response(JSON.stringify({ Key: 'ok' }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };

    try {
      const mp4Res = await uploadChartMediaAuthorized(
        {
          headers: {
            authorization: 'Bearer valid-token',
            'content-type': 'video/mp4',
            'x-file-name': encodeURIComponent('music_video.mp4'),
            'x-has-video': '1',
          },
          body: Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]),
        },
        mockFetch as unknown as typeof fetch
      );

      expect(mp4Res.hasVideo).toBe(true);
      expect(mp4Res.isImage).toBe(false);
      expect(mp4Res.publicUrl).toMatch(
        /^https:\/\/demo\.supabase\.co\/storage\/v1\/object\/public\/chart-media\/11111111-1111-4111-8111-111111111111\/video_.*\.mp4$/
      );
      expect(mp4Res.mediaUrl).toBe(`${mp4Res.publicUrl}#bv_video=1`);

      const mp3Res = await uploadChartMediaAuthorized(
        {
          headers: {
            authorization: 'Bearer valid-token',
            'content-type': 'audio/mpeg',
            'x-file-name': encodeURIComponent('track.mp3'),
            'x-has-video': '0',
          },
          body: Buffer.from([0x49, 0x44, 0x33, 0x03]),
        },
        mockFetch as unknown as typeof fetch
      );

      expect(mp3Res.hasVideo).toBe(false);
      expect(mp3Res.mediaUrl).toBe(`${mp3Res.publicUrl}#bv_audio=1`);
      expect(storageCalls.some((c) => c.url.includes('/storage/v1/bucket'))).toBe(true);
      expect(storageCalls.some((c) => c.url.includes('/storage/v1/object/chart-media/'))).toBe(true);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });
});
