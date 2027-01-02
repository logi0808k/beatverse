import type { Transition, Variants } from 'framer-motion';

/**
 * Apple iOS / macOS Fluid Interface & DJMAX Arcade Spring Physics Presets.
 * All springs are velocity-preserving and interruptible mid-flight.
 */

/** Crisp, immediate response for tactile buttons, switches, and key-mode pills */
export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 32,
  mass: 0.72,
};

/** Signature "쫀득한" (chewy/elastic) iOS Dynamic Island & sliding layoutId pill physics */
export const SPRING_CHEWY: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 26,
  mass: 0.85,
};

/** Buttery, zero-jitter iOS UISegmentedControl & desktop launcher pill glide physics */
export const SPRING_SLIDE: Transition = {
  type: 'spring',
  stiffness: 390,
  damping: 32,
  mass: 0.78,
};

/** GPU-composited native CSS spring-like glide for SlidingHighlight (zero main-thread jank during heavy route mounts) */
export const SLIDE_TRANSITION_CSS =
  'transform 340ms cubic-bezier(0.22, 1.12, 0.36, 1), width 300ms cubic-bezier(0.22, 1, 0.36, 1), height 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease, background-color 240ms ease, border-color 240ms ease';

/** Smooth, weighty Apple sheet / inspector / page morphing physics */
export const SPRING_FLUID: Transition = {
  type: 'spring',
  stiffness: 330,
  damping: 31,
  mass: 0.9,
};

/** Soft elastic pop for badges, rank emblems, and modal dialogs */
export const SPRING_POP: Transition = {
  type: 'spring',
  stiffness: 460,
  damping: 24,
  mass: 0.78,
};

export const STAGGER_CONTAINER: Variants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.032,
      delayChildren: 0.01,
    },
  },
};

export const STAGGER_ITEM: Variants = {
  hidden: { opacity: 0, y: 12, scale: 0.985 },
  show: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: SPRING_FLUID,
  },
};
