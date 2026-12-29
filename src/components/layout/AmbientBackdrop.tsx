import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { resolveThumbnailUrl } from '../../lib/youtube';
import type { Chart } from '../../types/game';

/**
 * Dynamic full-viewport ambient backdrop inspired by DJMAX RESPECT V BGA preview
 * and Rhythm Plus V2's aurora night sky.
 * Smoothly cross-fades the ambient room lighting whenever the active/selected song changes.
 */
export function AmbientBackdrop({ activeChart }: { activeChart?: Chart | null }) {
  const prefersReducedMotion = useReducedMotion();

  const resolvedArtwork = activeChart
    ? resolveThumbnailUrl(
        activeChart.thumbnailUrl || activeChart.song?.coverUrl,
        activeChart.youtubeId ||
          activeChart.youtubeUrl ||
          activeChart.song?.youtubeId ||
          activeChart.song?.youtubeUrl
      )
    : '';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#07090F]"
    >
      {/* Layer 1: Aurora Night Sky Base Gradient (Rhythm Plus V2 + DJMAX V atmosphere) */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 80% 48% at 22% 8%, rgba(56, 189, 248, 0.14) 0%, transparent 62%), radial-gradient(ellipse 72% 46% at 82% 12%, rgba(168, 85, 247, 0.15) 0%, transparent 64%), radial-gradient(ellipse 65% 50% at 50% 100%, rgba(45, 212, 191, 0.08) 0%, transparent 65%), linear-gradient(180deg, #070A12 0%, #090C15 52%, #06080E 100%)',
        }}
      />

      {/* Layer 2: Dynamic Selected Song Album Art Cross-Fade Wash */}
      <AnimatePresence mode="sync">
        {resolvedArtwork && (
          <motion.img
            key={resolvedArtwork}
            src={resolvedArtwork}
            alt=""
            initial={{ opacity: 0, scale: 1.08 }}
            animate={{ opacity: 0.24, scale: 1.05 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0.05 : 0.72, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0 h-full w-full object-cover blur-[64px] saturate-150"
          />
        )}
      </AnimatePresence>

      {/* Layer 3: Subtle DJMAX Diagonal Scan & Depth Vignette */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 35%, rgba(7, 9, 15, 0.18) 0%, rgba(7, 9, 15, 0.78) 88%), linear-gradient(180deg, rgba(7, 9, 15, 0.55) 0%, transparent 18%, transparent 78%, rgba(6, 8, 13, 0.88) 100%)',
        }}
      />
    </div>
  );
}
