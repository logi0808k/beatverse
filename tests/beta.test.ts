import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeContentHash,
  createBugReport,
  createUserFeedback,
  listBugReports,
  listUserFeedback,
  sanitizeRoute,
  sanitizeSensitiveText,
  updateBugReportStatus,
  verifyAdminRequest,
} from '../server/betaService.js';

const TEST_STORE_PATH = path.resolve(process.cwd(), 'server/data/beta-store.json');

describe('Open Beta privacy, anti-spam, and admin auth', () => {
  const backup = fs.existsSync(TEST_STORE_PATH) ? fs.readFileSync(TEST_STORE_PATH, 'utf8') : null;

  afterAll(() => {
    if (backup !== null) {
      fs.writeFileSync(TEST_STORE_PATH, backup, 'utf8');
    } else if (fs.existsSync(TEST_STORE_PATH)) {
      fs.unlinkSync(TEST_STORE_PATH);
    }
    delete process.env.BETA_ADMIN_KEY;
  });

  it('redacts emails, JWTs, Bearer tokens, and API keys from text', () => {
    const raw =
      'contact me at user@example.com with key AIzaSyB12345678901234567890123 and Bearer abcdefghijklmnop and eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123';
    const cleaned = sanitizeSensitiveText(raw);
    expect(cleaned).not.toContain('user@example.com');
    expect(cleaned).not.toContain('AIzaSy');
    expect(cleaned).not.toContain('abcdefghijklmnop');
    expect(cleaned).not.toContain('eyJhbGci');
    expect(cleaned).toContain('[REDACTED_EMAIL]');
    expect(cleaned).toContain('[REDACTED_API_KEY]');
    expect(cleaned).toContain('[REDACTED_TOKEN]');
    expect(cleaned).toContain('[REDACTED_JWT]');
  });

  it('sanitizes routes by stripping query strings and auth tokens', () => {
    expect(sanitizeRoute('#/song/abc?token=secret123')).toBe('#/song/abc');
    expect(sanitizeRoute('#/home#access_token=xyz123')).toBe('#/home#');
  });

  it('verifies admin access strictly on server and rejects unauthorized requests', async () => {
    delete process.env.BETA_ADMIN_KEY;
    const unauth = await verifyAdminRequest({ headers: {} });
    expect(unauth.authorized).toBe(false);
    expect(unauth.status).toBe(401);

    process.env.BETA_ADMIN_KEY = 'super-secret-beta-key';
    const wrong = await verifyAdminRequest({ headers: { 'x-beta-admin-key': 'wrong-key-value' } });
    expect(wrong.authorized).toBe(false);
    expect(wrong.status).toBe(403);

    const ok = await verifyAdminRequest({ headers: { 'x-beta-admin-key': 'super-secret-beta-key' } });
    expect(ok.authorized).toBe(true);
    expect(ok.method).toBe('admin_key');
  });

  it('stores bug reports, blocks duplicate submissions, and updates status lifecycle', async () => {
    const created = await createBugReport({
      category: 'gameplay_sync',
      title: `테스트 싱크 버그 ${Date.now()}`,
      description: '재현 방법 테스트입니다. user@test.com 으로 보내지 마세요.',
      pageRoute: '#/play?secret=1',
      browserInfo: 'Chrome / Windows',
      viewport: '1440x900',
      theme: 'dark',
      appVersion: '0.9.0-beta',
    });
    expect(created.id).toMatch(/^bug_/);
    expect(created.status).toBe('received');

    // Duplicate check within 15 minutes
    await expect(
      createBugReport({
        category: 'gameplay_sync',
        title: (await listBugReports())[0].title,
        description: '재현 방법 테스트입니다. user@test.com 으로 보내지 마세요.',
        pageRoute: '#/play',
      })
    ).rejects.toMatchObject({ status: 409, code: 'DUPLICATE_REPORT' });

    // Sensitive info redacted in stored report
    const stored = (await listBugReports()).find((r) => r.id === created.id)!;
    expect(stored.description).toContain('[REDACTED_EMAIL]');
    expect(stored.pageRoute).toBe('#/play');

    // Status update: received -> investigating -> resolved
    const step1 = await updateBugReportStatus(created.id, {
      status: 'investigating',
      adminNote: '재현 확인 중',
    });
    expect(step1.status).toBe('investigating');

    const step2 = await updateBugReportStatus(created.id, {
      status: 'resolved',
      adminNote: '오프셋 보정 패치 완료',
    });
    expect(step2.status).toBe('resolved');
    expect(step2.adminNote).toBe('오프셋 보정 패치 완료');
  });

  it('stores user feedback and prevents duplicate playSessionId submissions', async () => {
    const sid = `test_session_${Date.now()}`;
    const fb = await createUserFeedback({
      playSessionId: sid,
      chartId: 'chart_neon-horizon_4k_normal',
      chartTitle: 'Neon Horizon',
      difficulty: 'normal',
      keyCount: 4,
      rating: 5,
      tags: ['싱크 정확함'],
      comment: '매우 부드럽습니다!',
      appVersion: '0.9.0-beta',
    });
    expect(fb.id).toMatch(/^fb_/);

    await expect(
      createUserFeedback({
        playSessionId: sid,
        chartId: 'chart_neon-horizon_4k_normal',
        rating: 4,
      })
    ).rejects.toMatchObject({ status: 409, code: 'DUPLICATE_FEEDBACK' });

    const all = await listUserFeedback();
    expect(all.some((item) => item.id === fb.id)).toBe(true);
    expect(computeContentHash(['a', 'B  C'])).toBe(computeContentHash(['A', 'b c']));
  });
});
