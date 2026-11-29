import React, { useEffect, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { getEmbedMediaBlob } from '../db/embedMediaDb';

interface BlendedImageEmbedProps {
  assetId: string;
  alt?: string;
  isLightPaper: boolean;
}

export const BlendedImageEmbed: React.FC<BlendedImageEmbedProps> = ({
  assetId,
  alt,
  isLightPaper,
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;

    (async () => {
      try {
        const rec = await getEmbedMediaBlob(assetId);
        if (cancelled) return;
        if (rec?.blob) {
          createdUrl = URL.createObjectURL(rec.blob);
          setObjectUrl(createdUrl);
          setMissing(false);
        } else {
          setMissing(true);
        }
      } catch {
        if (!cancelled) setMissing(true);
      }
    })();

    return () => {
      cancelled = true;
      if (createdUrl) {
        try {
          URL.revokeObjectURL(createdUrl);
        } catch {
          // ignore
        }
      }
    };
  }, [assetId]);

  if (missing) {
    return (
      <div className={`my-3 inline-flex items-center gap-1.5 text-xs italic ${isLightPaper ? 'text-zinc-500' : 'text-zinc-400'}`}>
        <ImageIcon className="w-3.5 h-3.5" />
        <span>Image not found ({alt || assetId})</span>
      </div>
    );
  }

  if (!objectUrl) return null;

  return (
    <figure className="my-4">
      <img
        src={objectUrl}
        alt={alt || 'Embedded diagram'}
        loading="lazy"
        className="max-w-full max-h-[460px] rounded-md object-contain"
      />
      {alt && (
        <figcaption className={`mt-1 text-[11px] ${isLightPaper ? 'text-zinc-500' : 'text-zinc-400'}`}>
          {alt}
        </figcaption>
      )}
    </figure>
  );
};
