import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeEffectiveRailWidth,
  resolveLaneNoteColor,
} from '../src/engine/gearRenderer';
import {
  buildFullEquippedSkins,
  getSkinById,
  getUnlockedSkinIds,
  isSkinUnlocked,
  SKIN_CATEGORIES,
  SKINS,
} from '../src/lib/skins';

const ROOT = path.resolve(__dirname, '..');

describe('BEATVERSE Gear Skin System (10 Bespoke Skins)', () => {
  it('defines 10 distinct skins with complete sculpted gear specs and valid keycap palettes', () => {
    expect(SKINS.length).toBe(10);
    const ids = new Set(SKINS.map((s) => s.id));
    const styles = new Set(SKINS.map((s) => s.gear.style));
    expect(ids.size).toBe(10);
    expect(styles.size).toBe(10);

    for (const skin of SKINS) {
      expect(skin.name.trim().length).toBeGreaterThan(0);
      expect(skin.gear.framePrimary).toMatch(/^#/);
      expect(skin.gear.frameAccent).toMatch(/^#/);
      expect(skin.gear.frameAccentAlt).toMatch(/^#/);
      expect(skin.gear.railWidth).toBeGreaterThanOrEqual(16);
      expect(skin.gear.keyCapColors.length).toBeGreaterThanOrEqual(4);
      expect(resolveLaneNoteColor(skin, 0, 4, false)).toBe(skin.colors.notePrimary);
      expect(resolveLaneNoteColor(skin, 1, 4, false)).toBe(skin.colors.noteSecondary);
      expect(resolveLaneNoteColor(skin, 2, 7, true)).toBe(skin.colors.noteAccent);
    }
  });

  it('unlocks default and pastel immediately at Lv.1 while preserving progression tiers', () => {
    const lv1 = getUnlockedSkinIds(1);
    expect(lv1).toContain('default');
    expect(lv1).toContain('pastel');
    expect(isSkinUnlocked('default', 1)).toBe(true);
    expect(isSkinUnlocked('pastel', 1)).toBe(true);
    expect(isSkinUnlocked('neon', 1)).toBe(false);
    expect(isSkinUnlocked('neon', 2)).toBe(true);
    expect(isSkinUnlocked('crimson', 6)).toBe(true);
    expect(isSkinUnlocked('street', 8)).toBe(true);
    expect(isSkinUnlocked('glow', 9)).toBe(false);
    expect(isSkinUnlocked('glow', 10)).toBe(true);
    expect(getUnlockedSkinIds(10).length).toBe(10);
  });

  it('builds a full 6-part equipped loadout and safely falls back on unknown IDs', () => {
    const pastelSet = buildFullEquippedSkins('pastel');
    expect(SKIN_CATEGORIES.length).toBe(6);
    for (const cat of SKIN_CATEGORIES) {
      expect(pastelSet[cat.id]).toBe('pastel');
    }

    const fallbackSet = buildFullEquippedSkins('non-existent-id');
    expect(fallbackSet.laneBg).toBe('default');
    expect(fallbackSet.note).toBe('default');
    expect(fallbackSet.uiTheme).toBe('default');
  });

  it('scales chassis side rails gracefully on 390px mobile and preserves full rails on desktop', () => {
    const gothic = getSkinById('glow');
    // Desktop 1280px (boardX ~456px) -> full ornate rail width
    expect(computeEffectiveRailWidth(gothic, 456)).toBe(gothic.gear.railWidth);
    // Mobile 390px 4K (boardX ~11px) -> compact non-clipping rail border
    const mobileRail = computeEffectiveRailWidth(gothic, 11);
    expect(mobileRail).toBeGreaterThanOrEqual(4);
    expect(mobileRail).toBeLessThanOrEqual(9);
  });

  it('wires offscreen-cached sculpted gear rendering into RhythmEngine and full-set switching across UI', () => {
    const engineSrc = fs.readFileSync(path.join(ROOT, 'src/engine/RhythmEngine.ts'), 'utf8');
    expect(engineSrc).toContain('gearCacheCanvas');
    expect(engineSrc).toContain('renderStaticGearChassis');
    expect(engineSrc).toContain('renderDynamicGearAccents');
    expect(engineSrc).toContain('renderMechanicalKeyDeck');
    expect(engineSrc).toContain('this.uiSkin');

    const profileSrc = fs.readFileSync(path.join(ROOT, 'src/pages/ProfilePage.tsx'), 'utf8');
    expect(profileSrc).toContain('buildFullEquippedSkins');
    expect(profileSrc).toContain('세트 전체 적용');

    const playSrc = fs.readFileSync(path.join(ROOT, 'src/pages/PlayPage.tsx'), 'utf8');
    expect(playSrc).toContain('buildFullEquippedSkins');

    const gpSrc = fs.readFileSync(path.join(ROOT, 'src/components/game/GamePlayView.tsx'), 'utf8');
    expect(gpSrc).toContain('buildFullEquippedSkins');
    expect(gpSrc).toContain('기어 스킨');
  });
});
