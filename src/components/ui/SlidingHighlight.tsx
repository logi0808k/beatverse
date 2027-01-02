import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { SLIDE_TRANSITION_CSS } from '../../lib/motion';
import { cn } from '../../lib/utils';

interface RectState {
  left: number;
  top: number;
  width: number;
  height: number;
  ready: boolean;
}

/**
 * Persistent, physically measured GPU-composited sliding highlight pill (iOS UISegmentedControl style).
 * Always mounted from initial paint so `pillRef.current.parentElement` resolves immediately even before
 * parent `ref` callbacks attach, snaps silently on first layout, and glides smoothly on the compositor
 * thread with zero main-thread hitching during lazy route mounts on Desktop PC and Mobile alike.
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
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const [rect, setRect] = useState<RectState>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    ready: false,
  });
  const [canAnimate, setCanAnimate] = useState(false);

  useLayoutEffect(() => {
    const container = containerRef.current ?? pillRef.current?.parentElement ?? null;
    if (!container) return;

    let cancelled = false;
    let enableAnimTimer: number | null = null;

    const measure = () => {
      if (cancelled) return;
      const target = container.querySelector<HTMLElement>('[data-slide-active="true"]');
      if (!target) {
        setRect((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      const nextLeft = target.offsetLeft + insetX;
      const nextTop = target.offsetTop + insetY;
      const nextWidth = Math.max(0, target.offsetWidth - insetX * 2);
      const nextHeight = Math.max(0, target.offsetHeight - insetY * 2);
      const isReady = nextWidth > 0 && nextHeight > 0;

      setRect((prev) => {
        if (
          prev.ready === isReady &&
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
          ready: isReady,
        };
      });

      if (isReady && !canAnimate && enableAnimTimer === null) {
        // Enable smooth compositor glide right after the initial snap frame paints
        enableAnimTimer = window.setTimeout(() => {
          if (!cancelled) setCanAnimate(true);
        }, 24);
      }
    };

    measure();
    const raf = window.requestAnimationFrame(measure);
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(measure).catch(() => {});
    }

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      ro.observe(container);
      const activeEl = container.querySelector<HTMLElement>('[data-slide-active="true"]');
      if (activeEl) ro.observe(activeEl);
    }
    const onResize = () => {
      measure();
      window.requestAnimationFrame(measure);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
      if (enableAnimTimer !== null) window.clearTimeout(enableAnimTimer);
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [activeKey, canAnimate, containerRef, insetX, insetY]);

  return (
    <span
      ref={pillRef}
      aria-hidden="true"
      data-testid="sliding-highlight"
      data-slide-ready={rect.ready ? 'true' : 'false'}
      style={{
        ...style,
        transform: `translate3d(${rect.left}px, ${rect.top}px, 0)`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        opacity: rect.ready ? 1 : 0,
        transition: canAnimate ? SLIDE_TRANSITION_CSS : 'none',
      }}
      className={cn('pointer-events-none absolute left-0 top-0 will-change-transform', className)}
    />
  );
}
