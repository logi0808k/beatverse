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
  if (useSchema && schema) {
    generationConfig.responseSchema = schema;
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
  schema = RESPONSE_SCHEMA,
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
        schema,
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
          return textOnly;
        } catch (fallbackErr) {
          lastError = fallbackErr;
        }
      }

      if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
        throw err;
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
      if (attempt === 1 || httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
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
  required: ['bpm', 'timeSignature', 'mood', 'drumCharacter', 'melodyShiftSummary', 'styleSummary', 'sections'],
  properties: {
    bpm: { type: 'NUMBER' },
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
          mood: { type: 'STRING' },
        },
      },
    },
  },
};

function buildSyntheticAnalysisFromBlueprint({ title, durationSec, bpm, timeSignature, sections }) {
  const safeDurSec = Math.max(15, Math.min(600, Math.round(Number(durationSec) || 180)));
  const durationMs = safeDurSec * 1000;
  const safeBpm = Math.max(55, Math.min(240, Math.round(Number(bpm) || 124)));
  const beatMs = 60000 / safeBpm;
  const musicStartMs = Math.min(1800, Math.round(beatMs * 2));
  const musicEndMs = Math.max(musicStartMs + 5000, durationMs - 600);

  // Normalize sections across [0, durationMs]
  let normSections = Array.isArray(sections)
    ? sections
        .map((s) => ({
          name: ['intro', 'verse', 'build', 'break', 'climax', 'outro'].includes(s?.name)
            ? s.name
            : 'verse',
          startMs: Math.max(0, Math.min(durationMs, Math.round(Number(s?.startSec || 0) * 1000))),
          endMs: Math.max(0, Math.min(durationMs, Math.round(Number(s?.endSec || 0) * 1000))),
          energy: Math.max(0.15, Math.min(1, Number(s?.energy) || 0.6)),
          mood: String(s?.mood || '리드미컬').slice(0, 60),
        }))
        .filter((s) => s.endMs > s.startMs + 1000)
        .sort((a, b) => a.startMs - b.startMs)
    : [];

  if (normSections.length < 2) {
    normSections = [
      { name: 'intro', startMs: 0, endMs: Math.round(durationMs * 0.12), energy: 0.42, mood: '도입부' },
      { name: 'verse', startMs: Math.round(durationMs * 0.12), endMs: Math.round(durationMs * 0.34), energy: 0.62, mood: '벌스' },
      { name: 'climax', startMs: Math.round(durationMs * 0.34), endMs: Math.round(durationMs * 0.56), energy: 0.9, mood: '코러스/클라이맥스' },
      { name: 'break', startMs: Math.round(durationMs * 0.56), endMs: Math.round(durationMs * 0.68), energy: 0.45, mood: '브릿지/브레이크' },
      { name: 'climax', startMs: Math.round(durationMs * 0.68), endMs: Math.round(durationMs * 0.9), energy: 0.94, mood: '파이널 클라이맥스' },
      { name: 'outro', startMs: Math.round(durationMs * 0.9), endMs: durationMs, energy: 0.45, mood: '아웃트로' },
    ];
  }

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
    };
    const isDown = idx % 4 === 0;
    const isSnare = idx % 4 === 2;
    onsets.push({
      timeMs: rt,
      strength: Math.min(1, Number((sec.energy * (isDown ? 1 : 0.86)).toFixed(2))),
      band: isSnare ? 'snare' : isDown ? 'kick' : 'melody',
    });
    if (sec.energy >= 0.72 && rt + beatMs * 0.5 < musicEndMs - 150) {
      onsets.push({
        timeMs: Math.round(rt + beatMs * 0.5),
        strength: Number((sec.energy * 0.72).toFixed(2)),
        band: 'hihat',
      });
    }
    idx += 1;
  }

  const energyEnvelope = Array.from({ length: 60 }, (_, b) => {
    const t = (b / 60) * durationMs;
    const sec = normSections.find((s) => t >= s.startMs && t <= s.endMs);
    return sec ? sec.energy : 0.55;
  });

  return {
    fileName: `${title || 'youtube_track'}.youtube`,
    durationSec: safeDurSec,
    durationMs,
    sampleRate: 44100,
    estimatedBpm: safeBpm,
    bpmConfidence: 0.78,
    timeSignature: String(timeSignature || '4/4'),
    musicStartMs,
    musicEndMs,
    averageEnergy: 0.65,
    peakEnergy: 1,
    beatTimesMs,
    strongBeatsMs,
    weakBeatsMs,
    onsets: onsets.slice(0, 1800),
    sections: normSections,
    energyEnvelope,
    repeatRegions: [],
  };
}

/**
 * Generates a full-length Gemini AI chart directly from a YouTube link + metadata + exact video duration
 * without requiring an MP3 upload. Uses Gemini to estimate musical structure & BPM first, then runs
 * the full chunked chart generator across the entire song duration.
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

  const { title, artist, youtubeUrl, durationSec, bpm: userBpm, keyCount, difficulty } = reqBody;
  const safeDurSec = Math.max(15, Math.min(600, Math.round(Number(durationSec) || 180)));
  const warnings = [];
  let activeModel = configuredModel;

  const blueprintPrompt = [
    '당신은 전문 음악 분석가이자 리듬게임 채보 프로듀서입니다.',
    '아래 YouTube 곡 정보와 정확한 길이를 바탕으로 곡의 실제 BPM, 박자표, 구간별 에너지(intro/verse/build/climax/break/outro)를 JSON 스키마로 설계하세요.',
    `- 곡 제목: ${title}`,
    `- 아티스트/채널: ${artist}`,
    `- YouTube URL: ${youtubeUrl}`,
    `- 정확한 영상 길이: ${safeDurSec}초`,
    userBpm
      ? `- 사용자가 지정한 BPM: ${userBpm} (반드시 이 BPM을 그대로 사용하세요)`
      : '- BPM: 이 곡의 실제 원곡 템포(또는 장르에 가장 자연스러운 BPM, 70~190 사이)를 정확히 추정하세요.',
    `- sections는 0초부터 ${safeDurSec}초까지 빈 구간 없이 5~8개 구간으로 나누고, 코러스/클라이맥스에는 energy 0.85~0.98, 조용한 인트로/브레이크에는 0.3~0.55를 부여하세요.`,
  ].join('\n');

  let blueprint = null;
  try {
    const { parsed, modelUsed } = await callGeminiWithFallback({
      apiKey,
      configuredModel: activeModel,
      prompt: blueprintPrompt,
      schema: YOUTUBE_BLUEPRINT_SCHEMA,
      warnings,
      fetchImpl,
    });
    activeModel = modelUsed;
    blueprint = parsed;
  } catch (err) {
    const httpStatus = Number(err?.httpStatus || err?.status || 0);
    if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
      throw err;
    }
    warnings.push('곡 구조 사전 분석이 지연되어 기본 리듬 템플릿으로 채보 생성을 진행했습니다.');
  }

  const resolvedBpm = userBpm
    ? Math.max(55, Math.min(240, Math.round(Number(userBpm))))
    : Math.max(55, Math.min(240, Math.round(Number(blueprint?.bpm) || 126)));

  const syntheticAnalysis = buildSyntheticAnalysisFromBlueprint({
    title,
    durationSec: safeDurSec,
    bpm: resolvedBpm,
    timeSignature: blueprint?.timeSignature || '4/4',
    sections: blueprint?.sections,
  });

  const result = await generateChartWithGemini(
    {
      title,
      artist,
      youtubeUrl,
      keyCount,
      difficulty,
      analysis: syntheticAnalysis,
    },
    { geminiApiKey: apiKey, geminiModel: activeModel },
    fetchImpl
  );

  result.metadata.bpm = resolvedBpm;
  result.metadata.durationSec = safeDurSec;
  if (blueprint?.styleSummary) result.metadata.styleSummary = String(blueprint.styleSummary);
  if (blueprint?.mood) result.musicalAnalysis.mood = String(blueprint.mood);
  if (blueprint?.drumCharacter) result.musicalAnalysis.drumCharacter = String(blueprint.drumCharacter);
  if (blueprint?.melodyShiftSummary) {
    result.musicalAnalysis.melodyShiftSummary = String(blueprint.melodyShiftSummary);
  }

  result.warnings = [
    ...new Set([
      ...warnings,
      'YouTube 링크 간편 모드로 생성되었습니다(AI 곡 구조·BPM 기반). 원곡과 박자가 미세하게 어긋나면 일시정지 메뉴의 오디오 오프셋 또는 BPM을 조정해 주세요.',
      ...result.warnings,
    ]),
  ];

  return result;
}
