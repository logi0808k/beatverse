/**
 * Sub-millisecond visual playhead interpolator for 60/120/144/240Hz Canvas note scrolling.
 *
 * Web Audio (`AudioContext.currentTime`) and HTMLMedia (`video.currentTime`) often update in
 * discrete hardware buffer quanta (5–28ms), which causes visible micro-stutter on fast-moving
 * rhythm notes. This smoother advances monotonically with `requestAnimationFrame` timestamps
 * and softly phase-locks to the true audio timeline — while keeping hit judgements strictly
 * locked to the exact unsmoothed audio clock.
 */
export class VisualClockSmoother {
  private visualMs = 0;
  private initialized = false;
  private lastPerfMs = 0;

  reset(initialMs = 0, perfMs = 0): void {
    this.visualMs = Number.isFinite(initialMs) ? initialMs : 0;
    this.lastPerfMs = Number.isFinite(perfMs) ? perfMs : 0;
    this.initialized = perfMs > 0;
  }

  sample(
    rawAudioMs: number,
    perfMs: number,
    playbackRate = 1,
    paused = false
  ): number {
    const safeRaw = Number.isFinite(rawAudioMs) ? rawAudioMs : 0;
    const safePerf = Number.isFinite(perfMs) ? perfMs : this.lastPerfMs;

    if (!this.initialized) {
      this.visualMs = safeRaw;
      this.lastPerfMs = safePerf;
      this.initialized = true;
      return this.visualMs;
    }

    const dtMs = Math.max(0, Math.min(50, safePerf - this.lastPerfMs));
    this.lastPerfMs = safePerf;

    if (paused) {
      this.visualMs = safeRaw;
      return this.visualMs;
    }

    const rate = Math.max(0.25, Math.min(2.5, playbackRate || 1));
    const prevVisual = this.visualMs;
    let nextVisual = prevVisual + dtMs * rate;
    const err = safeRaw - nextVisual;

    // Large discontinuity (seek, buffering recovery, tab switch): snap immediately
    if (Math.abs(err) > 45) {
      this.visualMs = safeRaw;
      return this.visualMs;
    }

    // Frame-rate-independent gentle phase lock toward exact audio timeline
    const alpha = 1 - Math.exp(-10.5 * (dtMs / 1000));
    nextVisual += err * alpha;

    // Bound visual divergence tightly within ±18ms of raw audio
    if (nextVisual - safeRaw > 18) nextVisual = safeRaw + 18;
    else if (nextVisual - safeRaw < -18) nextVisual = safeRaw - 18;

    // Preserve monotonic forward glide so discrete audio stalls never cause backward jitters
    if (safeRaw >= 0 && nextVisual < prevVisual) {
      nextVisual = prevVisual;
    }

    this.visualMs = nextVisual;
    return this.visualMs;
  }

  getCurrentMs(): number {
    return this.visualMs;
  }
}
