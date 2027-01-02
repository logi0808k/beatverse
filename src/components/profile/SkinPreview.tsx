import { useEffect, useRef } from 'react';
import {
  computeEffectiveRailWidth,
  drawNoteShapePath,
  drawRoundRectPath,
  renderDynamicGearAccents,
  renderMechanicalKeyDeck,
  renderStaticGearChassis,
  resolveLaneNoteColor,
  type GearRenderGeometry,
} from '../../engine/gearRenderer';
import { getSkinById } from '../../lib/skins';
import type { EquippedSkins } from '../../types/game';

interface SkinPreviewProps {
  skinId: string;
  /** Optional custom 6-part mix to preview the player's exact mixed loadout */
  mixSkins?: EquippedSkins;
  width?: number;
  height?: number;
  /** When false, renders a crisp 1-frame static showcase snapshot (zero rAF overhead for gallery cards) */
  animated?: boolean;
  className?: string;
}

const DEMO_NOTES = [
  { lane: 0, phase: 0.08, hold: 0 },
  { lane: 2, phase: 0.34, hold: 0.24 },
  { lane: 1, phase: 0.62, hold: 0 },
  { lane: 3, phase: 0.85, hold: 0 },
];

const DEMO_KEY_BINDINGS = ['KeyD', 'KeyF', 'KeyJ', 'KeyK'];

/**
 * High-fidelity Canvas preview powered by the exact same sculpted Gear Chassis,
 * Hardware Accent, and Illuminated Mechanical Keycap Deck renderer used in live gameplay.
 */
export function SkinPreview({
  skinId,
  mixSkins,
  width = 280,
  height = 356,
  animated = true,
  className = '',
}: SkinPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const laneSkinId = mixSkins?.laneBg ?? skinId;
  const noteSkinId = mixSkins?.note ?? skinId;
  const lineSkinId = mixSkins?.judgeLine ?? skinId;
  const judgeSkinId = mixSkins?.judgeEffect ?? skinId;
  const comboSkinId = mixSkins?.comboEffect ?? skinId;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const laneSkin = getSkinById(laneSkinId);
    const noteSkin = getSkinById(noteSkinId);
    const lineSkin = getSkinById(lineSkinId);
    const judgeSkin = getSkinById(judgeSkinId);
    const comboSkin = getSkinById(comboSkinId);

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isCompact = width <= 165;
    const lanes = 4;
    const boardW = Math.round(width * (isCompact ? 0.58 : 0.66));
    const boardX = Math.round((width - boardW) / 2);
    const laneW = boardW / lanes;
    const judgeY = Math.round(height * (isCompact ? 0.74 : 0.77));
    const railW = computeEffectiveRailWidth(laneSkin, boardX);

    const geom: GearRenderGeometry = {
      W: width,
      H: height,
      boardX,
      boardW,
      laneW,
      keyCount: lanes,
      judgeY,
      isUp: false,
      railW,
    };

    // Pre-render the static gear chassis once onto an offscreen canvas for effortless 60fps previews
    const staticCanvas = document.createElement('canvas');
    staticCanvas.width = canvas.width;
    staticCanvas.height = canvas.height;
    const sCtx = staticCanvas.getContext('2d');
    if (sCtx) {
      sCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderStaticGearChassis(sCtx, laneSkin, geom);
    }

    const judgeLineGrad = ctx.createLinearGradient(boardX, 0, boardX + boardW, 0);
    judgeLineGrad.addColorStop(0, lineSkin.gear.frameAccent);
    judgeLineGrad.addColorStop(0.5, lineSkin.colors.judgeLine);
    judgeLineGrad.addColorStop(1, lineSkin.gear.frameAccentAlt);

    const noteH = isCompact ? 8 : 13;

    const drawFrame = (t: number) => {
      ctx.clearRect(0, 0, width, height);

      // Subtle atmospheric studio backdrop behind the gear cabinet
      const bgGrad = ctx.createRadialGradient(
        width / 2,
        height * 0.42,
        12,
        width / 2,
        height * 0.5,
        Math.max(width, height) * 0.7
      );
      bgGrad.addColorStop(0, `${laneSkin.gear.frameAccent}24`);
      bgGrad.addColorStop(0.6, '#090B12');
      bgGrad.addColorStop(1, '#05060B');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      // Blit offscreen sculpted gear chassis
      ctx.drawImage(staticCanvas, 0, 0, width, height);

      const beatPulse = 1 - ((t * 2.1) % 1);
      renderDynamicGearAccents(ctx, laneSkin, geom, beatPulse, animated ? 3 : 2, true);

      // Compute simulated key presses & lane hits synchronized to falling notes
      const keyPressed = [false, false, false, false];
      const laneGlow = [0, 0, 0, 0];
      const receptorImpact = [0, 0, 0, 0];

      for (const dn of DEMO_NOTES) {
        const p = (t * 0.56 + dn.phase) % 1;
        const distToHit = Math.abs(p - 0.88);
        if (distToHit < 0.085) {
          const hitStrength = 1 - distToHit / 0.085;
          keyPressed[dn.lane] = hitStrength > 0.32;
          laneGlow[dn.lane] = Math.max(laneGlow[dn.lane], hitStrength);
          receptorImpact[dn.lane] = Math.max(receptorImpact[dn.lane], hitStrength * 0.9);
        }
      }
      if (!animated) {
        keyPressed[1] = true;
        laneGlow[1] = 0.85;
        receptorImpact[1] = 0.55;
      }

      // Pressed lane beams
      for (let i = 0; i < lanes; i++) {
        if (laneGlow[i] <= 0.04) continue;
        const lx = boardX + i * laneW;
        const laneColor = resolveLaneNoteColor(noteSkin, i, lanes, false);
        const beamH = judgeY * 0.58;
        const grad = ctx.createLinearGradient(0, judgeY, 0, judgeY - beamH);
        grad.addColorStop(0, `${laneColor}52`);
        grad.addColorStop(1, 'transparent');
        ctx.save();
        ctx.globalAlpha = laneGlow[i];
        ctx.fillStyle = grad;
        ctx.fillRect(lx + 1, judgeY - beamH, laneW - 2, beamH);
        ctx.restore();
      }

      // Falling sculpted tap & crystal hold notes
      const padX = Math.max(2, laneW * 0.09);
      const nw = laneW - padX * 2;
      for (const dn of DEMO_NOTES) {
        const p = (t * 0.56 + dn.phase) % 1;
        if (p > 0.92) continue;
        const y = (p / 0.88) * judgeY;
        const lx = boardX + dn.lane * laneW;
        const nx = lx + padX;
        const primaryColor = resolveLaneNoteColor(noteSkin, dn.lane, lanes, false);

        if (dn.hold > 0) {
          const holdLen = Math.round(height * dn.hold);
          const bodyTop = Math.max(4, y - holdLen);
          const bodyH = Math.max(4, y - bodyTop);
          ctx.fillStyle = `${primaryColor}3D`;
          drawRoundRectPath(ctx, nx, bodyTop, nw, bodyH, 4);
          ctx.fill();
          ctx.strokeStyle = primaryColor;
          ctx.lineWidth = 1.3;
          drawRoundRectPath(ctx, nx, bodyTop, nw, bodyH, 4);
          ctx.stroke();
          ctx.strokeStyle = 'rgba(255,255,255,0.5)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(nx + nw / 2, bodyTop + 2);
          ctx.lineTo(nx + nw / 2, y - 2);
          ctx.stroke();
        }

        // Halo
        ctx.save();
        ctx.globalAlpha = 0.25;
        ctx.fillStyle = primaryColor;
        drawNoteShapePath(ctx, nx - 1.5, y - noteH / 2 - 1.5, nw + 3, noteH + 3, noteSkin.noteShape);
        ctx.fill();
        ctx.globalAlpha = 1;

        // Body + high-contrast dark rim + glossy core
        ctx.fillStyle = primaryColor;
        drawNoteShapePath(ctx, nx, y - noteH / 2, nw, noteH, noteSkin.noteShape);
        ctx.fill();
        ctx.strokeStyle = 'rgba(6, 8, 16, 0.55)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
        const coreH = Math.max(2, noteH * 0.3);
        drawRoundRectPath(ctx, nx + 2.5, y - coreH / 2, Math.max(4, nw - 5), coreH, coreH / 2);
        ctx.fill();
        ctx.restore();
      }

      // Sculpted Theme Judge Line (+ Metallic Rail Anchor Lugs for arcade gears)
      const isClassicLine = lineSkin.gear.style === 'classic_default';
      ctx.save();
      ctx.globalAlpha = 0.32 + beatPulse * 0.16;
      ctx.fillStyle = judgeLineGrad;
      ctx.fillRect(boardX, judgeY - 4.5, boardW, 9);
      ctx.globalAlpha = 1;
      ctx.fillStyle = judgeLineGrad;
      ctx.fillRect(boardX, judgeY - 1.8, boardW, 3.6);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.fillRect(boardX, judgeY - 0.55, boardW, 1.1);
      if (!isClassicLine) {
        ctx.fillStyle = lineSkin.gear.frameAccent;
        ctx.fillRect(boardX - 2.5, judgeY - 3.5, 3.5, 7);
        ctx.fillStyle = lineSkin.gear.frameAccentAlt;
        ctx.fillRect(boardX + boardW - 1, judgeY - 3.5, 3.5, 7);
      }
      ctx.restore();

      // Hit shockwave rings on active lane impacts
      for (let i = 0; i < lanes; i++) {
        const imp = receptorImpact[i];
        if (imp <= 0.08) continue;
        const cx = boardX + i * laneW + laneW / 2;
        const r = laneW * (0.28 + (1 - imp) * 0.45);
        ctx.save();
        ctx.globalAlpha = imp * 0.85;
        ctx.strokeStyle = judgeSkin.colors.perfect;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(cx, judgeY, r, r * 0.38, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Illuminated Mechanical Keycap Deck
      renderMechanicalKeyDeck(ctx, laneSkin, geom, {
        keyBindings: DEMO_KEY_BINDINGS,
        keyPressed,
        laneGlow,
        receptorImpact,
        showHpBar: false,
        compact: isCompact,
      });

      // Full preview overlay: live Combo & PERFECT judgement
      if (!isCompact) {
        const comboVal = animated ? 128 + Math.floor(t * 2.2) : 128;
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = comboSkin.colors.comboGlow;
        ctx.shadowBlur = 12;
        ctx.font = '900 28px "Plus Jakarta Sans", "Inter", sans-serif';
        ctx.fillStyle = comboSkin.colors.comboPrimary;
        ctx.fillText(String(comboVal), width / 2, height * 0.34);
        ctx.shadowBlur = 0;
        ctx.font = '700 8.5px "Plus Jakarta Sans", "Inter", sans-serif';
        ctx.fillStyle = 'rgba(245, 245, 250, 0.65)';
        ctx.fillText('COMBO', width / 2, height * 0.34 + 20);

        const jPulse = 0.65 + 0.35 * Math.sin(t * 5);
        ctx.globalAlpha = jPulse;
        ctx.shadowColor = judgeSkin.colors.perfect;
        ctx.shadowBlur = 10;
        ctx.font = '900 13px "Plus Jakarta Sans", "Inter", sans-serif';
        ctx.fillStyle = judgeSkin.colors.perfect;
        ctx.fillText('PERFECT', width / 2, height * 0.51);
        ctx.restore();
      }
    };

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (!animated || reduceMotion) {
      drawFrame(0.64);
      return;
    }

    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      drawFrame((now - start) / 1000);
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [animated, comboSkinId, height, judgeSkinId, laneSkinId, lineSkinId, noteSkinId, width]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width, height }}
      className={`block max-w-full rounded-2xl border border-white/12 shadow-[0_12px_32px_rgba(0,0,0,0.45)] ${className}`}
    />
  );
}
