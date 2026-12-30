import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { resolveThumbnailUrl } from '../../lib/youtube';
import type { Chart } from '../../types/game';

/**
 * Calm midnight-slate & aurora backdrop with subtle selected-track artwork wash.
 * Keeps chrome neutral so album covers and note highways carry the visual color.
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
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#080A0F]"
    >
      {/* Layer 1: Quiet Midnight & Subtle Northern Aurora Ribbon */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 85% 42% at 28% 6%, rgba(45, 212, 191, 0.085) 0%, transparent 65%), radial-gradient(ellipse 70% 40% at 78% 10%, rgba(56, 189, 248, 0.065) 0%, transparent 62%), linear-gradient(180deg, #090D15 0%, #0A0D14 55%, #07090D 100%)',
        }}
      />

      {/* Layer 2: Selected Song Artwork Ambient Wash */}
      <AnimatePresence mode="sync">
        {resolvedArtwork && (
          <motion.img
            key={resolvedArtwork}
            src={resolvedArtwork}
            alt=""
            initial={{ opacity: 0, scale: 1.06 }}
            animate={{ opacity: 0.19, scale: 1.04 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0.05 : 0.65, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0 h-full w-full object-cover blur-[72px] saturate-125"
          />
        )}
      </AnimatePresence>

      {/* Layer 3: Natural Depth Vignette */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 35%, rgba(8, 10, 15, 0.16) 0%, rgba(8, 10, 15, 0.82) 90%), linear-gradient(180deg, rgba(8, 10, 15, 0.5) 0%, transparent 18%, transparent 78%, rgba(7, 9, 13, 0.9) 100%)',
        }}
      />
    </div>
  );
}
