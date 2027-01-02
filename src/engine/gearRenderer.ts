import { formatKeyCode } from '../data/keyLayouts';
import type { SkinPalette } from '../types/game';

export interface GearRenderGeometry {
  W: number;
  H: number;
  boardX: number;
  boardW: number;
  laneW: number;
  keyCount: number;
  judgeY: number;
  isUp: boolean;
  /** Compact mode hides wide outer side attachments when viewport margin is tight (e.g. 390px mobile) */
  railW: number;
}

export function drawRoundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function drawNoteShapePath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  shape: SkinPalette['noteShape']
) {
  if (shape === 'bar') {
    drawRoundRectPath(ctx, x, y + h * 0.12, w, h * 0.76, 3);
    return;
  }
  if (shape === 'pill') {
    drawRoundRectPath(ctx, x, y, w, h, h / 2);
    return;
  }
  if (shape === 'sharp') {
    const cut = Math.min(9, w * 0.16);
    ctx.beginPath();
    ctx.moveTo(x + cut, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w - cut, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
    return;
  }
  if (shape === 'diamond') {
    const cut = Math.min(10, w * 0.16);
    ctx.beginPath();
    ctx.moveTo(x + cut, y);
    ctx.lineTo(x + w - cut, y);
    ctx.lineTo(x + w, y + h * 0.5);
    ctx.lineTo(x + w - cut, y + h);
    ctx.lineTo(x + cut, y + h);
    ctx.lineTo(x, y + h * 0.5);
    ctx.closePath();
    return;
  }
  drawRoundRectPath(ctx, x, y, w, h, 6);
}

function drawFourPointStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  const inner = r * 0.32;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4 - Math.PI / 2;
    const rad = i % 2 === 0 ? r : inner;
    const x = cx + Math.cos(angle) * rad;
    const y = cy + Math.sin(angle) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawBlossom(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
    ctx.beginPath();
    ctx.ellipse(
      cx + Math.cos(a) * r * 0.62,
      cy + Math.sin(a) * r * 0.62,
      r * 0.45,
      r * 0.28,
      a,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.24, 0, Math.PI * 2);
  ctx.fill();
}

function drawDiamondGem(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
}

function drawHeart(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number) {
  ctx.beginPath();
  ctx.moveTo(cx, cy + s * 0.65);
  ctx.bezierCurveTo(cx - s * 1.1, cy - s * 0.1, cx - s * 0.65, cy - s * 0.95, cx, cy - s * 0.3);
  ctx.bezierCurveTo(cx + s * 0.65, cy - s * 0.95, cx + s * 1.1, cy - s * 0.1, cx, cy + s * 0.65);
  ctx.closePath();
}

export function resolveLaneNoteColor(
  skin: SkinPalette,
  lane: number,
  keyCount: number,
  isAccent: boolean
): string {
  if (skin.gear.style === 'classic_default') {
    if (keyCount % 2 === 1 && lane === Math.floor(keyCount / 2)) {
      return '#FFE066';
    }
    if (lane === 0) return '#FF6B9E';
    if (lane === keyCount - 1) return '#22D3EE';
    if (lane < keyCount / 2) return '#C084FC';
    return '#7DD3FC';
  }
  const isCenter = keyCount % 2 === 1 && lane === Math.floor(keyCount / 2);
  if (isAccent || isCenter) return skin.colors.noteAccent;
  if (skin.gear.keyCapColors.length >= 4 && keyCount === 4) {
    // Rich per-lane visual harmony for 4K
    return lane === 0 || lane === 3 ? skin.colors.notePrimary : skin.colors.noteSecondary;
  }
  const isOuter = lane === 0 || lane === keyCount - 1;
  return isOuter ? skin.colors.notePrimary : skin.colors.noteSecondary;
}

export function computeEffectiveRailWidth(
  skin: SkinPalette,
  boardX: number
): number {
  if (skin.gear.style === 'classic_default' || skin.gear.railWidth <= 0) {
    return 0;
  }
  const avail = Math.max(4, Math.floor(boardX - 2));
  return Math.max(4, Math.min(skin.gear.railWidth, avail));
}

/**
 * Renders the complete static architectural Gear Chassis, Lane Backdrop Motif,
 * Lane Dividers, and Recessed Key Deck Housing onto a Canvas (intended to be
 * cached offscreen and blitted in a single drawImage call at 120fps!).
 */
export function renderStaticGearChassis(
  ctx: CanvasRenderingContext2D,
  skin: SkinPalette,
  geom: GearRenderGeometry
) {
  const { H, boardX, boardW, laneW, keyCount, judgeY, isUp, railW } = geom;
  const g = skin.gear;

  // Classic original BEATVERSE translucent minimal highway (zero heavy chassis framing)
  if (g.style === 'classic_default') {
    ctx.save();
    ctx.fillStyle = skin.colors.laneBg;
    ctx.fillRect(boardX, 0, boardW, H);

    ctx.fillStyle = skin.colors.laneDivider;
    for (let i = 1; i < keyCount; i++) {
      ctx.fillRect(boardX + i * laneW, 0, 1, H);
    }

    // Crisp luminous original 2px vertical pink/violet/cyan highway edge rails
    const lGrad = ctx.createLinearGradient(0, 0, 0, H);
    lGrad.addColorStop(0, '#38BDF8');
    lGrad.addColorStop(0.55, '#B56CFF');
    lGrad.addColorStop(1, '#FF5E9C');

    const rGrad = ctx.createLinearGradient(0, 0, 0, H);
    rGrad.addColorStop(0, '#22D3EE');
    rGrad.addColorStop(0.65, '#38BDF8');
    rGrad.addColorStop(1, '#FF7EB3');

    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 2;
    ctx.strokeStyle = lGrad;
    ctx.beginPath();
    ctx.moveTo(boardX, 0);
    ctx.lineTo(boardX, H);
    ctx.stroke();

    ctx.strokeStyle = rGrad;
    ctx.beginPath();
    ctx.moveTo(boardX + boardW, 0);
    ctx.lineTo(boardX + boardW, H);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const fullDetail = railW >= 12 && boardX >= 22;
  const deckTop = isUp ? 0 : judgeY + 3;
  const deckH = isUp ? Math.max(0, judgeY - 3) : Math.max(0, H - deckTop);

  // 1. Highway Interior Backdrop
  ctx.save();
  ctx.fillStyle = skin.colors.laneBg;
  ctx.fillRect(boardX, 0, boardW, H);

  // Subtle top/bottom depth shading inside highway so notes always stay razor sharp
  const innerShade = ctx.createLinearGradient(0, 0, 0, H);
  innerShade.addColorStop(0, 'rgba(0,0,0,0.28)');
  innerShade.addColorStop(0.22, 'rgba(0,0,0,0)');
  innerShade.addColorStop(0.82, 'rgba(0,0,0,0.06)');
  innerShade.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = innerShade;
  ctx.fillRect(boardX, 0, boardW, H);

  // 2. Clipped Theme Lane Motif (delicate, atmospheric, never clutters falling notes)
  ctx.save();
  ctx.beginPath();
  ctx.rect(boardX + 1, 0, boardW - 2, H);
  ctx.clip();

  if (g.style === 'cyber_circuit') {
    // Etched vertical PCB circuit traces with tiny glowing terminal nodes
    ctx.strokeStyle = g.motifColor;
    ctx.fillStyle = g.motifColor;
    ctx.globalAlpha = g.motifOpacity;
    ctx.lineWidth = 1.1;
    for (let i = 0; i < keyCount; i++) {
      const cx = boardX + i * laneW + laneW * (i % 2 === 0 ? 0.28 : 0.72);
      const bendY = H * (0.24 + (i % 3) * 0.16);
      const shift = i % 2 === 0 ? 10 : -10;
      ctx.beginPath();
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, bendY);
      ctx.lineTo(cx + shift, bendY + 18);
      ctx.lineTo(cx + shift, judgeY - 12);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + shift, bendY + 18, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (g.style === 'synthwave') {
    // Retro glowing perspective horizon grid converging softly near judge zone
    const horizonY = isUp ? H * 0.35 : H * 0.54;
    const gridEndY = isUp ? 0 : judgeY;
    const sunGrad = ctx.createLinearGradient(0, horizonY, 0, gridEndY);
    sunGrad.addColorStop(0, 'transparent');
    sunGrad.addColorStop(0.65, `${g.frameAccent}26`);
    sunGrad.addColorStop(1, `${g.frameAccentAlt}33`);
    ctx.fillStyle = sunGrad;
    ctx.fillRect(boardX, Math.min(horizonY, gridEndY), boardW, Math.abs(gridEndY - horizonY));

    ctx.strokeStyle = g.motifColor;
    ctx.globalAlpha = g.motifOpacity;
    ctx.lineWidth = 1;
    const rows = 8;
    for (let r = 1; r <= rows; r++) {
      const p = Math.pow(r / rows, 1.55);
      const y = horizonY + (gridEndY - horizonY) * p;
      ctx.beginPath();
      ctx.moveTo(boardX, y);
      ctx.lineTo(boardX + boardW, y);
      ctx.stroke();
    }
    const cols = 6;
    const vanishX = boardX + boardW / 2;
    for (let c = -cols; c <= cols; c++) {
      ctx.beginPath();
      ctx.moveTo(vanishX + c * (boardW * 0.055), horizonY);
      ctx.lineTo(vanishX + c * (boardW * 0.24), gridEndY);
      ctx.stroke();
    }
  } else if (g.style === 'industrial') {
    // Subtle diagonal brushed steel sheen + top/bottom technical tick lines
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 14;
    for (let d = -H; d < boardW + H; d += 58) {
      ctx.beginPath();
      ctx.moveTo(boardX + d, 0);
      ctx.lineTo(boardX + d - H * 0.35, H);
      ctx.stroke();
    }
  } else if (g.style === 'frost_crystal') {
    // Glacial aurora mist at judge line + delicate ice crystal facets near corners
    const iceGlow = ctx.createLinearGradient(0, isUp ? 0 : judgeY - H * 0.36, 0, judgeY);
    iceGlow.addColorStop(0, 'transparent');
    iceGlow.addColorStop(1, 'rgba(125, 211, 252, 0.22)');
    ctx.fillStyle = iceGlow;
    ctx.fillRect(boardX, isUp ? 0 : judgeY - H * 0.36, boardW, H * 0.36);

    ctx.strokeStyle = '#E0F2FE';
    ctx.globalAlpha = 0.16;
    ctx.lineWidth = 1;
    const shards = [
      [0.14, 0.14, 16],
      [0.86, 0.18, 14],
      [0.18, 0.56, 11],
      [0.82, 0.62, 12],
    ];
    for (const [fx, fy, r] of shards) {
      drawDiamondGem(ctx, boardX + boardW * fx, H * fy, r * 0.6, r);
      ctx.stroke();
    }
  } else if (g.style === 'astral_gold') {
    // Deep celestial starfield + elliptical golden orbit + delicate constellation
    ctx.strokeStyle = g.frameBorder;
    ctx.globalAlpha = 0.16;
    ctx.lineWidth = 1;
    ctx.save();
    ctx.translate(boardX + boardW * 0.52, H * 0.34);
    ctx.rotate(-0.34);
    ctx.beginPath();
    ctx.ellipse(0, 0, boardW * 0.44, boardW * 0.15, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    const stars = [
      [0.18, 0.16],
      [0.34, 0.22],
      [0.28, 0.34],
      [0.74, 0.19],
      [0.82, 0.31],
      [0.64, 0.44],
      [0.22, 0.58],
      [0.76, 0.62],
      [0.54, 0.12],
      [0.44, 0.52],
    ];
    ctx.strokeStyle = '#F3D27A';
    ctx.globalAlpha = 0.16;
    ctx.beginPath();
    ctx.moveTo(boardX + boardW * stars[0][0], H * stars[0][1]);
    ctx.lineTo(boardX + boardW * stars[1][0], H * stars[1][1]);
    ctx.lineTo(boardX + boardW * stars[2][0], H * stars[2][1]);
    ctx.moveTo(boardX + boardW * stars[3][0], H * stars[3][1]);
    ctx.lineTo(boardX + boardW * stars[4][0], H * stars[4][1]);
    ctx.lineTo(boardX + boardW * stars[5][0], H * stars[5][1]);
    ctx.stroke();

    ctx.fillStyle = '#FEF3C7';
    for (let i = 0; i < stars.length; i++) {
      ctx.globalAlpha = i % 3 === 0 ? 0.55 : 0.28;
      drawFourPointStar(ctx, boardX + boardW * stars[i][0], H * stars[i][1], i % 3 === 0 ? 4.5 : 2.5);
      ctx.fill();
    }
  } else if (g.style === 'pastel_ribbon') {
    // Soft luminous pastel corner wash + dainty stars
    const wash = ctx.createLinearGradient(boardX, 0, boardX + boardW, H);
    wash.addColorStop(0, 'rgba(249, 168, 212, 0.12)');
    wash.addColorStop(0.5, 'rgba(147, 197, 253, 0.06)');
    wash.addColorStop(1, 'rgba(253, 230, 138, 0.12)');
    ctx.fillStyle = wash;
    ctx.fillRect(boardX, 0, boardW, H);

    ctx.fillStyle = '#FDF2F8';
    const sparkles = [
      [0.14, 0.15, 5],
      [0.86, 0.19, 4.5],
      [0.12, 0.62, 4],
      [0.88, 0.56, 5],
    ];
    for (const [fx, fy, r] of sparkles) {
      ctx.globalAlpha = 0.26;
      drawFourPointStar(ctx, boardX + boardW * fx, H * fy, r);
      ctx.fill();
    }
  } else if (g.style === 'crimson_lacquer') {
    // Warm crimson glow + delicate stylized plum blossoms & golden cloud curls at corners
    const glow = ctx.createRadialGradient(
      boardX + boardW / 2,
      judgeY,
      12,
      boardX + boardW / 2,
      judgeY,
      boardW * 0.9
    );
    glow.addColorStop(0, 'rgba(185, 28, 28, 0.24)');
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(boardX, 0, boardW, H);

    ctx.fillStyle = '#FDA4AF';
    ctx.globalAlpha = 0.2;
    drawBlossom(ctx, boardX + boardW * 0.15, H * 0.15, 11);
    drawBlossom(ctx, boardX + boardW * 0.24, H * 0.21, 7);
    drawBlossom(ctx, boardX + boardW * 0.84, H * 0.17, 12);
    drawBlossom(ctx, boardX + boardW * 0.76, H * 0.24, 7.5);
    ctx.fillStyle = '#F59E0B';
    ctx.globalAlpha = 0.14;
    drawBlossom(ctx, boardX + boardW * 0.16, H * 0.66, 9);
    drawBlossom(ctx, boardX + boardW * 0.85, H * 0.63, 9);
  } else if (g.style === 'matrix_hud') {
    // Crisp horizontal CRT phosphor scanlines + left/right tactical telemetry ticks
    ctx.fillStyle = '#10B981';
    ctx.globalAlpha = 0.045;
    for (let y = 0; y < H; y += 5) {
      ctx.fillRect(boardX, y, boardW, 1);
    }
    ctx.globalAlpha = 0.22;
    for (let y = 18; y < judgeY - 12; y += 22) {
      const tickW = y % 66 === 0 ? 10 : 5;
      ctx.fillRect(boardX + 4, y, tickW, 1.5);
      ctx.fillRect(boardX + boardW - 4 - tickW, y, tickW, 1.5);
    }
  } else if (g.style === 'street_graffiti') {
    // Subtle urban spray-paint color washes near edges
    const blobs: [number, number, number, string][] = [
      [0.14, 0.22, 62, 'rgba(244, 63, 94, 0.14)'],
      [0.86, 0.28, 66, 'rgba(14, 165, 233, 0.14)'],
      [0.2, 0.64, 58, 'rgba(250, 204, 21, 0.12)'],
      [0.84, 0.68, 56, 'rgba(34, 197, 94, 0.13)'],
    ];
    for (const [fx, fy, r, col] of blobs) {
      const rg = ctx.createRadialGradient(
        boardX + boardW * fx,
        H * fy,
        2,
        boardX + boardW * fx,
        H * fy,
        r
      );
      rg.addColorStop(0, col);
      rg.addColorStop(1, 'transparent');
      ctx.fillStyle = rg;
      ctx.fillRect(boardX, 0, boardW, H);
    }
  } else if (g.style === 'gothic_sanctuary') {
    // Warm sanctuary light spill + subtle pointed gothic lancet arch tracery at top
    const light = ctx.createRadialGradient(
      boardX + boardW / 2,
      judgeY,
      10,
      boardX + boardW / 2,
      judgeY,
      boardW * 0.85
    );
    light.addColorStop(0, 'rgba(245, 158, 11, 0.2)');
    light.addColorStop(1, 'transparent');
    ctx.fillStyle = light;
    ctx.fillRect(boardX, 0, boardW, H);

    ctx.strokeStyle = '#C89B3C';
    ctx.globalAlpha = 0.18;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(boardX + 10, H * 0.26);
    ctx.quadraticCurveTo(boardX + boardW * 0.25, H * 0.04, boardX + boardW / 2, 10);
    ctx.quadraticCurveTo(boardX + boardW * 0.75, H * 0.04, boardX + boardW - 10, H * 0.26);
    ctx.stroke();
  }
  ctx.restore(); // end highway interior clip

  // 3. Recessed Key Deck Housing (below judge line on downscroll, above on upscroll)
  if (deckH > 14) {
    ctx.save();
    ctx.fillStyle = g.keyDeckBg;
    ctx.fillRect(boardX, deckTop, boardW, deckH);

    // Subtle metallic bevel separator right below judge line
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(boardX, isUp ? judgeY - 4 : judgeY + 3, boardW, 1);
    ctx.restore();
  }

  // 4. Crisp Inner Lane Dividers (uses the equipped lane skin's divider color!)
  ctx.fillStyle = skin.colors.laneDivider;
  for (let i = 1; i < keyCount; i++) {
    const lx = boardX + i * laneW;
    ctx.fillRect(lx, 0, 1, isUp ? H : Math.max(0, judgeY));
  }

  // 5. Sculpted Left & Right Architectural Gear Chassis Rails
  const leftX = boardX - railW;
  const rightX = boardX + boardW;

  const drawSideRailBase = (rx: number, isLeft: boolean) => {
    const grad = ctx.createLinearGradient(rx, 0, rx + railW, 0);
    if (isLeft) {
      grad.addColorStop(0, g.frameSecondary);
      grad.addColorStop(0.55, g.framePrimary);
      grad.addColorStop(1, g.frameSecondary);
    } else {
      grad.addColorStop(0, g.frameSecondary);
      grad.addColorStop(0.45, g.framePrimary);
      grad.addColorStop(1, g.frameSecondary);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(rx, 0, railW, H);

    // Outer & inner precision metallic trim lines
    ctx.fillStyle = g.frameBorder;
    ctx.globalAlpha = 0.72;
    ctx.fillRect(isLeft ? rx : rx + railW - 1.5, 0, 1.5, H);
    ctx.fillStyle = isLeft ? g.frameAccent : g.frameAccentAlt;
    ctx.globalAlpha = 0.9;
    ctx.fillRect(isLeft ? rx + railW - 2 : rx, 0, 2, H);
    ctx.globalAlpha = 1;
  };

  drawSideRailBase(leftX, true);
  drawSideRailBase(rightX, false);

  // 5b. Sculpted Top Cabinet Crown Bar (keeps upper highway crisp while uniting left & right rails)
  {
    const topH = fullDetail ? 9 : 4;
    const crownGrad = ctx.createLinearGradient(leftX, 0, rightX + railW, 0);
    crownGrad.addColorStop(0, g.frameSecondary);
    crownGrad.addColorStop(0.5, g.framePrimary);
    crownGrad.addColorStop(1, g.frameSecondary);
    ctx.fillStyle = crownGrad;
    ctx.fillRect(leftX, 0, boardW + railW * 2, topH);

    // Subtle glowing accent hairline beneath crown
    const trimGrad = ctx.createLinearGradient(boardX, 0, boardX + boardW, 0);
    trimGrad.addColorStop(0, g.frameAccent);
    trimGrad.addColorStop(0.5, skin.colors.judgeLine);
    trimGrad.addColorStop(1, g.frameAccentAlt);
    ctx.fillStyle = trimGrad;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(leftX, topH, boardW + railW * 2, 1.5);
    ctx.globalAlpha = 1;

    if (fullDetail) {
      const midX = boardX + boardW / 2;
      if (g.style === 'astral_gold') {
        ctx.fillStyle = '#F3D27A';
        drawFourPointStar(ctx, midX, topH * 0.65, 6.5);
        ctx.fill();
      } else if (g.style === 'frost_crystal') {
        ctx.fillStyle = '#E0F2FE';
        drawDiamondGem(ctx, midX, topH * 0.65, 8, 5.5);
        ctx.fill();
      } else if (g.style === 'pastel_ribbon') {
        ctx.fillStyle = '#F472B6';
        drawHeart(ctx, midX, topH * 0.68, 5.5);
        ctx.fill();
      } else if (g.style === 'crimson_lacquer') {
        ctx.fillStyle = '#D4AF37';
        drawRoundRectPath(ctx, midX - Math.min(34, boardW * 0.2), 2, Math.min(68, boardW * 0.4), topH - 3, 2);
        ctx.fill();
      } else if (g.style === 'gothic_sanctuary') {
        ctx.fillStyle = '#991B1B';
        ctx.strokeStyle = '#C89B3C';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(midX, topH * 0.65, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  // 6. Theme-Specific Ornate Chassis Hardware on the Side Rails (when fullDetail has room)
  if (fullDetail) {
    const lCx = leftX + railW / 2;
    const rCx = rightX + railW / 2;

    if (g.style === 'cyber_circuit') {
      // Segmented glowing cyber light conduits + corner angled tech brackets
      ctx.fillStyle = g.frameAccent;
      for (let y = 24; y < H - 30; y += 44) {
        ctx.globalAlpha = 0.75;
        drawRoundRectPath(ctx, lCx - 2, y, 4, 24, 2);
        ctx.fill();
      }
      ctx.fillStyle = g.frameAccentAlt;
      for (let y = 24; y < H - 30; y += 44) {
        ctx.globalAlpha = 0.75;
        drawRoundRectPath(ctx, rCx - 2, y, 4, 24, 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (g.style === 'industrial') {
      // Steel rivets + rotary control dials on left rail + VU meter housing on right rail
      ctx.fillStyle = '#94A3B8';
      for (let y = 18; y < H - 18; y += 52) {
        ctx.beginPath();
        ctx.arc(lCx, y, 2.2, 0, Math.PI * 2);
        ctx.arc(rCx, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      // Two studio dials on upper-left rail
      for (const dy of [H * 0.16, H * 0.25]) {
        ctx.fillStyle = '#11141B';
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(lCx, dy, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = g.frameAccent;
        ctx.beginPath();
        ctx.moveTo(lCx, dy);
        ctx.lineTo(lCx + 4, dy - 3.5);
        ctx.stroke();
      }
      // VU meter recessed bezel on upper-right rail (lit dynamically per-frame!)
      ctx.fillStyle = '#090B0F';
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1;
      drawRoundRectPath(ctx, rCx - 5, H * 0.12, 10, 68, 3);
      ctx.fill();
      ctx.stroke();
    } else if (g.style === 'pastel_ribbon') {
      // Soft glossy pearl edge + star & heart charms on rails
      ctx.fillStyle = '#FFFFFF';
      ctx.globalAlpha = 0.5;
      ctx.fillRect(leftX + 3, 8, 2.5, H - 16);
      ctx.fillRect(rightX + railW - 5.5, 8, 2.5, H - 16);
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = '#FDE047';
      drawFourPointStar(ctx, lCx, H * 0.14, 6.5);
      ctx.fill();
      drawFourPointStar(ctx, rCx, H * 0.14, 6.5);
      ctx.fill();
      ctx.fillStyle = '#F472B6';
      drawHeart(ctx, lCx, H * 0.72, 6);
      ctx.fill();
      drawHeart(ctx, rCx, H * 0.72, 6);
      ctx.fill();
      ctx.globalAlpha = 1;
    } else if (g.style === 'synthwave') {
      // Neon chrome stripes + stylized mini cassette reel boxes near lower rails
      ctx.fillStyle = g.frameAccent;
      ctx.fillRect(lCx - 1.5, 16, 3, H * 0.52);
      ctx.fillStyle = g.frameAccentAlt;
      ctx.fillRect(rCx - 1.5, 16, 3, H * 0.52);

      for (const cx of [lCx, rCx]) {
        ctx.fillStyle = '#1E1B4B';
        ctx.strokeStyle = g.frameBorder;
        ctx.lineWidth = 1.2;
        drawRoundRectPath(ctx, cx - 7, judgeY - 42, 14, 34, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = g.frameAccentAlt;
        ctx.beginPath();
        ctx.arc(cx, judgeY - 32, 3, 0, Math.PI * 2);
        ctx.arc(cx, judgeY - 18, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (g.style === 'frost_crystal') {
      // Pointed ice crystal gems studded along silver-blue rails
      for (const fy of [0.16, 0.44, 0.74]) {
        const y = H * fy;
        for (const cx of [lCx, rCx]) {
          ctx.fillStyle = '#E0F2FE';
          drawDiamondGem(ctx, cx, y, 5.5, 10);
          ctx.fill();
          ctx.fillStyle = '#38BDF8';
          drawDiamondGem(ctx, cx, y, 3, 5.5);
          ctx.fill();
        }
      }
    } else if (g.style === 'astral_gold') {
      // Gold filigree inner border + celestial moons & stars along rails
      ctx.strokeStyle = '#D4AF37';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(leftX + 3, 8, railW - 6, H - 16);
      ctx.strokeRect(rightX + 3, 8, railW - 6, H - 16);
      ctx.fillStyle = '#F3D27A';
      for (const fy of [0.14, 0.46, 0.76]) {
        drawFourPointStar(ctx, lCx, H * fy, 5.5);
        ctx.fill();
        drawFourPointStar(ctx, rCx, H * fy, 5.5);
        ctx.fill();
      }
    } else if (g.style === 'crimson_lacquer') {
      // Antique gold corner clasps + plum blossom medallions on vermilion lacquer rails
      ctx.fillStyle = '#D4AF37';
      ctx.fillRect(leftX + 1, 4, railW - 2, 10);
      ctx.fillRect(rightX + 1, 4, railW - 2, 10);
      ctx.fillRect(leftX + 1, H - 14, railW - 2, 10);
      ctx.fillRect(rightX + 1, H - 14, railW - 2, 10);

      ctx.fillStyle = '#FDE68A';
      for (const fy of [0.22, 0.5, 0.76]) {
        drawBlossom(ctx, lCx, H * fy, 5.5);
        drawBlossom(ctx, rCx, H * fy, 5.5);
      }
    } else if (g.style === 'matrix_hud') {
      // Tactical segmented emerald data strips + corner reticle brackets
      ctx.fillStyle = '#10B981';
      for (let y = 16; y < H - 20; y += 14) {
        ctx.globalAlpha = y % 42 === 0 ? 0.85 : 0.3;
        ctx.fillRect(lCx - 4, y, 8, 3);
        ctx.fillRect(rCx - 4, y, 8, 3);
      }
      ctx.globalAlpha = 1;
    } else if (g.style === 'street_graffiti') {
      // Vibrant color-block street decals + twin stereo speaker housings flanking lower rails
      const decals = ['#F43F5E', '#0EA5E9', '#FACC15', '#22C55E'];
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = decals[i];
        ctx.globalAlpha = 0.7;
        ctx.fillRect(leftX + 3, 24 + i * 58, railW - 6, 16);
        ctx.fillRect(rightX + 3, 38 + i * 58, railW - 6, 16);
      }
      ctx.globalAlpha = 1;
      // Twin boombox speaker cabinet outlines near judge zone
      for (const sx of [leftX - 2, rightX - 2]) {
        ctx.fillStyle = '#1E222B';
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = 1.4;
        drawRoundRectPath(ctx, sx, judgeY - 56, railW + 4, 52, 4);
        ctx.fill();
        ctx.stroke();
      }
    } else if (g.style === 'gothic_sanctuary') {
      // Ornate gold ironwork + glowing stained-glass amber/crimson side lantern strips
      ctx.strokeStyle = '#C89B3C';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(leftX + 2.5, 8, railW - 5, H - 16);
      ctx.strokeRect(rightX + 2.5, 8, railW - 5, H - 16);

      for (const cx of [lCx, rCx]) {
        const lanternGrad = ctx.createLinearGradient(0, H * 0.16, 0, H * 0.44);
        lanternGrad.addColorStop(0, '#FDE047');
        lanternGrad.addColorStop(0.5, '#F59E0B');
        lanternGrad.addColorStop(1, '#DC2626');
        ctx.fillStyle = lanternGrad;
        ctx.globalAlpha = 0.78;
        drawRoundRectPath(ctx, cx - 4.5, H * 0.16, 9, H * 0.28, 4);
        ctx.fill();
        // Stained-glass lattice mullions
        ctx.strokeStyle = '#181011';
        ctx.lineWidth = 1.2;
        ctx.globalAlpha = 0.9;
        for (let py = H * 0.21; py < H * 0.42; py += 16) {
          ctx.beginPath();
          ctx.moveTo(cx - 4.5, py);
          ctx.lineTo(cx + 4.5, py);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  // Subtle outer frame shadow glow along left/right chassis edge
  ctx.save();
  ctx.globalAlpha = 0.24;
  ctx.fillStyle = g.frameAccent;
  ctx.fillRect(leftX - 2, 0, 2, H);
  ctx.fillStyle = g.frameAccentAlt;
  ctx.fillRect(rightX + railW, 0, 2, H);
  ctx.restore();
  ctx.restore();
}

/**
 * Lightweight per-frame animated gear hardware accents (BPM-synced VU meters,
 * speaker woofers, fever edge bloom, and twinkling motifs). Zero allocations!
 */
export function renderDynamicGearAccents(
  ctx: CanvasRenderingContext2D,
  skin: SkinPalette,
  geom: GearRenderGeometry,
  beatPulse: number,
  feverTier: number,
  effectsEnabled: boolean
) {
  if (!effectsEnabled) return;
  const { H, boardX, boardW, judgeY, railW } = geom;
  const g = skin.gear;
  const leftX = boardX - railW;
  const rightX = boardX + boardW;

  // Classic original BEATVERSE soft outer neon bloom
  if (g.style === 'classic_default') {
    const baseGlowW = feverTier >= 2 ? 18 + feverTier * 4 : 16;
    const glowAlpha =
      feverTier >= 2
        ? (0.16 + feverTier * 0.04) * (0.68 + beatPulse * 0.32)
        : 0.14;
    const leftBloomColor =
      feverTier >= 5 ? '#FFE066' : feverTier === 4 ? '#FF3B6B' : '#FF5E9C';
    const rightBloomColor =
      feverTier >= 5 ? '#FFE066' : feverTier === 4 ? '#FF3B6B' : '#00E5FF';

    ctx.save();
    ctx.globalAlpha = glowAlpha;
    const leftGrad = ctx.createLinearGradient(boardX - baseGlowW, 0, boardX + 4, 0);
    leftGrad.addColorStop(0, 'transparent');
    leftGrad.addColorStop(1, leftBloomColor);
    ctx.fillStyle = leftGrad;
    ctx.fillRect(boardX - baseGlowW, 0, baseGlowW + 4, H);

    const rightGrad = ctx.createLinearGradient(
      boardX + boardW - 4,
      0,
      boardX + boardW + baseGlowW,
      0
    );
    rightGrad.addColorStop(0, rightBloomColor);
    rightGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = rightGrad;
    ctx.fillRect(boardX + boardW - 4, 0, baseGlowW + 4, H);
    ctx.restore();
    return;
  }

  const fullDetail = railW >= 12 && boardX >= 22;

  ctx.save();
  // Combo FEVER outer aura along chassis rails
  if (feverTier >= 2) {
    const auraW = 14 + feverTier * 4;
    const auraAlpha = (0.14 + feverTier * 0.04) * (0.65 + beatPulse * 0.35);
    const leftColor = feverTier >= 5 ? '#FFE066' : g.frameAccent;
    const rightColor = feverTier >= 5 ? '#FFE066' : g.frameAccentAlt;

    ctx.globalAlpha = auraAlpha;
    const lGrad = ctx.createLinearGradient(leftX - auraW, 0, leftX, 0);
    lGrad.addColorStop(0, 'transparent');
    lGrad.addColorStop(1, leftColor);
    ctx.fillStyle = lGrad;
    ctx.fillRect(leftX - auraW, 0, auraW, H);

    const rGrad = ctx.createLinearGradient(rightX + railW, 0, rightX + railW + auraW, 0);
    rGrad.addColorStop(0, rightColor);
    rGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = rGrad;
    ctx.fillRect(rightX + railW, 0, auraW, H);
  }

  if (fullDetail) {
    const lCx = leftX + railW / 2;
    const rCx = rightX + railW / 2;

    if (g.style === 'industrial') {
      // Live animated VU-meter LED segments on right rail
      const litSegments = Math.max(2, Math.min(8, Math.round(2 + beatPulse * 6)));
      const baseTop = H * 0.12 + 62;
      for (let s = 0; s < litSegments; s++) {
        const sy = baseTop - s * 7.5;
        ctx.globalAlpha = 0.92;
        ctx.fillStyle = s >= 6 ? '#EF4444' : s >= 4 ? '#F59E0B' : '#38BDF8';
        ctx.fillRect(rCx - 3, sy, 6, 4.5);
      }
    } else if (g.style === 'street_graffiti') {
      // BPM-thumping twin speaker woofer cones
      const thump = 1 + beatPulse * 0.18;
      for (const cx of [lCx, rCx]) {
        for (const cy of [judgeY - 41, judgeY - 18]) {
          ctx.globalAlpha = 0.9;
          ctx.fillStyle = '#090B10';
          ctx.strokeStyle = beatPulse > 0.65 ? g.frameAccent : '#94A3B8';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(cx, cy, 6.2 * thump, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = g.frameAccentAlt;
          ctx.beginPath();
          ctx.arc(cx, cy, 2.2 * thump, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (g.style === 'gothic_sanctuary' || g.style === 'cyber_circuit' || g.style === 'synthwave') {
      // Subtle BPM-synced inner rail light pulse
      ctx.globalAlpha = 0.25 + beatPulse * 0.45;
      ctx.fillStyle = g.frameAccent;
      ctx.fillRect(boardX - 2, 0, 2, H);
      ctx.fillStyle = g.frameAccentAlt;
      ctx.fillRect(boardX + boardW, 0, 2, H);
    }
  }
  ctx.restore();
}

/**
 * Renders tactile, illuminated mechanical keycap buttons on the Key Deck below
 * the judge line (or above on upscroll), reacting smoothly to presses & note hits.
 */
export function renderMechanicalKeyDeck(
  ctx: CanvasRenderingContext2D,
  skin: SkinPalette,
  geom: GearRenderGeometry,
  opts: {
    keyBindings: string[];
    keyPressed: boolean[];
    laneGlow: number[];
    receptorImpact: number[];
    showHpBar: boolean;
    compact?: boolean;
    classicKeyHintAlpha?: number;
  }
) {
  const { H, boardX, laneW, keyCount, judgeY, isUp } = geom;
  const g = skin.gear;

  // Classic original BEATVERSE clean minimal key hints (no heavy arcade keycap boxes)
  if (g.style === 'classic_default') {
    const baseAlpha = opts.classicKeyHintAlpha ?? 0.65;
    for (let i = 0; i < keyCount; i++) {
      const pressed = Boolean(opts.keyPressed[i]);
      const glow = opts.laneGlow[i] ?? 0;
      const alpha = Math.max(baseAlpha, glow * 0.82);
      if (alpha <= 0.02) continue;

      const lx = boardX + i * laneW;
      const recoilY = (isUp ? -1 : 1) * (opts.receptorImpact[i] ?? 0) * 2.5;
      const ry = (isUp ? judgeY - 24 : judgeY + 18) + recoilY;
      const laneColor = resolveLaneNoteColor(skin, i, keyCount, false);

      ctx.save();
      ctx.globalAlpha = alpha;
      if (pressed || glow > 0.2) {
        ctx.fillStyle = `${laneColor}38`;
        const padX = Math.max(4, laneW * 0.1);
        drawRoundRectPath(ctx, lx + padX, ry - 11, laneW - padX * 2, 22, 6);
        ctx.fill();
      }
      ctx.fillStyle = pressed ? '#FFFFFF' : 'rgba(245,245,250,0.82)';
      ctx.font = `700 ${opts.compact ? 9.5 : 11}px "Plus Jakarta Sans", "Inter", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = formatKeyCode(opts.keyBindings[i] || `K${i + 1}`);
      ctx.fillText(label, lx + laneW / 2, ry);
      ctx.restore();
    }
    return;
  }

  const bottomReserve = opts.showHpBar ? 26 : 10;
  const availH = isUp ? judgeY - 10 : H - judgeY - bottomReserve - 8;
  if (availH < 18) return;

  const capH = Math.min(opts.compact ? 26 : 42, Math.max(18, availH * 0.72));
  const capY = isUp ? judgeY - 8 - capH : judgeY + 8;

  ctx.save();
  for (let i = 0; i < keyCount; i++) {
    const lx = boardX + i * laneW;
    const padX = Math.max(3, laneW * 0.08);
    const cw = laneW - padX * 2;
    const cx = lx + padX;
    const glow = opts.laneGlow[i] ?? 0;
    const impact = opts.receptorImpact[i] ?? 0;
    const pressed = Boolean(opts.keyPressed[i]);
    const pressTravel = (isUp ? -1 : 1) * (glow * 2.6 + impact * 2.2);
    const y = capY + pressTravel;

    const capColor = g.keyCapColors[i % g.keyCapColors.length] || skin.colors.notePrimary;

    // 3D Keycap Base Shadow Lip
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    drawRoundRectPath(ctx, cx, y + 3, cw, capH, 6);
    ctx.fill();

    // Keycap Surface (lit bright when pressed, sleek matte tinted when idle)
    ctx.fillStyle = pressed || glow > 0.12 ? capColor : g.frameSecondary;
    ctx.globalAlpha = pressed ? 0.96 : 0.72 + glow * 0.24;
    drawRoundRectPath(ctx, cx, y, cw, capH, 6);
    ctx.fill();

    // Colored top jewel inlay when idle (makes the key deck look richly themed even before pressing!)
    if (!pressed && glow <= 0.12) {
      ctx.globalAlpha = 0.24;
      ctx.fillStyle = capColor;
      drawRoundRectPath(ctx, cx + 2, y + 2, cw - 4, capH - 5, 4);
      ctx.fill();
    }

    // Crisp illuminated rim border
    ctx.globalAlpha = pressed ? 1 : 0.55 + glow * 0.45;
    ctx.strokeStyle = pressed ? '#FFFFFF' : capColor;
    ctx.lineWidth = pressed ? 1.8 : 1.2;
    drawRoundRectPath(ctx, cx, y, cw, capH, 6);
    ctx.stroke();

    // Top glossy specular highlight bevel
    ctx.globalAlpha = pressed ? 0.65 : 0.28;
    ctx.fillStyle = '#FFFFFF';
    drawRoundRectPath(ctx, cx + 4, y + 2.5, Math.max(4, cw - 8), 3, 1.5);
    ctx.fill();

    // Keycap label
    const label = formatKeyCode(opts.keyBindings[i] || `K${i + 1}`);
    ctx.globalAlpha = pressed ? 1 : 0.78;
    ctx.fillStyle = pressed ? g.keyCapText : '#F8FAFC';
    ctx.font = `800 ${capH < 26 ? 9.5 : 11}px "Plus Jakarta Sans", "Inter", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx + cw / 2, y + capH / 2 + 1);
  }
  ctx.restore();
}
