import { useEffect, useMemo, useRef, useState } from 'react';
import { Disc3 } from 'lucide-react';
import { resolveSongMainTitle } from '../../lib/songTitle';
import { getYouTubeThumbnailUrl, extractYouTubeId, resolveThumbnailUrl } from '../../lib/youtube';
import type { Chart } from '../../types/game';
import { cn } from '../../lib/utils';

type ArtworkChartLike = Pick<Chart, 'title' | 'thumbnailUrl' | 'youtubeId' | 'youtubeUrl' | 'song'>;

/**
 * Resilient chart artwork component that normalizes YouTube watch/short links
 * into real thumbnail image URLs, cascades through fallback candidates (including
 * sibling charts in a song group), and displays a sleek vinyl equalizer fallback
 * if an image is missing or fails to load — never a broken <img> icon.
 */
export function ChartArtwork({
  chart,
  fallbackCharts,
  alt,
  className,
  imgClassName,
}: {
  chart: ArtworkChartLike;
  fallbackCharts?: ArtworkChartLike[];
  alt?: string;
  className?: string;
  imgClassName?: string;
}) {
  const candidates = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const pushUrl = (raw?: string | null) => {
      const url = resolveThumbnailUrl(raw, null);
      if (url && !seen.has(url)) {
        seen.add(url);
        out.push(url);
      }
    };
    const pushYt = (raw?: string | null) => {
      const id = raw ? extractYouTubeId(raw) : null;
      if (!id) return;
      for (const q of ['hq', 'mq'] as const) {
        const url = getYouTubeThumbnailUrl(id, q);
        if (!seen.has(url)) {
          seen.add(url);
          out.push(url);
        }
      }
    };

    const pool = [chart, ...(fallbackCharts ?? [])];
    // Prefer real photographic/custom URLs first, then YouTube thumbnails, then data: SVG covers
    const dataFallbacks: string[] = [];
    const addMaybeData = (raw?: string | null) => {
      const url = resolveThumbnailUrl(raw, null);
      if (!url) return;
      if (url.startsWith('data:image/')) {
        if (!dataFallbacks.includes(url)) dataFallbacks.push(url);
      } else {
        pushUrl(url);
      }
    };

    for (const c of pool) {
      addMaybeData(c.thumbnailUrl);
      addMaybeData(c.song?.coverUrl);
      pushYt(c.youtubeId || c.youtubeUrl || c.song?.youtubeId || c.song?.youtubeUrl);
    }
    for (const d of dataFallbacks) {
      if (!seen.has(d)) {
        seen.add(d);
        out.push(d);
      }
    }
    return out;
  }, [chart, fallbackCharts]);

  const candidateKey = candidates.join('|');
  const [idx, setIdx] = useState(0);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setIdx(0);
  }, [candidateKey]);

  const activeSrc = candidates[idx] ?? '';

  // Catch already-failed images (e.g. cached 404 or malformed data URL before onError attaches)
  useEffect(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth === 0 && activeSrc) {
      setIdx((prev) => prev + 1);
    }
  }, [activeSrc]);

  const displayLabel = alt ?? resolveSongMainTitle(chart);

  return (
    <div className={cn('relative overflow-hidden bg-[#141422]', className)}>
      {activeSrc ? (
        <img
          ref={imgRef}
          src={activeSrc}
          alt={displayLabel}
          loading="lazy"
          onError={() => setIdx((prev) => prev + 1)}
          className={cn('h-full w-full object-cover', imgClassName)}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#1B1930] via-[#131524] to-[#0E2030] text-white/45">
          <Disc3 className="h-7 w-7 text-[#9B6CFF]/75" />
          <span className="mt-1 max-w-[82%] truncate px-2 font-display text-[9px] font-bold uppercase tracking-wider text-white/45">
            {displayLabel.slice(0, 18)}
          </span>
        </div>
      )}
    </div>
  );
}
