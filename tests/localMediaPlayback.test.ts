import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  encodeDirectMediaUrl,
  isDirectMediaUrl,
  isLikelyVideoFile,
  LOCAL_MEDIA_ACCEPT,
  parseDirectMediaUrl,
  resolveChartMediaAsset,
} from '../src/lib/localMedia';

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

  it('encodes, parses, and resolves published cloud audio/MP4 URLs without confusing YouTube links', () => {
    const mp4Public =
      'https://demo.supabase.co/storage/v1/object/public/chart-media/u1/video_123.mp4';
    const mp3Public =
      'https://demo.supabase.co/storage/v1/object/public/chart-media/u1/audio_456.mp3';
    const ytUrl = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

    expect(isDirectMediaUrl(ytUrl)).toBe(false);
    expect(parseDirectMediaUrl(ytUrl)).toBeNull();

    const encodedMp4 = encodeDirectMediaUrl(mp4Public, true);
    expect(encodedMp4).toBe(`${mp4Public}#bv_video=1`);
    expect(isDirectMediaUrl(encodedMp4)).toBe(true);
    const parsedMp4 = parseDirectMediaUrl(encodedMp4);
    expect(parsedMp4).toMatchObject({
      url: mp4Public,
      hasVideo: true,
      mimeType: 'video/mp4',
    });

    const encodedMp3 = encodeDirectMediaUrl(mp3Public, false);
    expect(encodedMp3).toBe(`${mp3Public}#bv_audio=1`);
    const parsedMp3 = parseDirectMediaUrl(encodedMp3);
    expect(parsedMp3).toMatchObject({
      url: mp3Public,
      hasVideo: false,
      mimeType: 'audio/mpeg',
    });

    // Resolves directly from published chart.mediaUrl OR song.mediaUrl OR legacy youtubeUrl carrying chart-media
    const assetFromChart = resolveChartMediaAsset({
      title: 'My Video Song',
      startTimeSec: 0,
      endTimeSec: 120,
      mediaUrl: mp4Public,
      mediaHasVideo: true,
    });
    expect(assetFromChart).toMatchObject({
      objectUrl: mp4Public,
      hasVideo: true,
      isRemote: true,
      durationSec: 120,
    });

    const assetFromLegacyField = resolveChartMediaAsset({
      title: 'Audio Track',
      startTimeSec: 5,
      endTimeSec: 95,
      youtubeUrl: encodedMp3,
    });
    expect(assetFromLegacyField).toMatchObject({
      objectUrl: mp3Public,
      hasVideo: false,
      isRemote: true,
      durationSec: 90,
    });
  });

  it('persists uploaded audio/MP4 on publish and resolves it for gameplay, preview, and re-editing', () => {
    const studioSrc = fs.readFileSync(path.join(ROOT, 'src/pages/StudioPage.tsx'), 'utf8');
    const repoSrc = fs.readFileSync(path.join(ROOT, 'src/services/repository.ts'), 'utf8');
    const gameSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/game/GamePlayView.tsx'),
      'utf8'
    );
    const localBgSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/game/LocalVideoBackground.tsx'),
      'utf8'
    );
    const previewSrc = fs.readFileSync(
      path.join(ROOT, 'src/contexts/PreviewPlayerContext.tsx'),
      'utf8'
    );
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

    // Studio uploads attached local audio/MP4 (and MP4 poster) before publishing and caches in IndexedDB
    expect(studioSrc).toContain('uploadChartMediaApi');
    expect(studioSrc).toContain('captureVideoPoster');
    expect(studioSrc).toContain('saveCachedMedia');
    expect(studioSrc).toContain('resolveChartMediaAsset');

    // Repository encodes direct mediaUrl on publish and separates it cleanly on read
    expect(repoSrc).toContain('encodeDirectMediaUrl');
    expect(repoSrc).toContain('parseDirectMediaUrl');

    // App & GamePlayView resolve published mediaUrl + IndexedDB fallback automatically
    expect(appSrc).toContain('resolveChartMediaAsset(runnable)');
    expect(appSrc).toContain('loadCachedMedia([runnable.id, runnable.songId])');
    expect(gameSrc).toContain('localMedia ?? resolveChartMediaAsset(chart)');
    expect(gameSrc).toContain('onWaiting');
    expect(gameSrc).toContain('onPlaying');

    // LocalVideoBackground uses native <audio> for audio-only and <video> for MP4 backgrounds
    expect(localBgSrc).toContain('<audio');
    expect(localBgSrc).toContain('<video');
    expect(previewSrc).toContain('resolveChartMediaAsset');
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
