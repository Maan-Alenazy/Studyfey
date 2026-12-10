import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useFlashcardImageUrl } from '../utils/flashcardMedia';

interface LightboxOverlayProps {
  src: string;
  alt: string;
  onClose: () => void;
}

export const ImageZoomLightbox: React.FC<LightboxOverlayProps> = ({
  src,
  alt,
  onClose,
}) => {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef<number>(1);
  const panStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      } else if (e.key === '+' || e.key === '=') {
        setScale((s) => Math.min(5, Number((s + 0.35).toFixed(2))));
      } else if (e.key === '-') {
        setScale((s) => {
          const next = Math.max(1, Number((s - 0.35).toFixed(2)));
          if (next === 1) setOffset({ x: 0, y: 0 });
          return next;
        });
      } else if (e.key === '0') {
        setScale(1);
        setOffset({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const clampScale = (next: number) => Math.min(5, Math.max(1, Number(next.toFixed(2))));

  const handleZoomBy = (delta: number) => {
    setScale((prev) => {
      const next = clampScale(prev + delta);
      if (next <= 1.01) setOffset({ x: 0, y: 0 });
      return next;
    });
  };

  const handleReset = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    handleZoomBy(delta);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      pinchStartDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchStartScaleRef.current = scale;
      panStartRef.current = null;
    } else if (pointersRef.current.size === 1) {
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        ox: offset.x,
        oy: offset.y,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchStartDistRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const ratio = dist / Math.max(1, pinchStartDistRef.current);
      const next = clampScale(pinchStartScaleRef.current * ratio);
      setScale(next);
      if (next <= 1.01) setOffset({ x: 0, y: 0 });
    } else if (pointersRef.current.size === 1 && panStartRef.current && scale > 1.01) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      setOffset({
        x: panStartRef.current.ox + dx,
        y: panStartRef.current.oy + dy,
      });
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchStartDistRef.current = null;
    }
    if (pointersRef.current.size === 0) {
      panStartRef.current = null;
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/92 backdrop-blur-md flex flex-col select-none animate-in fade-in duration-150"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      {/* Top Controls Bar */}
      <div
        className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-black/60"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-xs font-semibold text-zinc-200 truncate pr-4">
          {alt || 'Flashcard Diagram'} · {Math.round(scale * 100)}%
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleZoomBy(-0.4)}
            disabled={scale <= 1}
            className="p-2 rounded-xl bg-zinc-900 border border-zinc-700 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 transition"
            title="Zoom Out"
            aria-label="Zoom Out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => handleZoomBy(0.4)}
            disabled={scale >= 5}
            className="p-2 rounded-xl bg-zinc-900 border border-zinc-700 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 transition"
            title="Zoom In"
            aria-label="Zoom In"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="p-2 rounded-xl bg-zinc-900 border border-zinc-700 text-zinc-200 hover:bg-zinc-800 transition"
            title="Reset Zoom"
            aria-label="Reset Zoom"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-zinc-900 border border-zinc-700 text-white hover:bg-red-500/20 hover:border-red-500/40 transition ml-1"
            title="Close Lightbox"
            aria-label="Close Lightbox"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Interactive Pinch / Pan Viewport */}
      <div
        className="flex-1 overflow-hidden flex items-center justify-center touch-none cursor-grab active:cursor-grabbing p-4"
        onClick={(e) => e.stopPropagation()}
        onWheel={handleWheel}
        onDoubleClick={() => (scale > 1.05 ? handleReset() : setScale(2.2))}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          className="max-w-full max-h-full object-contain rounded-xl shadow-2xl bg-white/5 transition-transform duration-75"
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            transformOrigin: 'center center',
          }}
        />
      </div>

      <div
        className="px-4 py-2 text-center text-[11px] text-zinc-400 border-t border-white/10 bg-black/60"
        onClick={(e) => e.stopPropagation()}
      >
        Pinch, scroll, or double-tap to zoom diagrams · Drag to pan · Press Esc to close
      </div>
    </div>
  );
};

interface FlashcardSideImageProps {
  imageId?: string;
  legacyDataUrl?: string;
  alt: string;
  compact?: boolean;
  enableZoom?: boolean;
  lazy?: boolean;
}

/**
 * Renders a Blob-backed flashcard diagram/image (with legacy DataURL fallback),
 * optional IntersectionObserver lazy loading for large deck lists, automatic
 * ObjectURL revocation on unmount, immediate fallback on missing/corrupt blobs,
 * and a Tap-to-Zoom fullscreen lightbox.
 */
export const FlashcardSideImage: React.FC<FlashcardSideImageProps> = React.memo(({
  imageId,
  legacyDataUrl,
  alt,
  compact = false,
  enableZoom = true,
  lazy,
}) => {
  const shouldLazyLoad = lazy ?? compact;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isVisible, setIsVisible] = useState<boolean>(!shouldLazyLoad);
  const [imgError, setImgError] = useState<boolean>(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [imageId, legacyDataUrl]);

  useEffect(() => {
    if (!shouldLazyLoad || isVisible) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '220px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [shouldLazyLoad, isVisible]);

  const { url, loading, missing } = useFlashcardImageUrl(imageId, legacyDataUrl, isVisible);

  if (!imageId && !legacyDataUrl) return null;
  if (missing || imgError) return null;

  if (!isVisible) {
    return (
      <div
        ref={containerRef}
        className={`${
          compact ? 'h-16 w-28' : 'h-36 w-full max-w-sm mx-auto'
        } rounded-xl bg-oled-card/50 border border-oled-border/60`}
      />
    );
  }

  if (loading && !url) {
    return (
      <div
        ref={containerRef}
        className={`${
          compact ? 'h-16 w-28' : 'h-36 w-full max-w-sm mx-auto'
        } rounded-xl bg-oled-card border border-oled-border animate-pulse`}
      />
    );
  }

  if (!url) return null;

  return (
    <>
      <div
        ref={containerRef}
        className={`relative group inline-flex items-center justify-center rounded-xl overflow-hidden border border-oled-border bg-black/35 ${
          compact ? 'max-h-24 max-w-[200px]' : 'max-h-64 max-w-full mx-auto'
        }`}
        onClick={(e) => {
          if (enableZoom) {
            e.stopPropagation();
            setLightboxOpen(true);
          }
        }}
      >
        <img
          src={url}
          alt={alt}
          loading="lazy"
          onError={() => setImgError(true)}
          className={`${
            compact ? 'max-h-24 max-w-[200px]' : 'max-h-64 max-w-full'
          } object-contain block`}
        />
        {enableZoom && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setLightboxOpen(true);
            }}
            className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-black/75 border border-white/15 text-[10px] font-semibold text-white flex items-center gap-1 opacity-90 group-hover:opacity-100 hover:bg-brand-500 transition shadow"
            title="Tap to zoom diagram fullscreen"
            aria-label="Zoom diagram fullscreen"
          >
            {compact ? (
              <Maximize2 className="w-3 h-3" />
            ) : (
              <>
                <Maximize2 className="w-3 h-3" />
                <span>Zoom</span>
              </>
            )}
          </button>
        )}
      </div>

      {lightboxOpen && (
        <ImageZoomLightbox
          src={url}
          alt={alt}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </>
  );
});

FlashcardSideImage.displayName = 'FlashcardSideImage';

// Keep Minimize2 referenced cleanly if needed in future toolbar extensions
export { Minimize2 };
