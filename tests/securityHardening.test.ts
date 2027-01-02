import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildPublicHealthPayload,
  enforceUserAiQuota,
  inspectAndNormalizeApiPath,
  resetAiQuotasForTest,
  verifyAiGenerationAccess,
} from '../server/securityService.js';
import { fetchYouTubeOEmbed, validateStrictYouTubeUrl } from '../server/youtubeService.js';
import {
  checkUsernameAvailability,
  validateProfilePatch,
  validateUsernameFormat,
} from '../server/profileService.js';

const ROOT = path.resolve(__dirname, '..');

describe('BEATVERSE Penetration Test Security Hardening', () => {
  afterEach(() => {
    resetAiQuotasForTest();
  });

  it('blocks unauthenticated & banned AI generation calls and enforces per-user daily quotas (Findings #1, #3, #4)', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_URL = 'https://demo.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';

    try {
      // 1. Anonymous request MUST fail with 401 AUTH_REQUIRED
      await expect(
        verifyAiGenerationAccess({ headers: {} }, { fetchImpl: vi.fn() as unknown as typeof fetch })
      ).rejects.toMatchObject({ status: 401, code: 'AUTH_REQUIRED' });

      // 2. Banned user MUST fail with 403 USER_BANNED
      const bannedFetch = async (url: string) => {
        if (url.endsWith('/auth/v1/user')) {
          return new Response(JSON.stringify({ id: 'u-banned', email: 'b@test.com' }), { status: 200 });
        }
        return new Response(JSON.stringify([{ id: 'u-banned', is_admin: false, is_banned: true }]), {
          status: 200,
        });
      };
      await expect(
        verifyAiGenerationAccess(
          { headers: { authorization: 'Bearer tok-banned' } },
          { fetchImpl: bannedFetch as unknown as typeof fetch }
        )
      ).rejects.toMatchObject({ status: 403, code: 'USER_BANNED' });

      // 3. Per-user daily quota strictly throws 429 with Retry-After once exceeded
      const q1 = enforceUserAiQuota({ userId: 'u-ok', dailyLimit: 2, nowMs: 1_000_000 });
      const q2 = enforceUserAiQuota({ userId: 'u-ok', dailyLimit: 2, nowMs: 1_001_000 });
      expect(q1.remaining).toBe(1);
      expect(q2.remaining).toBe(0);

      let quotaErr: (Error & { status?: number; code?: string; retryAfterSec?: number }) | null = null;
      try {
        enforceUserAiQuota({ userId: 'u-ok', dailyLimit: 2, nowMs: 1_002_000 });
      } catch (e) {
        quotaErr = e as Error & { status?: number; code?: string; retryAfterSec?: number };
      }
      expect(quotaErr).not.toBeNull();
      expect(quotaErr?.status).toBe(429);
      expect(quotaErr?.code).toBe('AI_DAILY_QUOTA_EXCEEDED');
      expect(quotaErr?.retryAfterSec).toBeGreaterThan(0);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });

  it('prevents SSRF and open-proxy abuse on YouTube URL inputs (Findings #1, #3, #4)', async () => {
    const blockedUrls = [
      'http://127.0.0.1/watch?v=dQw4w9WgXcQ',
      'http://169.254.169.254/latest/meta-data/?v=dQw4w9WgXcQ',
      'http://localhost:8787/watch?v=dQw4w9WgXcQ',
      'https://evil.example.com/watch?v=dQw4w9WgXcQ',
      'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
      'https://attacker:secret@www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ',
      'file:///etc/passwd',
      'javascript:alert(1)',
    ];

    for (const bad of blockedUrls) {
      const check = validateStrictYouTubeUrl(bad);
      expect(check.valid, `Should reject SSRF/invalid URL: ${bad}`).toBe(false);
    }

    const ok = validateStrictYouTubeUrl('https://youtu.be/dQw4w9WgXcQ?si=tracking123');
    expect(ok).toEqual({
      valid: true,
      videoId: 'dQw4w9WgXcQ',
      canonicalUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });

    // fetchYouTubeOEmbed disables redirects and sanitizes non-ytimg thumbnail URLs
    let seenInit: RequestInit | undefined;
    const mockFetch = async (_url: string, init?: RequestInit) => {
      seenInit = init;
      return new Response(
        JSON.stringify({
          title: 'Safe Title',
          author_name: 'Artist',
          thumbnail_url: 'http://169.254.169.254/evil.png',
        }),
        { status: 200 }
      );
    };
    const meta = await fetchYouTubeOEmbed(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      mockFetch as unknown as typeof fetch
    );
    expect(seenInit?.redirect).toBe('error');
    expect(meta.thumbnailUrl).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  });

  it('rejects SQL / PostgREST filter injection and XSS payloads on /api/auth/check-username without querying DB (Finding #2)', async () => {
    const payloads = [
      "' OR '1'='1",
      "testuser123'",
      "testuser123' AND '1'='1",
      'admin,id.eq.1',
      '*',
      'a%25b',
      '<script>alert(1)</script>',
      'user;DROP TABLE profiles;--',
    ];

    const fetchSpy = vi.fn();
    for (const payload of payloads) {
      expect(validateUsernameFormat(payload).valid, `Should reject: ${payload}`).toBe(false);
      const res = await checkUsernameAvailability(payload, {}, fetchSpy as unknown as typeof fetch);
      expect(res.available).toBe(false);
      expect(res.code).toBe('INVALID_USERNAME');
      expect('normalized' in res).toBe(false);
      expect(() => validateProfilePatch({ username: payload })).toThrow();
    }
    // Crucial: zero database calls were ever issued for rejected injection strings!
    expect(fetchSpy).not.toHaveBeenCalled();

    // Valid Korean / ASCII / underscore / hyphen usernames still pass
    for (const good of ['BeatMaster', '리듬유저_01', 'DJ-Nova', '게스트 플레이어']) {
      expect(validateUsernameFormat(good).valid, `Should allow: ${good}`).toBe(true);
    }
  });

  it('normalizes duplicate API slashes and blocks path traversal sequences (Finding #5)', () => {
    expect(inspectAndNormalizeApiPath('/api//admin/beta/status')).toEqual({
      valid: true,
      normalizedUrl: '/api/admin/beta/status',
    });
    expect(inspectAndNormalizeApiPath('/api/search?q=test')).toEqual({
      valid: true,
      normalizedUrl: '/api/search?q=test',
    });

    for (const bad of ['/api/../etc/passwd', '/api/%2e%2e/admin', '/api/admin%00', '/api\\admin']) {
      expect(inspectAndNormalizeApiPath(bad).valid, `Should block path: ${bad}`).toBe(false);
    }
  });

  it('strips sensitive version, model, storage, and admin-key flags from public /api/health (Finding #6)', () => {
    const pub = buildPublicHealthPayload({ geminiConfigured: true }) as Record<string, unknown>;
    expect(pub).toEqual({
      ok: true,
      apiReachable: true,
      geminiConfigured: true,
    });
    for (const forbidden of [
      'appVersion',
      'betaStorageMode',
      'betaAdminKeyConfigured',
      'geminiModel',
      'supabaseServerConfigured',
      'rateLimit',
    ]) {
      expect(forbidden in pub, `/api/health must NOT expose ${forbidden}`).toBe(false);
    }
  });

  it('wires CSP, security headers, pre-parse AI auth guard, admin check-key lock, and JSON error hygiene in server/index.js', () => {
    const serverSrc = fs.readFileSync(path.join(ROOT, 'server/index.js'), 'utf8');
    const viteSrc = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');

    expect(serverSrc).toContain("app.disable('x-powered-by')");
    expect(serverSrc).toContain('contentSecurityPolicy:');
    expect(serverSrc).toContain("frameAncestors: [\"'none'\"]");
    expect(serverSrc).toContain("frameguard: { action: 'deny' }");
    expect(serverSrc).toContain('Permissions-Policy');
    expect(serverSrc).toContain("Cache-Control', 'no-store'");
    expect(serverSrc).toContain("app.use('/api/ai'");
    expect(serverSrc).toContain("app.post('/api/ai/check-key', adminAuthLimiter, requireAdmin");
    expect(serverSrc).toContain('verifyAiGenerationAccess');
    expect(serverSrc).toContain('validateStrictYouTubeUrl');
    expect(serverSrc).toContain("code: 'INVALID_JSON'");
    expect(serverSrc).toContain('sourcemap: false'.length > 0 ? 'buildPublicHealthPayload' : '');
    expect(viteSrc).toContain('sourcemap: false');
  });
});
