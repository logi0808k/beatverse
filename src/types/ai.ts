import type { ChartNote, ChartValidationReport, DifficultyKey, KeyCount } from './game';

export interface AudioSection {
  name: 'intro' | 'verse' | 'build' | 'break' | 'climax' | 'outro';
  startMs: number;
  endMs: number;
  energy: number; // 0..1
  mood: string;
}

export interface AcousticBandOnset {
  timeMs: number;
  strength: number; // 0..1
  band: 'kick' | 'snare' | 'hihat' | 'melody';
}

export interface AudioAnalysisSummary {
  fileName: string;
  durationSec: number;
  durationMs: number;
  sampleRate: number;
  estimatedBpm: number;
  bpmConfidence: number; // 0..1
  timeSignature: string;
  musicStartMs: number;
  musicEndMs: number;
  averageEnergy: number;
  peakEnergy: number;
  beatTimesMs: number[];
  strongBeatsMs: number[];
  weakBeatsMs: number[];
  onsets: AcousticBandOnset[];
  sections: AudioSection[];
  energyEnvelope: number[]; // downsampled ~60 points 0..1
  repeatRegions: { startMs: number; endMs: number; label: string }[];
}

export interface AiChartGenerationRequest {
  mode?: 'audio_analysis';
  title: string;
  artist: string;
  youtubeUrl?: string;
  keyCount: KeyCount;
  difficulty: DifficultyKey;
  analysis: AudioAnalysisSummary;
  audioBase64?: string;
  audioMimeType?: string;
  rightsConfirmed: boolean;
}

export interface YouTubeAiChartGenerationRequest {
  mode: 'youtube_url';
  title: string;
  artist: string;
  youtubeUrl: string;
  youtubeId?: string;
  durationSec: number;
  durationKnown?: boolean;
  firstBeatOffsetMs?: number;
  bpm?: number;
  keyCount: KeyCount;
  difficulty: DifficultyKey;
}

export type AiListeningMode = 'youtube_direct_audio' | 'inline_audio_dsp' | 'metadata_fallback';

export interface AiChartGenerationResponse {
  provider: 'gemini' | 'dsp';
  model?: string;
  listeningMode?: AiListeningMode;
  firstBeatSec?: number;
  musicEndSec?: number;
  energyEnvelope?: number[];
  sections?: AudioSection[];
  keyMomentsCount?: number;
  metadata: {
    title: string;
    artist: string;
    bpm: number;
    durationSec: number;
    difficulty: DifficultyKey;
    timeSignature: string;
    styleSummary: string;
  };
  musicalAnalysis: {
    mood: string;
    drumCharacter: string;
    melodyShiftSummary: string;
    climaxRangeMs: [number, number];
    breakRangeMs: [number, number] | null;
  };
  notes: ChartNote[];
  validation: ChartValidationReport;
  retried: boolean;
  warnings: string[];
}

export interface BackendHealth {
  ok: boolean;
  apiReachable: boolean;
  appVersion?: string;
  betaMode?: boolean;
  betaStorageMode?: 'supabase' | 'local_file';
  betaAdminKeyConfigured?: boolean;
  geminiConfigured: boolean;
  geminiModel: string;
  geminiChartModel?: string;
  hybridMode?: boolean;
  thinkingLevel?: string | null;
  supabaseServerConfigured: boolean;
  rateLimit: { max: number; windowMs: number };
}
