import type { JudgementType, SynthPatternSpec } from '../types/game';

const SCALE_INTERVALS: Record<SynthPatternSpec['scale'], number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
};

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// ============================================================================
// Global Shared Mobile-Safe AudioContext Manager
// ============================================================================
// On iOS Safari and Android Chrome, creating a fresh AudioContext per song or
// starting one inside setInterval / WebSocket callbacks leaves it permanently
// 'suspended' (silent!). Sharing a single AudioContext unlocked on the very
// first user gesture guarantees sound across Solo, Studio, and PvP matches.
let sharedAudioCtx: AudioContext | null = null;
let sharedNoiseBuffer: AudioBuffer | null = null;
let globalUnlockListenersInstalled = false;

export function getSharedAudioContext(): AudioContext {
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedAudioCtx = new AudioCtx({ latencyHint: 'interactive' });
    sharedNoiseBuffer = null;
  }
  return sharedAudioCtx;
}

function getSharedNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (!sharedNoiseBuffer || sharedNoiseBuffer.sampleRate !== ctx.sampleRate) {
    const sr = ctx.sampleRate;
    const buf = ctx.createBuffer(1, Math.max(1, Math.floor(sr * 0.5)), sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    sharedNoiseBuffer = buf;
  }
  return sharedNoiseBuffer;
}

export function isGlobalAudioUnlocked(): boolean {
  return Boolean(sharedAudioCtx && sharedAudioCtx.state === 'running');
}

/**
 * Synchronously unlocks / resumes Web Audio inside a user gesture (tap / click / keydown).
 * Plays a 1-sample silent buffer which is required to wake iOS Safari WebKit audio output.
 */
export function unlockGlobalMobileAudio(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    // 1-sample silent impulse ensures iOS Safari & Chrome Mobile hardware audio path opens
    const silent = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = silent;
    src.connect(ctx.destination);
    src.start(0);
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

/**
 * Installs lightweight passive gesture hooks so the very first tap anywhere in the app
 * unlocks the shared AudioContext (critical for PvP auto-start and mobile browsers).
 */
export function installGlobalAudioUnlockListeners(): void {
  if (typeof window === 'undefined' || globalUnlockListenersInstalled) return;
  globalUnlockListenersInstalled = true;

  const onGesture = () => {
    unlockGlobalMobileAudio();
    if (sharedAudioCtx?.state === 'running') {
      window.removeEventListener('touchstart', onGesture, true);
      window.removeEventListener('touchend', onGesture, true);
      window.removeEventListener('pointerdown', onGesture, true);
      window.removeEventListener('mousedown', onGesture, true);
      window.removeEventListener('keydown', onGesture, true);
    }
  };

  window.addEventListener('touchstart', onGesture, { capture: true, passive: true });
  window.addEventListener('touchend', onGesture, { capture: true, passive: true });
  window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
  window.addEventListener('mousedown', onGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onGesture, { capture: true, passive: true });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
  });
}

/**
 * High-precision Web Audio API engine that handles:
 * - Procedural multi-track electronic music synthesis for built-in songs (sample-accurate scheduling!)
 * - Uploaded local AudioBuffer playback (for Studio / AI test-play)
 * - Crisp hit sound effects (tap, hold tick, miss)
 */
export class BeatverseAudioEngine {
  private ctx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private musicVolume = 0.72;
  private sfxVolume = 0.55;
  private uiSfxEnabled = true;

  private schedulerTimer: number | null = null;
  private isPlaying = false;
  private activeSpec: SynthPatternSpec | null = null;
  private activeBuffer: AudioBuffer | null = null;
  private bufferSource: AudioBufferSourceNode | null = null;

  private startCtxTime = 0; // audioContext.currentTime anchor
  private pausedOffsetSec = 0;
  private playbackRate = 1;
  private nextStepIdx = 0;

  ensureContext(): AudioContext {
    const shared = getSharedAudioContext();
    if (this.ctx !== shared || !this.musicGain || !this.sfxGain) {
      this.ctx = shared;

      this.musicGain = shared.createGain();
      this.musicGain.gain.value = this.musicVolume;
      this.musicGain.connect(shared.destination);

      this.sfxGain = shared.createGain();
      this.sfxGain.gain.value = this.sfxVolume;
      this.sfxGain.connect(shared.destination);

      this.noiseBuffer = getSharedNoiseBuffer(shared);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  getContextState(): AudioContextState | 'uninitialized' {
    return this.ctx?.state ?? sharedAudioCtx?.state ?? 'uninitialized';
  }

  setVolumes(musicVol: number, sfxVol: number) {
    this.musicVolume = Math.max(0, Math.min(1, musicVol));
    this.sfxVolume = Math.max(0, Math.min(1, sfxVol));
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(this.musicVolume, this.ctx.currentTime, 0.02);
    }
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.02);
    }
  }

  setUiSfxEnabled(enabled: boolean) {
    this.uiSfxEnabled = enabled;
  }

  getCurrentTimeSec(): number {
    if (!this.ctx) return this.pausedOffsetSec;
    if (!this.isPlaying) return this.pausedOffsetSec;
    return Math.max(0, this.pausedOffsetSec + (this.ctx.currentTime - this.startCtxTime) * this.playbackRate);
  }

  getIsPlaying(): boolean {
    return this.isPlaying;
  }

  startSynth(spec: SynthPatternSpec, offsetSec = 0, rate = 1) {
    this.stop();
    const ctx = this.ensureContext();
    this.activeSpec = spec;
    this.activeBuffer = null;
    this.playbackRate = Math.max(0.5, Math.min(2, rate));
    this.pausedOffsetSec = Math.max(0, offsetSec);
    this.startCtxTime = ctx.currentTime;
    this.isPlaying = true;

    const trackStepSec = 60 / spec.bpm / 4; // 16th note resolution in track seconds
    this.nextStepIdx = Math.floor(this.pausedOffsetSec / trackStepSec);

    const scheduleAheadSec = 0.14;
    const tick = () => {
      if (!this.isPlaying || !this.activeSpec || !this.ctx) return;
      const now = this.ctx.currentTime;
      const tStep = 60 / this.activeSpec.bpm / 4;
      const maxSteps = Math.floor(this.activeSpec.durationSec / tStep);

      while (this.nextStepIdx < maxSteps) {
        const trackTime = this.nextStepIdx * tStep;
        const eventTime = this.startCtxTime + (trackTime - this.pausedOffsetSec) / this.playbackRate;
        if (eventTime > now + scheduleAheadSec) break;
        if (eventTime >= now - 0.03) {
          this.scheduleSynthStep(this.activeSpec, this.nextStepIdx, Math.max(now, eventTime));
        }
        this.nextStepIdx++;
      }
    };

    tick();
    this.schedulerTimer = window.setInterval(tick, 25);
  }

  startAudioBuffer(buffer: AudioBuffer, offsetSec = 0, rate = 1) {
    this.stop();
    const ctx = this.ensureContext();
    this.activeSpec = null;
    this.activeBuffer = buffer;
    this.playbackRate = Math.max(0.25, Math.min(2, rate));
    this.pausedOffsetSec = Math.max(0, Math.min(offsetSec, Math.max(0, buffer.duration - 0.01)));
    this.startCtxTime = ctx.currentTime;
    this.isPlaying = true;

    const launchSource = () => {
      if (!this.isPlaying || this.activeBuffer !== buffer || !this.ctx || !this.musicGain) return;
      this.startCtxTime = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = this.playbackRate;
      src.connect(this.musicGain);
      try {
        src.start(0, this.pausedOffsetSec);
        this.bufferSource = src;
      } catch {
        // ignore if already stopped or offset at end
      }
    };

    if (ctx.state === 'suspended') {
      ctx
        .resume()
        .then(() => {
          if (this.isPlaying && this.activeBuffer === buffer && !this.bufferSource) {
            launchSource();
          }
        })
        .catch(() => {});
    } else {
      launchSource();
    }
  }

  pause() {
    if (!this.isPlaying) return;
    this.pausedOffsetSec = this.getCurrentTimeSec();
    this.isPlaying = false;
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    if (this.bufferSource) {
      try {
        this.bufferSource.stop();
      } catch {
        // already stopped
      }
      this.bufferSource.disconnect();
      this.bufferSource = null;
    }
  }

  resume() {
    if (this.isPlaying) return;
    const targetOffset = this.pausedOffsetSec;
    if (this.activeSpec) {
      this.startSynth(this.activeSpec, targetOffset, this.playbackRate);
    } else if (this.activeBuffer) {
      this.startAudioBuffer(this.activeBuffer, targetOffset, this.playbackRate);
    }
  }

  stop() {
    this.isPlaying = false;
    this.pausedOffsetSec = 0;
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    if (this.bufferSource) {
      try {
        this.bufferSource.stop();
      } catch {
        // ignore
      }
      this.bufferSource.disconnect();
      this.bufferSource = null;
    }
  }

  playHitSfx(judgement: JudgementType) {
    if (this.sfxVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;

    if (judgement === 'MISS') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140, t);
      osc.frequency.exponentialRampToValueAtTime(65, t + 0.08);
      gain.gain.setValueAtTime(0.13, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.1);
      return;
    }

    // 1. Crisp 12ms filtered percussion attack transient (makes taps feel physical & snappy)
    if (this.noiseBuffer) {
      const click = ctx.createBufferSource();
      click.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(judgement === 'PERFECT' ? 4200 : 2800, t);
      bp.Q.value = 1.6;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(judgement === 'PERFECT' ? 0.13 : 0.09, t);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 0.016);
      click.connect(bp);
      bp.connect(cg);
      cg.connect(this.sfxGain);
      click.start(t);
      click.stop(t + 0.02);
    }

    // 2. Warm tuned body tone
    const freq = judgement === 'PERFECT' ? 1046.5 : judgement === 'GOOD' ? 830.6 : 554.4;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.54, t + 0.048);
    gain.gain.setValueAtTime(judgement === 'PERFECT' ? 0.22 : 0.17, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.056);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.06);

    // 3. Subtle crystalline octave harmonic sparkle on PERFECT
    if (judgement === 'PERFECT') {
      const shimmer = ctx.createOscillator();
      const sg = ctx.createGain();
      shimmer.type = 'sine';
      shimmer.frequency.setValueAtTime(2093, t);
      shimmer.frequency.exponentialRampToValueAtTime(1568, t + 0.036);
      sg.gain.setValueAtTime(0.075, t);
      sg.gain.exponentialRampToValueAtTime(0.001, t + 0.042);
      shimmer.connect(sg);
      sg.connect(this.sfxGain);
      shimmer.start(t);
      shimmer.stop(t + 0.045);
    }
  }

  playMilestoneSfx(combo: number) {
    if (this.sfxVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;
    const freqs = combo >= 300 ? [880, 1318.5, 1760] : [783.99, 1174.66];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      const start = t + idx * 0.042;
      osc.frequency.setValueAtTime(f, start);
      g.gain.setValueAtTime(0.085, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + 0.18);
    });
  }

  playStageFinishSfx(tier: 'all_perfect' | 'full_combo' | 'clear') {
    if (this.sfxVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;
    const chord =
      tier === 'all_perfect'
        ? [523.25, 659.25, 783.99, 1046.5, 1567.98]
        : tier === 'full_combo'
          ? [523.25, 659.25, 783.99, 1174.66]
          : [440, 554.37, 659.25, 880];
    chord.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i === chord.length - 1 ? 'sine' : 'triangle';
      const start = t + i * 0.055;
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.14, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.36);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + 0.38);
    });
  }

  playResultTickSfx() {
    if (!this.uiSfxEnabled || this.sfxVolume <= 0.001) return;
    if (!this.ctx || this.ctx.state !== 'running' || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1180, t);
    g.gain.setValueAtTime(0.032, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.018);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.02);
  }

  playFailSfx() {
    if (this.sfxVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;

    // Dramatic descending arcade power-down chord for STAGE OUT
    [220, 165, 110].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 2 ? 'sawtooth' : 'triangle';
      const start = t + idx * 0.08;
      osc.frequency.setValueAtTime(freq, start);
      osc.frequency.exponentialRampToValueAtTime(Math.max(42, freq * 0.42), start + 0.36);
      gain.gain.setValueAtTime(0.18, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + 0.44);
    });
  }

  playClickSfx(accent = false) {
    if (!this.uiSfxEnabled || this.sfxVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = accent ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(accent ? 1320 : 920, t);
    osc.frequency.exponentialRampToValueAtTime(accent ? 660 : 460, t + 0.025);
    g.gain.setValueAtTime(accent ? 0.22 : 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.032);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.036);
  }

  playUiNavSfx() {
    if (
      !this.uiSfxEnabled ||
      this.sfxVolume <= 0.001 ||
      !this.ctx ||
      this.ctx.state !== 'running' ||
      !this.sfxGain
    ) {
      return;
    }
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(740, t);
    osc.frequency.exponentialRampToValueAtTime(1120, t + 0.028);
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.038);
  }

  playMatchFoundSfx() {
    if (this.sfxVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;
    // DJMAX-inspired energetic 3-note cyber arpeggio chime
    [587.33, 880, 1174.66].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const start = t + i * 0.065;
      osc.frequency.setValueAtTime(freq, start);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.015, start + 0.16);
      g.gain.setValueAtTime(0.18, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  }

  playVictorySfx(isWin: boolean) {
    if (this.sfxVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const t = ctx.currentTime;
    const notes = isWin ? [523.25, 659.25, 783.99, 1046.5] : [392.0, 349.23, 311.13];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = isWin ? 'triangle' : 'sine';
      const start = t + i * 0.085;
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.16, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.3);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(start);
      osc.stop(start + 0.32);
    });
  }

  playMetronomeTick(accent = false) {
    const ctx = this.ensureContext();
    this.scheduleMetronomeAt(ctx.currentTime, accent);
  }

  scheduleMetronomeAt(ctxTime: number, accent = false) {
    const ctx = this.ensureContext();
    const t = Math.max(ctx.currentTime, ctxTime);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = accent ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(accent ? 1175 : 784, t);
    osc.frequency.exponentialRampToValueAtTime(accent ? 587 : 392, t + 0.032);
    g.gain.setValueAtTime(Math.max(0.2, this.musicVolume * 0.38), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.048);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.052);
  }

  private scheduleSynthStep(spec: SynthPatternSpec, step: number, time: number) {
    if (!this.ctx || !this.musicGain) return;
    const scale = SCALE_INTERVALS[spec.scale];
    const bar = Math.floor(step / 16);
    const stepInBar = step % 16;
    const progress = (step * (60 / spec.bpm / 4)) / Math.max(1, spec.durationSec);
    const curveIdx = Math.min(
      spec.energyCurve.length - 1,
      Math.floor(progress * spec.energyCurve.length)
    );
    const energy = spec.energyCurve[curveIdx] ?? 0.7;

    // Chord progression indices (i - VI - III - VII style)
    const prog = [0, 5, 2, 6];
    const chordDegree = prog[bar % prog.length];
    const rootNote = spec.rootMidi + scale[chordDegree % scale.length];

    // 1. Kick drum
    const kickHit =
      spec.style === 'dnb'
        ? stepInBar === 0 || stepInBar === 10
        : stepInBar % 4 === 0 || (energy > 0.85 && stepInBar === 14);
    if (kickHit && energy > 0.28) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(spec.style === 'cyberpunk' ? 165 : 138, time);
      osc.frequency.exponentialRampToValueAtTime(38, time + 0.13);
      g.gain.setValueAtTime(0.45 * Math.min(1, energy + 0.2), time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
      osc.connect(g);
      g.connect(this.musicGain);
      osc.start(time);
      osc.stop(time + 0.17);
    }

    // 2. Snare / clap
    const snareHit =
      spec.style === 'dnb'
        ? stepInBar === 4 || stepInBar === 12
        : stepInBar === 4 || stepInBar === 12;
    if (snareHit && energy > 0.38 && this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1900, time);
      bp.Q.value = 0.8;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.2 * energy, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.12);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.musicGain);
      src.start(time);
      src.stop(time + 0.13);
    }

    // 3. Hi-hat
    if (this.noiseBuffer && (stepInBar % 2 === 0 || (energy > 0.72 && stepInBar % 2 === 1))) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(7500, time);
      const g = this.ctx.createGain();
      const accent = stepInBar % 4 === 2 ? 0.08 : 0.04;
      g.gain.setValueAtTime(accent * energy, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.035);
      src.connect(hp);
      hp.connect(g);
      g.connect(this.musicGain);
      src.start(time);
      src.stop(time + 0.04);
    }

    // 4. Bass line
    if (stepInBar % 2 === 0) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = spec.style === 'cyberpunk' ? 'sawtooth' : 'triangle';
      const bassMidi = rootNote - 12 + (stepInBar % 4 === 2 && energy > 0.6 ? 12 : 0);
      osc.frequency.setValueAtTime(midiToFreq(bassMidi), time);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(340 + energy * 900, time);
      g.gain.setValueAtTime(0.18 * Math.min(1, energy + 0.15), time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.musicGain);
      osc.start(time);
      osc.stop(time + 0.17);
    }

    // 5. Pad chord on bar start
    if (stepInBar === 0) {
      const dur = (60 / spec.bpm) * 3.8;
      [0, 2, 4].forEach((offset) => {
        const midi = spec.rootMidi + scale[(chordDegree + offset) % scale.length];
        const osc = this.ctx!.createOscillator();
        const filter = this.ctx!.createBiquadFilter();
        const g = this.ctx!.createGain();
        osc.type = spec.style === 'futurebass' ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(midiToFreq(midi), time);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1100 + energy * 1100, time);
        g.gain.setValueAtTime(0.001, time);
        g.gain.linearRampToValueAtTime(0.045 * Math.max(0.35, energy), time + 0.12);
        g.gain.exponentialRampToValueAtTime(0.001, time + dur);
        osc.connect(filter);
        filter.connect(g);
        g.connect(this.musicGain!);
        osc.start(time);
        osc.stop(time + dur + 0.05);
      });
    }

    // 6. Lead arpeggio melody
    const arpPattern = [0, 2, 4, 2, 5, 4, 2, 1];
    if (energy > 0.35 && (stepInBar % 2 === 0 || (energy > 0.78 && stepInBar % 4 === 3))) {
      const idx = (Math.floor(stepInBar / 2) + bar) % arpPattern.length;
      const deg = (chordDegree + arpPattern[idx]) % scale.length;
      const octaveBoost = energy > 0.8 && stepInBar >= 8 ? 12 : 0;
      const midi = spec.rootMidi + 12 + scale[deg] + octaveBoost;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = spec.style === 'synthwave' ? 'square' : 'triangle';
      osc.frequency.setValueAtTime(midiToFreq(midi), time);
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2200, time);
      g.gain.setValueAtTime(0.065 * energy, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.19);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.musicGain);
      osc.start(time);
      osc.stop(time + 0.2);
    }
  }

  dispose() {
    this.stop();
    // Disconnect only this engine's gain nodes; NEVER close the shared mobile-unlocked AudioContext!
    try {
      this.musicGain?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.sfxGain?.disconnect();
    } catch {
      // ignore
    }
    this.musicGain = null;
    this.sfxGain = null;
    this.ctx = null;
  }
}

// Shared singleton for SFX & preview
export const sharedAudioEngine = new BeatverseAudioEngine();
