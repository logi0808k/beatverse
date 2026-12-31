import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';
import { motion } from 'framer-motion';
import { SPRING_SLIDE } from '../../lib/motion';
import { cn } from '../../lib/utils';

interface RectState {
  left: number;
  top: number;
  width: number;
  height: number;
  ready: boolean;
}

/**
 * Persistent, physically measured sliding highlight pill (iOS UISegmentedControl style).
 * Unlike mount/unmount `layoutId`, this single indicator NEVER unmounts or teleports during
 * lazy page transitions, sticky headers, or scrolled containers — delivering identical
 * buttery-smooth horizontal & 2D gliding on Desktop PC and Mobile alike.
 */
export function SlidingHighlight({
  containerRef,
  activeKey,
  className,
  style,
  insetX = 0,
  insetY = 0,
}: {
  containerRef: RefObject<HTMLElement | null>;
  activeKey: string | number | null | undefined;
  className?: string;
  style?: CSSProperties;
  insetX?: number;
  insetY?: number;
}) {
  const [rect, setRect] = useState<RectState>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    ready: false,
  });

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const measure = () => {
      const target = container.querySelector<HTMLElement>('[data-slide-active="true"]');
      if (!target) {
        setRect((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      const nextLeft = target.offsetLeft + insetX;
      const nextTop = target.offsetTop + insetY;
      const nextWidth = Math.max(0, target.offsetWidth - insetX * 2);
      const nextHeight = Math.max(0, target.offsetHeight - insetY * 2);
      setRect((prev) => {
        if (
          prev.ready &&
          Math.abs(prev.left - nextLeft) < 0.5 &&
          Math.abs(prev.top - nextTop) < 0.5 &&
          Math.abs(prev.width - nextWidth) < 0.5 &&
          Math.abs(prev.height - nextHeight) < 0.5
        ) {
          return prev;
        }
        return {
          left: nextLeft,
          top: nextTop,
          width: nextWidth,
          height: nextHeight,
          ready: nextWidth > 0 && nextHeight > 0,
        };
      });
    };

    measure();
    const raf = window.requestAnimationFrame(measure);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      ro.observe(container);
      const activeEl = container.querySelector<HTMLElement>('[data-slide-active="true"]');
      if (activeEl) ro.observe(activeEl);
    }
    window.addEventListener('resize', measure);

    return () => {
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [activeKey, containerRef, insetX, insetY]);

  if (!rect.ready) return null;

  return (
    <motion.span
      aria-hidden="true"
      data-testid="sliding-highlight"
      initial={false}
      animate={{
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        opacity: 1,
      }}
      transition={SPRING_SLIDE}
      style={style}
      className={cn('pointer-events-none absolute left-0 top-0 will-change-transform', className)}
    />
  );
}
