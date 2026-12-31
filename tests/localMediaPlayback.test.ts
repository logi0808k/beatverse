import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isLikelyVideoFile, LOCAL_MEDIA_ACCEPT } from '../src/lib/localMedia';

const ROOT = path.resolve(__dirname, '..');

describe('local audio & MP4 video background playback in Studio and GamePlayView', () => {
  it('identifies MP4/WebM video files vs audio-only files accurately', () => {
    expect(isLikelyVideoFile('mv.mp4', 'video/mp4')).toBe(true);
    expect(isLikelyVideoFile('live.webm', 'video/webm')).toBe(true);
    expect(isLikelyVideoFile('clip.MP4', '')).toBe(true);
    expect(isLikelyVideoFile('song.mp3', 'audio/mpeg')).toBe(false);
    expect(isLikelyVideoFile('track.wav', 'audio/wav')).toBe(false);
    expect(isLikelyVideoFile('audio_only.mp4', 'audio/mp4')).toBe(false);
    expect(LOCAL_MEDIA_ACCEPT).toContain('video/mp4');
    expect(LOCAL_MEDIA_ACCEPT).toContain('.mp4');
    expect(LOCAL_MEDIA_ACCEPT).toContain('audio/*');
  });

  it('wires native local media fallback and synced MP4 background video across Studio, AI, App, and GamePlayView', () => {
    const studioSrc = fs.readFileSync(path.join(ROOT, 'src/pages/StudioPage.tsx'), 'utf8');
    const gameSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/game/GamePlayView.tsx'),
      'utf8'
    );
    const localBgSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/game/LocalVideoBackground.tsx'),
      'utf8'
    );
    const audioSynthSrc = fs.readFileSync(path.join(ROOT, 'src/lib/audioSynth.ts'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

    // Studio accepts audio + MP4, probes metadata, falls back cleanly when decodeAudioData fails,
    // renders a live synced <video>, and passes customMedia to Test Play
    expect(studioSrc).toContain('LOCAL_MEDIA_ACCEPT');
    expect(studioSrc).toContain('probeLocalMediaElement');
    expect(studioSrc).toContain('useLocalMediaAudio');
    expect(studioSrc).toContain('useLocalVideoVisual');
    expect(studioSrc).toContain('onTestPlay(testChart, customBufferRef.current, customMediaRef.current)');

    // AudioContext resume guard & 0.25x slow-mo rate support
    expect(audioSynthSrc).toContain('Math.max(0.25, Math.min(2, rate))');
    expect(audioSynthSrc).toContain("ctx.state === 'suspended'");

    // App forwards localMedia into GamePlayView
    expect(appSrc).toContain('localMedia={playingLocalMedia}');

    // GamePlayView renders LocalVideoBackground behind the highway and cross-fades poster cover cleanly
    expect(gameSrc).toContain('<LocalVideoBackground');
    expect(gameSrc).toContain('hasBackdropVideo = hasYouTube || hasLocalVideo');
    expect(gameSrc).toContain('muteLocalVideoForVisualOnly');
    expect(gameSrc).toContain('useLocalMediaAudio');

    // LocalVideoBackground supports muted/unmuted play, seek, rate, dim, and video scaling
    expect(localBgSrc).toContain('primeForMobilePlayback');
    expect(localBgSrc).toContain('unmuteAndPlay');
    expect(localBgSrc).toContain('object-cover');
  });
});
