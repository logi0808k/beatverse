import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..');
const readSrc = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

describe('Desktop PC smooth sliding controls & 3-2-1 start/resume countdowns', () => {
  it('wires persistent SlidingHighlight into Desktop PC nav, Studio, and segmented tab groups', () => {
    const files = [
      'src/components/layout/AppShell.tsx',
      'src/pages/StudioPage.tsx',
      'src/components/studio/AiGeneratorPanel.tsx',
      'src/components/studio/StudioManagePanel.tsx',
      'src/pages/HomePage.tsx',
      'src/pages/PlayPage.tsx',
      'src/pages/PvpPage.tsx',
      'src/pages/CommunityPage.tsx',
      'src/pages/RankingPage.tsx',
      'src/pages/ProfilePage.tsx',
      'src/components/ui/AuthModal.tsx',
      'src/components/beta/BugReportModal.tsx',
    ];

    for (const file of files) {
      const content = readSrc(file);
      expect(content, `${file} should import SlidingHighlight`).toContain('SlidingHighlight');
      expect(content, `${file} should mark active item with data-slide-active`).toContain(
        'data-slide-active'
      );
    }

    const highlightSrc = readSrc('src/components/ui/SlidingHighlight.tsx');
    expect(highlightSrc).toContain('data-testid="sliding-highlight"');
    expect(highlightSrc).toContain('SLIDE_TRANSITION_CSS');
    expect(highlightSrc).toContain('parentElement');
  });

  it('uses 3 -> 2 -> 1 countdown for both initial game start and pause resume', () => {
    const gameplay = readSrc('src/components/game/GamePlayView.tsx');

    // Start countdown starts from 3 and decrements
    expect(gameplay).toContain("setCountdownPhase('start')");
    expect(gameplay).toContain('setCountdown(3)');
    expect(gameplay).toContain('remaining -= 1');
    expect(gameplay).not.toContain('setCountdown(1)');

    // Pause resume countdown closes pause overlay, keeps engine paused, counts 3 -> 2 -> 1, then calls resumePlaybackNow
    expect(gameplay).toContain("setCountdownPhase('resume')");
    expect(gameplay).toContain('resumePlaybackNow');
    expect(gameplay).toContain('cancelResumeCountdownToPause');
    expect(gameplay).toContain('data-testid="gameplay-countdown"');
    expect(gameplay).toContain('재개 준비');
  });
});
