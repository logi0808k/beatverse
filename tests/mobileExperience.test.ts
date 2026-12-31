import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeHighwayGeometry, resolveLaneIndexFromX } from '../src/engine/RhythmEngine';
import { detectDeviceMode } from '../src/lib/device';

const ROOT = path.resolve(__dirname, '..');

describe('mobile YouTube Error 153 & multi-touch optimizations', () => {
  it('strictly separates Desktop PC (including Windows touchscreen laptops) from Mobile/Tablet UI', () => {
    // Windows 11 touchscreen PC / laptop (maxTouchPoints: 10, fine mouse pointer, 1280x800 & 1920x1080) -> MUST be desktop!
    expect(
      detectDeviceMode({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
        platform: 'Win32',
        innerWidth: 1280,
        innerHeight: 800,
        maxTouchPoints: 10,
        pointerCoarse: false,
        anyPointerFine: true,
      })
    ).toBe('desktop');

    expect(
      detectDeviceMode({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
        platform: 'Win32',
        innerWidth: 1920,
        innerHeight: 1080,
        maxTouchPoints: 10,
        pointerCoarse: true,
        anyPointerFine: true,
      })
    ).toBe('desktop');

    // macOS desktop -> desktop
    expect(
      detectDeviceMode({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
        platform: 'MacIntel',
        innerWidth: 1440,
        innerHeight: 900,
        maxTouchPoints: 0,
        pointerCoarse: false,
        anyPointerFine: true,
      })
    ).toBe('desktop');

    // iPhone portrait & landscape -> mobile
    expect(
      detectDeviceMode({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        innerWidth: 844,
        innerHeight: 390,
        maxTouchPoints: 5,
        pointerCoarse: true,
        anyPointerFine: false,
      })
    ).toBe('mobile');

    // Android Chrome -> mobile
    expect(
      detectDeviceMode({
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/134.0.0.0 Mobile Safari/537.36',
        platform: 'Linux armv8l',
        innerWidth: 915,
        innerHeight: 412,
        maxTouchPoints: 5,
        pointerCoarse: true,
        anyPointerFine: false,
      })
    ).toBe('mobile');

    // iPadOS desktop-class Safari (MacIntel + touch + no fine mouse) -> mobile
    expect(
      detectDeviceMode({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
        platform: 'MacIntel',
        innerWidth: 1024,
        innerHeight: 768,
        maxTouchPoints: 5,
        pointerCoarse: true,
        anyPointerFine: false,
      })
    ).toBe('mobile');

    // Narrow mobile viewport on any browser -> mobile
    expect(
      detectDeviceMode({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
        platform: 'Win32',
        innerWidth: 390,
        innerHeight: 844,
        maxTouchPoints: 0,
        pointerCoarse: false,
        anyPointerFine: true,
      })
    ).toBe('mobile');

    // Verify GamePlayView strictly gates mobile touch surface behind isMobileUi
    const gameplaySrc = fs.readFileSync(
      path.join(ROOT, 'src/components/game/GamePlayView.tsx'),
      'utf8'
    );
    expect(gameplaySrc).toContain('isMobileUi && started && !paused && countdown === null && !autoPlayMode');
    expect(gameplaySrc).not.toContain('navigator.maxTouchPoints');
  });
  it('sets strict-origin-when-cross-origin referrer policy in server Helmet and index.html', () => {
    const serverSrc = fs.readFileSync(path.join(ROOT, 'server/index.js'), 'utf8');
    const htmlSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const ytBgSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/game/YouTubeBackground.tsx'),
      'utf8'
    );

    expect(serverSrc).toContain("policy: 'strict-origin-when-cross-origin'");
    expect(htmlSrc).toContain('name="referrer" content="strict-origin-when-cross-origin"');
    expect(ytBgSrc).toContain("setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')");
    expect(ytBgSrc).toContain('enablejsapi: 1');
    expect(ytBgSrc).toContain('playsinline: 1');
  });

  it('keeps shared Web Audio context alive across BeatverseAudioEngine dispose calls', () => {
    const audioSrc = fs.readFileSync(path.join(ROOT, 'src/lib/audioSynth.ts'), 'utf8');
    expect(audioSrc).toContain('unlockGlobalMobileAudio');
    expect(audioSrc).toContain('installGlobalAudioUnlockListeners');
    expect(audioSrc).not.toContain('this.ctx.close()');
  });

  it('expands highway width cleanly on 390px mobile and maps touch X accurately for 4K/6K/8K', () => {
    const mobile4k = computeHighwayGeometry(390, 844, 4);
    expect(mobile4k.boardWidth).toBe(368); // 4 * 92 fits comfortably inside 390 * 0.98 = 382.2
    expect(mobile4k.boardX).toBe(11);
    expect(mobile4k.laneWidth).toBe(92);

    // Exact centers map to lanes 0..3
    for (let i = 0; i < 4; i++) {
      const centerX = mobile4k.boardX + (i + 0.5) * mobile4k.laneWidth;
      expect(resolveLaneIndexFromX(centerX, mobile4k)).toBe(i);
    }

    // Gentle edge forgiveness maps thumb tap right outside leftmost/rightmost edge
    expect(resolveLaneIndexFromX(mobile4k.boardX - 8, mobile4k)).toBe(0);
    expect(resolveLaneIndexFromX(mobile4k.boardX + mobile4k.boardWidth + 8, mobile4k)).toBe(3);

    // Mobile 8K uses full 98% viewport width so touch lanes are maximally wide
    const mobile8k = computeHighwayGeometry(390, 844, 8);
    expect(mobile8k.boardWidth).toBeCloseTo(390 * 0.98, 2);
    expect(resolveLaneIndexFromX(mobile8k.boardX + 2, mobile8k)).toBe(0);
    expect(resolveLaneIndexFromX(mobile8k.boardX + mobile8k.boardWidth - 2, mobile8k)).toBe(7);

    // Desktop 1440px far outside highway returns -1
    const desktop4k = computeHighwayGeometry(1440, 900, 4);
    expect(resolveLaneIndexFromX(20, desktop4k)).toBe(-1);
    expect(resolveLaneIndexFromX(1420, desktop4k)).toBe(-1);
  });

  it('prevents Modal from stealing focus on every keystroke and hardens AuthModal inputs for PC and Mobile', () => {
    const modalSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ui/Modal.tsx'),
      'utf8'
    );
    const authSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ui/AuthModal.tsx'),
      'utf8'
    );

    // Modal focus effect MUST NOT depend on onClose (inline arrows would blur inputs every keystroke!)
    expect(modalSrc).toContain('onCloseRef.current = onClose');
    expect(modalSrc).toContain('}, [open]);');
    expect(modalSrc).not.toContain('}, [open, onClose]);');
    // Mobile virtual keyboard safe height
    expect(modalSrc).toContain('100dvh');
    expect(modalSrc).toContain('EDITABLE_FOCUS_SELECTOR');

    // AuthModal prevents iOS auto-zoom (< 16px) and supports Korean IME + mobile keyboard hints
    expect(authSrc).toContain('text-[16px]');
    expect(authSrc).toContain('sm:text-sm');
    expect(authSrc).toContain('inputMode="email"');
    expect(authSrc).toContain('autoCapitalize="none"');
    expect(authSrc).toContain('onCompositionStart');
    expect(authSrc).toContain('onCompositionEnd');
    expect(authSrc).toContain('showPassword');
  });
});
