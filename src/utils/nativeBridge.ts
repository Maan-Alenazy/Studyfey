export interface IncomingNativeFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  url: string;
}

export interface NativeExportCompleteDetail {
  token: string;
  success: boolean;
  cancelled?: boolean;
  fileName?: string;
  error?: string;
}

interface StudyFeyAndroidBridgeApi {
  isAvailable(): boolean;
  notifyWebReady(): void;
  consumePendingImports(): string;
  cleanupIncomingFile(id: string): void;
  openFilePicker?(requestId: string, acceptCsv: string): boolean;
  startExport(fileName: string, mimeType: string): string;
  appendExportChunk(token: string, base64Chunk: string): boolean;
  finishExport(token: string): boolean;
  cancelExport(token: string): void;
}

declare global {
  interface Window {
    StudyFeyAndroid?: StudyFeyAndroidBridgeApi;
  }
}

export function isAndroidNativeBridgeAvailable(): boolean {
  try {
    return Boolean(
      typeof window !== 'undefined' &&
        window.StudyFeyAndroid &&
        typeof window.StudyFeyAndroid.isAvailable === 'function' &&
        window.StudyFeyAndroid.isAvailable()
    );
  } catch {
    return false;
  }
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const step = 0x8000; // 32KB slices prevent call-stack overflow in String.fromCharCode
  let binary = '';
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

/**
 * Saves any Blob to the user's device.
 * - Inside the StudyFey Android app: streams the file in chunks to the native Kotlin bridge
 *   and opens Android's system Save-As dialog (ACTION_CREATE_DOCUMENT) with zero storage permissions.
 * - In desktop/mobile browsers: triggers a standard <a download> Blob download.
 */
export async function saveBlobToDevice(
  blob: Blob,
  filename: string
): Promise<{ saved: boolean; cancelled?: boolean }> {
  if (isAndroidNativeBridgeAvailable() && window.StudyFeyAndroid) {
    const bridge = window.StudyFeyAndroid;
    const mime = blob.type || 'application/octet-stream';
    const token = bridge.startExport(filename, mime);

    try {
      const arrayBuffer = await blob.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      // 384KB raw chunks -> ~512KB base64 chunks, fast and safe across JNI/WebView bridge
      const CHUNK_SIZE = 384 * 1024;
      for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
        const chunk = bytes.subarray(offset, Math.min(offset + CHUNK_SIZE, bytes.length));
        const b64 = uint8ArrayToBase64(chunk);
        const ok = bridge.appendExportChunk(token, b64);
        if (!ok) {
          bridge.cancelExport(token);
          throw new Error('Failed to stage export chunk on device.');
        }
      }

      const completionPromise = new Promise<{ saved: boolean; cancelled?: boolean }>(
        (resolve, reject) => {
          const timeoutId = window.setTimeout(() => {
            window.removeEventListener('studyfey-export-complete', onComplete);
            resolve({ saved: true });
          }, 120_000);

          const onComplete = (ev: Event) => {
            const detail = (ev as CustomEvent<NativeExportCompleteDetail>).detail;
            if (!detail || detail.token !== token) return;
            window.clearTimeout(timeoutId);
            window.removeEventListener('studyfey-export-complete', onComplete);
            if (detail.success) {
              resolve({ saved: true });
            } else if (detail.cancelled) {
              resolve({ saved: false, cancelled: true });
            } else {
              reject(new Error(detail.error || 'Failed to save file on Android.'));
            }
          };

          window.addEventListener('studyfey-export-complete', onComplete);
        }
      );

      const launched = bridge.finishExport(token);
      if (!launched) {
        bridge.cancelExport(token);
        throw new Error('Could not launch Android Save dialog.');
      }

      return await completionPromise;
    } catch (err) {
      bridge.cancelExport(token);
      throw err;
    }
  }

  // Standard browser download fallback
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { saved: true };
}

/**
 * Saves a data: URL (e.g. PNG canvas snapshot or recorded WebM video attachment) to the device.
 */
export async function saveDataUrlToDevice(
  dataUrl: string,
  filename: string
): Promise<{ saved: boolean; cancelled?: boolean }> {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  return saveBlobToDevice(blob, filename);
}

/**
 * Fetches an incoming file staged by MainActivity from ACTION_VIEW / ACTION_SEND
 * and wraps it as a standard browser File object for importExternalStudyFile().
 */
export async function fetchIncomingNativeFile(meta: IncomingNativeFileMeta): Promise<File> {
  const response = await fetch(meta.url);
  if (!response.ok) {
    throw new Error(`Could not read incoming file "${meta.name}" (HTTP ${response.status}).`);
  }
  const blob = await response.blob();
  return new File([blob], meta.name, {
    type: meta.mimeType || blob.type || 'application/octet-stream',
    lastModified: Date.now(),
  });
}

export function consumePendingNativeImports(): IncomingNativeFileMeta[] {
  if (!isAndroidNativeBridgeAvailable() || !window.StudyFeyAndroid) {
    return [];
  }
  try {
    const raw = window.StudyFeyAndroid.consumePendingImports();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as IncomingNativeFileMeta[]) : [];
  } catch {
    return [];
  }
}

export function cleanupIncomingNativeFile(id: string): void {
  if (!isAndroidNativeBridgeAvailable() || !window.StudyFeyAndroid) return;
  try {
    window.StudyFeyAndroid.cleanupIncomingFile(id);
  } catch {
    // ignore cleanup failure
  }
}

interface NativeFilePickedDetail {
  requestId: string;
  cancelled?: boolean;
  error?: string;
  file?: IncomingNativeFileMeta;
}

/**
 * Opens Android's native Storage Access Framework file picker directly from the APK WebView.
 * Returns the selected File (or null if the user cancelled).
 * Throws if the native bridge reports a read error.
 */
export async function openNativeFilePicker(acceptCsv: string): Promise<File | null> {
  if (
    !isAndroidNativeBridgeAvailable() ||
    !window.StudyFeyAndroid ||
    typeof window.StudyFeyAndroid.openFilePicker !== 'function'
  ) {
    return null;
  }

  const requestId = `pick-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const pickedMeta = await new Promise<IncomingNativeFileMeta | null>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      window.removeEventListener('studyfey-file-picked', onPicked);
      resolve(null);
    }, 180_000);

    const onPicked = (ev: Event) => {
      const detail = (ev as CustomEvent<NativeFilePickedDetail>).detail;
      if (!detail || detail.requestId !== requestId) return;
      window.clearTimeout(timeoutId);
      window.removeEventListener('studyfey-file-picked', onPicked);

      if (detail.cancelled) {
        resolve(null);
      } else if (detail.error) {
        reject(new Error(detail.error));
      } else if (detail.file) {
        resolve(detail.file);
      } else {
        resolve(null);
      }
    };

    window.addEventListener('studyfey-file-picked', onPicked);
    const launched = window.StudyFeyAndroid!.openFilePicker!(requestId, acceptCsv);
    if (!launched) {
      window.clearTimeout(timeoutId);
      window.removeEventListener('studyfey-file-picked', onPicked);
      reject(new Error('Could not launch Android file picker.'));
    }
  });

  if (!pickedMeta) return null;

  try {
    return await fetchIncomingNativeFile(pickedMeta);
  } finally {
    cleanupIncomingNativeFile(pickedMeta.id);
  }
}

