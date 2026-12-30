import type { Chart, Song } from '../types/game';

/**
 * All legacy pre-seeded synth built-in songs have been removed.
 * Official original & verified songs are now strictly those published by verified admin accounts.
 */
export const BUILTIN_SONGS: Song[] = [];

export const BUILTIN_CHARTS: Chart[] = [];

const LEGACY_BUILTIN_ID_PREFIXES = [
  'chart_neon-horizon',
  'chart_aurora-pulse',
  'chart_cyber-drift',
  'chart_quantum-rush',
  'song_neon-horizon',
  'song_aurora-pulse',
  'song_cyber-drift',
  'song_quantum-rush',
];

export function isLegacyBuiltinId(id?: string | null): boolean {
  if (!id) return false;
  return LEGACY_BUILTIN_ID_PREFIXES.some((prefix) => id.startsWith(prefix));
}

export function getRequiredEasyBuiltinChartIds(): string[] {
  return [];
}
