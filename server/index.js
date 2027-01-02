import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { z } from 'zod';
import {
  DEFAULT_GEMINI_MODEL,
  generateChartFromYouTubeWithGemini,
  generateChartWithGemini,
  getActiveGeminiModel,
  getGeminiPipelineStatus,
  verifyGeminiKeyAndModel,
} from './geminiChartService.js';
import {
  checkUsernameAvailability,
  getAuthenticatedProfileBundle,
  isProfileServerConfigured,
  precheckSignupCredentials,
  updateAuthenticatedProfile,
  uploadAuthenticatedAvatar,
  verifySupabaseUserFromRequest,
} from './profileService.js';
import {
  deleteChartAuthorized,
  updateChartAuthorized,
  uploadChartMediaAuthorized,
} from './chartService.js';
import {
  acknowledgeOwnWarning,
  adminForceDeleteComment,
  getAdminModerationOverview,
  getOwnModerationNotice,
  issueUserWarning,
  resolveCommentReportAction,
  resolveMapReportAction,
  setUserBanStatus,
  submitCommentReport,
} from './moderationService.js';
import { fetchYouTubeOEmbed, validateStrictYouTubeUrl } from './youtubeService.js';
import {
  buildPublicHealthPayload,
  inspectAndNormalizeApiPath,
  verifyAiGenerationAccess,
} from './securityService.js';
import { PvpRoomManager } from './pvpService.js';
import { executeServerSearch, invalidateSearchCatalogCache } from './searchService.js';
import {
  getServerRecommendations,
  getServerTrendingCharts,
} from './recommendationService.js';
import {
  BUG_CATEGORIES,
  BUG_STATUSES,
  createBugReport,
  createUserFeedback,
  getBetaStorageMode,
  getBugReportPublicStatus,
  listBugReports,
  listUserFeedback,
  updateBugReportStatus,
  verifyAdminRequest,
} from './betaService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 8787;
const CORS_ORIGIN = process.env.CORS_ORIGIN || 'http://localhost:5173';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
const GEMINI_CHART_MODEL = process.env.GEMINI_CHART_MODEL || '';
const GEMINI_THINKING_LEVEL = process.env.GEMINI_THINKING_LEVEL || '';
const AI_RATE_LIMIT_MAX = Number(process.env.AI_RATE_LIMIT_MAX) || 10;
const AI_RATE_LIMIT_WINDOW_MS = Number(process.env.AI_RATE_LIMIT_WINDOW_MS) || 60000;

const app = express();
app.set('trust proxy', 1); // Required behind Render / Railway / Cloudflare reverse proxies for accurate rate limiting
const pvpManager = new PvpRoomManager();

const ALLOWED_ORIGINS = new Set(
  [
    ...String(CORS_ORIGIN || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    process.env.RENDER_EXTERNAL_URL?.trim(),
    process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN.trim()}` : '',
  ].filter(Boolean)
);

app.disable('x-powered-by');

// Normalize duplicate slashes (preventing `/api//admin` guard bypasses) and block path traversal
app.use((req, res, next) => {
  const checked = inspectAndNormalizeApiPath(req.url);
  if (!checked.valid) {
    return res.status(400).json({
      error: checked.reason || '허용되지 않는 요청 경로입니다.',
      code: 'INVALID_PATH',
    });
  }
  req.url = checked.normalizedUrl;
  next();
});

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://www.youtube.com', 'https://s.ytimg.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://cdn.jsdelivr.net'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com', 'https://cdn.jsdelivr.net'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        mediaSrc: ["'self'", 'blob:', 'data:', 'https:'],
        connectSrc: [
          "'self'",
          'ws:',
          'wss:',
          'https://*.supabase.co',
          'wss://*.supabase.co',
          'https://www.youtube.com',
          'https://noembed.com',
        ],
        frameSrc: ["'self'", 'https://www.youtube.com', 'https://www.youtube-nocookie.com'],
        workerSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
    frameguard: { action: 'deny' },
    hsts: { maxAge: 31536000, includeSubDomains: true },
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    // Required by YouTube IFrame Player (prevents mobile Error 153 "동영상 플레이어 구성 오류")
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
);

// Additional defense-in-depth headers
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (
    req.path.startsWith('/api/ai/') ||
    req.path.startsWith('/api/admin/') ||
    req.path.startsWith('/api/profile/') ||
    req.path.startsWith('/api/auth/')
  ) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

app.use(
  cors({
    origin: (origin, callback) => {
      if (
        !origin ||
        ALLOWED_ORIGINS.has(origin) ||
        origin.startsWith('http://localhost:') ||
        origin.startsWith('http://127.0.0.1:')
      ) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
  })
);

// Reject unauthenticated requests to paid AI routes BEFORE parsing large JSON bodies
app.use('/api/ai', (req, res, next) => {
  if (req.method === 'OPTIONS') return next();
  const hasAuthHeader =
    String(req.headers.authorization || '').trim().length > 0 ||
    String(req.headers['x-beta-admin-key'] || '').trim().length > 0;
  if (!hasAuthHeader && (isProfileServerConfigured() || process.env.NODE_ENV === 'production')) {
    return res.status(401).json({
      error: 'AI 기능은 로그인 후 이용할 수 있습니다.',
      code: 'AUTH_REQUIRED',
    });
  }
  next();
});

app.use(express.json({ limit: '18mb' }));

// Global basic limiter
app.use(
  '/api/',
  rateLimit({
    windowMs: 60000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' },
  })
);

// Stricter rate limit for AI endpoint
const aiLimiter = rateLimit({
  windowMs: AI_RATE_LIMIT_WINDOW_MS,
  max: AI_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: `AI 채보 생성 요청 제한을 초과했습니다. (${Math.round(AI_RATE_LIMIT_WINDOW_MS / 1000)}초당 최대 ${AI_RATE_LIMIT_MAX}회)`,
    code: 'RATE_LIMITED',
  },
});

// Anti-spam rate limiters for Open Beta bug reports & user feedback
const betaBugLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: Number(process.env.BETA_REPORT_RATE_LIMIT_MAX) || 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: '단시간에 너무 많은 버그 제보가 요청되었습니다. 잠시 후 다시 시도해 주세요.',
    code: 'RATE_LIMITED',
  },
});

const betaFeedbackLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: Number(process.env.BETA_FEEDBACK_RATE_LIMIT_MAX) || 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: '단시간에 너무 많은 피드백이 제출되었습니다. 잠시 후 다시 시도해 주세요.',
    code: 'RATE_LIMITED',
  },
});

const BugReportSchema = z.object({
  category: z.enum(BUG_CATEGORIES),
  title: z.string().trim().min(3, '제목은 3자 이상 입력해 주세요.').max(120),
  description: z.string().trim().min(10, '상세 설명은 10자 이상 입력해 주세요.').max(2000),
  stepsToReproduce: z.string().max(1000).optional(),
  pageRoute: z.string().max(140).optional(),
  browserInfo: z.string().max(220).optional(),
  viewport: z.string().max(40).optional(),
  theme: z.enum(['dark', 'light']).optional(),
  appVersion: z.string().max(32).optional(),
});

const FeedbackSchema = z.object({
  playSessionId: z.string().trim().min(4).max(120),
  chartId: z.string().max(120).optional(),
  chartTitle: z.string().max(140).optional(),
  difficulty: z.enum(['easy', 'normal', 'hard', 'expert']).optional(),
  keyCount: z.union([z.literal(4), z.literal(6), z.literal(7), z.literal(8)]).optional(),
  rating: z.number().int().min(1).max(5),
  tags: z.array(z.string().max(40)).max(8).optional(),
  comment: z.string().max(1000).optional(),
  appVersion: z.string().max(32).optional(),
});

const UpdateReportSchema = z.object({
  status: z.enum(BUG_STATUSES),
  adminNote: z.string().max(500).optional(),
});

const AiRequestSchema = z.object({
  title: z.string().min(1).max(160),
  artist: z.string().min(1).max(160),
  youtubeUrl: z.string().max(400).optional(),
  keyCount: z.union([z.literal(4), z.literal(6), z.literal(7), z.literal(8)]),
  difficulty: z.enum(['easy', 'normal', 'hard', 'expert']),
  rightsConfirmed: z.literal(true),
  audioBase64: z.string().max(15_000_000).optional(),
  audioMimeType: z.string().max(80).optional(),
  analysis: z.object({
    fileName: z.string().max(260),
    durationSec: z.number().positive().max(900),
    durationMs: z.number().positive().max(900000),
    sampleRate: z.number().positive(),
    estimatedBpm: z.number().min(40).max(300),
    bpmConfidence: z.number().min(0).max(1).optional(),
    timeSignature: z.string().max(12).optional(),
    musicStartMs: z.number().min(0),
    musicEndMs: z.number().min(0),
    averageEnergy: z.number().min(0).max(1).optional(),
    peakEnergy: z.number().min(0).max(1).optional(),
    beatTimesMs: z.array(z.number()).max(4000).default([]),
    strongBeatsMs: z.array(z.number()).max(2000).default([]),
    weakBeatsMs: z.array(z.number()).max(2000).default([]),
    onsets: z
      .array(
        z.object({
          timeMs: z.number().min(0),
          strength: z.number().min(0).max(1),
          band: z.enum(['kick', 'snare', 'hihat', 'melody']),
        })
      )
      .max(2000)
      .default([]),
    sections: z
      .array(
        z.object({
          name: z.enum(['intro', 'verse', 'build', 'break', 'climax', 'outro']),
          startMs: z.number().min(0),
          endMs: z.number().positive(),
          energy: z.number().min(0).max(1),
          mood: z.string().max(80),
        })
      )
      .max(30)
      .default([]),
    energyEnvelope: z.array(z.number()).max(200).default([]),
    isRepetitiveTrack: z.boolean().optional(),
    repeatRegions: z
      .array(
        z.object({
          startMs: z.number().min(0),
          endMs: z.number().positive(),
          label: z.string().max(80),
        })
      )
      .max(20)
      .default([]),
  }),
});

const adminAuthLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 45,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: '관리자 인증 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
    code: 'RATE_LIMITED',
  },
});

app.get('/api/health', (_req, res) => {
  // Minimal non-fingerprinting status payload (detailed diagnostics moved to admin-only status)
  res.json(buildPublicHealthPayload({ geminiConfigured: Boolean(GEMINI_API_KEY) }));
});

// Authenticated studio AI model status (returns active Gemini model & connection state without exposing it on public /api/health)
app.get('/api/ai/status', async (req, res) => {
  try {
    const supabaseConfigured = Boolean(
      (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL) &&
        process.env.SUPABASE_SERVICE_ROLE_KEY
    );
    if (supabaseConfigured) {
      const token = extractBearerToken(req);
      if (!token) {
        return res.status(401).json({
          error: '로그인이 필요합니다.',
          code: 'AUTH_REQUIRED',
        });
      }
      const authUser = await verifyUserFromAccessToken(token);
      if (!authUser) {
        return res.status(401).json({
          error: '로그인 세션이 만료되었습니다.',
          code: 'INVALID_TOKEN',
        });
      }
    }
    const pipeline = getGeminiPipelineStatus({
      geminiModel: GEMINI_MODEL,
      geminiChartModel: GEMINI_CHART_MODEL,
      geminiThinkingLevel: GEMINI_THINKING_LEVEL,
    });
    return res.json({
      ok: true,
      geminiConfigured: Boolean(GEMINI_API_KEY),
      geminiModel: pipeline.geminiModel,
      geminiChartModel: pipeline.geminiChartModel,
      hybridMode: pipeline.hybridMode,
      thinkingLevel: pipeline.thinkingLevel,
    });
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'AI 상태 확인 실패',
      code: 'AI_STATUS_ERROR',
    });
  }
});

// Admin-only server-side Gemini API key & generateContent probe (never exposed anonymously)
app.post('/api/ai/check-key', adminAuthLimiter, requireAdmin, aiLimiter, async (_req, res) => {
  const result = await verifyGeminiKeyAndModel({
    geminiApiKey: GEMINI_API_KEY,
    geminiModel: GEMINI_MODEL,
    geminiThinkingLevel: GEMINI_THINKING_LEVEL,
  });
  return res.status(result.status || (result.ok ? 200 : 502)).json({
    ok: result.ok,
    configured: result.configured,
    model: result.model || getActiveGeminiModel(GEMINI_MODEL),
    code: result.code,
    message: result.message,
  });
});

const authPrecheckLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: '가입 확인 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
    code: 'RATE_LIMITED',
  },
});

// Pre-check signup email & username so already-registered users are rejected and guided to Sign In
app.post('/api/auth/precheck-signup', authPrecheckLimiter, async (req, res, next) => {
  try {
    const email = req.body?.email !== undefined ? String(req.body.email) : undefined;
    const username = req.body?.username !== undefined ? String(req.body.username) : undefined;
    const result = await precheckSignupCredentials({ email, username });
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

// Case-insensitive username availability check with strict character allowlist & rate limit
app.get('/api/auth/check-username', authPrecheckLimiter, async (req, res, next) => {
  try {
    const username = String(req.query.username || '');
    let excludeUserId = null;
    if (String(req.headers.authorization || '').startsWith('Bearer ')) {
      try {
        const authUser = await verifySupabaseUserFromRequest(req);
        excludeUserId = authUser.userId;
      } catch {
        // Ignore invalid/expired token on public check endpoint
      }
    }
    const result = await checkUsernameAvailability(username, { excludeUserId });
    if (!result.available && result.code === 'INVALID_USERNAME') {
      return res.status(400).json(result);
    }
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

// Authenticated user profile bootstrap / edit / avatar endpoints (JWT verified server-side)
app.get('/api/profile/me', async (req, res, next) => {
  try {
    const bundle = await getAuthenticatedProfileBundle(req);
    return res.json(bundle);
  } catch (err) {
    next(err);
  }
});

app.patch('/api/profile/me', async (req, res, next) => {
  try {
    const result = await updateAuthenticatedProfile(req, req.body);
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/profile/avatar', async (req, res, next) => {
  try {
    const result = await uploadAuthenticatedAvatar(req, req.body);
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

const mediaUploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: '단시간에 너무 많은 미디어 업로드가 요청되었습니다. 잠시 후 다시 시도해 주세요.',
    code: 'RATE_LIMITED',
  },
});

// Authenticated audio / MP4 / poster upload for published community charts
app.post(
  '/api/charts/media',
  mediaUploadLimiter,
  express.raw({ type: () => true, limit: '48mb' }),
  async (req, res, next) => {
    try {
      const result = await uploadChartMediaAuthorized(req);
      return res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  }
);

// Server-verified chart update (ONLY chart owner OR verified admin may edit; avoids PostgREST RLS recursion)
app.patch('/api/charts/:id', async (req, res, next) => {
  try {
    const result = await updateChartAuthorized(req, req.params.id, req.body);
    invalidateSearchCatalogCache();
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

// Server-verified chart deletion (ONLY chart owner OR verified admin may delete)
app.delete('/api/charts/:id', async (req, res, next) => {
  try {
    const result = await deleteChartAuthorized(req, req.params.id);
    invalidateSearchCatalogCache();
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

// Separated Server Search, Trending & Recommendation Endpoints (V4 Sections 4, 5, 6)
app.get('/api/search', async (req, res, next) => {
  try {
    const result = await executeServerSearch({
      q: req.query.q,
      difficulty: req.query.difficulty,
      keyCount: req.query.keyCount,
      sort: req.query.sort,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

app.get('/api/trending', async (req, res, next) => {
  try {
    const result = await getServerTrendingCharts({
      period: req.query.period,
      limit: req.query.limit,
    });
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/recommendations', async (req, res, next) => {
  try {
    const result = await getServerRecommendations(req.body || {});
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

app.get('/api/youtube/oembed', async (req, res, next) => {
  try {
    const rawUrl = String(req.query.url || '');
    if (!rawUrl) {
      return res.status(400).json({ error: 'url 쿼리 파라미터가 필요합니다.' });
    }
    const data = await fetchYouTubeOEmbed(rawUrl);
    return res.json(data);
  } catch (err) {
    next(err);
  }
});

const YouTubeAiRequestSchema = z.object({
  mode: z.literal('youtube_url'),
  title: z.string().min(1).max(160),
  artist: z.string().min(1).max(160),
  youtubeUrl: z.string().min(8).max(400),
  youtubeId: z.string().min(6).max(32).optional(),
  durationSec: z.number().min(15).max(600),
  durationKnown: z.boolean().optional(),
  firstBeatOffsetMs: z.number().min(-5000).max(5000).optional(),
  bpm: z.number().min(55).max(240).optional(),
  keyCount: z.union([z.literal(4), z.literal(6), z.literal(7), z.literal(8)]),
  difficulty: z.enum(['easy', 'normal', 'hard', 'expert']),
});

app.post('/api/ai/analyze-and-chart', aiLimiter, async (req, res, next) => {
  try {
    // 1. Strict authentication, ban check, and per-user daily quota BEFORE any paid Gemini call
    const access = await verifyAiGenerationAccess(req);
    if (access.quota) {
      res.setHeader('X-AI-Quota-Limit', String(access.quota.limit));
      res.setHeader('X-AI-Quota-Remaining', String(access.quota.remaining));
    }

    if (req.body?.mode === 'youtube_url') {
      const ytParsed = YouTubeAiRequestSchema.safeParse(req.body);
      if (!ytParsed.success) {
        return res.status(400).json({
          error: 'YouTube 링크와 곡 길이/정보를 다시 확인해 주세요.',
          code: 'INVALID_REQUEST',
          details: ytParsed.error.issues.slice(0, 6).map((i) => `${i.path.join('.')}: ${i.message}`),
        });
      }
      // 2. Strict SSRF defense: allow ONLY canonical YouTube domains & 11-char video IDs
      const ytCheck = validateStrictYouTubeUrl(ytParsed.data.youtubeUrl);
      if (!ytCheck.valid || !ytCheck.canonicalUrl || !ytCheck.videoId) {
        return res.status(400).json({
          error: ytCheck.reason || '공식 YouTube 영상 링크만 분석할 수 있습니다.',
          code: 'INVALID_YOUTUBE_URL',
        });
      }
      const safeData = {
        ...ytParsed.data,
        youtubeUrl: ytCheck.canonicalUrl,
        youtubeId: ytCheck.videoId,
      };
      const result = await generateChartFromYouTubeWithGemini(safeData, {
        geminiApiKey: GEMINI_API_KEY,
        geminiModel: GEMINI_MODEL,
        geminiChartModel: GEMINI_CHART_MODEL,
        geminiThinkingLevel: GEMINI_THINKING_LEVEL,
      });
      return res.json(result);
    }

    const parsed = AiRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: '요청 데이터가 올바르지 않습니다. 오디오 사용 권한 확인 및 분석 결과를 점검해 주세요.',
        code: 'INVALID_REQUEST',
        details: parsed.error.issues.slice(0, 6).map((i) => `${i.path.join('.')}: ${i.message}`),
      });
    }

    let safeAudioPayload = parsed.data;
    if (parsed.data.youtubeUrl) {
      const ytCheck = validateStrictYouTubeUrl(parsed.data.youtubeUrl);
      if (!ytCheck.valid || !ytCheck.canonicalUrl) {
        return res.status(400).json({
          error: ytCheck.reason || '공식 YouTube 영상 링크만 연결할 수 있습니다.',
          code: 'INVALID_YOUTUBE_URL',
        });
      }
      safeAudioPayload = { ...parsed.data, youtubeUrl: ytCheck.canonicalUrl };
    }

    const result = await generateChartWithGemini(safeAudioPayload, {
      geminiApiKey: GEMINI_API_KEY,
      geminiModel: GEMINI_MODEL,
      geminiChartModel: GEMINI_CHART_MODEL,
      geminiThinkingLevel: GEMINI_THINKING_LEVEL,
    });
    return res.json(result);
  } catch (err) {
    if (err?.retryAfterSec) {
      res.setHeader('Retry-After', String(err.retryAfterSec));
    }
    next(err);
  }
});

// ============================================================================
// OPEN BETA — Bug Reports, User Feedback & Server-Verified Admin Operations
// ============================================================================

app.post('/api/beta/bug-reports', betaBugLimiter, async (req, res, next) => {
  try {
    const parsed = BugReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || '버그 제보 입력 형식을 확인해 주세요.',
        code: 'INVALID_REQUEST',
      });
    }
    const created = await createBugReport(parsed.data);
    return res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

app.get('/api/beta/bug-reports/:id/status', authPrecheckLimiter, async (req, res, next) => {
  try {
    const statusInfo = await getBugReportPublicStatus(req.params.id);
    return res.json(statusInfo);
  } catch (err) {
    next(err);
  }
});

app.post('/api/beta/feedback', betaFeedbackLimiter, async (req, res, next) => {
  try {
    const parsed = FeedbackSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || '피드백 입력 형식을 확인해 주세요.',
        code: 'INVALID_REQUEST',
      });
    }
    const created = await createUserFeedback(parsed.data);
    return res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

async function requireAdmin(req, res, next) {
  const check = await verifyAdminRequest(req);
  if (!check.authorized) {
    return res.status(check.status || 403).json({
      error: check.error || '관리자 권한이 필요합니다.',
      code: check.code || 'ADMIN_REQUIRED',
    });
  }
  req.adminAuth = check;
  next();
}

app.use('/api/admin', adminAuthLimiter);

app.get('/api/admin/beta/status', async (req, res) => {
  const check = await verifyAdminRequest(req);
  if (!check.authorized) {
    return res.status(check.status || 401).json({
      authorized: false,
      error: check.error,
      code: check.code,
    });
  }
  return res.json({
    authorized: true,
    method: check.method,
    adminLabel: check.adminLabel,
    storageMode: getBetaStorageMode(),
    appVersion: '0.9.0-beta',
    adminKeyConfigured: Boolean((process.env.BETA_ADMIN_KEY || '').trim().length >= 8),
    geminiConfigured: Boolean(GEMINI_API_KEY),
    geminiModel: getActiveGeminiModel(GEMINI_MODEL),
    supabaseServerConfigured: isProfileServerConfigured(),
  });
});

app.get('/api/admin/beta/reports', requireAdmin, async (_req, res, next) => {
  try {
    const reports = await listBugReports();
    return res.json({ reports, storageMode: getBetaStorageMode() });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/admin/beta/reports/:id', requireAdmin, async (req, res, next) => {
  try {
    const parsed = UpdateReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: '올바른 버그 제보 상태 값을 선택해 주세요.',
        code: 'INVALID_REQUEST',
      });
    }
    const updated = await updateBugReportStatus(req.params.id, parsed.data);
    return res.json(updated);
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/beta/feedback', requireAdmin, async (_req, res, next) => {
  try {
    const feedback = await listUserFeedback();
    return res.json({ feedback, storageMode: getBetaStorageMode() });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// MODERATION — Comment Reports, Map Reports, Warnings & Bans (Server-Verified)
// ============================================================================

app.post('/api/comments/:id/report', async (req, res, next) => {
  try {
    const created = await submitCommentReport(req, req.params.id, req.body);
    return res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

app.get('/api/profile/warnings', async (req, res, next) => {
  try {
    const data = await getOwnModerationNotice(req);
    return res.json(data);
  } catch (err) {
    next(err);
  }
});

app.post('/api/profile/warnings/:id/ack', async (req, res, next) => {
  try {
    const data = await acknowledgeOwnWarning(req, req.params.id);
    return res.json(data);
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/moderation/overview', requireAdmin, async (_req, res, next) => {
  try {
    const overview = await getAdminModerationOverview();
    return res.json(overview);
  } catch (err) {
    next(err);
  }
});

app.post('/api/admin/moderation/map-reports/:id/action', requireAdmin, async (req, res, next) => {
  try {
    const result = await resolveMapReportAction(req.params.id, req.body, req.adminAuth);
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/admin/moderation/comment-reports/:id/action', requireAdmin, async (req, res, next) => {
  try {
    const result = await resolveCommentReportAction(req.params.id, req.body, req.adminAuth);
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

app.delete('/api/admin/comments/:id', requireAdmin, async (req, res, next) => {
  try {
    const result = await adminForceDeleteComment(req.params.id);
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/admin/users/:userId/warn', requireAdmin, async (req, res, next) => {
  try {
    const result = await issueUserWarning({
      userId: req.params.userId,
      reason: req.body?.reason,
      targetType: req.body?.targetType || 'account',
      targetId: req.body?.targetId || '',
      adminAuth: req.adminAuth,
    });
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/admin/users/:userId/ban', requireAdmin, async (req, res, next) => {
  try {
    const result = await setUserBanStatus({
      userId: req.params.userId,
      banned: Boolean(req.body?.banned),
      reason: req.body?.reason || '',
      banDays: req.body?.banDays ?? null,
    });
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

app.get('/api/pvp/rooms', (_req, res) => {
  return res.json(pvpManager.getStats());
});

// Serve production SPA build if dist/ exists
const distDir = path.resolve(__dirname, '../dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

// Error handler (sanitizes malformed JSON parser details and 5xx internals)
app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err?.status === 400)) {
    return res.status(400).json({
      error: '요청 JSON 형식이 올바르지 않습니다.',
      code: 'INVALID_JSON',
    });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({
      error: '요청 크기가 허용 한도를 초과했습니다.',
      code: 'PAYLOAD_TOO_LARGE',
    });
  }
  const status = Number(err?.status) || 500;
  console.error(`[BEATVERSE API ERROR]`, err?.code || status, err?.message || err);
  const safeClientMessage =
    status >= 500 && process.env.NODE_ENV === 'production'
      ? '서버 처리 중 일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.'
      : err?.message || '서버 처리 중 오류가 발생했습니다.';
  res.status(status).json({
    error: safeClientMessage,
    code: err?.code || 'INTERNAL_ERROR',
  });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws/pvp' });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  pvpManager.registerClient(ws);

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (data) => {
    pvpManager.handleMessage(ws, data.toString('utf8'));
  });

  ws.on('close', () => {
    pvpManager.handleDisconnect(ws);
  });

  ws.on('error', () => {
    pvpManager.handleDisconnect(ws);
  });
});

// Heartbeat interval to clean up dead sockets
const wsHeartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      pvpManager.handleDisconnect(ws);
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 20000);

wss.on('close', () => clearInterval(wsHeartbeat));

server.listen(PORT, () => {
  console.log(
    `BEATVERSE API + PvP WebSocket Server listening on http://localhost:${PORT} (Gemini: ${
      GEMINI_API_KEY ? 'configured' : 'NOT configured'
    })`
  );
});
