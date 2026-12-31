import type { AcousticBandOnset, AudioAnalysisSummary, AudioSection } from '../types/ai';
import { clamp } from './utils';

const MAX_DECODE_FILE_BYTES = 120 * 1024 * 1024; // Avoid OOM when decoding huge MP4 video files

/**
 * Decodes an uploaded authorized audio/MP4 file into an AudioBuffer and extracts
 * real acoustic features: BPM (via onset autocorrelation), beat grid,
 * kick/snare/hihat/melody onset candidates, dynamic sections, and energy curve.
 */
export async function analyzeAudioFile(
  file: File,
  onProgress?: (pct: number, label: string) => void
): Promise<{ buffer: AudioBuffer; summary: AudioAnalysisSummary }> {
  if (file.size > MAX_DECODE_FILE_BYTES) {
    throw new Error('파일 크기가 120MB를 초과해 파형 분석을 건너뜁니다. 네이티브 재생 모드로 진행합니다.');
  }
  onProgress?.(10, '오디오 파일을 읽는 중...');
  const arrayBuffer = await file.arrayBuffer();

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    onProgress?.(25, '오디오 신호를 디코딩하는 중...');
    const buffer = await ctx.decodeAudioData(arrayBuffer);
    onProgress?.(45, '에너지 및 주파수 대역을 분석하는 중...');
    const summary = extractFeaturesFromBuffer(buffer, file.name, (p, lbl) => onProgress?.(p, lbl));
    onProgress?.(100, '분석 완료');
    return { buffer, summary };
  } finally {
    await ctx.close().catch(() => {});
  }
}

function extractFeaturesFromBuffer(
  buffer: AudioBuffer,
  fileName: string,
  onProgress?: (pct: number, label: string) => void
): AudioAnalysisSummary {
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const durationSec = buffer.duration;
  const durationMs = Math.round(durationSec * 1000);

  // Mix down to mono
  const mono = new Float32Array(length);
  const channels = buffer.numberOfChannels;
  for (let c = 0; c < channels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) {
      mono[i] += ch[i] / channels;
    }
  }

  // Frame-based energy & crude 1-pole filtered band proxies (fast, pure JS)
  const hop = Math.max(256, Math.round(sampleRate * 0.02)); // 20ms frames
  const frameCount = Math.floor(length / hop);
  const rms = new Float32Array(frameCount);
  const lowEnergy = new Float32Array(frameCount); // kick proxy
  const midEnergy = new Float32Array(frameCount); // snare / vocal proxy
  const highEnergy = new Float32Array(frameCount); // hihat proxy

  // Simple 1-pole low-pass and high-pass state
  const lpAlpha = 0.06; // ~200-350Hz cutoff at 44.1kHz
  const midAlpha = 0.35;
  let lp = 0;
  let mp = 0;

  for (let f = 0; f < frameCount; f++) {
    const start = f * hop;
    const end = Math.min(length, start + hop);
    let sumSq = 0;
    let sumLow = 0;
    let sumMid = 0;
    let sumHigh = 0;

    for (let i = start; i < end; i++) {
      const s = mono[i];
      lp += lpAlpha * (s - lp);
      mp += midAlpha * (s - mp);
      const low = lp;
      const mid = mp - lp;
      const high = s - mp;
      sumSq += s * s;
      sumLow += low * low;
      sumMid += mid * mid;
      sumHigh += high * high;
    }
    const n = Math.max(1, end - start);
    rms[f] = Math.sqrt(sumSq / n);
    lowEnergy[f] = Math.sqrt(sumLow / n);
    midEnergy[f] = Math.sqrt(sumMid / n);
    highEnergy[f] = Math.sqrt(sumHigh / n);
  }

  onProgress?.(65, '비트 온셋과 BPM을 추정하는 중...');

  // Spectral flux-like positive difference
  const onsetCurve = new Float32Array(frameCount);
  for (let f = 1; f < frameCount; f++) {
    const dLow = Math.max(0, lowEnergy[f] - lowEnergy[f - 1]);
    const dMid = Math.max(0, midEnergy[f] - midEnergy[f - 1]);
    const dHigh = Math.max(0, highEnergy[f] - highEnergy[f - 1]);
    onsetCurve[f] = dLow * 2.2 + dMid * 1.4 + dHigh * 0.9;
  }

  // Detect active music start and end
  let maxRms = 0.0001;
  let sumRms = 0;
  for (let f = 0; f < frameCount; f++) {
    if (rms[f] > maxRms) maxRms = rms[f];
    sumRms += rms[f];
  }
  const avgRms = sumRms / Math.max(1, frameCount);
  const threshold = Math.max(0.012, maxRms * 0.08);
  let startFrame = 0;
  while (startFrame < frameCount && rms[startFrame] < threshold) startFrame++;
  let endFrame = frameCount - 1;
  while (endFrame > startFrame && rms[endFrame] < threshold) endFrame--;

  const musicStartMs = Math.round(((startFrame * hop) / sampleRate) * 1000);
  const musicEndMs = Math.round(((endFrame * hop) / sampleRate) * 1000);

  // Autocorrelation over onsetCurve to estimate BPM in [75, 195]
  const fps = sampleRate / hop; // ~50 frames/sec
  const minLag = Math.max(4, Math.floor((fps * 60) / 195));
  const maxLag = Math.min(Math.floor(frameCount / 3), Math.ceil((fps * 60) / 75));
  const corrScores: { bpm: number; score: number }[] = [];

  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0;
    let count = 0;
    for (let f = startFrame; f < endFrame - lag; f++) {
      score += onsetCurve[f] * onsetCurve[f + lag];
      count++;
    }
    const normScore = count > 0 ? score / count : 0;
    const bpm = (fps * 60) / lag;
    // Slight prior preference around 110..150 BPM
    const prior = bpm >= 100 && bpm <= 155 ? 1.12 : 0.96;
    corrScores.push({ bpm, score: normScore * prior });
  }

  corrScores.sort((a, b) => b.score - a.score);
  let estimatedBpm = corrScores[0]?.bpm ?? 120;
  // Fold extreme tempos into natural dance/rhythm range
  while (estimatedBpm < 84) estimatedBpm *= 2;
  while (estimatedBpm > 186) estimatedBpm /= 2;
  estimatedBpm = Math.round(estimatedBpm);

  const topScore = corrScores[0]?.score ?? 0;
  const medianScore = corrScores[Math.floor(corrScores.length / 2)]?.score ?? 0.0001;
  const bpmConfidence = clamp((topScore / Math.max(0.0001, medianScore) - 1) / 4, 0.25, 0.98);

  onProgress?.(82, '구간 및 리듬 이벤트를 추출하는 중...');

  // Extract band onsets with adaptive local threshold
  const onsets: AcousticBandOnset[] = [];
  const win = 8;
  const detectBand = (
    arr: Float32Array,
    band: AcousticBandOnset['band'],
    minGapFrames: number,
    sens: number
  ) => {
    let last = -999;
    let peakVal = 0.0001;
    for (let i = 1; i < frameCount; i++) {
      const diff = arr[i] - arr[i - 1];
      if (diff > peakVal) peakVal = diff;
    }
    for (let f = 2; f < frameCount - 2; f++) {
      const diff = Math.max(0, arr[f] - arr[f - 1]);
      if (diff <= 0) continue;
      let localSum = 0;
      let localCnt = 0;
      for (let k = Math.max(1, f - win); k < Math.min(frameCount, f + win); k++) {
        localSum += Math.max(0, arr[k] - arr[k - 1]);
        localCnt++;
      }
      const localMean = localSum / Math.max(1, localCnt);
      if (
        diff > localMean * sens &&
        diff > peakVal * 0.14 &&
        diff >= Math.max(0, arr[f - 1] - arr[f - 2]) &&
        diff >= Math.max(0, arr[f + 1] - arr[f]) &&
        f - last >= minGapFrames
      ) {
        onsets.push({
          timeMs: Math.round(((f * hop) / sampleRate) * 1000),
          strength: clamp(diff / peakVal, 0.15, 1),
          band,
        });
        last = f;
      }
    }
  };

  detectBand(lowEnergy, 'kick', 9, 1.85);
  detectBand(midEnergy, 'snare', 8, 1.9);
  detectBand(highEnergy, 'hihat', 6, 2.05);
  detectBand(rms, 'melody', 11, 1.75);
  onsets.sort((a, b) => a.timeMs - b.timeMs);

  // Align beat grid phase to strongest kick onset cluster
  const beatMs = 60000 / estimatedBpm;
  const kickOnsets = onsets.filter((o) => o.band === 'kick');
  let bestPhase = musicStartMs % beatMs;
  let bestPhaseScore = -1;
  for (let step = 0; step < 24; step++) {
    const phase = (step / 24) * beatMs;
    let s = 0;
    for (const o of kickOnsets) {
      const mod = ((o.timeMs - phase) % beatMs + beatMs) % beatMs;
      const dist = Math.min(mod, beatMs - mod);
      if (dist < 40) s += o.strength;
    }
    if (s > bestPhaseScore) {
      bestPhaseScore = s;
      bestPhase = phase;
    }
  }

  const beatTimesMs: number[] = [];
  const strongBeatsMs: number[] = [];
  const weakBeatsMs: number[] = [];
  let beatIdx = 0;
  for (let t = bestPhase; t < musicEndMs - 150; t += beatMs) {
    if (t >= Math.max(0, musicStartMs - 120)) {
      const rt = Math.round(t);
      beatTimesMs.push(rt);
      if (beatIdx % 4 === 0 || beatIdx % 4 === 2) strongBeatsMs.push(rt);
      else weakBeatsMs.push(rt);
      beatIdx++;
    }
  }

  // Downsample energy envelope to 60 bins
  const bins = 60;
  const energyEnvelope: number[] = [];
  const framesPerBin = Math.max(1, Math.floor(frameCount / bins));
  for (let b = 0; b < bins; b++) {
    let s = 0;
    let c = 0;
    for (let f = b * framesPerBin; f < Math.min(frameCount, (b + 1) * framesPerBin); f++) {
      s += rms[f];
      c++;
    }
    energyEnvelope.push(Math.round(clamp(s / Math.max(1, c) / maxRms, 0, 1) * 1000) / 1000);
  }

  // Segment song into musical sections based on energy envelope
  const sections: AudioSection[] = [];
  const numSegs = clamp(Math.round(durationSec / 22), 4, 8);
  const segLenMs = Math.round(durationMs / numSegs);
  const avgBin = energyEnvelope.reduce((a, b) => a + b, 0) / Math.max(1, energyEnvelope.length);

  for (let i = 0; i < numSegs; i++) {
    const sStart = i * segLenMs;
    const sEnd = i === numSegs - 1 ? durationMs : (i + 1) * segLenMs;
    const b0 = Math.floor((i / numSegs) * bins);
    const b1 = Math.max(b0 + 1, Math.floor(((i + 1) / numSegs) * bins));
    const slice = energyEnvelope.slice(b0, b1);
    const e = slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length);

    let name: AudioSection['name'] = 'verse';
    let mood = '리드미컬';
    if (i === 0) {
      name = 'intro';
      mood = '도입부';
    } else if (i === numSegs - 1) {
      name = 'outro';
      mood = '마무리';
    } else if (e >= Math.max(0.75, avgBin * 1.18)) {
      name = 'climax';
      mood = '고조/클라이맥스';
    } else if (e <= avgBin * 0.72) {
      name = 'break';
      mood = '차분한 브레이크';
    } else if (e > avgBin) {
      name = 'build';
      mood = '에너지 상승';
    }

    sections.push({
      name,
      startMs: sStart,
      endMs: sEnd,
      energy: Math.round(e * 100) / 100,
      mood,
    });
  }

  // Approximate repeat regions (e.g., verse/chorus pairs of similar energy)
  const repeatRegions: { startMs: number; endMs: number; label: string }[] = [];
  const climaxSegs = sections.filter((s) => s.name === 'climax');
  if (climaxSegs.length >= 2) {
    repeatRegions.push({
      startMs: climaxSegs[0].startMs,
      endMs: climaxSegs[0].endMs,
      label: '반복 클라이맥스 A',
    });
    repeatRegions.push({
      startMs: climaxSegs[1].startMs,
      endMs: climaxSegs[1].endMs,
      label: '반복 클라이맥스 B',
    });
  }

  // Evenly cap onsets across the FULL song duration (never truncate the second half!)
  const MAX_ONSETS = 1800;
  let balancedOnsets = onsets;
  if (onsets.length > MAX_ONSETS) {
    const bucketCount = 60;
    const perBucket = Math.max(10, Math.floor(MAX_ONSETS / bucketCount));
    const bucketMs = Math.max(1, durationMs / bucketCount);
    const buckets: AcousticBandOnset[][] = Array.from({ length: bucketCount }, () => []);
    for (const o of onsets) {
      const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor(o.timeMs / bucketMs)));
      buckets[idx].push(o);
    }
    balancedOnsets = buckets
      .flatMap((b) =>
        b
          .sort((a, c) => c.strength - a.strength)
          .slice(0, perBucket)
      )
      .sort((a, c) => a.timeMs - c.timeMs)
      .slice(0, MAX_ONSETS);
  }

  return {
    fileName,
    durationSec: Math.round(durationSec * 100) / 100,
    durationMs,
    sampleRate,
    estimatedBpm,
    bpmConfidence: Math.round(bpmConfidence * 100) / 100,
    timeSignature: '4/4',
    musicStartMs,
    musicEndMs,
    averageEnergy: Math.round(clamp(avgRms / maxRms, 0, 1) * 100) / 100,
    peakEnergy: 1,
    beatTimesMs,
    strongBeatsMs,
    weakBeatsMs,
    onsets: balancedOnsets,
    sections,
    energyEnvelope,
    repeatRegions,
  };
}
