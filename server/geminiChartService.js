import { validateAndRepairChart, DIFFICULTY_DENSITY_BOUNDS } from './chartValidator.js';
import { extractYouTubeId } from './youtubeService.js';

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

const TARGET_DENSITY = {
  easy: { min: 2.0, max: 3.6 },
  normal: { min: 3.4, max: 5.8 },
  hard: { min: 5.2, max: 8.6 },
  expert: { min: 7.6, max: 13.0 },
};

export function normalizeAudioMimeType(mime) {
  const clean = String(mime || '').split(';')[0].trim().toLowerCase();
  const mapped = MIME_NORMALIZATION[clean] || clean;
  return SUPPORTED_INLINE_AUDIO_MIMES.has(mapped) ? mapped : null;
}

/**
 * Canonicalizes any YouTube watch / short / shorts / embed URL or 11-char video ID
 * into `https://www.youtube.com/watch?v=VIDEO_ID` (stripping `&t=`, `&list=`, `?si=`
 * parameters that can trigger HTTP 400 in Gemini's multimodal `fileData.fileUri` parser).
 */
export function normalizeYouTubeWatchUri(rawUrlOrId) {
  const videoId = extractYouTubeId(String(rawUrlOrId || '').trim());
  if (!videoId) return null;
  return `https://www.youtube.com/watch?v=${videoId}`;
}

function isInvalidApiKeyError(httpStatus, rawBody) {
  const lower = String(rawBody || '').toLowerCase();
  if (httpStatus === 401) return true;
  if (
    (httpStatus === 400 || httpStatus === 403) &&
    (lower.includes('api_key_invalid') ||
      lower.includes('api key not valid') ||
      lower.includes('api key expired') ||
      lower.includes('unauthenticated'))
  ) {
    return true;
  }
  return false;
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

const NOTE_ITEM_SCHEMA = {
  type: 'OBJECT',
  required: ['lane', 'timeMs', 'durationMs', 'type'],
  properties: {
    lane: { type: 'INTEGER' },
    timeMs: { type: 'NUMBER' },
    durationMs: { type: 'NUMBER' },
    type: { type: 'STRING', enum: ['tap', 'hold'] },
    accent: { type: 'BOOLEAN' },
  },
};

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
      items: NOTE_ITEM_SCHEMA,
    },
  },
};

const CHUNK_NOTES_SCHEMA = {
  type: 'OBJECT',
  required: ['notes'],
  properties: {
    notes: {
      type: 'ARRAY',
      items: NOTE_ITEM_SCHEMA,
    },
  },
};

const DIFFICULTY_GUIDE = {
  easy: '기존 보통급 이상 밀도(2.0~3.6 노트/초), 정박 중심의 경쾌한 계단·교대 패턴, 클라이맥스와 스네어에서 간헐적 2동시 입력 및 8분음표 픽업.',
  normal: '기존 어려움급 밀도(3.4~5.8 노트/초), 역동적인 웨이브·계단, 8분음표 싱코페이션, 잦은 2동시 입력, 클라이맥스 짧은 16분음표 연타.',
  hard: '기존 전문가급 고난도 밀도(5.2~8.6 노트/초), 고속 8분/16분음표 스트림, 트릴, 빠른 방향 전환, 지속적인 2~3동시 입력.',
  expert: '초고난도 마스터 밀도(7.6~13.0 노트/초), 폭발적인 16분음표 풀스트림, 복합 계단·미러 트릴·고속 잭, 브레이크 구간에서도 끊임없는 아르페지오, 클라이맥스 2~4동시 입력.',
};

/**
 * Splits a full-length song into ~35-42s musical chunks so Gemini generates complete
 * note coverage from intro through outro without truncating long songs.
 */
export function planSongChunks(analysis) {
  const durationMs = Math.max(5000, Math.round(Number(analysis.durationMs) || 60000));
  const rawStart = Math.max(0, Math.round(Number(analysis.musicStartMs) || 0));
  const rawEnd = Math.round(Number(analysis.musicEndMs) || durationMs - 250);
  const activeStartMs = Math.min(rawStart, Math.max(0, durationMs - 4000));
  const activeEndMs = Math.max(
    activeStartMs + 4000,
    Math.min(durationMs - 250, rawEnd > activeStartMs + 2000 ? rawEnd : durationMs - 250)
  );
  const activeLenMs = activeEndMs - activeStartMs;

  if (activeLenMs <= 50000) {
    return [{ index: 0, total: 1, startMs: activeStartMs, endMs: activeEndMs }];
  }

  const chunkCount = Math.min(8, Math.max(2, Math.ceil(activeLenMs / 38000)));
  const stepMs = activeLenMs / chunkCount;
  const chunks = [];
  for (let i = 0; i < chunkCount; i++) {
    const startMs = Math.round(activeStartMs + i * stepMs);
    const endMs = i === chunkCount - 1 ? activeEndMs : Math.round(activeStartMs + (i + 1) * stepMs);
    chunks.push({ index: i, total: chunkCount, startMs, endMs });
  }
  return chunks;
}

function sampleChunkData(analysis, startMs, endMs) {
  const beatsInWindow = (analysis.beatTimesMs || []).filter((t) => t >= startMs && t <= endMs);
  const onsetsInWindow = (analysis.onsets || []).filter((o) => o.timeMs >= startMs && o.timeMs <= endMs);

  // Evenly pick up to 180 strongest onsets inside this chunk
  let compactOnsets = onsetsInWindow;
  if (compactOnsets.length > 180) {
    const step = compactOnsets.length / 180;
    const picked = [];
    for (let i = 0; i < 180; i++) {
      picked.push(compactOnsets[Math.floor(i * step)]);
    }
    compactOnsets = picked;
  }

  const sectionsInWindow = (analysis.sections || []).filter(
    (s) => s.endMs >= startMs && s.startMs <= endMs
  );

  return {
    beats: beatsInWindow.slice(0, 180).map((t) => Math.round(t)),
    onsets: compactOnsets.map((o) => ({
      t: Math.round(o.timeMs),
      b: o.band,
      s: Number(o.strength.toFixed(2)),
    })),
    sections: sectionsInWindow,
  };
}

function buildChunkPrompt({
  title,
  artist,
  keyCount,
  difficulty,
  analysis,
  chunk,
  includeMetadata,
  previousErrors,
}) {
  const bounds = DIFFICULTY_DENSITY_BOUNDS[difficulty] || DIFFICULTY_DENSITY_BOUNDS.normal;
  const target = TARGET_DENSITY[difficulty] || TARGET_DENSITY.normal;
  const chunkSec = Math.max(4, (chunk.endMs - chunk.startMs) / 1000);
  const targetMinNotes = Math.max(8, Math.round(chunkSec * target.min));
  const targetMaxNotes = Math.max(targetMinNotes + 8, Math.round(chunkSec * target.max));
  const data = sampleChunkData(analysis, chunk.startMs, chunk.endMs);

  const lines = [
    '당신은 전문 리듬게임 채보 디자이너(BEATVERSE Chart AI)입니다.',
    '반드시 제공된 JSON 스키마로만 응답하세요. 설명 텍스트나 마크다운 코드펜스를 포함하지 마세요.',
    '',
    '[곡 및 요청 정보]',
    `- 제목: ${title}`,
    `- 아티스트: ${artist}`,
    `- 키 개수: ${keyCount}K (lane 범위: 0 ~ ${keyCount - 1})`,
    `- 난이도: ${difficulty} — ${DIFFICULTY_GUIDE[difficulty] || DIFFICULTY_GUIDE.normal}`,
    `- 전체 곡 길이: ${analysis.durationMs}ms (${analysis.durationSec}초)`,
    `- 추정 BPM: ${analysis.estimatedBpm} (신뢰도: ${Math.round((analysis.bpmConfidence || 0.7) * 100)}%)`,
    `- 박자표: ${analysis.timeSignature || '4/4'}`,
    `- 허용 동일 레인 최소 간격: ${bounds.minSameLaneGapMs}ms / 최대 동시 입력: ${bounds.maxChord}개`,
    '',
    `[이번 생성 구간 — 파트 ${chunk.index + 1}/${chunk.total} (필수 범위!)]`,
    `- 생성 시간 범위: ${chunk.startMs}ms ~ ${chunk.endMs}ms (길이 ${chunkSec.toFixed(1)}초)`,
    `- 목표 노트 개수: 최소 ${targetMinNotes}개 ~ 최대 ${targetMaxNotes}개`,
    `- 중요: 반드시 ${chunk.startMs}ms 부근부터 ${chunk.endMs}ms 끝부분까지 중간에 끊기지 않고 고르게 노트를 채우세요!`,
    '',
    '[이 구간의 오디오 분석 결과]',
    `구간(sections): ${JSON.stringify(data.sections)}`,
    `비트 그리드(beatTimesMs): ${JSON.stringify(data.beats)}`,
    `온셋 이벤트(kick/snare/hihat/melody): ${JSON.stringify(data.onsets)}`,
  ];

  if (includeMetadata) {
    lines.push(
      `전체 곡 구간 요약: ${JSON.stringify(analysis.sections || [])}`,
      `반복 구간(repeatRegions): ${JSON.stringify(analysis.repeatRegions || [])}`
    );
  }

  lines.push(
    '',
    '[채보 제작 핵심 원칙]',
    '1. 난이도에 맞는 완전히 독립적인 채보를 설계하세요. (단순 축소 금지)',
    '2. 강한 킥 드럼에는 주요 노트, 스네어에는 강조 노트(accent: true), 하이햇/클라이맥스에는 난이도별 추가 노트를 배치하세요.',
    '3. 조용한 break/intro/outro 구간에서는 노트 밀도를 낮추고 여운 있는 롱 노트를 활용하세요.',
    `4. 모든 노트의 timeMs는 반드시 ${chunk.startMs} 이상, ${chunk.endMs} 이하이어야 합니다.`,
    '5. 같은 레인의 롱 노트 종료 시간 이후 최소 80ms 이내에 다른 노트를 배치하지 마세요.',
    '6. hold 노트의 durationMs는 160ms 이상 4500ms 이하로 설정하고 tap 노트는 반드시 durationMs: 0으로 설정하세요.',
    '7. 구간 끝부분까지 빠짐없이 채워 원곡이 끝까지 이어지도록 구성하세요.'
  );

  if (previousErrors?.length) {
    lines.push(
      '',
      '[이전 생성 검증 오류 — 반드시 모두 수정할 것]',
      ...previousErrors.slice(0, 10)
    );
  }

  return lines.join('\n');
}

/**
 * Synthesizes beat-synced fill notes strictly inside an uncovered [gapStartMs, gapEndMs]
 * window using real acoustic beats, onsets, and section energy so no full song ever ends early.
 */
function synthesizeWindowNotes({ analysis, keyCount, difficulty, windowStartMs, windowEndMs, seed = 1 }) {
  const bpm = Math.max(40, Math.min(300, Number(analysis.estimatedBpm) || 120));
  const beatMs = 60000 / bpm;
  const beats = (analysis.beatTimesMs || []).filter(
    (t) => t >= windowStartMs && t <= windowEndMs
  );

  const grid = [];
  if (beats.length >= 2) {
    for (const b of beats) grid.push(Math.round(b));
  } else {
    for (let t = windowStartMs + beatMs * 0.5; t <= windowEndMs - 150; t += beatMs) {
      grid.push(Math.round(t));
    }
  }

  const onsets = (analysis.onsets || []).filter(
    (o) => o.timeMs >= windowStartMs && o.timeMs <= windowEndMs
  );
  const getSection = (t) =>
    (analysis.sections || []).find((s) => t >= s.startMs && t <= s.endMs) || {
      name: 'verse',
      energy: 0.55,
    };

  let state = (seed * 2654435761 + Math.round(windowStartMs) + keyCount * 31) >>> 0;
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };

  let prevLane = Math.floor(keyCount / 2);
  let dir = 1;
  const laneEnd = new Array(keyCount).fill(-9999);
  const notes = [];

  const minLaneGap = difficulty === 'expert' ? 52 : difficulty === 'hard' ? 68 : 75;
  const pickLane = (pref, t) => {
    const base = ((pref % keyCount) + keyCount) % keyCount;
    if (t >= laneEnd[base] + minLaneGap) return base;
    for (let o = 1; o < keyCount; o++) {
      const alt = (base + o) % keyCount;
      if (t >= laneEnd[alt] + minLaneGap) return alt;
    }
    return -1;
  };

  const push = (t, lane, dur = 0, accent = false) => {
    if (lane < 0 || lane >= keyCount) return;
    if (t < windowStartMs || t > windowEndMs - 150) return;
    if (t < laneEnd[lane] + minLaneGap) return;
    const isHold = dur >= 180 && t + dur <= windowEndMs - 120;
    notes.push({
      lane,
      timeMs: Math.round(t),
      durationMs: isHold ? Math.round(dur) : 0,
      type: isHold ? 'hold' : 'tap',
      accent,
    });
    laneEnd[lane] = t + (isHold ? dur : 0);
    prevLane = lane;
  };

  for (let i = 0; i < grid.length; i++) {
    const t = grid[i];
    const sec = getSection(t);
    const hasKick = onsets.some((o) => o.band === 'kick' && Math.abs(o.timeMs - t) <= 75);
    const hasSnare = onsets.some((o) => o.band === 'snare' && Math.abs(o.timeMs - t) <= 75);

    if (difficulty === 'easy') {
      // Elevated to former NORMAL
      let next = prevLane + dir;
      if (next < 0 || next >= keyCount) {
        dir *= -1;
        next = prevLane + dir;
      }
      const lane = pickLane(next, t);
      push(t, lane, i % 8 === 0 && sec.name !== 'climax' ? beatMs * 1.2 : 0, hasKick || i % 4 === 0);
      if ((sec.name === 'climax' || hasSnare) && i % 4 === 2 && rand() < 0.5) {
        const opp = pickLane(keyCount - 1 - lane, t);
        if (opp !== lane) push(t, opp, 0, true);
      }
      if ((sec.name === 'climax' || sec.energy > 0.58) && i % 2 === 1 && rand() < 0.55) {
        const ht = t + beatMs * 0.5;
        push(ht, pickLane(prevLane + dir, ht), 0, false);
      }
    } else if (difficulty === 'normal') {
      // Elevated to former HARD
      const lane = pickLane(prevLane + dir, t);
      if (lane === 0 || lane === keyCount - 1) dir *= -1;
      push(t, lane, i % 8 === 0 && sec.energy < 0.7 ? beatMs * 0.75 : 0, i % 4 === 0 || hasSnare);
      if ((sec.name === 'climax' && i % 2 === 0) || (hasSnare && rand() < 0.55)) {
        const opp = pickLane(keyCount - 1 - lane, t);
        if (opp !== lane) push(t, opp, 0, true);
      }
      const ht = t + beatMs * 0.5;
      if (sec.energy > 0.38 || sec.name === 'climax') {
        push(ht, pickLane((lane + 1 + (i % 2)) % keyCount, ht), 0, false);
      }
      if (sec.name === 'climax' && i % 4 === 3 && rand() < 0.65) {
        push(t + beatMs * 0.25, pickLane((lane + 1) % keyCount, t + beatMs * 0.25), 0, false);
        push(t + beatMs * 0.75, pickLane((lane + 2) % keyCount, t + beatMs * 0.75), 0, false);
      }
    } else if (difficulty === 'hard') {
      // Elevated to former EXPERT
      const subdiv = sec.name === 'climax' || sec.energy > 0.7 ? 4 : 2;
      for (let s = 0; s < subdiv; s++) {
        const st = t + (beatMs * s) / subdiv;
        const lane = pickLane(prevLane + (s % 2 === 0 ? 1 : 2), st);
        push(st, lane, 0, s === 0 && i % 2 === 0);
        if (s === 0 && (sec.name === 'climax' || i % 2 === 0)) {
          const opp = pickLane(keyCount - 1 - lane, st);
          if (opp !== lane) push(st, opp, 0, true);
        }
      }
    } else {
      // EXPERT: Master Overdrive (16th streams, heavy 2-4 chords, mirror trills)
      const subdiv = sec.name === 'break' ? 2 : sec.name === 'climax' || sec.energy > 0.5 || i % 2 === 0 ? 4 : 2;
      const base = (i + Math.floor(rand() * keyCount)) % keyCount;
      for (let s = 0; s < subdiv; s++) {
        const st = t + (beatMs * s) / subdiv;
        const seq = i % 2 === 0 ? (base + s) % keyCount : keyCount - 1 - ((base + s) % keyCount);
        const lane = pickLane(seq, st);
        push(st, lane, 0, s === 0);
        if (s === 0) {
          const opp = pickLane(keyCount - 1 - lane, st);
          if (opp !== lane) push(st, opp, 0, true);
          if (sec.name === 'climax' && i % 2 === 0) {
            const third = pickLane((lane + 1) % keyCount, st);
            if (third !== lane && third !== opp) push(st, third, 0, true);
          }
        } else if (s === 2 && (sec.name === 'climax' || sec.energy > 0.72)) {
          const pair = pickLane((lane + 2) % keyCount, st);
          if (pair !== lane) push(st, pair, 0, true);
        }
      }
    }
  }

  return notes;
}

/**
 * Ensures full temporal coverage across [activeStartMs, activeEndMs] by filling
 * any dead stretch (> 5.5s) or premature tail cutoff (> 4.5s before song end).
 */
export function ensureFullSongCoverage(notes, { analysis, keyCount, difficulty }) {
  const durationMs = Math.max(5000, Math.round(Number(analysis.durationMs) || 60000));
  const activeStartMs = Math.max(0, Math.round(Number(analysis.musicStartMs) || 0));
  const rawEnd = Math.round(Number(analysis.musicEndMs) || durationMs - 250);
  const activeEndMs = Math.max(
    activeStartMs + 4000,
    Math.min(durationMs - 250, rawEnd > activeStartMs + 2000 ? rawEnd : durationMs - 250)
  );

  const sorted = [...notes].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
  const added = [];
  let filledGaps = 0;

  // Find uncovered intervals across [activeStartMs, activeEndMs]
  const gaps = [];
  let cursor = activeStartMs;
  for (const n of sorted) {
    const start = Math.max(activeStartMs, Math.round(n.timeMs));
    const end = Math.min(activeEndMs, Math.round(n.timeMs + (n.durationMs || 0)));
    if (start - cursor > 5500) {
      gaps.push([cursor + 300, start - 300]);
    }
    if (end > cursor) cursor = end;
  }
  if (activeEndMs - cursor > 4500) {
    gaps.push([cursor + (sorted.length > 0 ? 400 : 0), activeEndMs]);
  }

  for (let i = 0; i < gaps.length; i++) {
    const [gs, ge] = gaps[i];
    if (ge - gs < 1500) continue;
    const fill = synthesizeWindowNotes({
      analysis,
      keyCount,
      difficulty,
      windowStartMs: gs,
      windowEndMs: ge,
      seed: i + 17,
    });
    if (fill.length > 0) {
      added.push(...fill);
      filledGaps += 1;
    }
  }

  return {
    notes: [...sorted, ...added].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane),
    filledGaps,
    addedCount: added.length,
  };
}

async function callSingleGeminiModel({
  apiKey,
  model,
  prompt,
  schema = RESPONSE_SCHEMA,
  audioBase64,
  audioMimeType,
  youtubeFileUri,
  useSchema = true,
  fetchImpl = fetch,
}) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const parts = [];
  // Official Gemini REST multimodal YouTube stream reference (no server video/audio download)
  if (youtubeFileUri) {
    parts.push({
      fileData: {
        mimeType: 'video/mp4',
        fileUri: youtubeFileUri,
      },
    });
  }
  parts.push({ text: prompt });

  const safeMime = normalizeAudioMimeType(audioMimeType);
  // Attach authorized inline audio only when within safe inline limit (~14MB base64 ≈ 10MB file)
  if (!youtubeFileUri && audioBase64 && safeMime && audioBase64.length < 14_000_000) {
    parts.push({
      inlineData: {
        mimeType: safeMime,
        data: audioBase64,
      },
    });
  }

  const generationConfig = {
    responseMimeType: 'application/json',
    temperature: youtubeFileUri ? 0.35 : 0.65,
    maxOutputTokens: 16384,
  };
  if (useSchema && schema) {
    generationConfig.responseSchema = schema;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), youtubeFileUri ? 115000 : 90000);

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
  schema = RESPONSE_SCHEMA,
  audioBase64,
  audioMimeType,
  youtubeFileUri,
  fallbackPromptWithoutYouTube,
  warnings,
  fetchImpl = fetch,
}) {
  const queue = buildCandidateModels(configuredModel);
  const tried = new Set();
  let lastError = null;
  let youtubeModelRetries = 0;

  while (queue.length > 0) {
    const candidate = queue.shift();
    if (!candidate || tried.has(candidate)) continue;
    tried.add(candidate);

    try {
      const result = await callSingleGeminiModel({
        apiKey,
        model: candidate,
        prompt,
        schema,
        audioBase64,
        audioMimeType,
        youtubeFileUri,
        useSchema: true,
        fetchImpl,
      });
      cachedWorkingModel = candidate;
      if (configuredModel && candidate !== configuredModel) {
        warnings?.push(
          `설정된 모델(${configuredModel}) 대신 지원되는 최신 모델(${candidate})로 자동 전환했습니다.`
        );
      }
      return { ...result, usedYouTubeAudio: Boolean(youtubeFileUri) };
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

      if (isInvalidApiKeyError(httpStatus, rawBody) || httpStatus === 429) {
        throw err;
      }

      // If YouTube multimodal `fileData` failed (e.g. model variant lacks YouTube URI support,
      // OR the YouTube video is Unlisted / Private / Age-gated / Region-restricted / Daily quota reached):
      if (youtubeFileUri && (httpStatus === 400 || httpStatus === 403)) {
        const lower = rawBody.toLowerCase();
        const looksLikeVideoPrivacyRestriction =
          lower.includes('private') ||
          lower.includes('unlisted') ||
          lower.includes('permission') ||
          lower.includes('age') ||
          lower.includes('unavailable') ||
          lower.includes('cannot access');

        // Try one alternate multimodal model (e.g. gemini-2.5-flash / gemini-3-flash-preview) first
        // if this failure might be model-specific rather than video privacy
        if (!looksLikeVideoPrivacyRestriction && youtubeModelRetries < 1 && queue.length > 0) {
          youtubeModelRetries += 1;
          continue;
        }

        // Graceful fallback to metadata-only blueprint so the user never hits a hard failure
        try {
          const textOnly = await callSingleGeminiModel({
            apiKey,
            model: candidate,
            prompt: fallbackPromptWithoutYouTube || prompt,
            schema,
            youtubeFileUri: undefined,
            useSchema: true,
            fetchImpl,
          });
          cachedWorkingModel = candidate;
          warnings?.push(
            '해당 YouTube 영상은 비공개·일부공개·연령/국가 제한 또는 일일 영상 분석 한도로 인해 직접 오디오 청취가 제한되어 곡 정보·길이 기반 추정 모드로 전환해 생성했습니다.'
          );
          return { ...textOnly, usedYouTubeAudio: false };
        } catch (fallbackErr) {
          lastError = fallbackErr;
        }
      }

      // If inline audio payload caused HTTP 400 (e.g. unsupported codec/container), retry text+DSP analysis only
      if (httpStatus === 400 && audioBase64) {
        try {
          const textOnly = await callSingleGeminiModel({
            apiKey,
            model: candidate,
            prompt,
            schema,
            audioBase64: undefined,
            audioMimeType: undefined,
            useSchema: true,
            fetchImpl,
          });
          cachedWorkingModel = candidate;
          warnings?.push(
            '원본 오디오 인라인 전송이 지원되지 않아 정밀 오디오 분석 데이터(BPM/온셋/구간) 기반으로 생성했습니다.'
          );
          return { ...textOnly, usedYouTubeAudio: false };
        } catch (fallbackErr) {
          lastError = fallbackErr;
        }
      }

      throw err;
    }
  }

  throw lastError || new Error('사용 가능한 Gemini 모델을 찾을 수 없습니다.');
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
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
  let activeModel = configuredModel;
  const chunks = planSongChunks(analysis);

  // Step 1: Generate first chunk (with metadata & musicalAnalysis + optional inline audio)
  let primaryParsed = null;
  let primaryNotes = [];
  let previousErrors = [];

  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) retried = true;
    const prompt = buildChunkPrompt({
      title,
      artist,
      keyCount,
      difficulty,
      analysis,
      chunk: chunks[0],
      includeMetadata: true,
      previousErrors,
    });

    try {
      const { parsed, modelUsed } = await callGeminiWithFallback({
        apiKey,
        configuredModel: activeModel,
        prompt,
        schema: RESPONSE_SCHEMA,
        audioBase64: attempt === 0 ? audioBase64 : undefined,
        audioMimeType: attempt === 0 ? audioMimeType : undefined,
        warnings,
        fetchImpl,
      });
      activeModel = modelUsed;
      primaryParsed = parsed;

      const rawNotes = Array.isArray(parsed?.notes) ? parsed.notes : [];
      const inRange = rawNotes.filter(
        (n) => Number.isFinite(Number(n?.timeMs)) && Number(n.timeMs) <= chunks[0].endMs + 400
      );
      primaryNotes = inRange;

      // For single-chunk short songs, run strict validation to decide whether to retry
      if (chunks.length === 1) {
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
        if (strictCheck.report.valid && strictCheck.report.score >= 72) {
          break;
        }
        previousErrors = [
          ...strictCheck.report.errors.map((e) => `[ERROR] ${e.message}`),
          ...strictCheck.report.warnings.map((w) => `[WARN] ${w.message}`),
        ];
      } else {
        break;
      }
    } catch (err) {
      const httpStatus = Number(err?.httpStatus || err?.status || 0);
      if (
        attempt === 1 ||
        httpStatus === 401 ||
        httpStatus === 403 ||
        httpStatus === 429 ||
        isInvalidApiKeyError(httpStatus, err?.rawBody || err?.message)
      ) {
        throw err;
      }
      previousErrors = [`[JSON/API ERROR] ${err.message}`];
      warnings.push('1차 AI 응답 오류로 재요청을 수행했습니다.');
    }
  }

  if (!primaryParsed) {
    throw new Error('AI 채보 생성에 실패했습니다. 잠시 후 다시 시도하거나 수동 편집기를 이용해 주세요.');
  }

  // Step 2: For full-length songs (>50s), generate remaining chunks in parallel (concurrency 3)
  let combinedNotes = [...primaryNotes];
  if (chunks.length > 1) {
    const restChunks = chunks.slice(1);
    let failedChunkCount = 0;

    const restResults = await runWithConcurrency(restChunks, 3, async (chunk) => {
      const prompt = buildChunkPrompt({
        title,
        artist,
        keyCount,
        difficulty,
        analysis,
        chunk,
        includeMetadata: false,
      });

      try {
        const { parsed, modelUsed } = await callGeminiWithFallback({
          apiKey,
          configuredModel: activeModel,
          prompt,
          schema: CHUNK_NOTES_SCHEMA,
          warnings,
          fetchImpl,
        });
        activeModel = modelUsed;
        const notes = Array.isArray(parsed?.notes) ? parsed.notes : [];
        return notes.filter((n) => {
          const t = Number(n?.timeMs);
          return Number.isFinite(t) && t >= chunk.startMs - 150 && t <= chunk.endMs + 150;
        });
      } catch {
        failedChunkCount += 1;
        return [];
      }
    });

    for (const chunkNotes of restResults) {
      combinedNotes.push(...chunkNotes);
    }

    if (failedChunkCount > 0) {
      warnings.push(
        `긴 곡 분할 생성 중 ${failedChunkCount}개 구간이 지연되어 오디오 비트 분석으로 자동 보완했습니다.`
      );
    }
  }

  // Step 3: Guarantee full-song temporal coverage from start to finish (never end early!)
  const covered = ensureFullSongCoverage(combinedNotes, {
    analysis,
    keyCount,
    difficulty,
  });
  if (covered.filledGaps > 0) {
    warnings.push(
      `원곡 끝까지 끊김 없이 플레이할 수 있도록 ${covered.filledGaps}개 빈 구간(${covered.addedCount}개 노트)을 비트에 맞춰 보강했습니다.`
    );
  }

  // Step 4: Final guaranteed auto-repair pass over full song
  const repaired = validateAndRepairChart(
    covered.notes,
    {
      keyCount,
      durationMs: analysis.durationMs,
      bpm: Number(primaryParsed?.metadata?.bpm) || analysis.estimatedBpm,
      difficulty,
    },
    true
  );

  if (repaired.report.repairedCount > 0) {
    warnings.push(
      `채보 검증 과정에서 ${repaired.report.repairedCount}개의 문제가 자동 보정되었습니다.`
    );
  }

  return {
    provider: 'gemini',
    model: activeModel,
    listeningMode: 'inline_audio_dsp',
    metadata: {
      title: String(primaryParsed?.metadata?.title || title),
      artist: String(primaryParsed?.metadata?.artist || artist),
      bpm: Number(primaryParsed?.metadata?.bpm) || analysis.estimatedBpm,
      durationSec: Number(analysis.durationSec) || Number(primaryParsed?.metadata?.durationSec) || 60,
      difficulty,
      timeSignature: String(primaryParsed?.metadata?.timeSignature || analysis.timeSignature || '4/4'),
      styleSummary: String(
        primaryParsed?.metadata?.styleSummary ||
          `AI 전체 구간(${chunks.length}파트) 분석 기반 맞춤형 채보`
      ),
    },
    musicalAnalysis: {
      mood: String(primaryParsed?.musicalAnalysis?.mood || '역동적'),
      drumCharacter: String(primaryParsed?.musicalAnalysis?.drumCharacter || '킥/스네어 중심 리듬'),
      melodyShiftSummary: String(
        primaryParsed?.musicalAnalysis?.melodyShiftSummary || '곡 전체 구간 에너지 변화 반영'
      ),
      climaxRangeMs:
        Array.isArray(primaryParsed?.musicalAnalysis?.climaxRangeMs) &&
        primaryParsed.musicalAnalysis.climaxRangeMs.length === 2
          ? primaryParsed.musicalAnalysis.climaxRangeMs
          : [Math.round(analysis.durationMs * 0.45), Math.round(analysis.durationMs * 0.72)],
      breakRangeMs:
        Array.isArray(primaryParsed?.musicalAnalysis?.breakRangeMs) &&
        primaryParsed.musicalAnalysis.breakRangeMs.length === 2
          ? primaryParsed.musicalAnalysis.breakRangeMs
          : null,
    },
    notes: repaired.notes,
    validation: repaired.report,
    retried,
    warnings: [...new Set(warnings)],
  };
}

const YOUTUBE_BLUEPRINT_SCHEMA = {
  type: 'OBJECT',
  required: [
    'bpm',
    'timeSignature',
    'firstBeatSec',
    'musicEndSec',
    'mood',
    'drumCharacter',
    'melodyShiftSummary',
    'styleSummary',
    'sections',
  ],
  properties: {
    bpm: { type: 'NUMBER' },
    bpmConfidence: { type: 'NUMBER' },
    detectedDurationSec: { type: 'NUMBER' },
    firstBeatSec: { type: 'NUMBER' },
    musicEndSec: { type: 'NUMBER' },
    timeSignature: { type: 'STRING' },
    mood: { type: 'STRING' },
    drumCharacter: { type: 'STRING' },
    melodyShiftSummary: { type: 'STRING' },
    styleSummary: { type: 'STRING' },
    sections: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['name', 'startSec', 'endSec', 'energy', 'mood'],
        properties: {
          name: { type: 'STRING', enum: ['intro', 'verse', 'build', 'break', 'climax', 'outro'] },
          startSec: { type: 'NUMBER' },
          endSec: { type: 'NUMBER' },
          energy: { type: 'NUMBER' },
          rhythmDensity: {
            type: 'STRING',
            enum: ['sparse', 'steady', 'driving', 'explosive', 'sustained_hold'],
          },
          mood: { type: 'STRING' },
        },
      },
    },
    keyMoments: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['timeSec', 'kind', 'intensity'],
        properties: {
          timeSec: { type: 'NUMBER' },
          kind: {
            type: 'STRING',
            enum: ['drop', 'accent_hit', 'drum_fill', 'break_stop', 'hold_swell'],
          },
          intensity: { type: 'NUMBER' },
        },
      },
    },
  },
};

export function buildSyntheticAnalysisFromBlueprint({
  title,
  durationSec,
  bpm,
  bpmConfidence,
  firstBeatSec,
  musicEndSec,
  firstBeatOffsetMs = 0,
  timeSignature,
  sections,
  keyMoments,
  directAudioListened = false,
}) {
  const safeDurSec = Math.max(15, Math.min(600, Math.round(Number(durationSec) || 180)));
  const durationMs = safeDurSec * 1000;
  const safeBpm = Math.max(55, Math.min(240, Math.round(Number(bpm) || 124)));
  const beatMs = 60000 / safeBpm;

  // Respect heard MV music entry (`firstBeatSec`) & music end (`musicEndSec`) so silent MV intros/end-cards have no phantom notes
  const defaultStartMs = Math.min(1800, Math.round(beatMs * 2));
  const maxAllowedIntroMs = Math.min(45000, Math.round(durationMs * 0.35));
  const rawFirstBeatMs =
    Number.isFinite(Number(firstBeatSec)) && Number(firstBeatSec) >= 0
      ? Math.round(Number(firstBeatSec) * 1000)
      : defaultStartMs;
  const musicStartMs = Math.max(
    250,
    Math.min(maxAllowedIntroMs, rawFirstBeatMs + Math.round(Number(firstBeatOffsetMs) || 0))
  );

  const minAllowedEndMs = Math.max(musicStartMs + 5000, Math.round(durationMs * 0.62));
  const rawEndMs =
    Number.isFinite(Number(musicEndSec)) && Number(musicEndSec) > 0
      ? Math.round(Number(musicEndSec) * 1000)
      : durationMs - 600;
  const musicEndMs = Math.max(minAllowedEndMs, Math.min(durationMs - 350, rawEndMs));

  // Normalize sections across [0, durationMs]
  const validDensity = new Set(['sparse', 'steady', 'driving', 'explosive', 'sustained_hold']);
  let normSections = Array.isArray(sections)
    ? sections
        .map((s) => ({
          name: ['intro', 'verse', 'build', 'break', 'climax', 'outro'].includes(s?.name)
            ? s.name
            : 'verse',
          startMs: Math.max(0, Math.min(durationMs, Math.round(Number(s?.startSec || 0) * 1000))),
          endMs: Math.max(0, Math.min(durationMs, Math.round(Number(s?.endSec || 0) * 1000))),
          energy: Math.max(0.15, Math.min(1, Number(s?.energy) || 0.6)),
          rhythmDensity: validDensity.has(s?.rhythmDensity) ? s.rhythmDensity : null,
          mood: String(s?.mood || '리드미컬').slice(0, 60),
        }))
        .filter((s) => s.endMs > s.startMs + 1000)
        .sort((a, b) => a.startMs - b.startMs)
    : [];

  if (normSections.length < 2) {
    normSections = [
      {
        name: 'intro',
        startMs: 0,
        endMs: Math.round(durationMs * 0.12),
        energy: 0.42,
        rhythmDensity: 'sparse',
        mood: '도입부',
      },
      {
        name: 'verse',
        startMs: Math.round(durationMs * 0.12),
        endMs: Math.round(durationMs * 0.34),
        energy: 0.62,
        rhythmDensity: 'steady',
        mood: '벌스',
      },
      {
        name: 'climax',
        startMs: Math.round(durationMs * 0.34),
        endMs: Math.round(durationMs * 0.56),
        energy: 0.9,
        rhythmDensity: 'explosive',
        mood: '코러스/클라이맥스',
      },
      {
        name: 'break',
        startMs: Math.round(durationMs * 0.56),
        endMs: Math.round(durationMs * 0.68),
        energy: 0.45,
        rhythmDensity: 'sustained_hold',
        mood: '브릿지/브레이크',
      },
      {
        name: 'climax',
        startMs: Math.round(durationMs * 0.68),
        endMs: Math.round(durationMs * 0.9),
        energy: 0.94,
        rhythmDensity: 'explosive',
        mood: '파이널 클라이맥스',
      },
      {
        name: 'outro',
        startMs: Math.round(durationMs * 0.9),
        endMs: durationMs,
        energy: 0.45,
        rhythmDensity: 'sparse',
        mood: '아웃트로',
      },
    ];
  }

  // Normalize heard keyMoments (drops, accent hits, drum fills, break stops, hold swells)
  const validMomentKinds = new Set([
    'drop',
    'accent_hit',
    'drum_fill',
    'break_stop',
    'hold_swell',
  ]);
  const normMoments = Array.isArray(keyMoments)
    ? keyMoments
        .map((m) => ({
          timeMs: Math.round(Number(m?.timeSec || 0) * 1000),
          kind: validMomentKinds.has(m?.kind) ? m.kind : 'accent_hit',
          intensity: Math.max(0.3, Math.min(1, Number(m?.intensity) || 0.8)),
        }))
        .filter((m) => m.timeMs >= musicStartMs && m.timeMs <= musicEndMs)
        .sort((a, b) => a.timeMs - b.timeMs)
        .slice(0, 48)
    : [];

  const beatTimesMs = [];
  const strongBeatsMs = [];
  const weakBeatsMs = [];
  const onsets = [];

  let idx = 0;
  for (let t = musicStartMs; t < musicEndMs - 150; t += beatMs) {
    const rt = Math.round(t);
    beatTimesMs.push(rt);
    if (idx % 4 === 0 || idx % 4 === 2) strongBeatsMs.push(rt);
    else weakBeatsMs.push(rt);

    const sec = normSections.find((s) => rt >= s.startMs && rt <= s.endMs) || {
      name: 'verse',
      energy: 0.6,
      rhythmDensity: 'steady',
    };
    const nearbyStop = normMoments.find(
      (m) => m.kind === 'break_stop' && rt > m.timeMs && rt <= m.timeMs + beatMs * 1.6
    );
    if (nearbyStop) {
      idx += 1;
      continue;
    }

    const nearbyDropOrHit = normMoments.find(
      (m) =>
        (m.kind === 'drop' || m.kind === 'accent_hit') && Math.abs(m.timeMs - rt) <= beatMs * 0.6
    );
    const nearbyFill = normMoments.find(
      (m) => m.kind === 'drum_fill' && Math.abs(m.timeMs - rt) <= beatMs * 1.25
    );
    const nearbySwell = normMoments.find(
      (m) => m.kind === 'hold_swell' && Math.abs(m.timeMs - rt) <= beatMs * 0.85
    );

    const isDown = idx % 4 === 0;
    const isSnare = idx % 4 === 2;
    const baseStrength = nearbyDropOrHit
      ? Math.max(0.92, nearbyDropOrHit.intensity)
      : Math.min(1, Number((sec.energy * (isDown ? 1 : 0.86)).toFixed(2)));

    onsets.push({
      timeMs: rt,
      strength: baseStrength,
      band: nearbySwell ? 'melody' : isSnare ? 'snare' : isDown ? 'kick' : 'melody',
    });

    const density = sec.rhythmDensity;
    const wantsOffbeatEighth =
      density === 'driving' ||
      density === 'explosive' ||
      sec.energy >= 0.7 ||
      Boolean(nearbyFill);

    if (
      wantsOffbeatEighth &&
      density !== 'sparse' &&
      density !== 'sustained_hold' &&
      rt + beatMs * 0.5 < musicEndMs - 150
    ) {
      onsets.push({
        timeMs: Math.round(rt + beatMs * 0.5),
        strength: Number(Math.min(1, (nearbyFill ? 0.88 : sec.energy * 0.74)).toFixed(2)),
        band: nearbyFill ? 'snare' : 'hihat',
      });
    }

    // Add 16th percussive burst on heard drum fills or explosive climax peaks
    if (
      (nearbyFill || (density === 'explosive' && sec.energy >= 0.88 && idx % 4 === 3)) &&
      rt + beatMs * 0.75 < musicEndMs - 150
    ) {
      onsets.push({
        timeMs: Math.round(rt + beatMs * 0.25),
        strength: 0.78,
        band: 'hihat',
      });
      onsets.push({
        timeMs: Math.round(rt + beatMs * 0.75),
        strength: 0.84,
        band: 'snare',
      });
    }

    idx += 1;
  }

  onsets.sort((a, b) => a.timeMs - b.timeMs);

  const energyEnvelope = Array.from({ length: 60 }, (_, b) => {
    const t = (b / 60) * durationMs;
    if (t < musicStartMs || t > musicEndMs) return 0.14;
    const sec = normSections.find((s) => t >= s.startMs && t <= s.endMs);
    const momentBoost = normMoments.some((m) => Math.abs(m.timeMs - t) <= durationMs / 90)
      ? 0.1
      : 0;
    return Math.min(1, Number(((sec ? sec.energy : 0.55) + momentBoost).toFixed(2)));
  });

  const cleanSections = normSections.map(({ name, startMs, endMs, energy, mood }) => ({
    name,
    startMs,
    endMs,
    energy,
    mood,
  }));

  return {
    fileName: `${title || 'youtube_track'}.youtube`,
    durationSec: safeDurSec,
    durationMs,
    sampleRate: 44100,
    estimatedBpm: safeBpm,
    bpmConfidence: Number.isFinite(Number(bpmConfidence))
      ? Math.max(0.4, Math.min(0.99, Number(bpmConfidence)))
      : directAudioListened
        ? 0.9
        : 0.76,
    timeSignature: String(timeSignature || '4/4'),
    musicStartMs,
    musicEndMs,
    averageEnergy: Number(
      (
        energyEnvelope.reduce((acc, v) => acc + v, 0) / Math.max(1, energyEnvelope.length)
      ).toFixed(2)
    ),
    peakEnergy: Math.max(...energyEnvelope, 0.85),
    beatTimesMs,
    strongBeatsMs,
    weakBeatsMs,
    onsets: onsets.slice(0, 1950),
    sections: cleanSections,
    energyEnvelope,
    repeatRegions: [],
    keyMomentsCount: normMoments.length,
  };
}

/**
 * Generates a full-length Gemini AI chart directly from a YouTube link without requiring an MP3 upload.
 * Stage 1 passes the canonical public YouTube URL via Gemini's native `fileData` multimodal stream so
 * Gemini listens directly to the real audio track (BPM, first beat after MV intro, music end, sections,
 * drops & drum fills), gracefully falling back to metadata blueprint if the video is restricted.
 */
export async function generateChartFromYouTubeWithGemini(reqBody, config, fetchImpl = fetch) {
  const apiKey = config.geminiApiKey;
  const configuredModel = config.geminiModel || DEFAULT_GEMINI_MODEL;

  if (!apiKey) {
    const err = new Error(
      '서버에 GEMINI_API_KEY가 설정되지 않았습니다. 환경변수에 GEMINI_API_KEY를 설정해 주세요.'
    );
    err.status = 503;
    err.code = 'GEMINI_NOT_CONFIGURED';
    throw err;
  }

  const {
    title,
    artist,
    youtubeUrl,
    youtubeId,
    durationSec,
    durationKnown,
    firstBeatOffsetMs = 0,
    bpm: userBpm,
    keyCount,
    difficulty,
  } = reqBody;
  const initialDurSec = Math.max(15, Math.min(600, Math.round(Number(durationSec) || 180)));
  const canonicalYouTubeUri = normalizeYouTubeWatchUri(youtubeId || youtubeUrl);
  const warnings = [];
  let activeModel = configuredModel;
  let usedDirectYouTubeAudio = false;

  const directListeningPrompt = [
    '당신은 절대음감과 정밀한 리듬 분석 능력을 갖춘 리듬게임 사운드 디렉터입니다.',
    '첨부된 YouTube 영상의 실제 오디오 트랙을 처음부터 끝까지 직접 듣고 음악 구조를 정밀 분석해 JSON 스키마로 응답하세요.',
    `- 곡 제목(참고): ${title}`,
    `- 아티스트/채널(참고): ${artist}`,
    `- 플레이어 감지 길이(참고): ${initialDurSec}초`,
    '',
    '[오디오 직접 청취 필수 지침]',
    userBpm
      ? `1. BPM: 사용자가 지정한 ${userBpm} BPM을 그대로 사용하세요.`
      : '1. BPM: 드럼 킥/스네어 또는 일정한 메인 펄스를 20초 이상 카운트해 실제 음악의 정확한 BPM(70~210 사이)과 bpmConfidence(0~1)를 측정하세요.',
    '2. firstBeatSec: 뮤직비디오 무음 로고나 대사/연기 인트로가 있다면 그 구간을 제외하고, 실제 음악(첫 악기/보컬/비트)이 시작되는 정확한 초(sec, 소수점 첫째 자리까지)를 기록하세요.',
    '3. musicEndSec: 노래가 실제로 끝나는 초(sec)를 기록하세요. 영상 마지막에 무음 구독 화면이나 크레딧이 있다면 제외하세요.',
    '4. detectedDurationSec: 영상 전체 재생 길이(초)를 기록하세요.',
    '5. sections: 실제 음악의 흐름에 맞춰 intro / verse / build / climax / break / outro 5~10개 구간으로 나누고, 각 구간의 startSec, endSec, energy(0.15~1.0), rhythmDensity(sparse / steady / driving / explosive / sustained_hold), mood를 기록하세요.',
    '6. keyMoments: 곡에서 실제로 들리는 핵심 타격·전환 포인트(강렬한 드랍 drop, 브레이크 정지 break_stop, 코러스 직전 드럼 필인 drum_fill, 강한 악센트 accent_hit, 길게 뻗는 보컬/신스 hold_swell)를 10~32개 찾아 정확한 timeSec와 intensity(0.3~1.0)로 기록하세요.',
  ].join('\n');

  const metadataFallbackPrompt = [
    '당신은 전문 음악 분석가이자 리듬게임 채보 프로듀서입니다.',
    '아래 YouTube 곡 정보와 정확한 길이를 바탕으로 곡의 실제 원곡 BPM, 박자표, 첫 비트 진입 시점(firstBeatSec), 음악 종료 시점(musicEndSec), 구간별 에너지(sections) 및 주요 전개 포인트(keyMoments)를 JSON 스키마로 설계하세요.',
    `- 곡 제목: ${title}`,
    `- 아티스트/채널: ${artist}`,
    `- YouTube URL: ${canonicalYouTubeUri || youtubeUrl}`,
    `- 정확한 영상 길이: ${initialDurSec}초`,
    userBpm
      ? `- 사용자가 지정한 BPM: ${userBpm} (반드시 이 BPM을 그대로 사용하세요)`
      : '- BPM: 이 곡의 실제 알려진 원곡 템포(또는 장르에 가장 자연스러운 BPM, 70~195 사이)를 정확히 추정하세요.',
    `- sections는 0초부터 ${initialDurSec}초까지 빈 구간 없이 5~8개 구간으로 나누고, 코러스/클라이맥스에는 energy 0.85~0.98(rhythmDensity: explosive/driving), 조용한 인트로/브레이크에는 0.3~0.55(sparse/sustained_hold)를 부여하세요.`,
  ].join('\n');

  let blueprint = null;
  try {
    const { parsed, modelUsed, usedYouTubeAudio } = await callGeminiWithFallback({
      apiKey,
      configuredModel: activeModel,
      prompt: canonicalYouTubeUri ? directListeningPrompt : metadataFallbackPrompt,
      fallbackPromptWithoutYouTube: metadataFallbackPrompt,
      youtubeFileUri: canonicalYouTubeUri || undefined,
      schema: YOUTUBE_BLUEPRINT_SCHEMA,
      warnings,
      fetchImpl,
    });
    activeModel = modelUsed;
    blueprint = parsed;
    usedDirectYouTubeAudio = Boolean(usedYouTubeAudio);
  } catch (err) {
    const httpStatus = Number(err?.httpStatus || err?.status || 0);
    if (
      httpStatus === 401 ||
      httpStatus === 403 ||
      httpStatus === 429 ||
      isInvalidApiKeyError(httpStatus, err?.rawBody || err?.message)
    ) {
      throw err;
    }
    warnings.push('곡 구조 사전 분석이 지연되어 기본 리듬 템플릿으로 채보 생성을 진행했습니다.');
  }

  // If the client iframe hadn't detected the video duration yet (`durationKnown === false`),
  // prefer Gemini's detected video duration when valid!
  const safeDurSec =
    !durationKnown &&
    usedDirectYouTubeAudio &&
    Number.isFinite(Number(blueprint?.detectedDurationSec)) &&
    Number(blueprint.detectedDurationSec) >= 15 &&
    Number(blueprint.detectedDurationSec) <= 600
      ? Math.round(Number(blueprint.detectedDurationSec))
      : initialDurSec;

  const resolvedBpm = userBpm
    ? Math.max(55, Math.min(240, Math.round(Number(userBpm))))
    : Math.max(55, Math.min(240, Math.round(Number(blueprint?.bpm) || 126)));

  const syntheticAnalysis = buildSyntheticAnalysisFromBlueprint({
    title,
    durationSec: safeDurSec,
    bpm: resolvedBpm,
    bpmConfidence: blueprint?.bpmConfidence,
    firstBeatSec: blueprint?.firstBeatSec,
    musicEndSec: blueprint?.musicEndSec,
    firstBeatOffsetMs,
    timeSignature: blueprint?.timeSignature || '4/4',
    sections: blueprint?.sections,
    keyMoments: blueprint?.keyMoments,
    directAudioListened: usedDirectYouTubeAudio,
  });

  const result = await generateChartWithGemini(
    {
      title,
      artist,
      youtubeUrl: canonicalYouTubeUri || youtubeUrl,
      keyCount,
      difficulty,
      analysis: syntheticAnalysis,
    },
    { geminiApiKey: apiKey, geminiModel: activeModel },
    fetchImpl
  );

  const firstBeatResolvedSec = Number((syntheticAnalysis.musicStartMs / 1000).toFixed(2));
  const musicEndResolvedSec = Number((syntheticAnalysis.musicEndMs / 1000).toFixed(2));

  result.listeningMode = usedDirectYouTubeAudio ? 'youtube_direct_audio' : 'metadata_fallback';
  result.firstBeatSec = firstBeatResolvedSec;
  result.musicEndSec = musicEndResolvedSec;
  result.energyEnvelope = syntheticAnalysis.energyEnvelope;
  result.sections = syntheticAnalysis.sections;
  result.keyMomentsCount = syntheticAnalysis.keyMomentsCount;

  result.metadata.bpm = resolvedBpm;
  result.metadata.durationSec = safeDurSec;
  if (blueprint?.styleSummary) result.metadata.styleSummary = String(blueprint.styleSummary);
  if (blueprint?.mood) result.musicalAnalysis.mood = String(blueprint.mood);
  if (blueprint?.drumCharacter) result.musicalAnalysis.drumCharacter = String(blueprint.drumCharacter);
  if (blueprint?.melodyShiftSummary) {
    result.musicalAnalysis.melodyShiftSummary = String(blueprint.melodyShiftSummary);
  }

  const modeNotice = usedDirectYouTubeAudio
    ? `Gemini AI가 YouTube 오디오 스트림을 직접 청취해 BPM(${resolvedBpm})·첫 비트(${firstBeatResolvedSec}초)·구간 전개를 분석했습니다. 시작 박자 위상이 미세하게 다를 경우 아래 [싱크 미세 조절]로 즉시 맞출 수 있습니다.`
    : 'YouTube 영상 직접 오디오 접근이 제한되어 곡 정보·길이 기반 추정 모드로 생성되었습니다. 정밀 파형 분석은 [오디오 파일 정밀 분석] 탭을 이용해 주세요.';

  result.warnings = [...new Set([...warnings, modeNotice, ...result.warnings])];

  return result;
}
