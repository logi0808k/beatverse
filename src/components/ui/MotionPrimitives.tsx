import { useEffect, useState, type ReactNode } from 'react';
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useSpring,
} from 'framer-motion';
import { ArrowUp } from 'lucide-react';
import { useSettings } from '../../contexts/SettingsContext';
import { sharedAudioEngine } from '../../lib/audioSynth';
import { SPRING_FLUID, SPRING_SNAPPY } from '../../lib/motion';
import { smoothScrollToTop } from '../../lib/smoothScroll';
import { cn } from '../../lib/utils';

/**
 * GPU-composited scroll-triggered reveal section.
 * Animates once on entry with subtle vertical lift, zero layout shift,
 * and honors both OS `prefers-reduced-motion` and user `animationsEnabled`.
 */
export function ScrollReveal({
  children,
  className,
  delay = 0,
  y = 16,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  y?: number;
}) {
  const reduced = useReducedMotion();
  const { settings } = useSettings();

  if (reduced || !settings.animationsEnabled) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.05 }}
      transition={{
        duration: 0.42,
        delay,
        ease: [0.22, 1, 0.36, 1],
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/**
 * Fast, snappy staggered grid/list wrapper for cards and rows.
 */
export function StaggerRevealGrid({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const { settings } = useSettings();

  if (reduced || !settings.animationsEnabled) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.04 }}
      variants={{
        hidden: {},
        show: {
          transition: {
            staggerChildren: 0.045,
            delayChildren: 0.02,
          },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerRevealItem({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const { settings } = useSettings();

  if (reduced || !settings.animationsEnabled) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 14, scale: 0.985 },
        show: {
          opacity: 1,
          y: 0,
          scale: 1,
          transition: SPRING_FLUID,
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/**
 * Ultra-thin 2px scroll-linked reading progress hairline pinned to the sticky header.
 * Runs purely on GPU `scaleX` with spring damping (zero React re-renders during scroll).
 */
export function HeaderScrollProgress({ hidden = false }: { hidden?: boolean }) {
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll();
  const smoothScaleX = useSpring(scrollYProgress, {
    stiffness: 260,
    damping: 34,
    restDelta: 0.001,
  });

  if (hidden || reduced) return null;

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX: smoothScaleX }}
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[1.5px] origin-left bg-gradient-to-r from-[#2DD4BF]/80 via-white/85 to-[#EAB308]/80"
    />
  );
}

/**
 * Floating Scroll-to-Top pill that appears cleanly once the user scrolls down.
 * Strictly respects PC vs Mobile bottom dock clearances.
 */
export function ScrollToTopButton({
  isMobileUi,
  hidden = false,
}: {
  isMobileUi: boolean;
  hidden?: boolean;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (hidden) {
      setVisible(false);
      return;
    }
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        ticking = false;
        setVisible(window.scrollY > 420);
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [hidden]);

  return (
    <AnimatePresence>
      {visible && !hidden && (
        <motion.button
          key="bv-scroll-top"
          type="button"
          initial={{ opacity: 0, y: 12, scale: 0.88 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.88 }}
          whileHover={{ scale: 1.07, y: -1 }}
          whileTap={{ scale: 0.92 }}
          transition={SPRING_SNAPPY}
          onClick={() => {
            sharedAudioEngine.playClickSfx(false);
            smoothScrollToTop();
          }}
          aria-label="맨 위로 이동"
          title="맨 위로 이동"
          className={cn(
            'fixed flex h-9 w-9 items-center justify-center rounded-full border border-white/14 bg-[#11151E]/90 text-white/75 shadow-lg backdrop-blur-xl transition-colors hover:border-white/28 hover:text-white',
            isMobileUi ? 'bottom-[7.4rem] right-3.5 z-30' : 'bottom-16 right-5 z-40'
          )}
        >
          <ArrowUp className="h-4 w-4" />
        </motion.button>
      )}
    </AnimatePresence>
  );
}
