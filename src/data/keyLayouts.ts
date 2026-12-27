import type { DifficultyKey, KeyCount } from '../types/game';

export const DEFAULT_KEY_BINDINGS: Record<KeyCount, string[]> = {
  4: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'],
  6: ['KeyS', 'KeyD', 'KeyF', 'KeyJ', 'KeyK', 'KeyL'],
  7: ['KeyS', 'KeyD', 'KeyF', 'Space', 'KeyJ', 'KeyK', 'KeyL'],
  8: ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'],
};

export const KEY_COUNT_OPTIONS: KeyCount[] = [4, 6, 7, 8];

export const DIFFICULTY_META: Record<
  DifficultyKey,
  { label: string; labelEn: string; color: string; bg: string; targetDensity: [number, number] }
> = {
  easy: {
    label: '쉬움',
    labelEn: 'EASY',
    color: '#2DE0A0',
    bg: 'rgba(45, 224, 160, 0.14)',
    targetDensity: [1.0, 2.3],
  },
  normal: {
    label: '보통',
    labelEn: 'NORMAL',
    color: '#00D9FF',
    bg: 'rgba(0, 217, 255, 0.14)',
    targetDensity: [2.2, 4.0],
  },
  hard: {
    label: '어려움',
    labelEn: 'HARD',
    color: '#9B6CFF',
    bg: 'rgba(155, 108, 255, 0.16)',
    targetDensity: [3.8, 6.2],
  },
  expert: {
    label: '전문가',
    labelEn: 'EXPERT',
    color: '#FF4F7D',
    bg: 'rgba(255, 79, 125, 0.16)',
    targetDensity: [5.5, 9.5],
  },
};

export function formatKeyCode(code: string): string {
  if (code === 'Space') return 'SPC';
  if (code === 'Semicolon') return ';';
  if (code === 'Quote') return "'";
  if (code === 'Comma') return ',';
  if (code === 'Period') return '.';
  if (code === 'Slash') return '/';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code.toUpperCase().slice(0, 4);
}
