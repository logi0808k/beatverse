import { describe, expect, it } from 'vitest';
import { extractYouTubeId, getYouTubeThumbnailUrl, resolveThumbnailUrl } from '../src/lib/youtube';

describe('YouTube URL parser', () => {
  it('extracts video ID from standard watch URLs', () => {
    expect(extractYouTubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeId('https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeId('https://music.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  });

  it('extracts video ID from short, embed, shorts, live URLs and bare IDs', () => {
    expect(extractYouTubeId('https://youtu.be/dQw4w9WgXcQ?si=abc')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeId('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  });

  it('rejects invalid URLs safely', () => {
    expect(extractYouTubeId('')).toBeNull();
    expect(extractYouTubeId('https://example.com/video')).toBeNull();
    expect(extractYouTubeId('too-short')).toBeNull();
  });

  it('generates valid thumbnail URL', () => {
    expect(getYouTubeThumbnailUrl('dQw4w9WgXcQ', 'hq')).toBe(
      'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
    );
  });

  it('auto-converts pasted YouTube watch/short links into real thumbnail image URLs', () => {
    expect(resolveThumbnailUrl('https://youtu.be/2ips2mM7Zqw?si=SPG3W3suR4amAhRz')).toBe(
      'https://i.ytimg.com/vi/2ips2mM7Zqw/hqdefault.jpg'
    );
    expect(resolveThumbnailUrl('', 'https://www.youtube.com/watch?v=2ips2mM7Zqw')).toBe(
      'https://i.ytimg.com/vi/2ips2mM7Zqw/hqdefault.jpg'
    );
    expect(resolveThumbnailUrl('https://example.com/cover.jpg')).toBe(
      'https://example.com/cover.jpg'
    );
  });
});
