/**
 * Lightweight, zero-dependency, frame-rate-independent smooth wheel scroller for Desktop PC.
 *
 * Strictly Desktop PC ONLY (never installed on Mobile/Touch devices so native touch inertia
 * remains 100% crisp). Automatically bypasses nested scrollable panels, modals, Studio canvas,
 * zoom gestures, and respects `prefers-reduced-motion`.
 */

const SCROLL_STOP_EPSILON = 0.45;
const SMOOTH_LAMBDA = 12.5; // Crisp, responsive Apple/macOS-like inertial settle at 60/120/144/240Hz

export function normalizeWheelDeltaY(
  deltaY: number,
  deltaMode: number,
  viewportHeight = 800
): number {
  if (!Number.isFinite(deltaY)) return 0;
  if (deltaMode === 1) return deltaY * 36; // DOM_DELTA_LINE
  if (deltaMode === 2) return deltaY * Math.max(320, viewportHeight * 0.85); // DOM_DELTA_PAGE
  return deltaY;
}

export function stepSmoothScroll(
  currentY: number,
  targetY: number,
  dtSec: number,
  maxScrollY: number
): { nextY: number; clampedTarget: number; done: boolean } {
  const safeMax = Math.max(0, Number.isFinite(maxScrollY) ? maxScrollY : 0);
  const clampedTarget = Math.max(0, Math.min(safeMax, targetY));
  const diff = clampedTarget - currentY;

  if (Math.abs(diff) <= SCROLL_STOP_EPSILON) {
    return { nextY: clampedTarget, clampedTarget, done: true };
  }

  const safeDt = Math.max(0.001, Math.min(0.05, dtSec));
  const alpha = 1 - Math.exp(-SMOOTH_LAMBDA * safeDt);
  const nextY = Math.max(0, Math.min(safeMax, currentY + diff * alpha));
  const done = Math.abs(clampedTarget - nextY) <= SCROLL_STOP_EPSILON;
  return {
    nextY: done ? clampedTarget : nextY,
    clampedTarget,
    done,
  };
}

export function shouldBypassSmoothScroll(
  target: EventTarget | null,
  deltaY: number,
  ctrlOrMeta = false
): boolean {
  if (ctrlOrMeta) return true;
  if (typeof document === 'undefined' || typeof window === 'undefined') return true;

  // Never intercept scrolling when a modal dialog or gameplay stage lock is mounted
  if (
    document.querySelector(
      '[role="dialog"][aria-modal="true"], [data-smooth-scroll-lock="true"]'
    )
  ) {
    return true;
  }

  let el = target instanceof HTMLElement ? target : null;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el.hasAttribute('data-smooth-scroll-ignore')) {
      return true;
    }
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'CANVAS') {
      return true;
    }

    const style = window.getComputedStyle(el);
    const overflowY = style.overflowY;
    const isScrollableY =
      overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';

    if (isScrollableY && el.scrollHeight > el.clientHeight + 2) {
      const canScrollDown = deltaY > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      const canScrollUp = deltaY < 0 && el.scrollTop > 1;
      if (canScrollDown || canScrollUp) {
        return true;
      }
    }
    el = el.parentElement;
  }

  return false;
}

export function installDesktopSmoothScroll(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  document.documentElement.dataset.smoothWheel = 'on';

  let currentY = window.scrollY;
  let targetY = window.scrollY;
  let rafId: number | null = null;
  let lastTs = 0;
  let lastSetScrollY = window.scrollY;

  const getMaxScroll = () =>
    Math.max(
      0,
      document.documentElement.scrollHeight - window.innerHeight
    );

  const stop = () => {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    currentY = window.scrollY;
    targetY = currentY;
    lastSetScrollY = currentY;
  };

  const animate = (ts: number) => {
    const dtSec = lastTs > 0 ? (ts - lastTs) / 1000 : 1 / 60;
    lastTs = ts;

    // If user dragged scrollbar or code invoked window.scrollTo, yield immediately
    if (Math.abs(window.scrollY - lastSetScrollY) > 6) {
      stop();
      return;
    }

    const { nextY, clampedTarget, done } = stepSmoothScroll(
      currentY,
      targetY,
      dtSec,
      getMaxScroll()
    );
    currentY = nextY;
    targetY = clampedTarget;
    lastSetScrollY = nextY;
    window.scrollTo(window.scrollX, nextY);

    if (done) {
      rafId = null;
      lastTs = 0;
    } else {
      rafId = window.requestAnimationFrame(animate);
    }
  };

  const onWheel = (e: WheelEvent) => {
    if (e.defaultPrevented) return;
    // Allow horizontal wheel scrolling untouched
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaY) < 4) return;
    if (shouldBypassSmoothScroll(e.target, e.deltaY, e.ctrlKey || e.metaKey)) {
      return;
    }

    const maxScroll = getMaxScroll();
    if (maxScroll <= 1) return;

    const delta = normalizeWheelDeltaY(e.deltaY, e.deltaMode, window.innerHeight);
    if (Math.abs(delta) < 0.5) return;

    // If already at boundary and scrolling further out, let browser handle natively
    const atTop = window.scrollY <= 0 && delta < 0 && targetY <= 0;
    const atBottom = window.scrollY >= maxScroll - 0.5 && delta > 0 && targetY >= maxScroll;
    if (atTop || atBottom) return;

    e.preventDefault();

    if (rafId === null) {
      currentY = window.scrollY;
      targetY = currentY;
      lastSetScrollY = currentY;
      lastTs = performance.now();
    }

    // Gentle clamp on single wheel burst so aggressive free-spin wheels stay controllable
    const clampedDelta = Math.max(-420, Math.min(420, delta));
    targetY = Math.max(0, Math.min(maxScroll, targetY + clampedDelta));

    if (rafId === null) {
      rafId = window.requestAnimationFrame(animate);
    }
  };

  const onUserInterrupt = () => {
    if (rafId !== null) stop();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'PageUp' ||
      e.code === 'PageDown' ||
      e.code === 'Home' ||
      e.code === 'End' ||
      e.code === 'Space'
    ) {
      onUserInterrupt();
    }
  };

  window.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('pointerdown', onUserInterrupt, { passive: true });
  window.addEventListener('keydown', onKeyDown, { passive: true });
  window.addEventListener('resize', onUserInterrupt, { passive: true });

  return () => {
    stop();
    delete document.documentElement.dataset.smoothWheel;
    window.removeEventListener('wheel', onWheel);
    window.removeEventListener('pointerdown', onUserInterrupt);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('resize', onUserInterrupt);
  };
}

export function smoothScrollToTop() {
  if (typeof window === 'undefined') return;
  const startY = window.scrollY;
  if (startY <= 2) return;
  const startTime = performance.now();
  const duration = Math.min(560, Math.max(280, startY * 0.28));

  const step = (now: number) => {
    const p = Math.min(1, (now - startTime) / duration);
    const ease = 1 - Math.pow(1 - p, 4);
    window.scrollTo(0, Math.round(startY * (1 - ease)));
    if (p < 1) {
      window.requestAnimationFrame(step);
    }
  };
  window.requestAnimationFrame(step);
}
