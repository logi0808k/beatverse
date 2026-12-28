import { useEffect, useState } from 'react';
import { Disc3 } from 'lucide-react';
import { resolveThumbnailUrl } from '../../lib/youtube';
import type { Chart } from '../../types/game';
import { cn } from '../../lib/utils';

/**
 * Resilient chart artwork component that normalizes YouTube watch/short links
 * into real thumbnail image URLs and displays a sleek vinyl equalizer fallback
 * if an image is missing or fails to load.
 */
export function ChartArtwork({
  chart,
  alt,
  className,
  imgClassName,
}: {
  chart: Pick<Chart, 'title' | 'thumbnailUrl' | 'youtubeId' | 'youtubeUrl' | 'song'>;
  alt?: string;
  className?: string;
  imgClassName?: string;
}) {
  const resolved = resolveThumbnailUrl(
    chart.thumbnailUrl || chart.song?.coverUrl,
    chart.youtubeId || chart.youtubeUrl || chart.song?.youtubeId || chart.song?.youtubeUrl
  );
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [resolved]);

  return (
    <div className={cn('relative overflow-hidden bg-[#141422]', className)}>
      {resolved && !broken ? (
        <img
          src={resolved}
          alt={alt ?? chart.title}
          loading="lazy"
          onError={() => setBroken(true)}
          className={cn('h-full w-full object-cover', imgClassName)}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#1B1930] via-[#131524] to-[#0E2030] text-white/45">
          <Disc3 className="h-7 w-7 text-[#9B6CFF]/75" />
          <span className="mt-1 max-w-[82%] truncate px-2 font-display text-[9px] font-bold uppercase tracking-wider text-white/45">
            {chart.title.slice(0, 18)}
          </span>
        </div>
      )}
    </div>
  );
}
