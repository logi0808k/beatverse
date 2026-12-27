import { validateAndRepairChart, DIFFICULTY_DENSITY_BOUNDS } from './chartValidator.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const FALLBACK_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
];

let cachedWorkingModel = null;

const MIME_NORMALIZATION = {
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/mp3': 'audio/mpeg',
  'audio/x-mpeg': 'audio/mpeg',
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-flac': 'audio/flac',
};

const SUPPORTED_INLINE_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/mp3',
  'audio/mpeg',
  'audio/aiff',
  'audio/aac',
  'audio/ogg',
  'audio/flac',
  'audio/mp4',
]);

export function normalizeAudioMimeType(mime) {
  const clean = String(mime || '').split(';')[0].trim().toLowerCase();
  const mapped = MIME_NORMALIZATION[clean] || clean;
  return SUPPORTED_INLINE_AUDIO_MIMES.has(mapped) ? mapped : null;
}

export function extractSuggestedModelFromError(errText, failedModel) {
  const text = String(errText || '');
  const useMatch = text.match(/use\s+models\/([a-zA-Z0-9._-]+)/i);
  if (useMatch?.[1] && useMatch[1] !== failedModel) {
    return useMatch[1];
  }
  const all = [...text.matchAll(/models\/([a-zA-Z0-9._-]+)/g)].map((m) => m[1]);
  return all.find((m) => m && m !== failedModel) || null;
}

export function isModelUnavailableError(status, errText) {
  const lower = String(errText || '').toLowerCase();
  if (status === 404) return true;
  if (
    status === 400 &&
    (lower.includes('no longer available') ||
      lower.includes('not found') ||
      lower.includes('not supported for generatecontent') ||
      lower.includes('deprecated'))
  ) {
    return true;
  }
  return false;
}

export function buildCandidateModels(configuredModel) {
  const raw = [
    cachedWorkingModel,
    configuredModel,
    DEFAULT_GEMINI_MODEL,
    ...FALLBACK_GEMINI_MODELS,
  ];
  const seen = new Set();
  const ordered = [];
  for (const m of raw) {
    const clean = String(m || '').trim().replace(/^models\//, '');
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      ordered.push(clean);
    }
  }
  return ordered;
}

export function getActiveGeminiModel(configuredModel) {
  return cachedWorkingModel || String(configuredModel || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
}

export function resetCachedGeminiModel() {
  cachedWorkingModel = null;
}

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['metadata', 'musicalAnalysis', 'notes'],
  properties: {
    metadata: {
      type: 'OBJECT',
      required: ['title', 'artist', 'bpm', 'durationSec', 'difficulty', 'timeSignature', 'styleSummary'],
      properties: {
        title: { type: 'STRING' },
        artist: { type: 'STRING' },
        bpm: { type: 'NUMBER' },
        durationSec: { type: 'NUMBER' },
        difficulty: { type: 'STRING' },
        timeSignature: { type: 'STRING' },
        styleSummary: { type: 'STRING' },
      },
    },
    musicalAnalysis: {
      type: 'OBJECT',
      required: ['mood', 'drumCharacter', 'melodyShiftSummary', 'climaxRangeMs'],
      properties: {
        mood: { type: 'STRING' },
        drumCharacter: { type: 'STRING' },
        melodyShiftSummary: { type: 'STRING' },
        climaxRangeMs: {
          type: 'ARRAY',
          items: { type: 'NUMBER' },
        },
        breakRangeMs: {
          type: 'ARRAY',
          items: { type: 'NUMBER' },
        },
      },
    },
    notes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['lane', 'timeMs', 'durationMs', 'type'],
        properties: {
          lane: { type: 'INTEGER' },
          timeMs: { type: 'NUMBER' },
          durationMs: { type: 'NUMBER' },
          type: { type: 'STRING', enum: ['tap', 'hold'] },
          accent: { type: 'BOOLEAN' },
        },
      },
    },
  },
};

const DIFFICULTY_GUIDE = {
  easy: '느린 체감 속도, 적은 노트 밀도(1.0~2.3 노트/초), 단순하고 따라 치기 쉬운 패턴, 강박 위주 배치, 2개 초과 동시 입력 금지.',
  normal: '일반적인 리듬게임 밀도(2.2~4.0 노트/초), 기본 계단/교대 패턴, 클라이맥스 및 스네어에서 간헐적 2동시 입력, 적절한 롱노트.',
  hard: '역동적인 밀도(3.8~6.2 노트/초), 8분음표 싱코페이션과 짧은 16분음표 연타, 계단/미러 전환, 잦은 2동시 입력.',
  expert: '고난도 밀도(5.5~9.5 노트/초), 복잡한 패턴 전환, 트릴 및 빠른 스트림, 최대 3~4동시 입력(키 수에 따라 조절).',
};

function buildPrompt({ title, artist, keyCount, difficulty, analysis, previousErrors }) {
  const bounds = DIFFICULTY_DENSITY_BOUNDS[difficulty] || DIFFICULTY_DENSITY_BOUNDS.normal;
  const compactOnsets = (analysis.onsets || []).slice(0, 260).map((o) => ({
    t: Math.round(o.timeMs),
    b: o.band,
    s: Number(o.strength.toFixed(2)),
  }));
  const compactBeats = (analysis.beatTimesMs || []).slice(0, 240);

  return [
    '당신은 전문 리듬게임 채보 디자이너(BEATVERSE Chart AI)입니다.',
    '반드시 제공된 JSON 스키마로만 응답하세요. 설명 텍스트나 마크다운 코드펜스를 포함하지 마세요.',
    '',
    '[곡 및 요청 정보]',
    `- 제목: ${title}`,
    `- 아티스트: ${artist}`,
    `- 키 개수: ${keyCount}K (lane 범위: 0 ~ ${keyCount - 1})`,
    `- 난이도: ${difficulty} — ${DIFFICULTY_GUIDE[difficulty] || DIFFICULTY_GUIDE.normal}`,
    `- 허용 동일 레인 최소 간격: ${bounds.minSameLaneGapMs}ms`,
    `- 최대 동시 입력: ${bounds.maxChord}개`,
    `- 곡 길이: ${analysis.durationMs}ms (${analysis.durationSec}초)`,
    `- 추정 BPM: ${analysis.estimatedBpm} (신뢰도: ${Math.round((analysis.bpmConfidence || 0.7) * 100)}%)`,
    `- 박자표: ${analysis.timeSignature || '4/4'}`,
    `- 음악 시작/종료: ${analysis.musicStartMs}ms ~ ${analysis.musicEndMs}ms`,
    '',
    '[오디오 분석 결과]',
    `구간(sections): ${JSON.stringify(analysis.sections || [])}`,
    `반복 구간(repeatRegions): ${JSON.stringify(analysis.repeatRegions || [])}`,
    `비트 그리드(beatTimesMs 샘플): ${JSON.stringify(compactBeats)}`,
    `온셋 이벤트(kick/snare/hihat/melody 샘플): ${JSON.stringify(compactOnsets)}`,
    '',
    '[채보 제작 핵심 원칙]',
    '1. 난이도에 맞는 완전히 독립적인 채보를 설계하세요. (상위 난이도에서 노트를 지운 단순 축소 금지)',
    '2. 강한 킥 드럼에는 주요 노트, 스네어에는 강조 노트(accent: true), 하이햇/클라이맥스에는 난이도별 추가 노트를 배치하세요.',
    '3. 조용한 break/intro/outro 구간에서는 노트 밀도를 낮추고 여운 있는 롱 노트를 활용하세요.',
    '4. 모든 timeMs는 musicStartMs 이상이며 durationMs - 250 미만이어야 합니다.',
    '5. 같은 레인의 롱 노트 종료 시간 이후 최소 80ms 이내에 다른 노트를 배치하지 마세요.',
    '6. hold 노트의 durationMs는 160ms 이상 5000ms 이하로 설정하고 tap 노트는 반드시 durationMs: 0으로 설정하세요.',
    '7. beatTimesMs 및 BPM 박자 격자에 가깝게 배치하되 실제 음악 리듬 전체의 흐름을 고려하세요.',
    previousErrors?.length
      ? `\n[이전 생성 검증 오류 — 반드시 모두 수정할 것]\n${previousErrors.slice(0, 12).join('\n')}`
      : '',
  ].join('\n');
}

async function callSingleGeminiModel({
  apiKey,
  model,
  prompt,
  audioBase64,
  audioMimeType,
  useSchema = true,
  fetchImpl = fetch,
}) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const parts = [{ text: prompt }];
  const safeMime = normalizeAudioMimeType(audioMimeType);
  // Attach authorized inline audio only when within safe inline limit (~14MB base64 ≈ 10MB file)
  if (audioBase64 && safeMime && audioBase64.length < 14_000_000) {
    parts.push({
      inlineData: {
        mimeType: safeMime,
        data: audioBase64,
      },
    });
  }

  const generationConfig = {
    responseMimeType: 'application/json',
    temperature: 0.65,
    maxOutputTokens: 16384,
  };
  if (useSchema) {
    generationConfig.responseSchema = RESPONSE_SCHEMA;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);

  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const err = new Error(
        `Gemini API 요청 실패 (HTTP ${res.status}): ${errText.slice(0, 260) || res.statusText}`
      );
      err.httpStatus = res.status;
      err.rawBody = errText;
      err.status = res.status === 429 ? 429 : 502;
      throw err;
    }

    const payload = await res.json();
    const responseParts = Array.isArray(payload?.candidates?.[0]?.content?.parts)
      ? payload.candidates[0].content.parts
      : [];
    const rawText =
      responseParts.find((p) => !p?.thought && typeof p?.text === 'string' && p.text.trim())
        ?.text ||
      responseParts
        .map((p) => (typeof p?.text === 'string' ? p.text : ''))
        .join('\n')
        .trim();
    if (!rawText) {
      throw new Error('Gemini API가 빈 응답을 반환했습니다.');
    }

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      const match = rawText.match(/\{[\s\S]*\}/);
      if (!match) {
        throw new Error('Gemini API 응답을 JSON으로 파싱할 수 없습니다.');
      }
      parsed = JSON.parse(match[0]);
    }
    return { parsed, modelUsed: model };
  } finally {
    clearTimeout(timeout);
  }
}

async function callGeminiWithFallback({
  apiKey,
  configuredModel,
  prompt,
  audioBase64,
  audioMimeType,
  warnings,
  fetchImpl = fetch,
}) {
  const queue = buildCandidateModels(configuredModel);
  const tried = new Set();
  let lastError = null;

  while (queue.length > 0) {
    const candidate = queue.shift();
    if (!candidate || tried.has(candidate)) continue;
    tried.add(candidate);

    try {
      const result = await callSingleGeminiModel({
        apiKey,
        model: candidate,
        prompt,
        audioBase64,
        audioMimeType,
        useSchema: true,
        fetchImpl,
      });
      cachedWorkingModel = candidate;
      if (configuredModel && candidate !== configuredModel) {
        warnings?.push(
          `설정된 모델(${configuredModel}) 대신 지원되는 최신 모델(${candidate})로 자동 전환했습니다.`
        );
      }
      return result;
    } catch (err) {
      lastError = err;
      const httpStatus = Number(err?.httpStatus || 0);
      const rawBody = String(err?.rawBody || err?.message || '');

      if (isModelUnavailableError(httpStatus, rawBody)) {
        const suggested = extractSuggestedModelFromError(rawBody, candidate);
        if (suggested && !tried.has(suggested)) {
          queue.unshift(suggested);
        }
        continue;
      }

      // If inline audio payload caused HTTP 400 (e.g. unsupported codec/container), retry text+DSP analysis only
      if (httpStatus === 400 && audioBase64) {
        try {
          const textOnly = await callSingleGeminiModel({
            apiKey,
            model: candidate,
            prompt,
            audioBase64: undefined,
            audioMimeType: undefined,
            useSchema: true,
            fetchImpl,
          });
          cachedWorkingModel = candidate;
          warnings?.push(
            '원본 오디오 인라인 전송이 지원되지 않아 정밀 오디오 분석 데이터(BPM/온셋/구간) 기반으로 생성했습니다.'
          );
          return textOnly;
        } catch (fallbackErr) {
          lastError = fallbackErr;
        }
      }

      // Stop immediately on auth/quota/rate errors
      if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
        throw err;
      }
      throw err;
    }
  }

  throw lastError || new Error('사용 가능한 Gemini 모델을 찾을 수 없습니다.');
}

/**
 * Verifies GEMINI_API_KEY and actual generateContent capability (catching deprecated models).
 */
export async function verifyGeminiKeyAndModel(config, fetchImpl = fetch) {
  const apiKey = config.geminiApiKey;
  const configuredModel = config.geminiModel || DEFAULT_GEMINI_MODEL;

  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      status: 503,
      code: 'GEMINI_NOT_CONFIGURED',
      message: '서버 환경변수에 GEMINI_API_KEY가 설정되지 않았습니다.',
    };
  }

  const queue = buildCandidateModels(configuredModel);
  const tried = new Set();
  let lastStatus = 502;
  let lastMessage = 'Gemini API 연결 확인 실패';

  while (queue.length > 0) {
    const candidate = queue.shift();
    if (!candidate || tried.has(candidate)) continue;
    tried.add(candidate);

    try {
      const res = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          candidate
        )}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: 'Reply with ok.' }] }],
            generationConfig: { maxOutputTokens: 32 },
          }),
        }
      );

      if (res.ok) {
        cachedWorkingModel = candidate;
        const switchedNote =
          configuredModel && candidate !== configuredModel
            ? ` (기존 ${configuredModel} 지원 종료로 자동 전환됨)`
            : '';
        return {
          ok: true,
          configured: true,
          status: 200,
          model: candidate,
          message: `Gemini API 연결 정상 (${candidate})${switchedNote}`,
        };
      }

      const errText = await res.text().catch(() => '');
      lastStatus = res.status;
      if (isModelUnavailableError(res.status, errText)) {
        const suggested = extractSuggestedModelFromError(errText, candidate);
        if (suggested && !tried.has(suggested)) {
          queue.unshift(suggested);
        }
        lastMessage = `모델 ${candidate}이(가) 지원 종료되었습니다.`;
        continue;
      }

      if (res.status === 400 || res.status === 401 || res.status === 403) {
        return {
          ok: false,
          configured: true,
          status: 502,
          message: `Gemini API 키가 유효하지 않거나 권한이 없습니다 (HTTP ${res.status}). Google AI Studio에서 키를 확인해 주세요.`,
        };
      }
      if (res.status === 429) {
        return {
          ok: false,
          configured: true,
          status: 429,
          message: 'Gemini API 호출 한도(쿼터)에 도달했습니다. 잠시 후 다시 시도해 주세요.',
        };
      }

      lastMessage = `Gemini API 키 확인 실패 (HTTP ${res.status}): ${errText.slice(0, 140)}`;
      break;
    } catch (err) {
      lastMessage = err instanceof Error ? err.message : '네트워크 오류';
      break;
    }
  }

  return {
    ok: false,
    configured: true,
    status: lastStatus === 429 ? 429 : 502,
    message: lastMessage,
  };
}

export async function generateChartWithGemini(reqBody, config, fetchImpl = fetch) {
  const apiKey = config.geminiApiKey;
  const configuredModel = config.geminiModel || DEFAULT_GEMINI_MODEL;

  if (!apiKey) {
    const err = new Error(
      '서버에 GEMINI_API_KEY가 설정되지 않았습니다. .env 파일에 GEMINI_API_KEY를 추가하고 서버를 재시작해 주세요.'
    );
    err.status = 503;
    err.code = 'GEMINI_NOT_CONFIGURED';
    throw err;
  }

  const { title, artist, keyCount, difficulty, analysis, audioBase64, audioMimeType } = reqBody;
  const warnings = [];
  let retried = false;
  let lastParsed = null;
  let lastValidation = null;
  let activeModel = configuredModel;
  let previousErrors = [];

  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) retried = true;
    const prompt = buildPrompt({
      title,
      artist,
      keyCount,
      difficulty,
      analysis,
      previousErrors,
    });

    try {
      const { parsed, modelUsed } = await callGeminiWithFallback({
        apiKey,
        configuredModel: activeModel,
        prompt,
        audioBase64: attempt === 0 ? audioBase64 : undefined,
        audioMimeType: attempt === 0 ? audioMimeType : undefined,
        warnings,
        fetchImpl,
      });
      activeModel = modelUsed;

      const rawNotes = Array.isArray(parsed?.notes) ? parsed.notes : [];
      const strictCheck = validateAndRepairChart(
        rawNotes,
        {
          keyCount,
          durationMs: analysis.durationMs,
          bpm: parsed?.metadata?.bpm || analysis.estimatedBpm,
          difficulty,
        },
        false
      );

      lastParsed = parsed;
      lastValidation = strictCheck;

      if (strictCheck.report.valid && strictCheck.report.score >= 72) {
        break;
      }

      previousErrors = [
        ...strictCheck.report.errors.map((e) => `[ERROR] ${e.message}`),
        ...strictCheck.report.warnings.map((w) => `[WARN] ${w.message}`),
      ];
    } catch (err) {
      const httpStatus = Number(err?.httpStatus || err?.status || 0);
      if (attempt === 1 || httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
        throw err;
      }
      previousErrors = [`[JSON/API ERROR] ${err.message}`];
      warnings.push('1차 AI 응답 오류로 재요청을 수행했습니다.');
    }
  }

  if (!lastParsed) {
    throw new Error('AI 채보 생성에 실패했습니다. 잠시 후 다시 시도하거나 수동 편집기를 이용해 주세요.');
  }

  // Final guaranteed auto-repair pass
  const repaired = validateAndRepairChart(
    Array.isArray(lastParsed.notes) ? lastParsed.notes : [],
    {
      keyCount,
      durationMs: analysis.durationMs,
      bpm: Number(lastParsed?.metadata?.bpm) || analysis.estimatedBpm,
      difficulty,
    },
    true
  );

  if (repaired.report.repairedCount > 0) {
    warnings.push(
      `채보 검증 과정에서 ${repaired.report.repairedCount}개의 문제가 자동 보정되었습니다.`
    );
  }
  if (lastValidation && !lastValidation.report.valid) {
    warnings.push('일부 원본 패턴이 검증 기준에 맞지 않아 안전하게 수정되었습니다.');
  }

  return {
    provider: 'gemini',
    model: activeModel,
    metadata: {
      title: String(lastParsed?.metadata?.title || title),
      artist: String(lastParsed?.metadata?.artist || artist),
      bpm: Number(lastParsed?.metadata?.bpm) || analysis.estimatedBpm,
      durationSec: Number(lastParsed?.metadata?.durationSec) || analysis.durationSec,
      difficulty,
      timeSignature: String(lastParsed?.metadata?.timeSignature || analysis.timeSignature || '4/4'),
      styleSummary: String(lastParsed?.metadata?.styleSummary || 'AI 분석 기반 맞춤형 채보'),
    },
    musicalAnalysis: {
      mood: String(lastParsed?.musicalAnalysis?.mood || '역동적'),
      drumCharacter: String(lastParsed?.musicalAnalysis?.drumCharacter || '킥/스네어 중심 리듬'),
      melodyShiftSummary: String(
        lastParsed?.musicalAnalysis?.melodyShiftSummary || '구간별 에너지 변화 반영'
      ),
      climaxRangeMs:
        Array.isArray(lastParsed?.musicalAnalysis?.climaxRangeMs) &&
        lastParsed.musicalAnalysis.climaxRangeMs.length === 2
          ? lastParsed.musicalAnalysis.climaxRangeMs
          : [Math.round(analysis.durationMs * 0.45), Math.round(analysis.durationMs * 0.72)],
      breakRangeMs:
        Array.isArray(lastParsed?.musicalAnalysis?.breakRangeMs) &&
        lastParsed.musicalAnalysis.breakRangeMs.length === 2
          ? lastParsed.musicalAnalysis.breakRangeMs
          : null,
    },
    notes: repaired.notes,
    validation: repaired.report,
    retried,
    warnings: [...new Set(warnings)],
  };
}
