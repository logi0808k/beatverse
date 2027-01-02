import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..');

describe('BEATVERSE Quality & Tactile Polish Upgrades', () => {
  it('precomputes simultaneous chord connector spans and Welford UR + hitTimeline in RhythmEngine', () => {
    const engineSrc = fs.readFileSync(path.join(ROOT, 'src/engine/RhythmEngine.ts'), 'utf8');
    expect(engineSrc).toContain('chordMinLane');
    expect(engineSrc).toContain('chordMaxLane');
    expect(engineSrc).toContain('welfordM2');
    expect(engineSrc).toContain('unstableRate');
    expect(engineSrc).toContain('hitTimeline');
    expect(engineSrc).toContain('onMilestoneSfx');
  });

  it('wires uiSfxEnabled setting into BeatverseAudioEngine, SettingsContext, and SettingsPage', () => {
    const audioSrc = fs.readFileSync(path.join(ROOT, 'src/lib/audioSynth.ts'), 'utf8');
    expect(audioSrc).toContain('setUiSfxEnabled');
    expect(audioSrc).toContain('playStageFinishSfx');
    expect(audioSrc).toContain('playMilestoneSfx');
    expect(audioSrc).toContain('playResultTickSfx');

    const ctxSrc = fs.readFileSync(path.join(ROOT, 'src/contexts/SettingsContext.tsx'), 'utf8');
    expect(ctxSrc).toContain('setUiSfxEnabled');

    const settingsSrc = fs.readFileSync(path.join(ROOT, 'src/pages/SettingsPage.tsx'), 'utf8');
    expect(settingsSrc).toContain('UI 조작 효과음');
  });

  it('renders interruptible on-stage finish banner in GamePlayView and HitTimingGraph in ResultView', () => {
    const gpSrc = fs.readFileSync(path.join(ROOT, 'src/components/game/GamePlayView.tsx'), 'utf8');
    expect(gpSrc).toContain('stage-finish-banner');
    expect(gpSrc).toContain('ALL PERFECT');
    expect(gpSrc).toContain('FULL COMBO');
    expect(gpSrc).toContain('STAGE CLEAR');
    expect(gpSrc).toContain('flushPendingFinish');

    const resSrc = fs.readFileSync(path.join(ROOT, 'src/components/game/ResultView.tsx'), 'utf8');
    expect(resSrc).toContain('HitTimingGraph');
    expect(resSrc).toContain('playResultTickSfx');

    const graphSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/game/HitTimingGraph.tsx'),
      'utf8'
    );
    expect(graphSrc).toContain('hit-timing-graph');
    expect(graphSrc).toContain('unstableRate');
  });
});
