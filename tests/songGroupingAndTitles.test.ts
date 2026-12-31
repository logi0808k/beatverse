import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSongGroupKey, groupChartsIntoSongSets } from '../src/lib/recommendations';
import {
  resolveSongGroupMainTitle,
  resolveSongMainTitle,
  stripAudioExtension,
} from '../src/lib/songTitle';
import type { Chart } from '../src/types/game';

const ROOT = path.resolve(__dirname, '..');

function makeSheet(overrides: Partial<Chart>): Chart {
  const now = '2026-12-31T08:00:00.000Z';
  const songId = overrides.songId ?? '11111111-1111-4111-8111-111111111111';
  const songTitle = overrides.song?.title ?? 'Neon Overdrive';
  return {
    id: overrides.id ?? 'chart-1',
    songId,
    song: {
      id: songId,
      title: songTitle,
      artist: 'admin',
      coverUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      durationSec: 208,
      bpm: 115,
      tags: ['ai'],
      createdAt: now,
      ...(overrides.song ?? {}),
    },
    creatorId: overrides.creatorId ?? 'admin-user-id',
    creatorName: overrides.creatorName ?? 'admin',
    creatorIsAdmin: overrides.creatorIsAdmin ?? true,
    isOfficial: overrides.isOfficial ?? true,
    title: overrides.title ?? 'Neon Overdrive-normal',
    description: '',
    difficulty: overrides.difficulty ?? 'normal',
    levelRating: overrides.levelRating ?? 8,
    keyCount: overrides.keyCount ?? 4,
    bpm: 115,
    startTimeSec: 0,
    endTimeSec: 208,
    source: 'ai',
    visibility: 'public',
    version: 1,
    thumbnailUrl: overrides.thumbnailUrl ?? '',
    tags: ['ai'],
    notes: [],
    noteCount: overrides.noteCount ?? 400,
    playCount: overrides.playCount ?? 10,
    likeCount: overrides.likeCount ?? 2,
    favoriteCount: 0,
    commentCount: 0,
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

describe('song grouping, main song title (YouTube/MP3), and sheet title separation', () => {
  it('strips common audio file extensions cleanly for MP3/WAV/FLAC main titles', () => {
    expect(stripAudioExtension('Neon Overdrive.mp3')).toBe('Neon Overdrive');
    expect(stripAudioExtension('C:\\Users\\Music\\아일릿 - Magnetic.WAV')).toBe(
      '아일릿 - Magnetic'
    );
    expect(stripAudioExtension('track_01.final.flac')).toBe('track_01.final');
    expect(stripAudioExtension('   ')).toBe('Untitled');
  });

  it('prefers song.title (YouTube/MP3 main title) over individual chart sheet title', () => {
    const easy = makeSheet({
      id: 'c-easy',
      title: 'Neon Overdrive-easy',
      difficulty: 'easy',
      levelRating: 4,
    });
    const normal = makeSheet({
      id: 'c-normal',
      title: 'Neon Overdrive-normal',
      difficulty: 'normal',
      levelRating: 8,
    });

    expect(resolveSongMainTitle(easy)).toBe('Neon Overdrive');
    expect(resolveSongMainTitle(normal)).toBe('Neon Overdrive');
    expect(resolveSongGroupMainTitle([easy, normal])).toBe('Neon Overdrive');
  });

  it('groups easy and normal sheets of the same song into ONE unified song set ordered easy -> normal', () => {
    const normal = makeSheet({
      id: 'c-normal',
      title: 'Neon Overdrive-normal',
      difficulty: 'normal',
      levelRating: 8,
      noteCount: 729,
    });
    const easy = makeSheet({
      id: 'c-easy',
      title: 'Neon Overdrive-easy',
      difficulty: 'easy',
      levelRating: 4,
      noteCount: 412,
    });

    // Official (admin) sheets
    expect(getSongGroupKey(easy)).toBe(getSongGroupKey(normal));
    const officialGroups = groupChartsIntoSongSets({ charts: [normal, easy] });
    expect(officialGroups).toHaveLength(1);
    expect(officialGroups[0].title).toBe('Neon Overdrive');
    expect(officialGroups[0].charts.map((c) => c.difficulty)).toEqual(['easy', 'normal']);
    expect(officialGroups[0].charts.map((c) => c.title)).toEqual([
      'Neon Overdrive-easy',
      'Neon Overdrive-normal',
    ]);

    // Non-official community creator sheets sharing the same UUID songId
    const userEasy = makeSheet({
      id: 'u-easy',
      creatorId: 'user-99',
      creatorName: 'player99',
      creatorIsAdmin: false,
      isOfficial: false,
      title: 'My Custom Easy',
      difficulty: 'easy',
      levelRating: 3,
      song: {
        id: '22222222-2222-4222-8222-222222222222',
        title: 'YouTube Original Title',
        artist: 'Artist',
        coverUrl: '',
        durationSec: 180,
        bpm: 128,
        tags: [],
        createdAt: '2026-12-31T08:00:00.000Z',
      },
      songId: '22222222-2222-4222-8222-222222222222',
    });
    const userHard = makeSheet({
      ...userEasy,
      id: 'u-hard',
      title: 'My Custom Hard',
      difficulty: 'hard',
      levelRating: 13,
    });

    const userGroups = groupChartsIntoSongSets({ charts: [userHard, userEasy] });
    expect(userGroups).toHaveLength(1);
    expect(userGroups[0].title).toBe('YouTube Original Title');
    expect(userGroups[0].charts.map((c) => c.title)).toEqual([
      'My Custom Easy',
      'My Custom Hard',
    ]);
  });

  it('wires unified song grouping in HomePage and chart titles inside PlayPage difficulty selector', () => {
    const homeSrc = fs.readFileSync(path.join(ROOT, 'src/pages/HomePage.tsx'), 'utf8');
    const playSrc = fs.readFileSync(path.join(ROOT, 'src/pages/PlayPage.tsx'), 'utf8');
    const artworkSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ui/ChartArtwork.tsx'),
      'utf8'
    );

    expect(homeSrc).toContain('groupChartsIntoSongSets');
    expect(homeSrc).toContain('trendingGroups');
    expect(homeSrc).toContain('recommendedGroups');
    expect(homeSrc).toContain('newestGroups');
    expect(homeSrc).toContain('fallbackCharts={group.charts}');

    expect(playSrc).toContain('getSongGroupKey');
    expect(playSrc).toContain('DIFFICULTY_SORT_ORDER');
    expect(playSrc).toContain('{ch.title}');

    expect(artworkSrc).toContain('fallbackCharts');
    expect(artworkSrc).toContain('naturalWidth === 0');
  });
});
