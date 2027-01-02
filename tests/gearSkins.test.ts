import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeEffectiveRailWidth,
  resolveLaneNoteColor,
} from '../src/engine/gearRenderer';
import { DEFAULT_SETTINGS } from '../src/lib/localStore';
import {
  buildFullEquippedSkins,
  getSkinById,
  getUnlockedSkinIds,
  isSkinUnlocked,
  SKIN_CATEGORIES,
  SKINS,
} from '../src/lib/skins';

const ROOT = path.resolve(__dirname, '..');

describe('BEATVERSE Gear Skin System (Classic Default + 10 Arcade Gear Skins)', () => {
  it('preserves the original classic default skin when no custom skin is selected', () => {
    const def = getSkinById('default');
    expect(def.id).toBe('default');
    expect(def.name).toBe('기본');
    expect(def.gear.style).toBe('classic_default');
    expect(computeEffectiveRailWidth(def, 456)).toBe(0);
    expect(resolveLaneNoteColor(def, 0, 4, false)).toBe('#FF6B9E');
    expect(resolveLaneNoteColor(def, 1, 4, false)).toBe('#C084FC');
    expect(resolveLaneNoteColor(def, 2, 4, false)).toBe('#7DD3FC');
    expect(resolveLaneNoteColor(def, 3, 4, false)).toBe('#22D3EE');

    for (const cat of SKIN_CATEGORIES) {
      expect(DEFAULT_SETTINGS.equippedSkins[cat.id]).toBe('default');
    }
  });

  it('defines 11 unique skins (classic default + 10 distinct sculpted gear themes)', () => {
    expect(SKINS.length).toBe(11);
    const ids = new Set(SKINS.map((s) => s.id));
    const styles = new Set(SKINS.map((s) => s.gear.style));
    expect(ids.size).toBe(11);
    expect(styles.size).toBe(11);

    for (const skin of SKINS) {
      expect(skin.name.trim().length).toBeGreaterThan(0);
      expect(skin.gear.framePrimary).toMatch(/^#/);
      expect(skin.gear.frameAccent).toMatch(/^#/);
      expect(skin.gear.frameAccentAlt).toMatch(/^#/);
      expect(skin.gear.keyCapColors.length).toBeGreaterThanOrEqual(4);
      if (skin.gear.style !== 'classic_default') {
        expect(skin.gear.railWidth).toBeGreaterThanOrEqual(16);
        expect(resolveLaneNoteColor(skin, 0, 4, false)).toBe(skin.colors.notePrimary);
        expect(resolveLaneNoteColor(skin, 1, 4, false)).toBe(skin.colors.noteSecondary);
        expect(resolveLaneNoteColor(skin, 2, 7, true)).toBe(skin.colors.noteAccent);
      }
    }
  });

  it('unlocks default, circuit, and pastel at Lv.1 while preserving progression tiers', () => {
    const lv1 = getUnlockedSkinIds(1);
    expect(lv1).toContain('default');
    expect(lv1).toContain('circuit');
    expect(lv1).toContain('pastel');
    expect(isSkinUnlocked('default', 1)).toBe(true);
    expect(isSkinUnlocked('circuit', 1)).toBe(true);
    expect(isSkinUnlocked('pastel', 1)).toBe(true);
    expect(isSkinUnlocked('neon', 1)).toBe(false);
    expect(isSkinUnlocked('neon', 2)).toBe(true);
    expect(isSkinUnlocked('crimson', 6)).toBe(true);
    expect(isSkinUnlocked('street', 8)).toBe(true);
    expect(isSkinUnlocked('glow', 9)).toBe(false);
    expect(isSkinUnlocked('glow', 10)).toBe(true);
    expect(getUnlockedSkinIds(10).length).toBe(11);
  });

  it('builds a full 6-part equipped loadout and safely falls back to default', () => {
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
    const noir = getSkinById('glow');
    expect(computeEffectiveRailWidth(noir, 456)).toBe(noir.gear.railWidth);
    const mobileRail = computeEffectiveRailWidth(noir, 11);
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
