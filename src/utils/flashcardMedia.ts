import { useEffect, useState } from 'react';
import {
  getFlashcardMediaBlob,
  saveFlashcardMediaBlob,
} from '../db/flashcardMediaDb';
import { getMediaBlob } from './mediaStore';
import type { FlashcardMediaRecord } from '../types';

export const FLASHCARD_IMAGE_ACCEPT =
  '.png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml';

export const ALLOWED_FLASHCARD_IMAGE_EXTENSIONS = [
  'png',
  'jpg',
  'jpeg',
  'webp',
  'svg',
] as const;

const MAX_IMAGE_WIDTH = 1600;
const COMPRESSION_QUALITY = 0.85;
const SKIP_COMPRESSION_BYTE_THRESHOLD = 320 * 1024; // Keep small crisp diagrams untouched if within 1600px

export function guessImageMimeType(fileName: string, fallback = 'image/png'): string {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  switch (ext) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    case 'gif':
      return 'image/gif';
    default:
      return fallback;
  }
}

export function isSupportedFlashcardImage(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) {
    return (
      file.type === 'image/png' ||
      file.type === 'image/jpeg' ||
      file.type === 'image/webp' ||
      file.type === 'image/svg+xml' ||
      file.type === 'image/gif'
    );
  }
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  return (ALLOWED_FLASHCARD_IMAGE_EXTENSIONS as readonly string[]).includes(ext);
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const header = parts[0] || '';
  const body = parts[1] || '';
  const mimeMatch = header.match(/data:([^;]+);/i);
  const mimeType = mimeMatch?.[1] || 'image/png';

  if (header.includes(';base64')) {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }
  return new Blob([decodeURIComponent(body)], { type: mimeType });
}

function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image file.'));
    };
    img.src = url;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Gently compresses oversized raster photos (max width 1600px, WebP/JPEG 0.85 quality)
 * while keeping SVGs and already-compact crisp diagrams lossless/sharp.
 */
export async function compressFlashcardImage(
  inputBlob: Blob,
  fileName = 'diagram.png'
): Promise<{ blob: Blob; mimeType: string; name: string }> {
  const mime = inputBlob.type || guessImageMimeType(fileName);
  const lowerName = fileName.toLowerCase();

  // Never rasterize SVG diagrams or animated GIFs
  if (mime === 'image/svg+xml' || lowerName.endsWith('.svg') || mime === 'image/gif') {
    return {
      blob: inputBlob.type ? inputBlob : new Blob([inputBlob], { type: mime }),
      mimeType: mime,
      name: fileName,
    };
  }

  try {
    const img = await loadImageElement(inputBlob);
    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;

    if (!naturalW || !naturalH) {
      return { blob: inputBlob, mimeType: mime, name: fileName };
    }

    const needsResize = naturalW > MAX_IMAGE_WIDTH;
    const needsSizeTrim = inputBlob.size > SKIP_COMPRESSION_BYTE_THRESHOLD;

    if (!needsResize && !needsSizeTrim) {
      return { blob: inputBlob, mimeType: mime, name: fileName };
    }

    const scale = needsResize ? MAX_IMAGE_WIDTH / naturalW : 1;
    const targetW = Math.max(1, Math.round(naturalW * scale));
    const targetH = Math.max(1, Math.round(naturalH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: inputBlob, mimeType: mime, name: fileName };
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Prefer WebP (supports crisp diagrams + transparency at 0.85), fallback to JPEG 0.85
    const webpBlob = await canvasToBlob(canvas, 'image/webp', COMPRESSION_QUALITY);
    if (webpBlob && webpBlob.type === 'image/webp') {
      // Only adopt compressed result if we resized OR it actually saved space
      if (needsResize || webpBlob.size < inputBlob.size) {
        const nextName = fileName.replace(/\.[^.]+$/, '') + '.webp';
        return { blob: webpBlob, mimeType: 'image/webp', name: nextName };
      }
      return { blob: inputBlob, mimeType: mime, name: fileName };
    }

    // Fallback JPEG (fill white behind transparent areas so black diagrams stay legible)
    const jpegCanvas = document.createElement('canvas');
    jpegCanvas.width = targetW;
    jpegCanvas.height = targetH;
    const jCtx = jpegCanvas.getContext('2d');
    if (jCtx) {
      jCtx.fillStyle = '#ffffff';
      jCtx.fillRect(0, 0, targetW, targetH);
      jCtx.drawImage(canvas, 0, 0);
      const jpegBlob = await canvasToBlob(jpegCanvas, 'image/jpeg', COMPRESSION_QUALITY);
      if (jpegBlob && (needsResize || jpegBlob.size < inputBlob.size)) {
        const nextName = fileName.replace(/\.[^.]+$/, '') + '.jpg';
        return { blob: jpegBlob, mimeType: 'image/jpeg', name: nextName };
      }
    }

    return { blob: inputBlob, mimeType: mime, name: fileName };
  } catch {
    return { blob: inputBlob, mimeType: mime, name: fileName };
  }
}

export async function compressAndSaveFlashcardImage(
  inputBlob: Blob,
  fileName = 'diagram.png'
): Promise<FlashcardMediaRecord> {
  const prepared = await compressFlashcardImage(inputBlob, fileName);
  return saveFlashcardMediaBlob(prepared.blob, prepared.name, prepared.mimeType);
}

export async function saveDataUrlToFlashcardMedia(
  dataUrl: string,
  fileName = 'note-clip.png'
): Promise<FlashcardMediaRecord> {
  const blob = dataUrlToBlob(dataUrl);
  return compressAndSaveFlashcardImage(blob, fileName);
}

/**
 * Extracts an image File from a React/DOM ClipboardEvent (Ctrl+V / tablet paste).
 */
export function extractImageFromClipboardEvent(
  e: ClipboardEvent | React.ClipboardEvent
): File | null {
  const items = e.clipboardData?.items;
  if (!items) return null;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item && item.type && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) return file;
    }
  }
  const files = e.clipboardData?.files;
  if (files && files.length > 0) {
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (file && file.type.startsWith('image/')) {
        return file;
      }
    }
  }
  return null;
}

/**
 * React hook that resolves a flashcard image from StudyFeyFlashcardMediaDB (with fallback to
 * StudyFeyMediaStoreDB and legacy inline data URLs), supports lazy activation via `enabled`,
 * immediately marks missing/unreadable blobs, and revokes ObjectURLs on unmount.
 */
export function useFlashcardImageUrl(
  imageId?: string,
  legacyDataUrl?: string,
  enabled = true
): { url: string | null; loading: boolean; missing: boolean } {
  const [url, setUrl] = useState<string | null>(() =>
    !imageId && legacyDataUrl ? legacyDataUrl : null
  );
  const [loading, setLoading] = useState<boolean>(Boolean(imageId && enabled));
  const [missing, setMissing] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    let createdObjectUrl: string | null = null;
    let timeoutId: number | null = null;

    if (!imageId) {
      setUrl(legacyDataUrl || null);
      setLoading(false);
      setMissing(false);
      return;
    }

    if (!enabled) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setMissing(false);

    timeoutId = window.setTimeout(() => {
      if (!cancelled) {
        setLoading(false);
        setMissing(true);
      }
    }, 4000);

    void (async () => {
      try {
        let blob: Blob | null = null;
        const record = await getFlashcardMediaBlob(imageId);
        if (record?.blob && record.blob.size > 0) {
          blob = record.blob;
        } else {
          const fallbackRecord = await getMediaBlob(imageId);
          if (fallbackRecord?.blob && fallbackRecord.blob.size > 0) {
            blob = fallbackRecord.blob;
          }
        }

        if (cancelled) return;
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
          timeoutId = null;
        }

        if (blob) {
          createdObjectUrl = URL.createObjectURL(blob);
          setUrl(createdObjectUrl);
          setMissing(false);
        } else if (legacyDataUrl) {
          setUrl(legacyDataUrl);
          setMissing(false);
        } else {
          setUrl(null);
          setMissing(true);
        }
      } catch {
        if (cancelled) return;
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
          timeoutId = null;
        }
        if (legacyDataUrl) {
          setUrl(legacyDataUrl);
          setMissing(false);
        } else {
          setUrl(null);
          setMissing(true);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [imageId, legacyDataUrl, enabled]);

  return { url, loading, missing };
}
