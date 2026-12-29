import { useEffect, useRef, useState } from 'react';
import { formatKeyCode } from '../../data/keyLayouts';
import { formatTimeMs, uid } from '../../lib/utils';
import type { ChartNote, KeyCount } from '../../types/game';

export type EditorTool = 'select' | 'tap' | 'hold' | 'erase';

export function TimelineCanvas({
  notes,
  selectedIds,
  keyCount,
  keyBindings,
  bpm,
  durationMs,
  snapDiv,
  zoomPxPerSec,
  playheadMs,
  tool,
  onNotesChange,
  onSelectChange,
  onSeek,
}: {
  notes: ChartNote[];
  selectedIds: string[];
  keyCount: KeyCount;
  keyBindings: string[];
  bpm: number;
  durationMs: number;
  snapDiv: number;
  zoomPxPerSec: number;
  playheadMs: number;
  tool: EditorTool;
  onNotesChange: (next: ChartNote[]) => void;
  onSelectChange: (ids: string[]) => void;
  onSeek: (timeMs: number) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [dragHold, setDragHold] = useState<{
    lane: number;
    startMs: number;
    currentMs: number;
  } | null>(null);
  const [draggingNote, setDraggingNote] = useState<{
    id: string;
    startX: number;
    startY: number;
    origTimeMs: number;
    origLane: number;
  } | null>(null);

  const headerH = 36;
  const rulerW = 78;
  const laneW = keyCount >= 7 ? 56 : 74;
  const boardW = laneW * keyCount;
  const totalW = rulerW + boardW + 32;
  const totalH = Math.max(560, Math.ceil((durationMs / 1000) * zoomPxPerSec) + headerH + 140);

  const snapMs = (rawMs: number) => {
    const beatMs = 60000 / Math.max(40, bpm);
    const step = beatMs / snapDiv;
    return Math.max(0, Math.min(durationMs - 100, Math.round(Math.round(rawMs / step) * step)));
  };

  const yToTimeMs = (y: number) => {
    const rel = totalH - headerH - y;
    return Math.max(0, (rel / zoomPxPerSec) * 1000);
  };

  const timeMsToY = (t: number) => {
    return totalH - headerH - (t / 1000) * zoomPxPerSec;
  };

  const findNoteAt = (lane: number, timeMs: number) => {
    const tolMs = Math.max(40, (16 / zoomPxPerSec) * 1000);
    return notes.find(
      (n) =>
        n.lane === lane &&
        timeMs >= n.timeMs - tolMs &&
        timeMs <= n.timeMs + n.durationMs + tolMs
    );
  };

  // Auto-scroll when playhead moves out of visible viewport
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const py = timeMsToY(playheadMs);
    if (py < el.scrollTop + 44 || py > el.scrollTop + el.clientHeight - 68) {
      el.scrollTop = Math.max(0, py - el.clientHeight * 0.62);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playheadMs]);

  // Draw Rhythm Plus V2 x DJMAX Glowing Cyan-Rail Theater Highway
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = totalW * dpr;
    canvas.height = totalH * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Pitch-dark theater outer stage
    ctx.fillStyle = '#03050A';
    ctx.fillRect(0, 0, totalW, totalH);

    // 2. Frosted dark highway core
    const hwGrad = ctx.createLinearGradient(rulerW, 0, rulerW + boardW, 0);
    hwGrad.addColorStop(0, 'rgba(11, 20, 36, 0.92)');
    hwGrad.addColorStop(0.5, 'rgba(8, 13, 25, 0.95)');
    hwGrad.addColorStop(1, 'rgba(11, 20, 36, 0.92)');
    ctx.fillStyle = hwGrad;
    ctx.fillRect(rulerW, 0, boardW, totalH - headerH);

    // 3. Alternating subtle lane columns & dividers
    for (let i = 0; i < keyCount; i++) {
      const lx = rulerW + i * laneW;
      ctx.fillStyle =
        i % 2 === 0 ? 'rgba(56, 189, 248, 0.018)' : 'rgba(192, 132, 252, 0.022)';
      ctx.fillRect(lx, 0, laneW, totalH - headerH);

      if (i > 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.065)';
        ctx.fillRect(lx, 0, 1, totalH - headerH);
      }
    }

    // 4. Beat & snap grid lines + Measure labels
    const beatMs = 60000 / Math.max(40, bpm);
    const stepMs = beatMs / snapDiv;
    const totalSteps = Math.floor(durationMs / stepMs);

    for (let s = 0; s <= totalSteps; s++) {
      const t = s * stepMs;
      const y = timeMsToY(t);
      if (y < 0 || y > totalH - headerH) continue;
      const isMeasure = s % (snapDiv * 4) === 0;
      const isBeat = s % snapDiv === 0;

      ctx.fillStyle = isMeasure
        ? 'rgba(56, 189, 248, 0.36)'
        : isBeat
          ? 'rgba(255, 255, 255, 0.14)'
          : 'rgba(255, 255, 255, 0.04)';
      ctx.fillRect(rulerW, y, boardW, isMeasure ? 1.5 : 1);

      if (isMeasure || (isBeat && zoomPxPerSec >= 135)) {
        ctx.fillStyle = isMeasure ? 'rgba(226, 232, 240, 0.85)' : 'rgba(148, 163, 184, 0.55)';
        ctx.font = isMeasure
          ? '700 10px "Plus Jakarta Sans", sans-serif'
          : '500 9px "Inter", sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          isMeasure ? `M${Math.floor(s / (snapDiv * 4)) + 1}` : formatTimeMs(t),
          rulerW - 10,
          y
        );
      }
    }

    // 5. Glowing Cyan Outer Highway Rails (Signature Rhythm Plus V2 Studio look)
    ctx.save();
    ctx.shadowColor = 'rgba(56, 189, 248, 0.75)';
    ctx.shadowBlur = 14;
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(rulerW, 0);
    ctx.lineTo(rulerW, totalH - headerH);
    ctx.moveTo(rulerW + boardW, 0);
    ctx.lineTo(rulerW + boardW, totalH - headerH);
    ctx.stroke();
    ctx.restore();

    // 6. Crystal Notes (Translucent full-width holds with glowing center spine + capsule taps)
    const sel = new Set(selectedIds);

    for (const n of notes) {
      const lx = rulerW + n.lane * laneW;
      const pad = 5;
      const x = lx + pad;
      const w = laneW - pad * 2;
      const y = timeMsToY(n.timeMs);
      const isSel = sel.has(n.id);
      const baseColor = n.accent
        ? '#F472B6'
        : n.lane === 0 || n.lane === keyCount - 1
          ? '#A78BFA'
          : '#38BDF8';

      if (n.type === 'hold' && n.durationMs > 0) {
        const endY = timeMsToY(n.timeMs + n.durationMs);
        const holdH = Math.max(6, y - endY);

        // Frosted full-lane hold body
        const holdGrad = ctx.createLinearGradient(x, endY, x + w, endY);
        holdGrad.addColorStop(0, `${baseColor}38`);
        holdGrad.addColorStop(0.5, `${baseColor}66`);
        holdGrad.addColorStop(1, `${baseColor}38`);
        ctx.fillStyle = holdGrad;
        ctx.beginPath();
        ctx.roundRect(x + 2, endY, w - 4, holdH, 5);
        ctx.fill();

        // Glowing center spine
        ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.fillRect(lx + laneW / 2 - 1.5, endY + 3, 3, Math.max(2, holdH - 6));

        // Border & tail cap
        ctx.strokeStyle = isSel ? '#FBBF24' : `${baseColor}CC`;
        ctx.lineWidth = isSel ? 2.2 : 1.2;
        ctx.stroke();

        ctx.fillStyle = baseColor;
        ctx.beginPath();
        ctx.roundRect(x + 2, endY - 3, w - 4, 6, 3);
        ctx.fill();
      }

      // Luminous capsule tap head
      ctx.save();
      if (isSel) {
        ctx.shadowColor = 'rgba(251, 191, 36, 0.85)';
        ctx.shadowBlur = 12;
      }
      ctx.fillStyle = baseColor;
      ctx.beginPath();
      ctx.roundRect(x, y - 6.5, w, 13, 5);
      ctx.fill();

      // Inner white specular core
      ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.beginPath();
      ctx.roundRect(x + 5, y - 2.2, Math.max(6, w - 10), 4.4, 2.2);
      ctx.fill();

      if (isSel) {
        ctx.strokeStyle = '#FBBF24';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.roundRect(x - 1, y - 7.5, w + 2, 15, 6);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 7. Drag hold preview
    if (dragHold) {
      const sMs = Math.min(dragHold.startMs, dragHold.currentMs);
      const eMs = Math.max(dragHold.startMs, dragHold.currentMs);
      const x = rulerW + dragHold.lane * laneW + 5;
      const w = laneW - 10;
      const y1 = timeMsToY(eMs);
      const y2 = timeMsToY(sMs);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.fillRect(x + 2, y1, w - 4, Math.max(6, y2 - y1));
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.roundRect(x, y2 - 6, w, 12, 5);
      ctx.fill();
    }

    // 8. Glowing Cyan Playhead Line + Live Timestamp Label on Left
    const py = timeMsToY(playheadMs);
    ctx.save();
    ctx.shadowColor = 'rgba(56, 189, 248, 0.9)';
    ctx.shadowBlur = 10;
    ctx.strokeStyle = '#22D3EE';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(rulerW - 6, py);
    ctx.lineTo(rulerW + boardW + 6, py);
    ctx.stroke();
    ctx.restore();

    // Playhead timecode pill
    const timeLabel = formatTimeMs(playheadMs);
    ctx.fillStyle = '#071422';
    ctx.beginPath();
    ctx.roundRect(6, py - 9, rulerW - 14, 18, 5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#67E8F9';
    ctx.font = '700 10px "Plus Jakarta Sans", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(timeLabel, 6 + (rulerW - 14) / 2, py);

    // 9. Bottom Receptor & Key Label Strip
    ctx.fillStyle = '#080E1B';
    ctx.fillRect(rulerW, totalH - headerH, boardW, headerH);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(rulerW, totalH - headerH);
    ctx.lineTo(rulerW + boardW, totalH - headerH);
    ctx.stroke();

    for (let i = 0; i < keyCount; i++) {
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '800 11px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        formatKeyCode(keyBindings[i] || `K${i + 1}`),
        rulerW + i * laneW + laneW / 2,
        totalH - headerH / 2
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    notes,
    selectedIds,
    keyCount,
    keyBindings,
    bpm,
    durationMs,
    snapDiv,
    zoomPxPerSec,
    playheadMs,
    dragHold,
    totalW,
    totalH,
  ]);

  const getPointerInfo = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rawTime = yToTimeMs(y);
    const inRuler = x < rulerW;
    const lane = Math.floor((x - rulerW) / laneW);
    return {
      x,
      y,
      rawTime,
      snapped: snapMs(rawTime),
      lane,
      inRuler,
      validLane: lane >= 0 && lane < keyCount,
    };
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button === 2) return;
    const info = getPointerInfo(e);
    if (info.inRuler) {
      onSeek(info.snapped);
      return;
    }
    if (!info.validLane) return;

    const existing = findNoteAt(info.lane, info.rawTime);

    if (tool === 'erase') {
      if (existing) {
        onNotesChange(notes.filter((n) => n.id !== existing.id));
        onSelectChange(selectedIds.filter((id) => id !== existing.id));
      }
      return;
    }

    if (tool === 'select') {
      if (existing) {
        if (e.shiftKey) {
          const nextSel = selectedIds.includes(existing.id)
            ? selectedIds.filter((id) => id !== existing.id)
            : [...selectedIds, existing.id];
          onSelectChange(nextSel);
        } else {
          onSelectChange([existing.id]);
          setDraggingNote({
            id: existing.id,
            startX: info.x,
            startY: info.y,
            origTimeMs: existing.timeMs,
            origLane: existing.lane,
          });
        }
      } else {
        onSelectChange([]);
      }
      return;
    }

    if (tool === 'hold') {
      setDragHold({ lane: info.lane, startMs: info.snapped, currentMs: info.snapped });
      return;
    }

    // Tap tool
    if (existing) {
      onNotesChange(notes.filter((n) => n.id !== existing.id));
      onSelectChange(selectedIds.filter((id) => id !== existing.id));
    } else {
      const created: ChartNote = {
        id: uid('n'),
        lane: info.lane,
        timeMs: info.snapped,
        durationMs: 0,
        type: 'tap',
        accent: e.shiftKey,
      };
      const next = [...notes, created].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
      onNotesChange(next);
      onSelectChange([created.id]);
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const info = getPointerInfo(e);
    if (dragHold) {
      setDragHold({ ...dragHold, currentMs: info.snapped });
      return;
    }
    if (draggingNote && info.validLane) {
      const nextTime = info.snapped;
      const nextLane = info.lane;
      onNotesChange(
        notes
          .map((n) =>
            n.id === draggingNote.id ? { ...n, timeMs: nextTime, lane: nextLane } : n
          )
          .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane)
      );
    }
  };

  const handleMouseUp = () => {
    if (dragHold) {
      const sMs = Math.min(dragHold.startMs, dragHold.currentMs);
      const eMs = Math.max(dragHold.startMs, dragHold.currentMs);
      const dur = eMs - sMs;
      const created: ChartNote = {
        id: uid('h'),
        lane: dragHold.lane,
        timeMs: sMs,
        durationMs: dur >= 120 ? dur : 0,
        type: dur >= 120 ? 'hold' : 'tap',
        accent: false,
      };
      onNotesChange([...notes, created].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane));
      onSelectChange([created.id]);
      setDragHold(null);
    }
    if (draggingNote) {
      setDraggingNote(null);
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const info = getPointerInfo(e);
    if (!info.validLane) return;
    const hit = findNoteAt(info.lane, info.rawTime);
    if (hit) {
      onNotesChange(notes.filter((n) => n.id !== hit.id));
      onSelectChange(selectedIds.filter((id) => id !== hit.id));
    }
  };

  return (
    <div
      ref={scrollRef}
      className="relative h-[450px] w-full overflow-auto rounded-2xl border border-white/[0.08] bg-[#03050A] shadow-inner 2xl:h-[540px]"
    >
      <div className="flex min-w-full justify-center">
        <canvas
          ref={canvasRef}
          style={{ width: totalW, height: totalH }}
          className={
            tool === 'erase'
              ? 'cursor-not-allowed'
              : tool === 'select'
                ? 'cursor-pointer'
                : 'cursor-crosshair'
          }
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onContextMenu={handleContextMenu}
        />
      </div>
    </div>
  );
}
