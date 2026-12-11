import type { NoteAttachment } from '../types';
import { ensureNativeAudioPermission } from './nativeBridge';

export interface ActiveWorkspaceRecording {
  stop: () => Promise<{ blob: Blob; mimeType: string; durationMs: number; usedMic: boolean }>;
  cancel: () => void;
  captureMethod: 'region-capture' | 'workspace-canvas';
  micActive: boolean;
}

interface RestrictionTargetConstructor {
  from: (element: Element) => Promise<unknown>;
}

interface CropTargetConstructor {
  from: (element: Element) => Promise<unknown>;
}

interface RestrictableMediaStreamTrack extends MediaStreamTrack {
  restrictTo?: (target: unknown) => Promise<void>;
  cropTo?: (target: unknown) => Promise<void>;
}

function getSupportedRecorderMimeType(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  if (typeof MediaRecorder === 'undefined') return 'video/webm';
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return 'video/webm';
}

/**
 * Renders strictly the StudyFey workspace container element onto an offscreen canvas
 * so live S-Pen strokes, Mind-Map canvases, and workspace text are recorded cleanly
 * even in environments where browser Region/Element Capture is unavailable (e.g. Android WebView).
 */
function createWorkspaceCanvasStream(workspaceEl: HTMLElement): {
  stream: MediaStream;
  cleanup: () => void;
} {
  const initialRect = workspaceEl.getBoundingClientRect();
  const maxWidth = 1280;
  const scale = Math.min(1, maxWidth / Math.max(1, initialRect.width));
  const width = Math.max(320, Math.round(initialRect.width * scale));
  const height = Math.max(240, Math.round(initialRect.height * scale));

  const offscreen = document.createElement('canvas');
  offscreen.width = width;
  offscreen.height = height;
  const ctx = offscreen.getContext('2d');

  const drawWorkspaceFrame = () => {
    if (!ctx) return;
    const wsRect = workspaceEl.getBoundingClientRect();
    if (wsRect.width <= 0 || wsRect.height <= 0) return;

    const sx = offscreen.width / wsRect.width;
    const sy = offscreen.height / wsRect.height;

    const isLight = !document.documentElement.classList.contains('dark');
    ctx.fillStyle = isLight ? '#f8fafc' : '#09090b';
    ctx.fillRect(0, 0, offscreen.width, offscreen.height);

    // 1. Draw visible panel/card backgrounds strictly within workspaceEl
    const blocks = workspaceEl.querySelectorAll<HTMLElement>(
      'aside, header, section, textarea, [class*="bg-oled-panel"], [class*="bg-oled-card"]'
    );
    blocks.forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      if (r.right < wsRect.left || r.left > wsRect.right || r.bottom < wsRect.top || r.top > wsRect.bottom) {
        return;
      }
      const style = window.getComputedStyle(el);
      const bg = style.backgroundColor;
      if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
        ctx.fillStyle = bg;
        ctx.fillRect(
          (r.left - wsRect.left) * sx,
          (r.top - wsRect.top) * sy,
          r.width * sx,
          r.height * sy
        );
      }
      if (style.borderWidth && parseFloat(style.borderWidth) > 0 && style.borderColor) {
        ctx.strokeStyle = style.borderColor;
        ctx.lineWidth = 1;
        ctx.strokeRect(
          (r.left - wsRect.left) * sx,
          (r.top - wsRect.top) * sy,
          r.width * sx,
          r.height * sy
        );
      }
    });

    // 2. Composite all live <canvas> layers inside workspaceEl (StylusCanvas, MindWorkspace, PDF pages)
    const canvases = workspaceEl.querySelectorAll<HTMLCanvasElement>('canvas');
    canvases.forEach((cnv) => {
      if (cnv.width === 0 || cnv.height === 0) return;
      const r = cnv.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      try {
        ctx.drawImage(
          cnv,
          (r.left - wsRect.left) * sx,
          (r.top - wsRect.top) * sy,
          r.width * sx,
          r.height * sy
        );
      } catch {
        // Skip tainted canvases if any
      }
    });

    // 3. Draw visible typed text inputs, textareas, and headings inside workspaceEl
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, offscreen.width, offscreen.height);
    ctx.clip();

    const textElements = workspaceEl.querySelectorAll<HTMLElement>(
      'h1, h2, h3, h4, p, span, button, input[type="text"], textarea'
    );
    textElements.forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      if (r.bottom < wsRect.top || r.top > wsRect.bottom || r.right < wsRect.left || r.left > wsRect.right) {
        return;
      }

      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return;
      }

      let text = '';
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        text = el.value;
      } else if (el.childElementCount === 0) {
        text = el.textContent?.trim() || '';
      }
      if (!text) return;

      const fontSize = Math.max(9, Math.round((parseFloat(style.fontSize) || 12) * sy));
      ctx.font = `${style.fontWeight || '400'} ${fontSize}px ${style.fontFamily || 'sans-serif'}`;
      ctx.fillStyle = style.color || '#f4f4f5';

      const x = (r.left - wsRect.left + parseFloat(style.paddingLeft || '0')) * sx;
      const yBase = (r.top - wsRect.top + parseFloat(style.paddingTop || '0')) * sy + fontSize;

      if (el instanceof HTMLTextAreaElement) {
        const lines = text.split('\n').slice(0, 28);
        lines.forEach((line, idx) => {
          const lineY = yBase + idx * (fontSize * 1.4);
          if (lineY < (r.bottom - wsRect.top) * sy) {
            ctx.fillText(line.slice(0, 120), x, lineY, Math.max(20, r.width * sx - 8));
          }
        });
      } else {
        ctx.fillText(text.slice(0, 100), x, yBase, Math.max(16, r.width * sx - 4));
      }
    });

    ctx.restore();
  };

  drawWorkspaceFrame();
  const intervalId = window.setInterval(drawWorkspaceFrame, 50); // 20 fps
  const stream = offscreen.captureStream(20);

  return {
    stream,
    cleanup: () => {
      window.clearInterval(intervalId);
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}

/**
 * Starts recording strictly the StudyFey workspace container (with optional microphone).
 * Prefers browser Element/Region Capture (`RestrictionTarget` / `CropTarget`) when supported
 * so outside OS chrome/tabs are excluded, and cleanly falls back to direct workspace canvas
 * capture when running inside Android WebView or browsers without Region Capture.
 */
export async function startWorkspaceRecording(
  workspaceEl: HTMLElement,
  includeMic: boolean
): Promise<ActiveWorkspaceRecording> {
  let videoStream: MediaStream | null = null;
  let captureMethod: 'region-capture' | 'workspace-canvas' = 'workspace-canvas';
  let cleanupVideo: () => void = () => {};

  const win = window as unknown as {
    RestrictionTarget?: RestrictionTargetConstructor;
    CropTarget?: CropTargetConstructor;
  };

  const canRestrictTabCapture =
    typeof navigator.mediaDevices?.getDisplayMedia === 'function' &&
    (typeof win.RestrictionTarget?.from === 'function' ||
      typeof win.CropTarget?.from === 'function');

  if (canRestrictTabCapture) {
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'browser' } as MediaTrackConstraints,
        audio: false,
        preferCurrentTab: true,
      } as DisplayMediaStreamOptions);

      const videoTrack = displayStream.getVideoTracks()[0] as RestrictableMediaStreamTrack | undefined;
      let restricted = false;

      if (videoTrack) {
        if (typeof win.RestrictionTarget?.from === 'function' && typeof videoTrack.restrictTo === 'function') {
          const target = await win.RestrictionTarget.from(workspaceEl);
          await videoTrack.restrictTo(target);
          restricted = true;
        } else if (typeof win.CropTarget?.from === 'function' && typeof videoTrack.cropTo === 'function') {
          const target = await win.CropTarget.from(workspaceEl);
          await videoTrack.cropTo(target);
          restricted = true;
        }
      }

      if (restricted) {
        videoStream = displayStream;
        captureMethod = 'region-capture';
        cleanupVideo = () => displayStream.getTracks().forEach((t) => t.stop());
      } else {
        // Strictly refuse uncropped whole-screen capture; use container capture instead
        displayStream.getTracks().forEach((t) => t.stop());
      }
    } catch (err) {
      const name = (err as DOMException)?.name;
      // If user explicitly cancelled the permission prompt, propagate cancellation;
      // otherwise fall back to direct workspace container capture.
      if (name === 'AbortError' || name === 'NotAllowedError') {
        throw err;
      }
    }
  }

  if (!videoStream) {
    const fallback = createWorkspaceCanvasStream(workspaceEl);
    videoStream = fallback.stream;
    captureMethod = 'workspace-canvas';
    cleanupVideo = fallback.cleanup;
  }

  let micStream: MediaStream | null = null;
  let micActive = false;
  if (includeMic && typeof navigator.mediaDevices?.getUserMedia === 'function') {
    try {
      const nativeGranted = await ensureNativeAudioPermission();
      if (nativeGranted) {
        micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        micActive = micStream.getAudioTracks().length > 0;
      }
    } catch (err) {
      console.warn('Optional microphone capture unavailable or denied:', err);
    }
  }

  const combinedStream = new MediaStream([
    ...videoStream.getVideoTracks(),
    ...(micStream ? micStream.getAudioTracks() : []),
  ]);

  const mimeType = getSupportedRecorderMimeType();
  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(combinedStream, { mimeType });
  const startedAt = Date.now();

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  recorder.start(250);

  const stopTracks = () => {
    cleanupVideo();
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
    }
  };

  return {
    captureMethod,
    micActive,
    stop: () =>
      new Promise((resolve, reject) => {
        if (recorder.state === 'inactive') {
          stopTracks();
          const blob = new Blob(chunks, { type: mimeType });
          resolve({
            blob,
            mimeType,
            durationMs: Date.now() - startedAt,
            usedMic: micActive,
          });
          return;
        }

        recorder.onstop = () => {
          stopTracks();
          const blob = new Blob(chunks, { type: mimeType });
          resolve({
            blob,
            mimeType,
            durationMs: Date.now() - startedAt,
            usedMic: micActive,
          });
        };
        recorder.onerror = (ev) => {
          stopTracks();
          reject(ev);
        };
        recorder.stop();
      }),
    cancel: () => {
      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch {
        // ignore
      }
      stopTracks();
    },
  };
}

export function blobToNoteAttachment(
  blob: Blob,
  mimeType: string,
  durationMs: number
): Promise<NoteAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const now = Date.now();
      const stamp = new Date(now).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      resolve({
        id: `att-rec-${now}`,
        name: `StudyFey Recording (${stamp}).webm`,
        mimeType: mimeType || blob.type || 'video/webm',
        size: blob.size,
        durationMs,
        dataUrl,
        createdAt: now,
      });
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to encode recording.'));
    reader.readAsDataURL(blob);
  });
}
