import { useEffect, useState } from 'react';

export type DeviceMode = 'desktop' | 'mobile';

export interface DeviceEnvSnapshot {
  userAgent: string;
  platform: string;
  innerWidth: number;
  innerHeight: number;
  maxTouchPoints: number;
  pointerCoarse: boolean;
  anyPointerFine: boolean;
}

const MOBILE_UA_RE =
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i;

/**
 * Strictly separates Desktop PC (including Windows touchscreen laptops/desktops)
 * from true Mobile/Tablet devices and narrow mobile viewports (< 768px).
 *
 * Rules:
 * 1. Mobile/tablet User-Agent (iOS / Android / iPadOS) -> 'mobile'
 * 2. Narrow phone viewport (innerWidth < 768) -> 'mobile'
 * 3. Touch-only device with NO fine mouse pointer (pointerCoarse && !anyPointerFine && width < 1200) -> 'mobile'
 * 4. Otherwise (Windows / macOS / Linux PC with mouse, EVEN IF maxTouchPoints > 0) -> 'desktop'
 */
export function detectDeviceMode(env: DeviceEnvSnapshot): DeviceMode {
  const isIpadOsDesktopUa =
    env.platform === 'MacIntel' && env.maxTouchPoints > 1 && !env.anyPointerFine;
  if (MOBILE_UA_RE.test(env.userAgent) || isIpadOsDesktopUa) {
    return 'mobile';
  }
  if (env.innerWidth < 768) {
    return 'mobile';
  }
  if (env.pointerCoarse && !env.anyPointerFine && env.innerWidth < 1200) {
    return 'mobile';
  }
  return 'desktop';
}

export function readCurrentDeviceMode(): DeviceMode {
  if (typeof window === 'undefined') return 'desktop';
  const pointerCoarse = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
  const anyPointerFine = Boolean(
    window.matchMedia?.('(any-pointer: fine)').matches ||
      window.matchMedia?.('(pointer: fine)').matches
  );
  return detectDeviceMode({
    userAgent: navigator.userAgent || '',
    platform: navigator.platform || '',
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    maxTouchPoints: navigator.maxTouchPoints || 0,
    pointerCoarse,
    anyPointerFine,
  });
}

export function syncDocumentDeviceAttr(mode?: DeviceMode): DeviceMode {
  const resolved = mode ?? readCurrentDeviceMode();
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.device = resolved;
  }
  return resolved;
}

/**
 * Reactive hook returning strict `{ deviceMode, isMobileUi, isDesktopUi }`
 * so PC desktop UI and Mobile UI stay cleanly separated across all pages.
 */
export function useDeviceMode(): {
  deviceMode: DeviceMode;
  isMobileUi: boolean;
  isDesktopUi: boolean;
} {
  const [deviceMode, setDeviceMode] = useState<DeviceMode>(() => syncDocumentDeviceAttr());

  useEffect(() => {
    const update = () => {
      const next = syncDocumentDeviceAttr();
      setDeviceMode(next);
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    const coarseMql = window.matchMedia?.('(pointer: coarse)');
    const fineMql = window.matchMedia?.('(any-pointer: fine)');
    coarseMql?.addEventListener?.('change', update);
    fineMql?.addEventListener?.('change', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      coarseMql?.removeEventListener?.('change', update);
      fineMql?.removeEventListener?.('change', update);
    };
  }, []);

  return {
    deviceMode,
    isMobileUi: deviceMode === 'mobile',
    isDesktopUi: deviceMode === 'desktop',
  };
}
