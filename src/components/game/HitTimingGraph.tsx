import { useEffect, useMemo, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';
import { drawRoundRectPath } from '../../engine/gearRenderer';
import type { HitSamplePoint, JudgementWindows } from '../../types/game';

interface HitTimingGraphProps {
  points: HitSamplePoint[];
  windows: JudgementWindows;
  unstableRate?: number;
  avgAbsErrorMs?: number;
  meanSignedErrorMs?: number;
  fastCount?: number;
  lateCount?: number;
  totalHits: number;
}

const COLOR_MAP = {
  PERFECT: '#38BDF8',
  GOOD: '#34D399',
  OFFBEAT: '#FBBF24',
  MISS: '#FB7185',
} as const;

export function HitTimingGraph({
  points,
  windows,
  unstableRate = 0,
  avgAbsErrorMs = 0,
  meanSignedErrorMs = 0,
  fastCount = 0,
  lateCount = 0,
  totalHits,
}: HitTimingGraphProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const onTimeCount = Math.max(0, totalHits - fastCount - lateCount);

  const histogramBins = useMemo(() => {
    const binCount = 11;
    const bins = new Array(binCount).fill(0);
    const maxRange = Math.max(110, windows.offbeatMs);
    for (const p of points) {
      if (p.judgement === 'MISS') continue;
      const norm = (Math.max(-maxRange, Math.min(maxRange, p.deltaMs)) + maxRange) / (maxRange * 2);
      const idx = Math.max(0, Math.min(binCount - 1, Math.floor(norm * binCount)));
      bins[idx] += 1;
    }
    const peak = Math.max(1, ...bins);
    return bins.map((c) => c / peak);
  }, [points, windows.offbeatMs]);

  const urMeta = useMemo(() => {
    if (unstableRate <= 0) return { label: '측정 데이터 부족', color: '#94A3B8' };
    if (unstableRate < 85) return { label: '초정밀 안정', color: '#38BDF8' };
    if (unstableRate < 130) return { label: '안정적', color: '#34D399' };
    if (unstableRate < 180) return { label: '양호', color: '#FBBF24' };
    return { label: '편차 큼', color: '#FB7185' };
  }, [unstableRate]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    const start = performance.now();
    const animDur = prefersReducedMotion ? 1 : 560;

    const renderFrame = (now: number) => {
      const rect = canvas.getBoundingClientRect();
      const W = Math.max(240, Math.round(rect.width || 560));
      const H = Math.max(108, Math.round(rect.height || 128));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const p = Math.min(1, (now - start) / animDur);
      const revealRatio = 1 - Math.pow(1 - p, 3);

      const padL = 36;
      const padR = 8;
      const padT = 10;
      const padB = 16;
      const histW = W >= 440 ? Math.min(112, Math.round(W * 0.21)) : 0;
      const gap = histW > 0 ? 12 : 0;
      const plotW = Math.max(120, W - padL - padR - histW - gap);
      const plotH = H - padT - padB;
      const midY = padT + plotH / 2;
      const maxMs = Math.max(120, windows.offbeatMs + 15);

      // Scatter plot container backdrop
      ctx.fillStyle = 'rgba(7, 10, 16, 0.52)';
      drawRoundRectPath(ctx, padL, padT, plotW, plotH, 8);
      ctx.fill();

      // Subtle PERFECT target band around 0ms
      const perfHalfH = Math.min(plotH / 2, (windows.perfectMs / maxMs) * (plotH / 2));
      ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
      ctx.fillRect(padL + 1, midY - perfHalfH, plotW - 2, perfHalfH * 2);

      // GOOD zone hairlines
      const goodHalfH = Math.min(plotH / 2, (windows.goodMs / maxMs) * (plotH / 2));
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.16)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(padL + 2, midY - goodHalfH);
      ctx.lineTo(padL + plotW - 2, midY - goodHalfH);
      ctx.moveTo(padL + 2, midY + goodHalfH);
      ctx.lineTo(padL + plotW - 2, midY + goodHalfH);
      ctx.stroke();
      ctx.setLineDash([]);

      // 0ms exact center reference line
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.fillRect(padL + 2, midY - 0.5, plotW - 4, 1);

      // Y-axis labels (-FAST / 0 / +LATE)
      ctx.font = '700 9px "Plus Jakarta Sans", "Inter", sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.78)';
      ctx.fillText('FAST', padL - 5, padT + 9);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.fillText('0ms', padL - 5, midY);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.8)';
      ctx.fillText('LATE', padL - 5, padT + plotH - 9);

      // X-axis timeline labels
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.fillText('0%', padL + 2, padT + plotH + 3);
      ctx.textAlign = 'center';
      ctx.fillText('50%', padL + plotW / 2, padT + plotH + 3);
      ctx.textAlign = 'right';
      ctx.fillText('100%', padL + plotW - 2, padT + plotH + 3);

      // Plot hit dots across song timeline
      for (let i = 0; i < points.length; i++) {
        const pt = points[i];
        if (pt.ratio > revealRatio + 0.02) continue;
        const x = padL + 5 + pt.ratio * (plotW - 10);

        if (pt.judgement === 'MISS') {
          const my = padT + plotH - 6;
          ctx.strokeStyle = COLOR_MAP.MISS;
          ctx.lineWidth = 1.4;
          ctx.globalAlpha = 0.85;
          ctx.beginPath();
          ctx.moveTo(x - 2.3, my - 2.3);
          ctx.lineTo(x + 2.3, my + 2.3);
          ctx.moveTo(x + 2.3, my - 2.3);
          ctx.lineTo(x - 2.3, my + 2.3);
          ctx.stroke();
          ctx.globalAlpha = 1;
          continue;
        }

        const clamped = Math.max(-maxMs, Math.min(maxMs, pt.deltaMs));
        const y = midY + (clamped / maxMs) * (plotH / 2 - 6);
        ctx.fillStyle = COLOR_MAP[pt.judgement];
        ctx.globalAlpha = pt.judgement === 'PERFECT' ? 0.82 : 0.92;
        ctx.beginPath();
        ctx.arc(x, y, pt.judgement === 'PERFECT' ? 2.2 : 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Right Panel: 11-Bin Timing Distribution Histogram (Desktop / Wide viewports)
      if (histW > 0) {
        const hx = padL + plotW + gap;
        ctx.fillStyle = 'rgba(7, 10, 16, 0.52)';
        drawRoundRectPath(ctx, hx, padT, histW, plotH, 8);
        ctx.fill();

        const binCount = histogramBins.length;
        const rowH = (plotH - 10) / binCount;
        for (let b = 0; b < binCount; b++) {
          const ratio = histogramBins[b] * revealRatio;
          const by = padT + 5 + b * rowH;
          const bw = Math.max(2, ratio * (histW - 14));
          const distFromCenter = Math.abs(b - Math.floor(binCount / 2));
          ctx.fillStyle =
            distFromCenter <= 1
              ? '#38BDF8'
              : distFromCenter <= 3
                ? '#34D399'
                : '#FBBF24';
          ctx.globalAlpha = 0.82;
          drawRoundRectPath(ctx, hx + 6, by + 1, bw, Math.max(2, rowH - 2), 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        ctx.font = '700 9px "Plus Jakarta Sans", "Inter", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.fillText('분포도', hx + histW / 2, padT + plotH + 3);
      }

      if (p < 1) {
        raf = window.requestAnimationFrame(renderFrame);
      }
    };

    raf = window.requestAnimationFrame(renderFrame);
    const ro = new ResizeObserver(() => {
      renderFrame(performance.now());
    });
    ro.observe(canvas);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [histogramBins, points, prefersReducedMotion, windows.goodMs, windows.offbeatMs, windows.perfectMs]);

  return (
    <div
      data-testid="hit-timing-graph"
      className="mt-4 space-y-2.5 rounded-2xl border border-white/[0.07] bg-black/28 px-4 py-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2.5 bv-tabular">
          <span className="font-semibold text-white/80">타이밍 분석</span>
          {unstableRate > 0 && (
            <span
              className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.05] px-2 py-0.5 font-display text-[10px] font-bold"
              style={{ color: urMeta.color }}
              title="Unstable Rate (낮을수록 입력 간격이 일정함)"
            >
              UR {unstableRate.toFixed(1)} · {urMeta.label}
            </span>
          )}
          <span className="text-white/50">
            FAST <strong className="font-display text-[#38BDF8]">{fastCount}</strong>
          </span>
          <span className="text-white/50">
            ON-TIME <strong className="font-display text-[#34D399]">{onTimeCount}</strong>
          </span>
          <span className="text-white/50">
            LATE <strong className="font-display text-[#FBBF24]">{lateCount}</strong>
          </span>
        </div>

        <div className="text-[11px] text-white/60 bv-tabular">
          평균 오차{' '}
          <strong className="font-display text-white">{avgAbsErrorMs.toFixed(1)}ms</strong>
          {Math.abs(meanSignedErrorMs) >= 1 && (
            <span className="ml-1 text-white/45">
              ({meanSignedErrorMs > 0 ? `+${meanSignedErrorMs}` : meanSignedErrorMs}ms{' '}
              {meanSignedErrorMs > 0 ? 'LATE' : 'FAST'})
            </span>
          )}
        </div>
      </div>

      <canvas ref={canvasRef} className="block h-32 w-full" />
    </div>
  );
}
