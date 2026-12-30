import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ClipboardPaste,
  Copy,
  FlipHorizontal2,
  Grid,
  Sparkles,
  SquareCheckBig,
  Trash2,
} from 'lucide-react';
import { formatKeyCode } from '../../data/keyLayouts';
import { useDeviceMode } from '../../lib/device';
import { snapTimeMs } from '../../lib/studioEditor';
import { formatTimeMs, uid } from '../../lib/utils';
import type { ChartNote, KeyCount } from '../../types/game';

export type EditorTool = 'select' | 'tap' | 'hold' | 'erase';

export type TimelineContextAction =
  | 'delete'
  | 'duplicate'
  | 'mirror'
  | 'toggleAccent'
  | 'quantize'
  | 'paste'
  | 'selectAll';

interface DragMoveState {
  anchorId: string;
  anchorOrigTimeMs: number;
  anchorOrigLane: number;
  ids: string[];
  origById: Map<string, { timeMs: number; lane: number }>;
  deltaTimeMs: number;
  deltaLane: number;
}

interface ResizeHoldState {
  noteId: string;
  lane: number;
  startMs: number;
  origEndMs: number;
  currentEndMs: number;
}

interface MarqueeState {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

interface ContextMenuState {
  x: number;
  y: number;
  atTimeMs: number;
  hitNoteId: string | null;
}

export function TimelineCanvas({
  notes,
  selectedIds,
  keyCount,
  keyBindings,
  bpm,
  durationMs,
  snapDiv,
  gridOffsetMs = 0,
  zoomPxPerSec,
  playheadMs,
  tool,
  waveformPeaks = [],
  pressedLanes = [],
  recordingHolds = [],
  recordMode = false,
  isPlaying = false,
  hasClipboard = false,
  onNotesChange,
  onSelectChange,
  onSeek,
  onZoomChange,
  onContextAction,
}: {
  notes: ChartNote[];
  selectedIds: string[];
  keyCount: KeyCount;
  keyBindings: string[];
  bpm: number;
  durationMs: number;
  snapDiv: number;
  gridOffsetMs?: number;
  zoomPxPerSec: number;
  playheadMs: number;
  tool: EditorTool;
  waveformPeaks?: number[];
  pressedLanes?: number[];
  recordingHolds?: { lane: number; startMs: number }[];
  recordMode?: boolean;
  isPlaying?: boolean;
  hasClipboard?: boolean;
  onNotesChange: (next: ChartNote[]) => void;
  onSelectChange: (ids: string[]) => void;
  onSeek: (timeMs: number) => void;
  onZoomChange?: (nextZoom: number) => void;
  onContextAction?: (action: TimelineContextAction, atTimeMs: number) => void;
}) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const { isMobileUi } = useDeviceMode();

  const [dragHold, setDragHold] = useState<{
    lane: number;
    startMs: number;
    currentMs: number;
  } | null>(null);
  const [dragMove, setDragMove] = useState<DragMoveState | null>(null);
  const [resizeHold, setResizeHold] = useState<ResizeHoldState | null>(null);
  const [marquee, setMarquee] = useState<MarqueeState | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{
    lane: number;
    snappedMs: number;
    overHoldTail: boolean;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [scrollTick, setScrollTick] = useState(0);

  const headerH = 38;
  const rulerW = 78;
  const laneW = keyCount >= 7 ? 56 : 74;
  const boardW = laneW * keyCount;
  const totalW = rulerW + boardW + 24;
  const totalH = Math.max(560, Math.ceil((durationMs / 1000) * zoomPxPerSec) + headerH + 140);

  const snapMs = (rawMs: number) =>
    snapTimeMs(rawMs, bpm, snapDiv, gridOffsetMs, Math.max(0, durationMs - 60));

  const yToTimeMs = (y: number) => {
    const rel = totalH - headerH - y;
    return Math.max(0, (rel / zoomPxPerSec) * 1000);
  };

  const timeMsToY = (t: number) => {
    return totalH - headerH - (t / 1000) * zoomPxPerSec;
  };

  // Compute live preview notes while dragging/resizing so undo stack stays clean (1 commit on mouseup)
  const displayNotes = useMemo(() => {
    if (!dragMove && !resizeHold) return notes;
    if (dragMove) {
      const movedSet = new Set(dragMove.ids);
      return notes.map((n) => {
        if (!movedSet.has(n.id)) return n;
        const orig = dragMove.origById.get(n.id);
        if (!orig) return n;
        return {
          ...n,
          timeMs: Math.max(0, Math.min(durationMs - 60, Math.round(orig.timeMs + dragMove.deltaTimeMs))),
          lane: Math.max(0, Math.min(keyCount - 1, orig.lane + dragMove.deltaLane)),
        };
      });
    }
    if (resizeHold) {
      const newDur = Math.max(0, Math.round(resizeHold.currentEndMs - resizeHold.startMs));
      return notes.map((n) =>
        n.id === resizeHold.noteId
          ? {
              ...n,
              durationMs: newDur >= 100 ? newDur : 0,
              type: newDur >= 100 ? ('hold' as const) : ('tap' as const),
            }
          : n
      );
    }
    return notes;
  }, [dragMove, durationMs, keyCount, notes, resizeHold]);

  const findNoteAt = (lane: number, timeMs: number) => {
    const tolMs = Math.max(38, (14 / zoomPxPerSec) * 1000);
    return notes.find(
      (n) =>
        n.lane === lane &&
        timeMs >= n.timeMs - tolMs &&
        timeMs <= n.timeMs + n.durationMs + tolMs
    );
  };

  const findHoldTailAt = (lane: number, y: number) => {
    for (const n of notes) {
      if (n.lane !== lane || n.type !== 'hold' || n.durationMs <= 0) continue;
      const endY = timeMsToY(n.timeMs + n.durationMs);
      if (Math.abs(y - endY) <= 9) {
        return n;
      }
    }
    return null;
  };

  // Close context menu on ESC or outside click
  useEffect(() => {
    if (!contextMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    const onClick = () => setContextMenu(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, [contextMenu]);

  // Auto-scroll to follow playhead smoothly (especially during playback & record mode!)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const py = timeMsToY(playheadMs);
    if (isPlaying) {
      const targetTop = Math.max(0, py - el.clientHeight * 0.76);
      el.scrollTop = targetTop;
    } else if (py < el.scrollTop + 44 || py > el.scrollTop + el.clientHeight - 68) {
      el.scrollTop = Math.max(0, py - el.clientHeight * 0.62);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playheadMs, isPlaying, totalH]);

  // Custom Wheel handler: Ctrl+Wheel zoom, Shift+Wheel beat step seek
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        if (!onZoomChange) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 25 : -25;
        onZoomChange(Math.max(70, Math.min(360, zoomPxPerSec + delta)));
        return;
      }
      if (e.shiftKey) {
        e.preventDefault();
        const beatMs = 60000 / Math.max(40, bpm);
        const stepMs = beatMs / Math.max(1, snapDiv);
        const dir = e.deltaY < 0 ? 1 : -1;
        const nextMs = snapTimeMs(
          playheadMs + dir * stepMs,
          bpm,
          snapDiv,
          gridOffsetMs,
          Math.max(0, durationMs - 60)
        );
        onSeek(nextMs);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [bpm, durationMs, gridOffsetMs, onSeek, onZoomChange, playheadMs, snapDiv, zoomPxPerSec]);

  // Draw Main Timeline Highway Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = totalW * dpr;
    canvas.height = totalH * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Matte dark studio stage background
    ctx.fillStyle = '#06080E';
    ctx.fillRect(0, 0, totalW, totalH);

    // 2. Highway core backdrop
    ctx.fillStyle = '#0B0F19';
    ctx.fillRect(rulerW, 0, boardW, totalH - headerH);

    // 3. Optional Audio Waveform Overlay behind the highway
    if (waveformPeaks.length > 0) {
      const centerX = rulerW + boardW / 2;
      const halfMaxW = boardW * 0.44;
      ctx.fillStyle = 'rgba(56, 189, 248, 0.11)';
      const bucketDurMs = durationMs / waveformPeaks.length;
      for (let i = 0; i < waveformPeaks.length; i++) {
        const amp = waveformPeaks[i];
        if (amp <= 0.02) continue;
        const t1 = i * bucketDurMs;
        const t2 = (i + 1) * bucketDurMs;
        const yBottom = timeMsToY(t1);
        const yTop = timeMsToY(t2);
        const h = Math.max(1.5, yBottom - yTop);
        const barW = amp * halfMaxW;
        ctx.fillRect(centerX - barW, yTop, barW * 2, h);
      }
    }

    // 4. Lane columns, pressed highlights & dividers
    const pressedSet = new Set(pressedLanes);
    for (let i = 0; i < keyCount; i++) {
      const lx = rulerW + i * laneW;
      if (pressedSet.has(i)) {
        ctx.fillStyle = recordMode
          ? 'rgba(244, 63, 94, 0.18)'
          : 'rgba(56, 189, 248, 0.14)';
        ctx.fillRect(lx, 0, laneW, totalH - headerH);
      } else {
        ctx.fillStyle =
          i % 2 === 0 ? 'rgba(255, 255, 255, 0.014)' : 'rgba(255, 255, 255, 0.004)';
        ctx.fillRect(lx, 0, laneW, totalH - headerH);
      }

      if (i > 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.065)';
        ctx.fillRect(lx, 0, 1, totalH - headerH);
      }
    }

    // 5. Color-Coded Beat & Snap Grid Lines (Rhythm Plus V2 / VSRG standard)
    const safeBpm = Math.max(40, Math.min(300, bpm || 120));
    const beatMs = 60000 / safeBpm;
    const stepMs = beatMs / Math.max(1, snapDiv);
    const startStep = Math.floor(-gridOffsetMs / stepMs);
    const endStep = Math.ceil((durationMs - gridOffsetMs) / stepMs);

    for (let s = startStep; s <= endStep; s++) {
      const t = gridOffsetMs + s * stepMs;
      if (t < 0 || t > durationMs) continue;
      const y = timeMsToY(t);
      if (y < 0 || y > totalH - headerH) continue;

      const modMeasure = ((s % (snapDiv * 4)) + snapDiv * 4) % (snapDiv * 4);
      const modBeat = ((s % snapDiv) + snapDiv) % snapDiv;
      const isMeasure = modMeasure === 0;
      const isBeat = modBeat === 0;
      const isHalf = snapDiv % 2 === 0 && modBeat === snapDiv / 2;
      const isTriplet = snapDiv % 3 === 0 && modBeat % (snapDiv / 3) === 0;
      const isQuarter = snapDiv % 4 === 0 && modBeat % (snapDiv / 4) === 0;

      if (isMeasure) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.44)';
      } else if (isBeat) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.20)';
      } else if (isHalf) {
        ctx.fillStyle = 'rgba(244, 63, 94, 0.24)';
      } else if (isTriplet) {
        ctx.fillStyle = 'rgba(167, 139, 250, 0.22)';
      } else if (isQuarter) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
      } else {
        ctx.fillStyle = 'rgba(251, 191, 36, 0.10)';
      }
      ctx.fillRect(rulerW, y, boardW, isMeasure ? 1.6 : 1);

      if (isMeasure || (isBeat && zoomPxPerSec >= 130)) {
        ctx.fillStyle = isMeasure ? 'rgba(226, 232, 240, 0.85)' : 'rgba(148, 163, 184, 0.5)';
        ctx.font = isMeasure
          ? '700 10px "Plus Jakarta Sans", sans-serif'
          : '500 9px "Inter", sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        const measureIdx = Math.floor(s / (snapDiv * 4)) + 1;
        ctx.fillText(isMeasure ? `M${measureIdx}` : formatTimeMs(t), rulerW - 10, y);
      }
    }

    // 6. Crisp Outer Highway Rails
    ctx.strokeStyle = recordMode ? 'rgba(244, 63, 94, 0.7)' : 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(rulerW, 0);
    ctx.lineTo(rulerW, totalH - headerH);
    ctx.moveTo(rulerW + boardW, 0);
    ctx.lineTo(rulerW + boardW, totalH - headerH);
    ctx.stroke();

    // 7. Ghost Hover Preview (tap/hold placement clarity)
    if (
      hoverInfo &&
      !dragHold &&
      !dragMove &&
      !resizeHold &&
      !marquee &&
      (tool === 'tap' || tool === 'hold')
    ) {
      const gx = rulerW + hoverInfo.lane * laneW + 5;
      const gw = laneW - 10;
      const gy = timeMsToY(hoverInfo.snappedMs);
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(gx, gy - 6, gw, 12, 4);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 8. Notes (Taps + Resizable Holds)
    const sel = new Set(selectedIds);
    for (const n of displayNotes) {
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

        const holdGrad = ctx.createLinearGradient(x, endY, x + w, endY);
        holdGrad.addColorStop(0, `${baseColor}33`);
        holdGrad.addColorStop(0.5, `${baseColor}60`);
        holdGrad.addColorStop(1, `${baseColor}33`);
        ctx.fillStyle = holdGrad;
        ctx.beginPath();
        ctx.roundRect(x + 2, endY, w - 4, holdH, 4);
        ctx.fill();

        // Center spine
        ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.fillRect(lx + laneW / 2 - 1.2, endY + 3, 2.4, Math.max(2, holdH - 6));

        ctx.strokeStyle = isSel ? '#FBBF24' : `${baseColor}BB`;
        ctx.lineWidth = isSel ? 2 : 1.1;
        ctx.stroke();

        // Draggable tail cap handle
        ctx.fillStyle = isSel ? '#FBBF24' : baseColor;
        ctx.beginPath();
        ctx.roundRect(x + 3, endY - 3.5, w - 6, 7, 3);
        ctx.fill();
      }

      // Note head capsule
      ctx.fillStyle = baseColor;
      ctx.beginPath();
      ctx.roundRect(x, y - 6, w, 12, 4.5);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.beginPath();
      ctx.roundRect(x + 5, y - 2, Math.max(6, w - 10), 4, 2);
      ctx.fill();

      if (isSel) {
        ctx.strokeStyle = '#FBBF24';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.roundRect(x - 1, y - 7, w + 2, 14, 5.5);
        ctx.stroke();
      }
    }

    // 9. Active Live Hold Recording Trails
    for (const rh of recordingHolds) {
      if (rh.lane < 0 || rh.lane >= keyCount) continue;
      const x = rulerW + rh.lane * laneW + 5;
      const w = laneW - 10;
      const yStart = timeMsToY(rh.startMs);
      const yNow = timeMsToY(Math.max(rh.startMs, playheadMs));
      ctx.fillStyle = 'rgba(244, 63, 94, 0.42)';
      ctx.fillRect(x + 2, yNow, w - 4, Math.max(6, yStart - yNow));
      ctx.fillStyle = '#FB7185';
      ctx.beginPath();
      ctx.roundRect(x, yStart - 6, w, 12, 4.5);
      ctx.fill();
    }

    // 10. Manual Hold Drag Preview
    if (dragHold) {
      const sMs = Math.min(dragHold.startMs, dragHold.currentMs);
      const eMs = Math.max(dragHold.startMs, dragHold.currentMs);
      const x = rulerW + dragHold.lane * laneW + 5;
      const w = laneW - 10;
      const y1 = timeMsToY(eMs);
      const y2 = timeMsToY(sMs);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.34)';
      ctx.fillRect(x + 2, y1, w - 4, Math.max(6, y2 - y1));
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.roundRect(x, y2 - 6, w, 12, 4.5);
      ctx.fill();
    }

    // 11. Marquee Multi-Selection Box
    if (marquee) {
      const rx = Math.min(marquee.startX, marquee.currentX);
      const ry = Math.min(marquee.startY, marquee.currentY);
      const rw = Math.abs(marquee.currentX - marquee.startX);
      const rh = Math.abs(marquee.currentY - marquee.startY);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(rx, ry, rw, rh);
    }

    // 12. Playhead Line & Live Timecode Pill
    const py = timeMsToY(playheadMs);
    ctx.strokeStyle = recordMode ? '#F43F5E' : '#22D3EE';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(rulerW - 6, py);
    ctx.lineTo(rulerW + boardW + 6, py);
    ctx.stroke();

    const timeLabel = formatTimeMs(playheadMs);
    ctx.fillStyle = recordMode ? '#2A0B14' : '#0A1624';
    ctx.beginPath();
    ctx.roundRect(5, py - 9, rulerW - 13, 18, 5);
    ctx.fill();
    ctx.strokeStyle = recordMode ? 'rgba(244, 63, 94, 0.7)' : 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = recordMode ? '#FDA4AF' : '#67E8F9';
    ctx.font = '700 10px "Plus Jakarta Sans", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(timeLabel, 5 + (rulerW - 13) / 2, py);

    // 13. Bottom Key Receptor Strip
    ctx.fillStyle = '#090D16';
    ctx.fillRect(rulerW, totalH - headerH, boardW, headerH);
    ctx.strokeStyle = recordMode ? 'rgba(244, 63, 94, 0.65)' : 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(rulerW, totalH - headerH);
    ctx.lineTo(rulerW + boardW, totalH - headerH);
    ctx.stroke();

    for (let i = 0; i < keyCount; i++) {
      const lx = rulerW + i * laneW;
      if (pressedSet.has(i)) {
        ctx.fillStyle = recordMode ? 'rgba(244, 63, 94, 0.35)' : 'rgba(56, 189, 248, 0.25)';
        ctx.fillRect(lx + 2, totalH - headerH + 2, laneW - 4, headerH - 4);
      }
      ctx.fillStyle = pressedSet.has(i) ? '#FFFFFF' : '#CBD5E1';
      ctx.font = '800 11px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        formatKeyCode(keyBindings[i] || `K${i + 1}`),
        lx + laneW / 2,
        totalH - headerH / 2
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    displayNotes,
    selectedIds,
    keyCount,
    keyBindings,
    bpm,
    durationMs,
    snapDiv,
    gridOffsetMs,
    zoomPxPerSec,
    playheadMs,
    waveformPeaks,
    pressedLanes,
    recordingHolds,
    recordMode,
    dragHold,
    marquee,
    hoverInfo,
    tool,
    totalW,
    totalH,
  ]);

  // Draw Right-Side Song Overview Minimap
  useEffect(() => {
    const canvas = minimapRef.current;
    const scroller = scrollRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = 28;
    const h = 440;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#080B13';
    ctx.fillRect(0, 0, w, h);

    const safeDur = Math.max(1000, durationMs);
    const colW = (w - 6) / keyCount;
    for (const n of displayNotes) {
      const ny = h - (n.timeMs / safeDur) * h;
      const nx = 3 + n.lane * colW;
      ctx.fillStyle = n.accent ? '#F472B6' : '#38BDF8';
      const nh = n.type === 'hold' && n.durationMs > 0 ? Math.max(2, (n.durationMs / safeDur) * h) : 2;
      ctx.fillRect(nx, ny - nh, Math.max(2, colW - 1), nh);
    }

    // Current visible viewport rectangle
    if (scroller && totalH > 0) {
      const viewStartRatio = Math.max(0, Math.min(1, scroller.scrollTop / totalH));
      const viewEndRatio = Math.max(
        viewStartRatio,
        Math.min(1, (scroller.scrollTop + scroller.clientHeight) / totalH)
      );
      ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
      ctx.fillRect(0, viewStartRatio * h, w, Math.max(10, (viewEndRatio - viewStartRatio) * h));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, viewStartRatio * h, w - 1, Math.max(10, (viewEndRatio - viewStartRatio) * h));
    }

    // Playhead tick
    const py = h - Math.max(0, Math.min(1, playheadMs / safeDur)) * h;
    ctx.fillStyle = recordMode ? '#F43F5E' : '#22D3EE';
    ctx.fillRect(0, py - 1, w, 2);
  }, [displayNotes, durationMs, keyCount, playheadMs, recordMode, scrollTick, totalH]);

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
    setContextMenu(null);
    const info = getPointerInfo(e);
    if (info.inRuler) {
      onSeek(info.snapped);
      return;
    }
    if (!info.validLane) return;

    // Hold-tail drag resize works in select, tap, and hold tools!
    if (tool !== 'erase') {
      const tailNote = findHoldTailAt(info.lane, info.y);
      if (tailNote) {
        onSelectChange([tailNote.id]);
        setResizeHold({
          noteId: tailNote.id,
          lane: tailNote.lane,
          startMs: tailNote.timeMs,
          origEndMs: tailNote.timeMs + tailNote.durationMs,
          currentEndMs: tailNote.timeMs + tailNote.durationMs,
        });
        return;
      }
    }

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
          return;
        }
        const activeIds = selectedIds.includes(existing.id) ? selectedIds : [existing.id];
        if (!selectedIds.includes(existing.id)) {
          onSelectChange(activeIds);
        }
        const origById = new Map<string, { timeMs: number; lane: number }>();
        for (const n of notes) {
          if (activeIds.includes(n.id)) {
            origById.set(n.id, { timeMs: n.timeMs, lane: n.lane });
          }
        }
        setDragMove({
          anchorId: existing.id,
          anchorOrigTimeMs: existing.timeMs,
          anchorOrigLane: existing.lane,
          ids: activeIds,
          origById,
          deltaTimeMs: 0,
          deltaLane: 0,
        });
      } else {
        if (!e.shiftKey) onSelectChange([]);
        setMarquee({
          startX: info.x,
          startY: info.y,
          currentX: info.x,
          currentY: info.y,
        });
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
    if (resizeHold) {
      setResizeHold({
        ...resizeHold,
        currentEndMs: Math.max(resizeHold.startMs, info.snapped),
      });
      return;
    }
    if (dragHold) {
      setDragHold({ ...dragHold, currentMs: info.snapped });
      return;
    }
    if (dragMove && info.validLane) {
      const deltaTimeMs = info.snapped - dragMove.anchorOrigTimeMs;
      const deltaLane = info.lane - dragMove.anchorOrigLane;
      if (deltaTimeMs !== dragMove.deltaTimeMs || deltaLane !== dragMove.deltaLane) {
        setDragMove({ ...dragMove, deltaTimeMs, deltaLane });
      }
      return;
    }
    if (marquee) {
      setMarquee({ ...marquee, currentX: info.x, currentY: info.y });
      return;
    }
    if (info.validLane && !info.inRuler) {
      const overTail = tool !== 'erase' && Boolean(findHoldTailAt(info.lane, info.y));
      setHoverInfo({ lane: info.lane, snappedMs: info.snapped, overHoldTail: overTail });
    } else {
      setHoverInfo(null);
    }
  };

  const handleMouseUp = () => {
    if (resizeHold) {
      if (resizeHold.currentEndMs !== resizeHold.origEndMs) {
        const next = displayNotes
          .slice()
          .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
        onNotesChange(next);
      }
      setResizeHold(null);
      return;
    }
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
      return;
    }
    if (dragMove) {
      if (dragMove.deltaTimeMs !== 0 || dragMove.deltaLane !== 0) {
        const next = displayNotes
          .slice()
          .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
        onNotesChange(next);
      }
      setDragMove(null);
      return;
    }
    if (marquee) {
      const minX = Math.min(marquee.startX, marquee.currentX);
      const maxX = Math.max(marquee.startX, marquee.currentX);
      const minY = Math.min(marquee.startY, marquee.currentY);
      const maxY = Math.max(marquee.startY, marquee.currentY);
      if (maxX - minX >= 4 || maxY - minY >= 4) {
        const hitIds: string[] = [];
        for (const n of notes) {
          const cx = rulerW + n.lane * laneW + laneW / 2;
          const headY = timeMsToY(n.timeMs);
          const tailY = n.type === 'hold' && n.durationMs > 0 ? timeMsToY(n.timeMs + n.durationMs) : headY;
          const intersectsY = headY >= minY && tailY <= maxY;
          if (cx >= minX && cx <= maxX && intersectsY) {
            hitIds.push(n.id);
          }
        }
        onSelectChange(hitIds);
      }
      setMarquee(null);
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const info = getPointerInfo(e);
    const hit = info.validLane ? findNoteAt(info.lane, info.rawTime) : null;

    // Power-user Alt+RightClick: immediate delete
    if (e.altKey && hit) {
      onNotesChange(notes.filter((n) => n.id !== hit.id));
      onSelectChange(selectedIds.filter((id) => id !== hit.id));
      return;
    }

    if (hit && !selectedIds.includes(hit.id)) {
      onSelectChange([hit.id]);
    }

    const hostRect = outerRef.current?.getBoundingClientRect();
    const relX = hostRect ? Math.min(hostRect.width - 190, Math.max(8, e.clientX - hostRect.left)) : 16;
    const relY = hostRect ? Math.min(hostRect.height - 230, Math.max(8, e.clientY - hostRect.top)) : 16;

    setContextMenu({
      x: relX,
      y: relY,
      atTimeMs: info.snapped,
      hitNoteId: hit?.id ?? null,
    });
  };

  const handleMinimapInteract = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = 1 - Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    onSeek(snapMs(ratio * durationMs));
  };

  const cursorClass = hoverInfo?.overHoldTail
    ? 'cursor-ns-resize'
    : tool === 'erase'
      ? 'cursor-not-allowed'
      : tool === 'select'
        ? dragMove
          ? 'cursor-grabbing'
          : 'cursor-default'
        : 'cursor-crosshair';

  return (
    <div ref={outerRef} className="relative flex gap-2">
      {/* Main Vertical Highway Viewport */}
      <div
        ref={scrollRef}
        onScroll={() => setScrollTick((t) => (t + 1) % 10000)}
        className={`relative flex-1 overflow-auto rounded-2xl border border-white/[0.08] bg-[#06080E] shadow-inner ${
          isMobileUi ? 'h-[360px]' : 'h-[470px] 2xl:h-[560px]'
        }`}
      >
        <div className="flex min-w-full justify-center">
          <canvas
            ref={canvasRef}
            style={{ width: totalW, height: totalH }}
            className={cursorClass}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={() => {
              setHoverInfo(null);
              handleMouseUp();
            }}
            onContextMenu={handleContextMenu}
          />
        </div>
      </div>

      {/* Song Overview Minimap Strip (Desktop PC only) */}
      {!isMobileUi && (
        <div className="w-7 shrink-0 overflow-hidden rounded-xl border border-white/[0.08] bg-[#080B13]">
          <canvas
            ref={minimapRef}
            title="곡 전체 미니맵 (클릭하여 이동)"
            onMouseDown={handleMinimapInteract}
            onMouseMove={(e) => {
              if (e.buttons === 1) handleMinimapInteract(e);
            }}
            className="h-[470px] w-7 cursor-pointer 2xl:h-[560px]"
          />
        </div>
      )}

      {/* Right-Click Context Menu (Rhythm Plus V2 style) */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute z-40 w-48 space-y-0.5 rounded-xl border border-white/15 bg-[#11151E]/96 p-1.5 text-xs shadow-2xl backdrop-blur-xl"
        >
          {selectedIds.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  onContextAction?.('duplicate', contextMenu.atTimeMs);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-white/85 transition hover:bg-white/10"
              >
                <Copy className="h-3.5 w-3.5 text-white/60" /> 선택 복제
              </button>
              <button
                type="button"
                onClick={() => {
                  onContextAction?.('toggleAccent', contextMenu.atTimeMs);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-white/85 transition hover:bg-white/10"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#F472B6]" /> 강조(Accent) 토글
              </button>
              <button
                type="button"
                onClick={() => {
                  onContextAction?.('mirror', contextMenu.atTimeMs);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-white/85 transition hover:bg-white/10"
              >
                <FlipHorizontal2 className="h-3.5 w-3.5 text-white/60" /> 좌우 반전
              </button>
              <button
                type="button"
                onClick={() => {
                  onContextAction?.('quantize', contextMenu.atTimeMs);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-white/85 transition hover:bg-white/10"
              >
                <Grid className="h-3.5 w-3.5 text-white/60" /> 그리드에 정렬 (Q)
              </button>
              <div className="my-1 border-t border-white/[0.08]" />
              <button
                type="button"
                onClick={() => {
                  onContextAction?.('delete', contextMenu.atTimeMs);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[#FDA4AF] transition hover:bg-[#F43F5E]/15"
              >
                <Trash2 className="h-3.5 w-3.5" /> 선택 삭제 ({selectedIds.length})
              </button>
            </>
          )}

          {hasClipboard && (
            <button
              type="button"
              onClick={() => {
                onContextAction?.('paste', contextMenu.atTimeMs);
                setContextMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-white/85 transition hover:bg-white/10"
            >
              <ClipboardPaste className="h-3.5 w-3.5 text-[#34D399]" /> 여기에 붙여넣기
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onContextAction?.('selectAll', contextMenu.atTimeMs);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-white/75 transition hover:bg-white/10"
          >
            <SquareCheckBig className="h-3.5 w-3.5 text-white/50" /> 전체 선택 (Ctrl+A)
          </button>
        </div>
      )}
    </div>
  );
}
