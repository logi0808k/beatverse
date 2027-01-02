import { getRequiredEasyBuiltinChartIds, isLegacyBuiltinId } from '../lib/builtinCharts';
import { evaluateNewAchievements } from '../lib/achievements';
import { calculatePlayXp, getLevelStateFromTotalXp } from '../lib/progression';
import { getUnlockedSkinIds } from '../lib/skins';
import {
  appendLocalRecord,
  loadDraftCharts,
  loadLocalAchievements,
  loadLocalCumulativeCombo,
  loadLocalFavorites,
  loadLocalLikes,
  loadLocalRecords,
  loadLocalTotalXp,
  saveLocalAchievements,
  saveLocalCumulativeCombo,
  saveLocalTotalXp,
  toggleLocalFavorite,
  toggleLocalLike,
} from '../lib/localStore';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { deleteServerChart, updateServerChart } from './apiClient';
import {
  calculateAccuracy,
  calculateGrade,
  calculateScore,
  countTotalJudgements,
  isChartCleared,
} from '../engine/scoring';
import { generateCoverDataUrl, uid } from '../lib/utils';
import { encodeDirectMediaUrl, parseDirectMediaUrl } from '../lib/localMedia';
import { buildYouTubeWatchUrl, extractYouTubeId, resolveThumbnailUrl } from '../lib/youtube';
import type { Chart, ChartNote, DifficultyKey, JudgementCounts, KeyCount, PlayResult } from '../types/game';
import type { ChartVersionItem, CommentItem, RankingEntry, UserProfile } from '../types/database';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapDbChartRow(row: Record<string, unknown>, notes: ChartNote[] = []): Chart {
  const rawSong = Array.isArray(row.songs) ? row.songs[0] : row.songs;
  const rawCreator = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
  const songRow = ((rawSong ?? {}) as Record<string, unknown>);
  const creatorRow = ((rawCreator ?? {}) as Record<string, unknown>);
  const title = String(row.title ?? songRow.title ?? 'Untitled');
  const songTitle = String(songRow.title ?? title);

  // Separate direct cloud audio/MP4 media URLs from real YouTube links cleanly
  const rawChartUrl = (row.youtube_url as string | undefined) ?? undefined;
  const rawSongUrl = (songRow.youtube_url as string | undefined) ?? undefined;
  const rawDirectMedia =
    (row.media_url as string | undefined) ||
    (songRow.media_url as string | undefined) ||
    (parseDirectMediaUrl(rawChartUrl) ? rawChartUrl : undefined) ||
    (parseDirectMediaUrl(rawSongUrl) ? rawSongUrl : undefined);
  const parsedMedia = parseDirectMediaUrl(rawDirectMedia);

  const youtubeId =
    ((row.youtube_id ?? songRow.youtube_id) as string | undefined) ||
    (rawChartUrl ? extractYouTubeId(rawChartUrl) ?? undefined : undefined) ||
    (rawSongUrl ? extractYouTubeId(rawSongUrl) ?? undefined : undefined);
  const youtubeUrl = youtubeId
    ? (!parseDirectMediaUrl(rawChartUrl) && rawChartUrl) ||
      (!parseDirectMediaUrl(rawSongUrl) && rawSongUrl) ||
      buildYouTubeWatchUrl(youtubeId)
    : undefined;

  const songCover =
    resolveThumbnailUrl(songRow.cover_url as string | undefined, youtubeId || youtubeUrl) ||
    generateCoverDataUrl(songTitle, '#9B6CFF', '#00D9FF');
  const resolvedThumb =
    resolveThumbnailUrl(row.thumbnail_url as string | undefined, youtubeId || youtubeUrl) ||
    songCover;

  const creatorIsAdmin = Boolean(creatorRow.is_admin);
  const isOfficial = creatorIsAdmin || row.source === 'builtin';

  return {
    id: String(row.id),
    songId: String(row.song_id),
    song: {
      id: String(songRow.id ?? row.song_id),
      title: songTitle,
      artist: String(songRow.artist ?? 'Unknown'),
      coverUrl: songCover,
      youtubeUrl,
      youtubeId,
      mediaUrl: parsedMedia?.url,
      mediaHasVideo: parsedMedia?.hasVideo,
      durationSec: Number(songRow.duration_sec ?? Number(row.end_time_sec ?? 60) - Number(row.start_time_sec ?? 0)),
      bpm: Number(songRow.bpm ?? row.bpm ?? 120),
      tags: Array.isArray(songRow.tags) ? (songRow.tags as string[]) : [],
      createdAt: String(songRow.created_at ?? row.created_at ?? new Date().toISOString()),
    },
    creatorId: String(row.creator_id),
    creatorName: String(creatorRow.username ?? 'Creator'),
    creatorAvatarUrl: (creatorRow.avatar_url as string | undefined) ?? undefined,
    creatorIsAdmin,
    title,
    description: String(row.description ?? ''),
    difficulty: (row.difficulty as DifficultyKey) ?? 'normal',
    levelRating: Number(row.level_rating ?? 5),
    keyCount: (Number(row.key_count) as KeyCount) ?? 4,
    bpm: Number(row.bpm ?? 120),
    startTimeSec: Number(row.start_time_sec ?? 0),
    endTimeSec: Number(row.end_time_sec ?? 60),
    source: (row.source as Chart['source']) ?? 'manual',
    visibility: (row.visibility as Chart['visibility']) ?? 'public',
    version: Number(row.version ?? 1),
    thumbnailUrl: resolvedThumb,
    youtubeUrl,
    youtubeId,
    mediaUrl: parsedMedia?.url,
    mediaHasVideo: parsedMedia?.hasVideo,
    tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
    notes,
    noteCount: Number(row.note_count ?? notes.length),
    playCount: Number(row.play_count ?? 0),
    likeCount: Number(row.like_count ?? 0),
    favoriteCount: Number(row.favorite_count ?? 0),
    commentCount: Number(row.comment_count ?? 0),
    featured: Boolean(row.featured) || isOfficial,
    isOfficial,
    isVerified: isOfficial,
    isBuiltin: false,
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
  };
}

export async function fetchAllPlayableCharts(): Promise<{
  charts: Chart[];
  fromSupabase: boolean;
  error?: string;
}> {
  const localDrafts = loadDraftCharts();
  if (!isSupabaseConfigured || !supabase) {
    return { charts: [...localDrafts], fromSupabase: false };
  }

  try {
    const { data, error } = await supabase
      .from('charts')
      .select(
        '*, songs!charts_song_id_fkey(*), profiles!charts_creator_id_fkey(username, avatar_url, is_admin)'
      )
      .order('created_at', { ascending: false })
      .limit(160);

    if (error) {
      return {
        charts: [...localDrafts],
        fromSupabase: false,
        error: `곡 목록을 불러오지 못했습니다: ${error.message}`,
      };
    }

    const remoteCharts = (data ?? []).map((row) => mapDbChartRow(row as Record<string, unknown>, []));
    return { charts: remoteCharts, fromSupabase: true };
  } catch (err) {
    return {
      charts: [...localDrafts],
      fromSupabase: false,
      error: err instanceof Error ? err.message : '네트워크 오류',
    };
  }
}

export async function fetchCreatorStudioCharts(userId: string): Promise<{
  charts: Chart[];
  error?: string;
}> {
  if (!isSupabaseConfigured || !supabase || !UUID_RE.test(userId)) {
    return { charts: [] };
  }
  try {
    const { data, error } = await supabase
      .from('charts')
      .select(
        '*, songs!charts_song_id_fkey(*), profiles!charts_creator_id_fkey(username, avatar_url, is_admin)'
      )
      .eq('creator_id', userId)
      .order('updated_at', { ascending: false })
      .limit(200);

    if (error) {
      return { charts: [], error: `내 게시물을 불러오지 못했습니다: ${error.message}` };
    }

    return {
      charts: (data ?? []).map((row) => mapDbChartRow(row as Record<string, unknown>, [])),
    };
  } catch (err) {
    return {
      charts: [],
      error: err instanceof Error ? err.message : '네트워크 오류',
    };
  }
}

export async function updatePublishedChartMetadata(
  chartId: string,
  userId: string,
  patch: {
    title: string;
    description: string;
    difficulty: DifficultyKey;
    levelRating: number;
    keyCount?: KeyCount;
    visibility: Chart['visibility'];
    thumbnailUrl?: string;
    tags: string[];
  }
): Promise<Chart> {
  if (!isSupabaseConfigured || !supabase || !UUID_RE.test(chartId)) {
    throw new Error('수정할 수 없는 커뮤니티 게시물입니다.');
  }

  const normalizedThumb = patch.thumbnailUrl
    ? resolveThumbnailUrl(patch.thumbnailUrl) || patch.thumbnailUrl
    : undefined;

  // Primary path: server-verified JWT + owner/admin check (immune to PostgREST RLS recursion on public.charts)
  const token = await supabase.auth.getSession().then((r) => r.data.session?.access_token ?? null);
  let updatedViaServer = false;
  if (token) {
    try {
      await updateServerChart(
        chartId,
        {
          title: patch.title.trim(),
          description: patch.description.trim(),
          difficulty: patch.difficulty,
          levelRating: Math.max(1, Math.min(20, Math.round(patch.levelRating || 5))),
          keyCount: patch.keyCount,
          visibility: patch.visibility,
          thumbnailUrl: normalizedThumb !== undefined ? normalizedThumb || null : undefined,
          tags: patch.tags,
        },
        token
      );
      updatedViaServer = true;
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const code = (err as { code?: string })?.code;
      if (status && status !== 503 && status !== 404 && code !== 'SUPABASE_SERVER_UNCONFIGURED') {
        throw err;
      }
    }
  }

  if (!updatedViaServer) {
    const updateBody: Record<string, unknown> = {
      title: patch.title.trim(),
      description: patch.description.trim(),
      difficulty: patch.difficulty,
      level_rating: Math.max(1, Math.min(20, Math.round(patch.levelRating || 5))),
      visibility: patch.visibility,
      tags: patch.tags,
      updated_at: new Date().toISOString(),
    };
    if (patch.keyCount) updateBody.key_count = patch.keyCount;
    if (normalizedThumb !== undefined) updateBody.thumbnail_url = normalizedThumb || null;

    const { error } = await supabase
      .from('charts')
      .update(updateBody)
      .eq('id', chartId)
      .eq('creator_id', userId);

    if (error) throw new Error(`게시물 정보 수정 실패: ${error.message}`);
  }

  const refreshed = await fetchChartWithNotes(chartId);
  if (!refreshed) throw new Error('수정된 게시물을 다시 불러오지 못했습니다.');
  return refreshed;
}

export async function fetchChartWithNotes(chartId: string): Promise<Chart | null> {
  const draft = loadDraftCharts().find((c) => c.id === chartId);
  if (draft) return draft;

  if (!isSupabaseConfigured || !supabase || !UUID_RE.test(chartId)) return null;

  const [{ data: chartRow, error: chartErr }, { data: noteRows }] = await Promise.all([
    supabase
      .from('charts')
      .select(
        '*, songs!charts_song_id_fkey(*), profiles!charts_creator_id_fkey(username, avatar_url, is_admin)'
      )
      .eq('id', chartId)
      .maybeSingle(),
    supabase.from('chart_notes').select('*').eq('chart_id', chartId).order('time_ms', { ascending: true }),
  ]);

  if (chartErr) {
    console.error('[BEATVERSE] fetchChartWithNotes error:', chartErr.message);
    return null;
  }
  if (!chartRow) return null;
  const notes: ChartNote[] = (noteRows ?? []).map((n: Record<string, unknown>) => ({
    id: String(n.id),
    lane: Number(n.lane),
    timeMs: Number(n.time_ms),
    durationMs: Number(n.duration_ms),
    type: n.note_type === 'hold' ? 'hold' : 'tap',
    accent: Boolean(n.accent),
  }));
  return mapDbChartRow(chartRow as Record<string, unknown>, notes);
}

export async function publishChartToSupabase(
  chart: Chart,
  userId: string,
  versionSummary = '최초 게시'
): Promise<Chart> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('커뮤니티 게시는 Supabase 연결 및 로그인 후 이용할 수 있습니다.');
  }

  const normalizedThumbnail =
    resolveThumbnailUrl(chart.thumbnailUrl, chart.youtubeId || chart.youtubeUrl) || null;
  const resolvedMediaUrl = chart.mediaUrl || chart.song?.mediaUrl;
  const resolvedMediaHasVideo = Boolean(chart.mediaHasVideo ?? chart.song?.mediaHasVideo);
  const persistedMediaOrYoutubeUrl = resolvedMediaUrl
    ? encodeDirectMediaUrl(resolvedMediaUrl, resolvedMediaHasVideo)
    : chart.youtubeUrl || null;
  const persistedYoutubeId =
    chart.youtubeId ||
    (chart.youtubeUrl ? extractYouTubeId(chart.youtubeUrl) ?? null : null) ||
    chart.song?.youtubeId ||
    null;

  // Update existing published UUID chart with version snapshot
  if (UUID_RE.test(chart.id)) {
    const token = await supabase.auth.getSession().then((r) => r.data.session?.access_token ?? null);
    let updatedViaServer = false;

    // Primary path: server-verified PATCH /api/charts/:id (bypasses recursive RLS WITH CHECK safely)
    if (token) {
      try {
        await updateServerChart(
          chart.id,
          {
            title: chart.title,
            description: chart.description,
            difficulty: chart.difficulty,
            levelRating: chart.levelRating,
            keyCount: chart.keyCount,
            bpm: chart.bpm,
            startTimeSec: chart.startTimeSec,
            endTimeSec: chart.endTimeSec,
            visibility: chart.visibility,
            thumbnailUrl: normalizedThumbnail,
            youtubeUrl: persistedMediaOrYoutubeUrl,
            youtubeId: persistedYoutubeId,
            tags: chart.tags,
            notes: chart.notes,
            versionSummary,
          },
          token
        );
        updatedViaServer = true;
      } catch (err) {
        const status = (err as { status?: number })?.status;
        const code = (err as { code?: string })?.code;
        if (status && status !== 503 && status !== 404 && code !== 'SUPABASE_SERVER_UNCONFIGURED') {
          throw err;
        }
      }
    }

    if (!updatedViaServer) {
      const nextVersion = (chart.version || 1) + 1;
      const { error: uErr } = await supabase
        .from('charts')
        .update({
          title: chart.title,
          description: chart.description,
          difficulty: chart.difficulty,
          level_rating: chart.levelRating,
          key_count: chart.keyCount,
          bpm: chart.bpm,
          start_time_sec: chart.startTimeSec,
          end_time_sec: chart.endTimeSec,
          visibility: chart.visibility,
          thumbnail_url: normalizedThumbnail,
          youtube_url: persistedMediaOrYoutubeUrl,
          youtube_id: persistedYoutubeId,
          tags: chart.tags,
          note_count: chart.notes.length,
          version: nextVersion,
          updated_at: new Date().toISOString(),
        })
        .eq('id', chart.id)
        .eq('creator_id', userId);
      if (uErr) throw new Error(`맵 수정 실패: ${uErr.message}`);

      await supabase.from('chart_notes').delete().eq('chart_id', chart.id);
      if (chart.notes.length > 0) {
        const notePayload = chart.notes.map((n) => ({
          chart_id: chart.id,
          lane: n.lane,
          time_ms: Math.round(n.timeMs),
          duration_ms: Math.round(n.durationMs),
          note_type: n.type,
          accent: Boolean(n.accent),
        }));
        const { error: nErr } = await supabase.from('chart_notes').insert(notePayload);
        if (nErr) throw new Error(`노트 저장 실패: ${nErr.message}`);
      }

      await supabase.from('chart_versions').insert({
        chart_id: chart.id,
        version: nextVersion,
        summary: versionSummary,
        notes_snapshot: chart.notes,
        note_count: chart.notes.length,
        created_by: userId,
      });
    }

    const refreshed = await fetchChartWithNotes(chart.id);
    if (!refreshed) throw new Error('수정된 맵을 다시 불러오지 못했습니다.');
    return refreshed;
  }

  // Reuse existing parent song if valid UUID (e.g. adding a new difficulty sheet to an existing song!)
  let targetSongRow: Record<string, unknown> | null = null;
  if (UUID_RE.test(chart.songId)) {
    const { data: existingSong } = await supabase
      .from('songs')
      .select('*')
      .eq('id', chart.songId)
      .maybeSingle();
    if (existingSong) {
      targetSongRow = existingSong as Record<string, unknown>;
    }
  }

  if (!targetSongRow) {
    const resolvedSongTitle = (chart.song?.title || '').trim() || chart.title;
    const songCover =
      normalizedThumbnail ||
      resolveThumbnailUrl(chart.song?.coverUrl, chart.youtubeId || chart.youtubeUrl) ||
      null;
    const { data: insertedSong, error: sErr } = await supabase
      .from('songs')
      .insert({
        title: resolvedSongTitle,
        artist: chart.song?.artist || 'Unknown Artist',
        cover_url: songCover,
        youtube_url: persistedMediaOrYoutubeUrl,
        youtube_id: persistedYoutubeId,
        duration_sec: Math.max(5, chart.endTimeSec - chart.startTimeSec),
        bpm: chart.bpm,
        tags: chart.tags,
        created_by: userId,
      })
      .select()
      .single();
    if (sErr || !insertedSong) throw new Error(`곡 정보 생성 실패: ${sErr?.message}`);
    targetSongRow = insertedSong as Record<string, unknown>;
  }

  const songRow = targetSongRow;
  const inheritedThumbnail =
    normalizedThumbnail ||
    resolveThumbnailUrl(
      songRow.cover_url as string | undefined,
      (chart.youtubeId || chart.youtubeUrl || songRow.youtube_id || songRow.youtube_url) as
        | string
        | undefined
    ) ||
    null;

  const { data: chartRow, error: cErr } = await supabase
    .from('charts')
    .insert({
      song_id: songRow.id,
      creator_id: userId,
      title: chart.title,
      description: chart.description,
      difficulty: chart.difficulty,
      level_rating: chart.levelRating,
      key_count: chart.keyCount,
      bpm: chart.bpm,
      start_time_sec: chart.startTimeSec,
      end_time_sec: chart.endTimeSec,
      source: chart.source === 'builtin' ? 'manual' : chart.source,
      visibility: chart.visibility,
      version: 1,
      thumbnail_url: inheritedThumbnail,
      youtube_url: persistedMediaOrYoutubeUrl || (songRow.youtube_url as string | null) || null,
      youtube_id: persistedYoutubeId || (songRow.youtube_id as string | null) || null,
      tags: chart.tags,
      note_count: chart.notes.length,
    })
    .select()
    .single();
  if (cErr || !chartRow) throw new Error(`맵 생성 실패: ${cErr?.message}`);

  if (chart.notes.length > 0) {
    const notePayload = chart.notes.map((n) => ({
      chart_id: chartRow.id,
      lane: n.lane,
      time_ms: Math.round(n.timeMs),
      duration_ms: Math.round(n.durationMs),
      note_type: n.type,
      accent: Boolean(n.accent),
    }));
    const { error: nErr } = await supabase.from('chart_notes').insert(notePayload);
    if (nErr) throw new Error(`노트 저장 실패: ${nErr.message}`);
  }

  await supabase.from('chart_versions').insert({
    chart_id: chartRow.id,
    version: 1,
    summary: versionSummary,
    notes_snapshot: chart.notes,
    note_count: chart.notes.length,
    created_by: userId,
  });

  // Reload full joined chart; fall back cleanly to inserted row if join fetch hiccups
  const published = await fetchChartWithNotes(chartRow.id);
  if (published) return published;
  return mapDbChartRow(
    {
      ...(chartRow as Record<string, unknown>),
      songs: songRow,
      profiles: {
        username: chart.creatorName || 'Creator',
        avatar_url: chart.creatorAvatarUrl ?? null,
        is_admin: Boolean(chart.creatorIsAdmin || chart.isOfficial),
      },
    },
    chart.notes
  );
}

export async function deletePublishedChart(
  chartId: string,
  accessToken?: string | null
): Promise<void> {
  if (!isSupabaseConfigured || !supabase || !UUID_RE.test(chartId)) return;

  const token =
    accessToken ??
    (await supabase.auth.getSession().then((r) => r.data.session?.access_token ?? null));

  // Primary path: server-verified JWT + owner/admin check
  if (token) {
    try {
      await deleteServerChart(chartId, token);
      return;
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const code = (err as { code?: string })?.code;
      // If server explicitly rejected (401/403/404), NEVER bypass!
      if (status && status !== 503 && code !== 'SUPABASE_SERVER_UNCONFIGURED') {
        throw err;
      }
    }
  }

  // Fallback path: direct Supabase RLS-protected delete (verifies >= 1 row actually deleted)
  const { data, error } = await supabase
    .from('charts')
    .delete()
    .eq('id', chartId)
    .select('id');
  if (error) throw new Error(`맵 삭제 실패: ${error.message}`);
  if (!data || data.length === 0) {
    throw new Error('이 맵을 삭제할 권한이 없습니다. 제작자 본인 또는 관리자만 삭제할 수 있습니다.');
  }
}

export async function fetchChartVersions(
  chartId: string,
  includeSnapshots = false
): Promise<ChartVersionItem[]> {
  if (!isSupabaseConfigured || !supabase || !UUID_RE.test(chartId)) return [];
  const cols = includeSnapshots
    ? 'id, chart_id, version, summary, note_count, notes_snapshot, created_at'
    : 'id, chart_id, version, summary, note_count, created_at';
  const { data } = await supabase
    .from('chart_versions')
    .select(cols)
    .eq('chart_id', chartId)
    .order('version', { ascending: false });
  return ((data ?? []) as unknown as Record<string, unknown>[]).map((r) => {
    let parsedNotes: ChartNote[] | undefined;
    if (includeSnapshots && Array.isArray(r.notes_snapshot)) {
      parsedNotes = (r.notes_snapshot as Record<string, unknown>[]).map((n, idx) => ({
        id: String(n.id || `v_${r.version}_${idx}`),
        lane: Number(n.lane ?? 0),
        timeMs: Number(n.timeMs ?? n.time_ms ?? 0),
        durationMs: Number(n.durationMs ?? n.duration_ms ?? 0),
        type: (n.type ?? n.note_type) === 'hold' ? 'hold' : 'tap',
        accent: Boolean(n.accent),
      }));
    }
    return {
      id: String(r.id),
      chartId: String(r.chart_id),
      version: Number(r.version),
      summary: String(r.summary),
      noteCount: Number(r.note_count),
      createdAt: String(r.created_at),
      notesSnapshot: parsedNotes,
    };
  });
}

export function buildTestPlayResult(params: {
  chart: Chart;
  counts: JudgementCounts;
  maxCombo: number;
  durationPlayedSec: number;
  failed?: boolean;
  progressRatio?: number;
  timingStats?: {
    avgAbsErrorMs: number;
    meanSignedErrorMs?: number;
    unstableRate?: number;
    hitTimeline?: PlayResult['hitTimeline'];
    fastCount: number;
    lateCount: number;
  };
}): PlayResult {
  const {
    chart,
    counts,
    maxCombo,
    durationPlayedSec,
    failed = false,
    progressRatio = 1,
    timingStats,
  } = params;
  const totalJudgements = counts.PERFECT + counts.GOOD + counts.OFFBEAT + counts.MISS;
  const accuracy = calculateAccuracy(counts);
  const cleared = !failed && isChartCleared(accuracy);
  const grade = calculateGrade(accuracy, cleared);
  const fullCombo = !failed && counts.MISS === 0 && totalJudgements > 0;
  const allPerfect = fullCombo && counts.GOOD === 0 && counts.OFFBEAT === 0;

  return {
    id: uid('testplay'),
    chartId: chart.id,
    songId: chart.songId,
    chartTitle: chart.title,
    artist: chart.song?.artist || 'BEATVERSE',
    difficulty: chart.difficulty,
    keyCount: chart.keyCount,
    score: 0,
    maxScore: 1_000_000,
    accuracy,
    grade: failed ? 'F' : grade,
    maxCombo,
    totalJudgements,
    counts,
    cleared,
    failed,
    progressRatio,
    fullCombo,
    allPerfect,
    durationPlayedSec,
    source: chart.source,
    xpEarned: 0,
    xpBreakdown: [],
    previousBestScore: null,
    isNewBest: false,
    levelBefore: 1,
    levelAfter: 1,
    unlockedSkins: [],
    unlockedAchievements: [],
    verifiedByServer: false,
    isTestPlay: true,
    avgAbsErrorMs: timingStats?.avgAbsErrorMs,
    meanSignedErrorMs: timingStats?.meanSignedErrorMs,
    unstableRate: timingStats?.unstableRate,
    hitTimeline: timingStats?.hitTimeline,
    fastCount: timingStats?.fastCount,
    lateCount: timingStats?.lateCount,
    playedAt: new Date().toISOString(),
  };
}

function compactTimelineForStorage(
  points?: PlayResult['hitTimeline']
): PlayResult['hitTimeline'] | undefined {
  if (!points || points.length === 0) return undefined;
  if (points.length <= 96) return points;
  const step = points.length / 96;
  const out: NonNullable<PlayResult['hitTimeline']> = [];
  for (let i = 0; i < 96; i++) {
    out.push(points[Math.min(points.length - 1, Math.floor(i * step))]);
  }
  return out;
}

export async function recordPlayResult(params: {
  chart: Chart;
  counts: JudgementCounts;
  maxCombo: number;
  durationPlayedSec: number;
  userId: string | null;
  failed?: boolean;
  progressRatio?: number;
  isTestPlay?: boolean;
  timingStats?: {
    avgAbsErrorMs: number;
    meanSignedErrorMs?: number;
    unstableRate?: number;
    hitTimeline?: PlayResult['hitTimeline'];
    fastCount: number;
    lateCount: number;
  };
}): Promise<{ result: PlayResult; newLocalXp?: number; newLocalAchievements?: string[] }> {
  if (params.isTestPlay) {
    return { result: buildTestPlayResult(params) };
  }
  const {
    chart,
    counts,
    maxCombo,
    durationPlayedSec,
    userId,
    failed = false,
    progressRatio = 1,
    timingStats,
  } = params;
  const totalJudgements = counts.PERFECT + counts.GOOD + counts.OFFBEAT + counts.MISS;
  const chartTotalJudgements = Math.max(totalJudgements, countTotalJudgements(chart.notes));
  const unplayedMisses = failed ? Math.max(0, chartTotalJudgements - totalJudgements) : 0;
  const accuracy = calculateAccuracy(counts);
  const score = calculateScore(counts, failed ? chartTotalJudgements : totalJudgements, maxCombo);
  const cleared = !failed && isChartCleared(accuracy);
  const grade = calculateGrade(accuracy, cleared);
  const fullCombo = !failed && counts.MISS === 0 && totalJudgements > 0;
  const allPerfect = fullCombo && counts.GOOD === 0 && counts.OFFBEAT === 0;

  // Authenticated Supabase path: SERVER-VERIFIED RPC!
  if (isSupabaseConfigured && supabase && userId) {
    // On STAGE OUT, include remaining unplayed notes as misses in RPC so failing early can never spoof CLEAR!
    const rpcMiss = counts.MISS + unplayedMisses;
    const { data, error } = await supabase.rpc('submit_play_record', {
      p_chart_id: chart.id,
      p_song_id: chart.songId,
      p_difficulty: chart.difficulty,
      p_key_count: chart.keyCount,
      p_perfect: counts.PERFECT,
      p_good: counts.GOOD,
      p_offbeat: counts.OFFBEAT,
      p_miss: rpcMiss,
      p_max_combo: maxCombo,
      p_duration_played_sec: Math.round(durationPlayedSec * 100) / 100,
      p_source: chart.source,
    });

    if (!error && data) {
      const server = data as Record<string, unknown>;
      const prevBest = server.previousBestScore === null ? null : Number(server.previousBestScore);
      const serverScore = Number(server.score ?? score);
      const result: PlayResult = {
        id: String(server.id ?? uid('play')),
        chartId: chart.id,
        songId: chart.songId,
        chartTitle: chart.title,
        artist: chart.song?.artist || 'BEATVERSE',
        difficulty: chart.difficulty,
        keyCount: chart.keyCount,
        score: serverScore,
        maxScore: 1_000_000,
        accuracy: failed ? accuracy : Number(server.accuracy ?? accuracy),
        grade: failed ? 'F' : ((server.grade as PlayResult['grade']) ?? grade),
        maxCombo,
        totalJudgements,
        counts,
        cleared: failed ? false : Boolean(server.cleared ?? cleared),
        failed,
        progressRatio,
        fullCombo: failed ? false : Boolean(server.fullCombo ?? fullCombo),
        allPerfect: failed ? false : allPerfect,
        durationPlayedSec,
        source: chart.source,
        xpEarned: Number(server.xpEarned ?? 0),
        xpBreakdown: [{ label: failed ? '도전 경험치 (아웃)' : '서버 검증 경험치 합계', amount: Number(server.xpEarned ?? 0) }],
        previousBestScore: prevBest,
        isNewBest: !failed && serverScore > 0 && (prevBest === null || serverScore > prevBest),
        levelBefore: Number(server.levelBefore ?? 1),
        levelAfter: Number(server.levelAfter ?? 1),
        unlockedSkins: Array.isArray(server.unlockedSkins) ? (server.unlockedSkins as string[]) : [],
        unlockedAchievements: Array.isArray(server.unlockedAchievements)
          ? (server.unlockedAchievements as string[])
          : [],
        verifiedByServer: true,
        avgAbsErrorMs: timingStats?.avgAbsErrorMs,
        meanSignedErrorMs: timingStats?.meanSignedErrorMs,
        unstableRate: timingStats?.unstableRate,
        hitTimeline: timingStats?.hitTimeline,
        fastCount: timingStats?.fastCount,
        lateCount: timingStats?.lateCount,
        playedAt: new Date().toISOString(),
      };
      appendLocalRecord({
        ...result,
        hitTimeline: compactTimelineForStorage(result.hitTimeline),
      });
      return { result };
    }
  }

  // Honest Local Mode calculation (clearly marked verifiedByServer: false)
  const localRecords = loadLocalRecords();
  const prevBest = localRecords
    .filter((r) => r.chartId === chart.id)
    .reduce<number | null>((m, r) => (m === null || r.score > m ? r.score : m), null);
  const recentSameChartPlaysLast10Min = localRecords.filter(
    (r) => r.chartId === chart.id && Date.now() - new Date(r.playedAt).getTime() < 600000
  ).length;
  const isFirstSongClear = !localRecords.some((r) => r.songId === chart.songId && r.cleared);
  const isFirstDifficultyClear = !localRecords.some(
    (r) => r.difficulty === chart.difficulty && r.cleared
  );

  const xpCalc = calculatePlayXp({
    score,
    maxScore: 1_000_000,
    accuracy,
    cleared,
    difficulty: chart.difficulty,
    durationPlayedSec,
    isFirstSongClear,
    isFirstDifficultyClear,
    recentSameChartPlaysLast10Min,
    totalJudgements,
    actualInputs: counts.PERFECT + counts.GOOD + counts.OFFBEAT,
  });

  const beforeXp = loadLocalTotalXp();
  const beforeLvl = getLevelStateFromTotalXp(beforeXp).level;
  const prevCumCombo = loadLocalCumulativeCombo();
  const nextCumCombo = prevCumCombo + maxCombo;
  saveLocalCumulativeCombo(nextCumCombo);

  const existingAch = loadLocalAchievements();
  const clearedEasyIds = Array.from(
    new Set([
      ...localRecords.filter((r) => r.difficulty === 'easy' && r.cleared).map((r) => r.chartId),
      ...(chart.difficulty === 'easy' && cleared ? [chart.id] : []),
    ])
  );

  const provisional: PlayResult = {
    id: uid('lplay'),
    chartId: chart.id,
    songId: chart.songId,
    chartTitle: chart.title,
    artist: chart.song?.artist || 'BEATVERSE',
    difficulty: chart.difficulty,
    keyCount: chart.keyCount,
    score,
    maxScore: 1_000_000,
    accuracy,
    grade,
    maxCombo,
    totalJudgements,
    counts,
    cleared,
    failed,
    progressRatio,
    fullCombo,
    allPerfect,
    durationPlayedSec,
    source: chart.source,
    xpEarned: xpCalc.totalXp,
    xpBreakdown: xpCalc.breakdown,
    previousBestScore: prevBest,
    isNewBest: !failed && score > 0 && (prevBest === null || score > prevBest),
    levelBefore: beforeLvl,
    levelAfter: beforeLvl,
    unlockedSkins: [],
    unlockedAchievements: [],
    verifiedByServer: false,
    avgAbsErrorMs: timingStats?.avgAbsErrorMs,
    meanSignedErrorMs: timingStats?.meanSignedErrorMs,
    unstableRate: timingStats?.unstableRate,
    hitTimeline: timingStats?.hitTimeline,
    fastCount: timingStats?.fastCount,
    lateCount: timingStats?.lateCount,
    playedAt: new Date().toISOString(),
  };

  const newAch = evaluateNewAchievements({
    result: provisional,
    existingIds: existingAch,
    clearedEasyBuiltinIds: clearedEasyIds,
    requiredEasyBuiltinIds: getRequiredEasyBuiltinChartIds(),
    cumulativeComboCount: nextCumCombo,
    publishedChartsCount: 0,
  });
  const achXp = newAch.reduce((s, a) => s + a.xpReward, 0);
  if (achXp > 0) {
    provisional.xpBreakdown.push({ label: `업적 달성 (${newAch.length}건)`, amount: achXp });
  }
  const afterXp = beforeXp + xpCalc.totalXp + achXp;
  const afterLvl = getLevelStateFromTotalXp(afterXp).level;
  const beforeSkins = new Set(getUnlockedSkinIds(beforeLvl));
  const newSkins = getUnlockedSkinIds(afterLvl).filter((id) => !beforeSkins.has(id));
  const mergedAch = Array.from(new Set([...existingAch, ...newAch.map((a) => a.id)]));

  provisional.xpEarned = xpCalc.totalXp + achXp;
  provisional.levelAfter = afterLvl;
  provisional.unlockedSkins = newSkins;
  provisional.unlockedAchievements = newAch.map((a) => a.id);

  saveLocalTotalXp(afterXp);
  saveLocalAchievements(mergedAch);
  appendLocalRecord({
    ...provisional,
    hitTimeline: compactTimelineForStorage(provisional.hitTimeline),
  });

  return { result: provisional, newLocalXp: afterXp, newLocalAchievements: mergedAch };
}

export async function fetchRecentPlayRecords(
  userId: string | null,
  charts: Chart[] = []
): Promise<PlayResult[]> {
  const local = loadLocalRecords();
  if (!isSupabaseConfigured || !supabase || !userId) {
    return local;
  }

  try {
    const { data, error } = await supabase
      .from('play_records')
      .select('*')
      .eq('user_id', userId)
      .order('played_at', { ascending: false })
      .limit(40);

    if (error || !data) return local;

    const chartMap = new Map<string, Chart>();
    for (const c of charts) chartMap.set(c.id, c);

    const remote: PlayResult[] = data
      .filter((r: Record<string, unknown>) => {
        const cid = String(r.chart_id ?? '');
        const sid = String(r.song_id ?? '');
        return r.source !== 'builtin' && !isLegacyBuiltinId(cid) && !isLegacyBuiltinId(sid);
      })
      .map((r: Record<string, unknown>) => {
      const cid = String(r.chart_id);
      const matched = chartMap.get(cid);
      const perfect = Number(r.perfect_count ?? 0);
      const good = Number(r.good_count ?? 0);
      const offbeat = Number(r.offbeat_count ?? 0);
      const miss = Number(r.miss_count ?? 0);
      const total = perfect + good + offbeat + miss;
      const fc = Boolean(r.full_combo);
      return {
        id: String(r.id),
        chartId: cid,
        songId: String(r.song_id ?? matched?.songId ?? cid),
        chartTitle: matched?.title ?? '플레이한 맵',
        artist: matched?.song?.artist ?? matched?.creatorName ?? 'BEATVERSE',
        difficulty: (r.difficulty as DifficultyKey) ?? 'normal',
        keyCount: (Number(r.key_count ?? 4) as KeyCount) || 4,
        score: Number(r.score ?? 0),
        maxScore: 1_000_000,
        accuracy: Number(r.accuracy ?? 0),
        grade: (r.grade as PlayResult['grade']) ?? 'C',
        maxCombo: Number(r.max_combo ?? 0),
        totalJudgements: total,
        counts: { PERFECT: perfect, GOOD: good, OFFBEAT: offbeat, MISS: miss },
        cleared: Boolean(r.cleared),
        fullCombo: fc,
        allPerfect: fc && good === 0 && offbeat === 0 && total > 0,
        durationPlayedSec: Number(r.duration_played_sec ?? 0),
        source: (r.source as Chart['source']) ?? 'manual',
        xpEarned: Number(r.xp_earned ?? 0),
        xpBreakdown: [],
        previousBestScore: null,
        isNewBest: false,
        levelBefore: 1,
        levelAfter: 1,
        unlockedSkins: [],
        unlockedAchievements: [],
        verifiedByServer: true,
        playedAt: String(r.played_at ?? new Date().toISOString()),
      };
    });

    const seen = new Set(remote.map((r) => r.id));
    const merged = [...remote, ...local.filter((l) => !seen.has(l.id))];
    merged.sort((a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime());
    return merged.slice(0, 60);
  } catch {
    return local;
  }
}

export async function toggleChartLike(chartId: string, userId: string | null): Promise<boolean> {
  if (isSupabaseConfigured && supabase && userId && UUID_RE.test(chartId)) {
    const { data: existing } = await supabase
      .from('likes')
      .select('chart_id')
      .eq('user_id', userId)
      .eq('chart_id', chartId)
      .maybeSingle();
    if (existing) {
      await supabase.from('likes').delete().eq('user_id', userId).eq('chart_id', chartId);
      return false;
    }
    await supabase.from('likes').insert({ user_id: userId, chart_id: chartId });
    return true;
  }
  return toggleLocalLike(chartId).includes(chartId);
}

export async function toggleChartFavorite(chartId: string, userId: string | null): Promise<boolean> {
  if (isSupabaseConfigured && supabase && userId && UUID_RE.test(chartId)) {
    const { data: existing } = await supabase
      .from('favorites')
      .select('chart_id')
      .eq('user_id', userId)
      .eq('chart_id', chartId)
      .maybeSingle();
    if (existing) {
      await supabase.from('favorites').delete().eq('user_id', userId).eq('chart_id', chartId);
      return false;
    }
    await supabase.from('favorites').insert({ user_id: userId, chart_id: chartId });
    return true;
  }
  return toggleLocalFavorite(chartId).includes(chartId);
}

export async function getUserLikesAndFavorites(userId: string | null): Promise<{
  likes: string[];
  favorites: string[];
}> {
  if (isSupabaseConfigured && supabase && userId) {
    const [{ data: l }, { data: f }] = await Promise.all([
      supabase.from('likes').select('chart_id').eq('user_id', userId),
      supabase.from('favorites').select('chart_id').eq('user_id', userId),
    ]);
    return {
      likes: Array.from(new Set([...(l ?? []).map((x: { chart_id: string }) => x.chart_id), ...loadLocalLikes()])),
      favorites: Array.from(
        new Set([...(f ?? []).map((x: { chart_id: string }) => x.chart_id), ...loadLocalFavorites()])
      ),
    };
  }
  return { likes: loadLocalLikes(), favorites: loadLocalFavorites() };
}

export async function fetchComments(chartId: string): Promise<CommentItem[]> {
  if (!isSupabaseConfigured || !supabase || !UUID_RE.test(chartId)) return [];
  const { data } = await supabase
    .from('comments')
    .select('id, chart_id, user_id, content, created_at, profiles!comments_user_id_fkey(username, avatar_url)')
    .eq('chart_id', chartId)
    .order('created_at', { ascending: false })
    .limit(80);
  return (data ?? []).map((r: Record<string, unknown>) => {
    const rawP = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
    const p = (rawP ?? {}) as Record<string, unknown>;
    return {
      id: String(r.id),
      chartId: String(r.chart_id),
      userId: String(r.user_id),
      username: String(p.username ?? 'User'),
      avatarUrl: (p.avatar_url as string | null) ?? null,
      content: String(r.content),
      createdAt: String(r.created_at),
    };
  });
}

export async function addComment(chartId: string, userId: string, content: string): Promise<void> {
  if (!isSupabaseConfigured || !supabase || !UUID_RE.test(chartId)) {
    throw new Error('댓글 작성은 Supabase에 게시된 커뮤니티 맵에서 로그인 후 이용할 수 있습니다.');
  }
  const { error } = await supabase.from('comments').insert({
    chart_id: chartId,
    user_id: userId,
    content: content.trim(),
  });
  if (error) {
    if (/row-level security/i.test(error.message)) {
      throw new Error('계정 정지 상태이거나 권한이 없어 댓글을 작성할 수 없습니다.');
    }
    throw new Error(`댓글 등록 실패: ${error.message}`);
  }
}

export async function deleteOwnComment(commentId: string): Promise<void> {
  if (!isSupabaseConfigured || !supabase || !UUID_RE.test(commentId)) return;
  const { error } = await supabase.from('comments').delete().eq('id', commentId);
  if (error) throw new Error(`댓글 삭제 실패: ${error.message}`);
}

export async function submitReport(
  chartId: string,
  userId: string,
  reason: 'inappropriate' | 'copyright' | 'broken_chart' | 'spam' | 'other',
  details: string
): Promise<void> {
  if (!isSupabaseConfigured || !supabase || !UUID_RE.test(chartId)) {
    throw new Error('신고 기능은 Supabase에 연결된 커뮤니티 맵에서 로그인 후 이용할 수 있습니다.');
  }
  const { error } = await supabase.from('reports').insert({
    chart_id: chartId,
    reporter_id: userId,
    reason,
    details: details.trim(),
  });
  if (error) throw new Error(`신고 접수 실패: ${error.message}`);
}

export async function fetchCreatorProfile(userId: string): Promise<UserProfile | null> {
  if (!isSupabaseConfigured || !supabase || !UUID_RE.test(userId)) return null;
  const { data: p, error } = await supabase
    .from('profiles')
    .select('id, username, avatar_url, bio, level, total_xp, total_plays, total_clears, best_score, average_accuracy, max_combo_ever, created_at')
    .eq('id', userId)
    .maybeSingle();
  if (error || !p) return null;
  const lvl = getLevelStateFromTotalXp(Number(p.total_xp) || 0);
  return {
    id: String(p.id),
    username: String(p.username),
    avatarUrl: (p.avatar_url as string | null) ?? null,
    bio: (p.bio as string | null) ?? null,
    level: lvl.level,
    totalXp: Number(p.total_xp) || 0,
    currentXp: lvl.currentXp,
    xpToNextLevel: lvl.xpToNextLevel,
    totalPlays: Number(p.total_plays) || 0,
    totalClears: Number(p.total_clears) || 0,
    bestScore: Number(p.best_score) || 0,
    averageAccuracy: Number(p.average_accuracy) || 0,
    maxComboEver: Number(p.max_combo_ever) || 0,
    unlockedSkinsCount: getUnlockedSkinIds(lvl.level).length,
    createdAt: String(p.created_at),
    isLocalGuest: false,
  };
}

export async function fetchRankings(
  category: 'level' | 'xp' | 'score' | 'accuracy' | 'creator'
): Promise<{ entries: RankingEntry[]; connected: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { entries: [], connected: false };
  }

  try {
    if (category === 'creator') {
      const { data: charts, error } = await supabase
        .from('charts')
        .select('creator_id, like_count, profiles!charts_creator_id_fkey(username, avatar_url, level, total_xp, best_score, average_accuracy)')
        .eq('visibility', 'public')
        .eq('is_hidden', false);
      if (error) return { entries: [], connected: true, error: error.message };

      const agg = new Map<string, RankingEntry>();
      for (const row of charts ?? []) {
        const r = row as Record<string, unknown>;
        const cid = String(r.creator_id);
        const rawP = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
        const p = (rawP ?? {}) as Record<string, unknown>;
        const prev = agg.get(cid) ?? {
          rank: 0,
          userId: cid,
          username: String(p.username ?? 'Creator'),
          avatarUrl: (p.avatar_url as string | null) ?? null,
          level: Number(p.level ?? 1),
          totalXp: Number(p.total_xp ?? 0),
          bestScore: Number(p.best_score ?? 0),
          averageAccuracy: Number(p.average_accuracy ?? 0),
          publishedCharts: 0,
          totalLikesReceived: 0,
          value: 0,
        };
        prev.publishedCharts += 1;
        prev.totalLikesReceived += Number(r.like_count ?? 0);
        prev.value = prev.totalLikesReceived;
        agg.set(cid, prev);
      }

      const sorted = Array.from(agg.values())
        .sort((a, b) => b.totalLikesReceived - a.totalLikesReceived || b.publishedCharts - a.publishedCharts)
        .slice(0, 50)
        .map((e, i) => ({ ...e, rank: i + 1 }));
      return { entries: sorted, connected: true };
    }

    const orderCol =
      category === 'level'
        ? 'level'
        : category === 'xp'
          ? 'total_xp'
          : category === 'score'
            ? 'best_score'
            : 'average_accuracy';

    const { data, error } = await supabase
      .from('profiles')
      .select('id, username, avatar_url, level, total_xp, best_score, average_accuracy')
      .order(orderCol, { ascending: false })
      .order('total_xp', { ascending: false })
      .limit(50);

    if (error) return { entries: [], connected: true, error: error.message };

    const entries: RankingEntry[] = (data ?? []).map((p: Record<string, unknown>, i: number) => ({
      rank: i + 1,
      userId: String(p.id),
      username: String(p.username),
      avatarUrl: (p.avatar_url as string | null) ?? null,
      level: Number(p.level ?? 1),
      totalXp: Number(p.total_xp ?? 0),
      bestScore: Number(p.best_score ?? 0),
      averageAccuracy: Number(p.average_accuracy ?? 0),
      publishedCharts: 0,
      totalLikesReceived: 0,
      value: Number(p[orderCol] ?? 0),
    }));
    return { entries, connected: true };
  } catch (err) {
    return { entries: [], connected: true, error: err instanceof Error ? err.message : '랭킹 조회 오류' };
  }
}
