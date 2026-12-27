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

  const headerH = 32;
  const rulerW = 68;
  const laneW = keyCount >= 7 ? 56 : 72;
  const boardW = laneW * keyCount;
  const totalW = rulerW + boardW + 24;
  const totalH = Math.max(520, Math.ceil((durationMs / 1000) * zoomPxPerSec) + headerH + 120);

  const snapMs = (rawMs: number) => {
    const beatMs = 60000 / Math.max(40, bpm);
    const step = beatMs / snapDiv;
    return Math.max(0, Math.min(durationMs - 150, Math.round(Math.round(rawMs / step) * step)));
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

  // Auto-scroll slightly when playhead moves out of view
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const py = timeMsToY(playheadMs);
    if (py < el.scrollTop + 40 || py > el.scrollTop + el.clientHeight - 60) {
      el.scrollTop = Math.max(0, py - el.clientHeight * 0.65);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playheadMs]);

  // Draw timeline grid, notes, selection, playhead
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = totalW * dpr;
    canvas.height = totalH * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background
    ctx.fillStyle = '#0D0D16';
    ctx.fillRect(0, 0, totalW, totalH);

    // Lane columns
    for (let i = 0; i < keyCount; i++) {
      const lx = rulerW + i * laneW;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.015)' : 'rgba(155,108,255,0.025)';
      ctx.fillRect(lx, 0, laneW, totalH);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(lx, 0, 1, totalH);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(rulerW + boardW, 0, 1, totalH);

    // Beat & snap grid lines
    const beatMs = 60000 / Math.max(40, bpm);
    const stepMs = beatMs / snapDiv;
    const totalSteps = Math.floor(durationMs / stepMs);

    for (let s = 0; s <= totalSteps; s++) {
      const t = s * stepMs;
      const y = timeMsToY(t);
      if (y < 0 || y > totalH) continue;
      const isMeasure = s % (snapDiv * 4) === 0;
      const isBeat = s % snapDiv === 0;

      ctx.fillStyle = isMeasure
        ? 'rgba(155, 108, 255, 0.55)'
        : isBeat
          ? 'rgba(255, 255, 255, 0.18)'
          : 'rgba(255, 255, 255, 0.05)';
      ctx.fillRect(rulerW, y, boardW, isMeasure ? 1.5 : 1);

      if (isMeasure || (isBeat && zoomPxPerSec >= 130)) {
        ctx.fillStyle = isMeasure ? '#F5F5FA' : '#787895';
        ctx.font = isMeasure ? '700 10px Orbitron, sans-serif' : '500 9px Inter, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(isMeasure ? `M${Math.floor(s / (snapDiv * 4)) + 1}` : formatTimeMs(t), rulerW - 8, y);
      }
    }

    // Selected set
    const sel = new Set(selectedIds);

    // Notes
    for (const n of notes) {
      const x = rulerW + n.lane * laneW + 5;
      const w = laneW - 10;
      const y = timeMsToY(n.timeMs);
      const isSel = sel.has(n.id);
      const baseColor = n.accent
        ? '#FF70C5'
        : n.lane === 0 || n.lane === keyCount - 1
          ? '#9B6CFF'
          : '#00D9FF';

      if (n.type === 'hold' && n.durationMs > 0) {
        const endY = timeMsToY(n.timeMs + n.durationMs);
        ctx.fillStyle = `${baseColor}77`;
        ctx.fillRect(x + w * 0.18, endY, w * 0.64, Math.max(4, y - endY));
        ctx.strokeStyle = isSel ? '#FFE066' : baseColor;
        ctx.lineWidth = isSel ? 2.5 : 1.5;
        ctx.strokeRect(x + w * 0.18, endY, w * 0.64, Math.max(4, y - endY));
      }

      ctx.fillStyle = baseColor;
      ctx.beginPath();
      ctx.roundRect(x, y - 6, w, 12, 4);
      ctx.fill();

      if (isSel) {
        ctx.strokeStyle = '#FFE066';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
    }

    // Drag hold preview
    if (dragHold) {
      const sMs = Math.min(dragHold.startMs, dragHold.currentMs);
      const eMs = Math.max(dragHold.startMs, dragHold.currentMs);
      const x = rulerW + dragHold.lane * laneW + 5;
      const w = laneW - 10;
      const y1 = timeMsToY(eMs);
      const y2 = timeMsToY(sMs);
      ctx.fillStyle = 'rgba(0, 217, 255, 0.35)';
      ctx.fillRect(x + w * 0.18, y1, w * 0.64, Math.max(6, y2 - y1));
      ctx.fillStyle = '#00D9FF';
      ctx.fillRect(x, y2 - 5, w, 10);
    }

    // Playhead line
    const py = timeMsToY(playheadMs);
    ctx.strokeStyle = '#FF4F7D';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(rulerW - 10, py);
    ctx.lineTo(rulerW + boardW + 8, py);
    ctx.stroke();

    // Bottom lane key label strip
    ctx.fillStyle = '#151521';
    ctx.fillRect(0, totalH - headerH, totalW, headerH);
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.beginPath();
    ctx.moveTo(0, totalH - headerH);
    ctx.lineTo(totalW, totalH - headerH);
    ctx.stroke();

    for (let i = 0; i < keyCount; i++) {
      ctx.fillStyle = '#C1A3FF';
      ctx.font = '700 11px Orbitron, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        formatKeyCode(keyBindings[i] || `K${i + 1}`),
        rulerW + i * laneW + laneW / 2,
        totalH - headerH / 2
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, selectedIds, keyCount, keyBindings, bpm, durationMs, snapDiv, zoomPxPerSec, playheadMs, dragHold, totalW, totalH]);

  const getPointerInfo = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rawTime = yToTimeMs(y);
    const inRuler = x < rulerW;
    const lane = Math.floor((x - rulerW) / laneW);
    return { x, y, rawTime, snapped: snapMs(rawTime), lane, inRuler, validLane: lane >= 0 && lane < keyCount };
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button === 2) return; // handled by context menu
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
      className="relative h-[540px] w-full overflow-auto rounded-2xl border border-[var(--bv-border)] bg-[#0D0D16]"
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
