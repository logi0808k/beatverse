import type { Chart } from '../types/game';

const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|flac|aac|opus|webm|mp4|aiff|wma)$/i;
const PLACEHOLDER_TITLES = new Set(['새 리듬게임 맵', 'untitled', 'new chart']);

/**
 * Strips common audio file extensions (e.g. "Neon Overdrive.mp3" -> "Neon Overdrive")
 * so uploaded MP3/audio filenames become clean main song titles.
 */
export function stripAudioExtension(fileName: string): string {
  const cleaned = String(fileName || '')
    .trim()
    .replace(/^.*[\\/]/, '')
    .replace(AUDIO_EXT_RE, '')
    .trim();
  return cleaned || 'Untitled';
}

export function isPlaceholderSongTitle(title?: string | null): boolean {
  const clean = String(title || '').trim();
  if (!clean) return true;
  return PLACEHOLDER_TITLES.has(clean.toLowerCase());
}

/**
 * Resolves the canonical main song title (대제목 = YouTube video title or MP3 filename)
 * separately from an individual chart/sheet title (채보 제목).
 */
export function resolveSongMainTitle(
  chart: Pick<Chart, 'title' | 'song'>
): string {
  const songTitle = String(chart.song?.title || '').trim();
  if (songTitle && !isPlaceholderSongTitle(songTitle)) {
    return songTitle;
  }
  const chartTitle = String(chart.title || '').trim();
  return songTitle || chartTitle || 'Untitled';
}

/**
 * Picks the canonical main song title across a group of sibling difficulty sheets.
 */
export function resolveSongGroupMainTitle(charts: Pick<Chart, 'title' | 'song'>[]): string {
  for (const c of charts) {
    const songTitle = String(c.song?.title || '').trim();
    if (songTitle && !isPlaceholderSongTitle(songTitle)) {
      return songTitle;
    }
  }
  for (const c of charts) {
    const chartTitle = String(c.title || '').trim();
    if (chartTitle) return chartTitle;
  }
  return 'Untitled';
}
