import React, { useEffect, useState } from 'react';
import { Image as ImageIcon, Maximize2, X } from 'lucide-react';
import { getMediaBlob } from '../utils/mediaStore';

interface InlineMediaImageProps {
  mediaId: string;
  alt?: string;
  isLightPaper?: boolean;
  className?: string;
}

export const InlineMediaImage: React.FC<InlineMediaImageProps> = ({
  mediaId,
  alt = 'Attached image',
  isLightPaper = false,
  className = '',
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setMissing(false);

    void (async () => {
      const rec = await getMediaBlob(mediaId);
      if (!active) return;
      if (!rec || !rec.blob) {
        setMissing(true);
        setObjectUrl(null);
        return;
      }
      createdUrl = URL.createObjectURL(rec.blob);
      setObjectUrl(createdUrl);
    })();

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [mediaId]);

  if (missing) {
    return (
      <div
        className={`my-2.5 flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs ${
          isLightPaper
            ? 'bg-zinc-100 border-zinc-300 text-zinc-500'
            : 'bg-oled-card border-oled-border text-oled-muted'
        }`}
      >
        <ImageIcon className="w-4 h-4 opacity-60 shrink-0" />
        <span>Image not found offline ({alt || mediaId})</span>
      </div>
    );
  }

  if (!objectUrl) {
    return (
      <div
        className={`my-2.5 h-28 rounded-xl animate-pulse ${
          isLightPaper ? 'bg-zinc-200' : 'bg-oled-card'
        }`}
      />
    );
  }

  return (
    <>
      <figure className={`my-3 group relative inline-block max-w-full ${className}`}>
        <img
          src={objectUrl}
          alt={alt}
          onClick={() => setZoomed(true)}
          className={`max-h-[420px] max-w-full w-auto rounded-xl border object-contain cursor-zoom-in shadow-sm ${
            isLightPaper ? 'border-zinc-300 bg-white' : 'border-oled-border bg-black/40'
          }`}
        />
        <button
          type="button"
          onClick={() => setZoomed(true)}
          aria-label="Zoom image"
          title="Zoom image"
          className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/70 text-white opacity-0 group-hover:opacity-100 transition"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
        {alt && alt !== 'image' && alt !== 'Attached image' && (
          <figcaption
            className={`mt-1 text-[11px] ${
              isLightPaper ? 'text-zinc-500' : 'text-oled-muted'
            }`}
          >
            {alt}
          </figcaption>
        )}
      </figure>

      {zoomed && (
        <div
          onClick={() => setZoomed(false)}
          className="fixed inset-0 z-[130] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setZoomed(false)}
            aria-label="Close image preview"
            className="absolute top-4 right-4 p-2.5 rounded-full bg-zinc-900/90 border border-zinc-700 text-white hover:bg-zinc-800"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={objectUrl}
            alt={alt}
            onClick={(e) => e.stopPropagation()}
            className="max-w-[94vw] max-h-[88vh] rounded-xl object-contain shadow-2xl"
          />
        </div>
      )}
    </>
  );
};
