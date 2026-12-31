import { validateAndRepairChart } from './chartValidator';
import { generateCoverDataUrl, uid } from './utils';
import { extractYouTubeId, getYouTubeThumbnailUrl, resolveThumbnailUrl } from './youtube';
import type {
  Chart,
  ChartNote,
  ChartSource,
  ChartValidationReport,
  DifficultyKey,
  KeyCount,
} from '../types/game';

export const MAX_CHART_JSON_BYTES = 5 * 1024 * 1024; // 5 MB safety cap

export interface ImportedChartResult {
  chart: Chart;
  validation: ChartValidationReport;
  repairedCount: number;
  detectedFormat: 'beatverse_chart' | 'ai_bundle' | 'custom_notes';
  warnings: string[];
}

function normalizeKeyCount(raw: unknown, maxLaneSeen: number): KeyCount {
  const num = Number(raw);
  if (num === 4 || num === 6 || num === 7 || num === 8) return num;
  if (maxLaneSeen >= 7) return 8;
  if (maxLaneSeen === 6) return 7;
  if (maxLaneSeen >= 4) return 6;
  return 4;
}

function normalizeDifficulty(raw: unknown): DifficultyKey {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'easy' || s === '쉬움') return 'easy';
  if (s === 'normal' || s === '보통') return 'normal';
  if (s === 'hard' || s === '어려움') return 'hard';
  if (s === 'expert' || s === '전문가' || s === '익스퍼트') return 'expert';
  return 'normal';
}

function normalizeSource(raw: unknown): ChartSource {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'ai' || s === 'dsp' || s === 'manual') return s;
  return 'manual';
}

function parseRawNotes(rawNotes: unknown[]): { notes: ChartNote[]; maxLaneSeen: number } {
  const parsed: ChartNote[] = [];
  let maxLaneSeen = 0;

  // Detect whether timestamps look like seconds (e.g. all <= 600 with decimals) vs milliseconds
  let hasDecimalSmallTime = false;
  let maxRawTime = 0;
  for (const item of rawNotes) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const t = Number(obj.timeMs ?? obj.time_ms ?? obj.offset ?? obj.ms ?? obj.time ?? NaN);
    if (Number.isFinite(t)) {
      if (t > maxRawTime) maxRawTime = t;
      if (obj.timeMs === undefined && obj.time_ms === undefined && obj.time !== undefined && !Number.isInteger(t)) {
        hasDecimalSmallTime = true;
      }
    }
  }
  const treatTimeAsSeconds = hasDecimalSmallTime && maxRawTime > 0 && maxRawTime <= 900;

  rawNotes.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Record<string, unknown>;

    const laneRaw = Number(obj.lane ?? obj.column ?? obj.col ?? obj.key ?? 0);
    const lane = Number.isFinite(laneRaw) ? Math.max(0, Math.floor(laneRaw)) : 0;
    if (lane > maxLaneSeen) maxLaneSeen = lane;

    const hasExplicitMs = obj.timeMs !== undefined || obj.time_ms !== undefined || obj.offset !== undefined || obj.ms !== undefined;
    const rawTime = Number(obj.timeMs ?? obj.time_ms ?? obj.offset ?? obj.ms ?? obj.time ?? NaN);
    if (!Number.isFinite(rawTime)) return;

    const timeMs = Math.max(
      0,
      Math.round(!hasExplicitMs && treatTimeAsSeconds ? rawTime * 1000 : rawTime)
    );

    const hasExplicitDurMs = obj.durationMs !== undefined || obj.duration_ms !== undefined;
    const rawDur = Number(
      obj.durationMs ?? obj.duration_ms ?? obj.duration ?? obj.length ?? obj.holdLength ?? 0
    );
    const durationMs = Number.isFinite(rawDur) && rawDur > 0
      ? Math.round(!hasExplicitDurMs && treatTimeAsSeconds ? rawDur * 1000 : rawDur)
      : 0;

    const rawType = String(obj.type ?? obj.note_type ?? '').toLowerCase();
    const isHold = durationMs > 0 || rawType === 'hold' || rawType === 'long';

    parsed.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `imp_${idx}_${timeMs}_${lane}`,
      lane,
      timeMs,
      durationMs: isHold ? Math.max(80, durationMs || 240) : 0,
      type: isHold ? 'hold' : 'tap',
      accent: Boolean(obj.accent),
    });
  });

  parsed.sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
  return { notes: parsed, maxLaneSeen };
}

/**
 * Parses, normalizes, and validates a JSON string into a Studio-editable BEATVERSE Chart.
 * Supports:
 * 1) BEATVERSE exported Chart JSON
 * 2) Wrapped { chart: { ... } } or AI output { metadata: { ... }, notes: [ ... ] }
 * 3) Custom rhythm JSON { title?, bpm?, keyCount?, notes: [ ... ] } or raw Note[] array
 */
export function parseImportedChartJson(
  rawJsonText: string,
  options: {
    fallbackTitle?: string;
    autoRepair?: boolean;
    creatorId?: string;
    creatorName?: string;
  } = {}
): ImportedChartResult {
  const trimmed = String(rawJsonText || '').trim();
  if (!trimmed) {
    throw new Error('JSON 내용이 비어 있습니다. 올바른 채보 JSON 파일을 선택해 주세요.');
  }
  if (trimmed.length > MAX_CHART_JSON_BYTES) {
    throw new Error('JSON 파일 크기가 너무 큽니다. (최대 5MB 이하 파일만 지원)');
  }

  let parsedRoot: unknown;
  try {
    // Strip UTF-8 BOM if present
    parsedRoot = JSON.parse(trimmed.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('유효한 JSON 형식이 아닙니다. 파일 문법(괄호·쉼표·따옴표)을 확인해 주세요.');
  }

  let detectedFormat: ImportedChartResult['detectedFormat'] = 'beatverse_chart';
  let record: Record<string, unknown>;
  let metaRecord: Record<string, unknown> = {};
  let songRecord: Record<string, unknown> = {};
  let rawNotes: unknown[] | null = null;

  if (Array.isArray(parsedRoot)) {
    detectedFormat = 'custom_notes';
    record = {};
    rawNotes = parsedRoot;
  } else if (parsedRoot && typeof parsedRoot === 'object') {
    const rootObj = parsedRoot as Record<string, unknown>;
    if (rootObj.chart && typeof rootObj.chart === 'object' && !Array.isArray(rootObj.chart)) {
      record = rootObj.chart as Record<string, unknown>;
    } else {
      record = rootObj;
    }

    if (record.metadata && typeof record.metadata === 'object' && !Array.isArray(record.metadata)) {
      detectedFormat = 'ai_bundle';
      metaRecord = record.metadata as Record<string, unknown>;
    }
    if (record.song && typeof record.song === 'object' && !Array.isArray(record.song)) {
      songRecord = record.song as Record<string, unknown>;
    }

    if (Array.isArray(record.notes)) {
      rawNotes = record.notes;
    } else if (Array.isArray(record.chartNotes)) {
      detectedFormat = 'custom_notes';
      rawNotes = record.chartNotes;
    } else if (Array.isArray(record.objects)) {
      detectedFormat = 'custom_notes';
      rawNotes = record.objects;
    }
  } else {
    throw new Error('지원되지 않는 JSON 구조입니다. notes 배열이 포함된 채보 JSON이 필요합니다.');
  }

  if (!rawNotes) {
    throw new Error('JSON 안에서 노트 배열(notes)을 찾을 수 없습니다.');
  }
  if (rawNotes.length > 25000) {
    throw new Error('노트 개수가 너무 많습니다. (최대 25,000노트 이하만 불러올 수 있습니다)');
  }

  const warnings: string[] = [];
  const { notes: initialNotes, maxLaneSeen } = parseRawNotes(rawNotes);

  if (rawNotes.length > 0 && initialNotes.length === 0) {
    throw new Error('notes 배열에서 유효한 노트 타이밍(timeMs) 데이터를 읽을 수 없습니다.');
  }

  const keyCount = normalizeKeyCount(
    record.keyCount ?? record.key_count ?? metaRecord.keyCount ?? record.keys,
    maxLaneSeen
  );
  const difficulty = normalizeDifficulty(
    record.difficulty ?? metaRecord.difficulty ?? 'normal'
  );
  const bpmRaw = Number(record.bpm ?? metaRecord.bpm ?? songRecord.bpm ?? 128);
  const bpm = Number.isFinite(bpmRaw) ? Math.max(40, Math.min(300, Math.round(bpmRaw))) : 128;

  const title = String(
    record.title ??
      metaRecord.title ??
      songRecord.title ??
      options.fallbackTitle ??
      '불러온 JSON 채보'
  )
    .trim()
    .slice(0, 140) || '불러온 JSON 채보';

  const artist = String(
    songRecord.artist ?? record.artist ?? metaRecord.artist ?? 'Unknown Artist'
  )
    .trim()
    .slice(0, 120) || 'Unknown Artist';

  const description = String(
    record.description ?? metaRecord.styleSummary ?? ''
  )
    .trim()
    .slice(0, 500);

  const rawYoutubeUrl = String(
    record.youtubeUrl ??
      record.youtube_url ??
      songRecord.youtubeUrl ??
      songRecord.youtube_url ??
      ''
  ).trim();
  const rawYoutubeId = String(
    record.youtubeId ??
      record.youtube_id ??
      songRecord.youtubeId ??
      songRecord.youtube_id ??
      ''
  ).trim();
  const youtubeId =
    extractYouTubeId(rawYoutubeId) || extractYouTubeId(rawYoutubeUrl) || undefined;
  const youtubeUrl =
    rawYoutubeUrl || (youtubeId ? `https://www.youtube.com/watch?v=${youtubeId}` : undefined);

  const startTimeSecRaw = Number(record.startTimeSec ?? record.start_time_sec ?? 0);
  const startTimeSec = Number.isFinite(startTimeSecRaw) ? Math.max(0, startTimeSecRaw) : 0;

  const lastNoteEndMs = initialNotes.reduce(
    (max, n) => Math.max(max, n.timeMs + (n.durationMs || 0)),
    0
  );
  const minRequiredDurationSec = Math.max(10, Math.ceil(lastNoteEndMs / 1000) + 2);

  const rawDurationSec = Number(
    metaRecord.durationSec ??
      songRecord.durationSec ??
      songRecord.duration_sec ??
      (record.endTimeSec !== undefined
        ? Number(record.endTimeSec) - startTimeSec
        : record.end_time_sec !== undefined
          ? Number(record.end_time_sec) - startTimeSec
          : 0)
  );
  const durationSec = Number.isFinite(rawDurationSec) && rawDurationSec >= minRequiredDurationSec
    ? Math.min(900, Math.round(rawDurationSec))
    : Math.min(900, minRequiredDurationSec);

  if (Number.isFinite(rawDurationSec) && rawDurationSec > 0 && rawDurationSec < minRequiredDurationSec - 1) {
    warnings.push(
      `곡 종료 시간이 마지막 노트보다 짧아 ${durationSec}초로 자동 확장했습니다.`
    );
  }

  const endTimeSec = startTimeSec + durationSec;
  const durationMs = durationSec * 1000;

  // Validate (and optionally auto-repair out-of-range lanes / overlaps / negative times)
  const shouldRepair = options.autoRepair !== false;
  const { notes: finalNotes, report } = validateAndRepairChart(
    initialNotes,
    {
      keyCount,
      durationMs,
      bpm,
      difficulty,
    },
    shouldRepair
  );

  if (report.repairedCount > 0) {
    warnings.push(
      `채보 무결성 검사에서 ${report.repairedCount}개의 노트(레인 범위·겹침·길이)를 안전하게 자동 보정했습니다.`
    );
  }

  const rawTags = Array.isArray(record.tags)
    ? record.tags
    : Array.isArray(songRecord.tags)
      ? songRecord.tags
      : ['imported'];
  const tags = Array.from(
    new Set(
      rawTags
        .map((t) => String(t || '').trim().slice(0, 24))
        .filter(Boolean)
    )
  ).slice(0, 10);
  if (tags.length === 0) tags.push('imported');

  const levelRaw = Number(record.levelRating ?? record.level_rating);
  const defaultLevel =
    difficulty === 'easy' ? 5 : difficulty === 'normal' ? 9 : difficulty === 'hard' ? 14 : 18;
  const levelRating = Number.isFinite(levelRaw)
    ? Math.max(1, Math.min(20, Math.round(levelRaw)))
    : defaultLevel;

  const resolvedThumb =
    resolveThumbnailUrl(
      String(record.thumbnailUrl ?? record.thumbnail_url ?? songRecord.coverUrl ?? ''),
      youtubeId || youtubeUrl
    ) ||
    (youtubeId ? getYouTubeThumbnailUrl(youtubeId, 'hq') : '') ||
    generateCoverDataUrl(title, '#8B9BFF', '#56D6A0');

  const now = new Date().toISOString();
  const newDraftId = uid('draft');
  const newSongId = uid('song');

  const songMainTitle =
    String(songRecord.title ?? '').trim() || title;

  const chart: Chart = {
    id: newDraftId,
    songId: newSongId,
    song: {
      id: newSongId,
      title: songMainTitle,
      artist,
      coverUrl: resolvedThumb,
      youtubeUrl,
      youtubeId,
      durationSec,
      bpm,
      tags,
      createdAt: now,
    },
    creatorId: options.creatorId || 'local-guest',
    creatorName: options.creatorName || '나',
    title,
    description,
    difficulty,
    levelRating,
    keyCount,
    bpm,
    startTimeSec,
    endTimeSec,
    source: normalizeSource(record.source),
    visibility: 'public',
    version: 1,
    thumbnailUrl: resolvedThumb,
    youtubeUrl,
    youtubeId,
    tags,
    notes: finalNotes,
    noteCount: finalNotes.length,
    playCount: 0,
    likeCount: 0,
    favoriteCount: 0,
    commentCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  return {
    chart,
    validation: report,
    repairedCount: report.repairedCount,
    detectedFormat,
    warnings,
  };
}
