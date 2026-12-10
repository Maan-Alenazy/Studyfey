import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, PenTool, RotateCcw, Trash2, Hand } from 'lucide-react';
import type { ScratchpadStroke } from '../../types/exam';
import { saveMediaBlob } from '../../utils/mediaStore';
import { dataUrlToBlob } from '../../utils/flashcardMedia';

export interface ExamScratchpadCanvasProps {
  strokes: ScratchpadStroke[];
  readOnly?: boolean;
  height?: number;
  onChange: (nextStrokes: ScratchpadStroke[], snapshotMediaId?: string) => void;
}

const PEN_COLORS = ['#f8fafc', '#38bdf8', '#f472b6', '#4ade80', '#facc15', '#fb7185'];

export const ExamScratchpadCanvas: React.FC<ExamScratchpadCanvasProps> = ({
  strokes,
  readOnly = false,
  height = 240,
  onChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [tool, setTool] = useState<'pen' | 'eraser'>('pen');
  const [color, setColor] = useState<string>('#f8fafc');
  const [size, setSize] = useState<number>(2.5);
  const [penOnlyPalmRejection, setPenOnlyPalmRejection] = useState<boolean>(false);
  const [canvasWidth, setCanvasWidth] = useState<number>(640);

  const activeStrokeRef = useRef<ScratchpadStroke | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const strokesRef = useRef<ScratchpadStroke[]>(strokes);
  strokesRef.current = strokes;

  // Observe container width responsively across Portrait & Landscape rotations
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 60) {
        setCanvasWidth(Math.floor(rect.width));
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const drawStrokeOnCtx = useCallback(
    (ctx: CanvasRenderingContext2D, stroke: ScratchpadStroke, width: number, h: number) => {
      if (!stroke.points.length) return;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (stroke.tool === 'eraser') {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.strokeStyle = 'rgba(0,0,0,1)';
        ctx.lineWidth = stroke.size * 5;
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.size;
      }

      ctx.beginPath();
      const first = stroke.points[0];
      ctx.moveTo(first.x * width, first.y * h);
      if (stroke.points.length === 1) {
        ctx.lineTo(first.x * width + 0.1, first.y * h + 0.1);
      } else {
        for (let i = 1; i < stroke.points.length; i++) {
          const prev = stroke.points[i - 1];
          const curr = stroke.points[i];
          const mx = ((prev.x + curr.x) * 0.5) * width;
          const my = ((prev.y + curr.y) * 0.5) * h;
          ctx.quadraticCurveTo(prev.x * width, prev.y * h, mx, my);
        }
        const last = stroke.points[stroke.points.length - 1];
        ctx.lineTo(last.x * width, last.y * h);
      }
      ctx.stroke();
      ctx.restore();
    },
    []
  );

  // Redraw committed strokes on background canvas whenever strokes or dimensions change
  useEffect(() => {
    const bg = bgCanvasRef.current;
    const active = activeCanvasRef.current;
    if (!bg || !active) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const c of [bg, active]) {
      c.width = Math.floor(canvasWidth * dpr);
      c.height = Math.floor(height * dpr);
    }

    const ctx = bg.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvasWidth, height);

    // Subtle engineering grid lines
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.045)';
    ctx.lineWidth = 1;
    for (let x = 24; x < canvasWidth; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 24; y < height; y += 24) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvasWidth, y);
      ctx.stroke();
    }
    ctx.restore();

    for (const s of strokes) {
      drawStrokeOnCtx(ctx, s, canvasWidth, height);
    }
  }, [strokes, canvasWidth, height, drawStrokeOnCtx]);

  const exportAndCommit = useCallback(
    (nextStrokes: ScratchpadStroke[]) => {
      // Save PNG thumbnail asynchronously to mediaStore for review/FSRS export
      const bg = bgCanvasRef.current;
      if (!bg || nextStrokes.length === 0) {
        onChange(nextStrokes, undefined);
        return;
      }

      // Immediately update strokes so UI never lags
      onChange(nextStrokes, undefined);

      // Composite onto dark background for clean PNG thumbnail
      try {
        const exportCanvas = document.createElement('canvas');
        exportCanvas.width = canvasWidth;
        exportCanvas.height = height;
        const ectx = exportCanvas.getContext('2d');
        if (!ectx) return;
        ectx.fillStyle = '#09090b';
        ectx.fillRect(0, 0, canvasWidth, height);
        for (const s of nextStrokes) {
          drawStrokeOnCtx(ectx, s, canvasWidth, height);
        }
        const dataUrl = exportCanvas.toDataURL('image/png');
        const blob = dataUrlToBlob(dataUrl);
        void saveMediaBlob(blob, {
          kind: 'image',
          name: `scratchpad-${Date.now()}.png`,
          mimeType: 'image/png',
        }).then((saved) => {
          onChange(strokesRef.current, saved.id);
        });
      } catch {
        // non-fatal
      }
    },
    [canvasWidth, height, drawStrokeOnCtx, onChange]
  );

  const getNormalizedPoint = (e: PointerEvent | React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = activeCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    const p = typeof e.pressure === 'number' && e.pressure > 0 ? e.pressure : 0.5;
    return { x, y, p };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly) return;
    if (e.pointerType === 'pen' && !penOnlyPalmRejection) {
      // Automatically engage palm rejection once an S-Pen/stylus touches the pad
      setPenOnlyPalmRejection(true);
    }
    if (penOnlyPalmRejection && e.pointerType === 'touch') {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unsupported
    }

    activePointerIdRef.current = e.pointerId;
    const pt = getNormalizedPoint(e);
    const stroke: ScratchpadStroke = {
      id: `sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      color,
      size,
      tool,
      points: [pt],
    };
    activeStrokeRef.current = stroke;

    const act = activeCanvasRef.current;
    const ctx = act?.getContext('2d');
    if (act && ctx) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvasWidth, height);
      drawStrokeOnCtx(ctx, stroke, canvasWidth, height);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly || activePointerIdRef.current !== e.pointerId || !activeStrokeRef.current) {
      return;
    }
    e.preventDefault();
    const nativeEv = e.nativeEvent as PointerEvent & {
      getCoalescedEvents?: () => PointerEvent[];
    };
    const events = nativeEv.getCoalescedEvents ? nativeEv.getCoalescedEvents() : [nativeEv];
    const stroke = activeStrokeRef.current;

    for (const cev of events) {
      stroke.points.push(getNormalizedPoint(cev));
    }

    const act = activeCanvasRef.current;
    const ctx = act?.getContext('2d');
    if (act && ctx) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvasWidth, height);
      drawStrokeOnCtx(ctx, stroke, canvasWidth, height);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly || activePointerIdRef.current !== e.pointerId || !activeStrokeRef.current) {
      return;
    }
    e.preventDefault();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    activePointerIdRef.current = null;

    const act = activeCanvasRef.current;
    const ctx = act?.getContext('2d');
    if (act && ctx) {
      ctx.clearRect(0, 0, act.width, act.height);
    }

    const next = [...strokesRef.current, finished];
    exportAndCommit(next);
  };

  const handleUndo = () => {
    if (strokes.length === 0) return;
    exportAndCommit(strokes.slice(0, -1));
  };

  const handleClear = () => {
    if (strokes.length === 0) return;
    exportAndCommit([]);
  };

  return (
    <div className="rounded-xl border border-oled-border bg-oled-bg overflow-hidden">
      {!readOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-oled-border bg-oled-panel/80">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTool('pen')}
              data-testid="scratchpad_pen_tool"
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold min-h-[34px] transition ${
                tool === 'pen'
                  ? 'bg-brand-500 text-white'
                  : 'bg-oled-card text-zinc-300 hover:text-white border border-oled-border'
              }`}
            >
              <PenTool className="w-3.5 h-3.5" />
              <span>Pen</span>
            </button>
            <button
              type="button"
              onClick={() => setTool('eraser')}
              data-testid="scratchpad_eraser_tool"
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold min-h-[34px] transition ${
                tool === 'eraser'
                  ? 'bg-rose-500 text-white'
                  : 'bg-oled-card text-zinc-300 hover:text-white border border-oled-border'
              }`}
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>Eraser</span>
            </button>

            <div className="flex items-center gap-1 ml-1">
              {PEN_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setColor(c);
                    setTool('pen');
                  }}
                  aria-label={`Color ${c}`}
                  className={`w-5 h-5 rounded-full border-2 transition ${
                    color === c && tool === 'pen'
                      ? 'border-white scale-110'
                      : 'border-white/20 opacity-80'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>

            <select
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
              aria-label="Pen thickness"
              className="ml-1 px-2 py-1 rounded-lg bg-oled-card border border-oled-border text-[11px] text-zinc-200"
            >
              <option value={1.8}>Fine</option>
              <option value={2.5}>Medium</option>
              <option value={4}>Thick</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPenOnlyPalmRejection((v) => !v)}
              title="When enabled, ignores finger touches so your palm can rest while writing with S-Pen"
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition min-h-[34px] ${
                penOnlyPalmRejection
                  ? 'bg-accent-500/20 border-accent-500/40 text-accent-300'
                  : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
              }`}
            >
              <Hand className="w-3.5 h-3.5" />
              <span>{penOnlyPalmRejection ? 'S-Pen Only' : 'Touch + Pen'}</span>
            </button>
            <button
              type="button"
              onClick={handleUndo}
              disabled={strokes.length === 0}
              className="p-1.5 rounded-lg bg-oled-card border border-oled-border text-zinc-300 hover:text-white disabled:opacity-40 min-h-[34px] min-w-[34px] flex items-center justify-center"
              title="Undo last stroke"
              aria-label="Undo last stroke"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleClear}
              disabled={strokes.length === 0}
              className="p-1.5 rounded-lg bg-oled-card border border-oled-border text-rose-400 hover:bg-rose-500/15 disabled:opacity-40 min-h-[34px] min-w-[34px] flex items-center justify-center"
              title="Clear scratchpad"
              aria-label="Clear scratchpad"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <div
        ref={containerRef}
        className="relative w-full select-none"
        style={{ height: `${height}px` }}
      >
        <canvas
          ref={bgCanvasRef}
          className="absolute inset-0 w-full h-full pointer-events-none"
        />
        <canvas
          ref={activeCanvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{ touchAction: readOnly ? 'auto' : 'none' }}
          className={`absolute inset-0 w-full h-full ${readOnly ? 'pointer-events-none' : 'cursor-crosshair'}`}
        />
        {strokes.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-zinc-500">
            {readOnly
              ? 'No scratchpad work was written.'
              : 'Write your derivation or steps here with S-Pen, mouse, or touch'}
          </div>
        )}
      </div>
    </div>
  );
};
