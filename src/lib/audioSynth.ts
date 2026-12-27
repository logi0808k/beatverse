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
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicVolume;
      this.musicGain.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVolume;
      this.sfxGain.connect(this.ctx.destination);

      // Create short reusable white noise buffer for snares/hats
      const sr = this.ctx.sampleRate;
      this.noiseBuffer = this.ctx.createBuffer(1, sr * 0.5, sr);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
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
    this.playbackRate = Math.max(0.5, Math.min(2, rate));
    this.pausedOffsetSec = Math.max(0, Math.min(offsetSec, buffer.duration));
    this.startCtxTime = ctx.currentTime;
    this.isPlaying = true;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = this.playbackRate;
    src.connect(this.musicGain!);
    src.start(0, this.pausedOffsetSec);
    this.bufferSource = src;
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
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.1);
      return;
    }

    const freq = judgement === 'PERFECT' ? 1046 : judgement === 'GOOD' ? 830 : 560;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.55, t + 0.045);
    gain.gain.setValueAtTime(judgement === 'PERFECT' ? 0.24 : 0.18, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.06);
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
    if (this.sfxVolume <= 0.001) return;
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
    if (this.sfxVolume <= 0.001 || !this.ctx || this.ctx.state !== 'running' || !this.sfxGain) {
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
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

// Shared singleton for SFX & preview
export const sharedAudioEngine = new BeatverseAudioEngine();
