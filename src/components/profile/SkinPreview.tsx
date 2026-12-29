import { useEffect, useRef } from 'react';
import { getSkinById } from '../../lib/skins';

/**
 * Animated mini Canvas preview of any skin palette (works for both unlocked & locked skins).
 */
export function SkinPreview({ skinId, height = 132 }: { skinId: string; height?: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const skin = getSkinById(skinId);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = 260;
    canvas.width = w * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let raf = 0;
    const start = performance.now();

    const draw = (now: number) => {
      const t = (now - start) / 1000;
      ctx.clearRect(0, 0, w, height);

      // Lane board background
      ctx.fillStyle = skin.colors.laneBg;
      ctx.fillRect(0, 0, w, height);

      const lanes = 4;
      const lw = w / lanes;
      const judgeY = height * 0.78;

      for (let i = 1; i < lanes; i++) {
        ctx.fillStyle = skin.colors.laneDivider;
        ctx.fillRect(i * lw, 0, 1, height);
      }

      // Falling demo notes
      const demoNotes = [
        { lane: 0, phase: 0.0, hold: 0 },
        { lane: 1, phase: 0.3, hold: 0.25 },
        { lane: 2, phase: 0.55, hold: 0 },
        { lane: 3, phase: 0.8, hold: 0 },
      ];

      for (const dn of demoNotes) {
        const y = ((t * 0.65 + dn.phase) % 1) * (judgeY + 20);
        const color =
          dn.lane === 0 || dn.lane === 3 ? skin.colors.notePrimary : skin.colors.noteSecondary;
        const nx = dn.lane * lw + 7;
        const nw = lw - 14;

        if (dn.hold > 0) {
          ctx.fillStyle = `${skin.colors.noteHold}bb`;
          ctx.fillRect(nx + nw * 0.22, y - 36, nw * 0.56, 36);
        }

        ctx.save();
        ctx.shadowColor = color;
        ctx.shadowBlur = 10;
        ctx.fillStyle = color;
        if (skin.noteShape === 'bar') {
          ctx.fillRect(nx, y - 5, nw, 10);
        } else if (skin.noteShape === 'sharp') {
          ctx.beginPath();
          ctx.moveTo(nx + 6, y - 7);
          ctx.lineTo(nx + nw, y - 7);
          ctx.lineTo(nx + nw - 6, y + 7);
          ctx.lineTo(nx, y + 7);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.roundRect(nx, y - 7, nw, 14, skin.noteShape === 'pill' ? 7 : 4);
          ctx.fill();
        }
        ctx.restore();
      }

      // Judge line
      ctx.save();
      ctx.shadowColor = skin.colors.judgeGlow;
      ctx.shadowBlur = 12;
      ctx.fillStyle = skin.colors.judgeLine;
      ctx.fillRect(0, judgeY - 2, w, 4);
      ctx.restore();

      // Pulse judge text
      const pulse = (Math.sin(t * 4) + 1) / 2;
      ctx.save();
      ctx.globalAlpha = 0.5 + pulse * 0.5;
      ctx.font = '800 12px "Plus Jakarta Sans", "Inter", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = skin.colors.perfect;
      ctx.fillText('PERFECT', w / 2, height * 0.36);
      ctx.restore();

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [skinId, height]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height }}
      className="w-full rounded-xl border border-white/10 object-cover"
    />
  );
}
