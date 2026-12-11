export interface IncomingNativeFileMeta {
  id: string;
  name: string;
  displayName?: string;
  uri?: string;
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
  writeAutoBackupFile?(fileName: string, contentUtf8: string, maxKeep: number): string;
  listAutoBackupFiles?(): string;
  readAutoBackupFile?(fileName: string): string;
  fetchUrlNative?(urlString: string, asBase64: boolean): string;
  openExternalUrl?(urlString: string): boolean;
  hasAudioPermission?(): boolean;
  requestAudioPermission?(): boolean;
  hasNotificationPermission?(): boolean;
  requestNotificationPermission?(): boolean;
  scheduleFsrsReminder?(
    notificationId: number,
    triggerAtMillis: number,
    title: string,
    body: string,
    deckId: string,
    cardId: string
  ): boolean;
  cancelFsrsReminder?(notificationId: number): boolean;
  consumePendingNotificationTarget?(): string;
  setScreenOrientation?(mode: string): boolean;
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

/**
 * Safely opens an http(s) URL in the external system browser on Android APK
 * or a new tab with noopener,noreferrer in standard web browsers.
 */
export function openExternalUrl(rawUrl: string): void {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return;
  let safeUrl = trimmed;
  if (!/^https?:\/\//i.test(safeUrl)) {
    if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+([/?#:].*)?$/.test(safeUrl)) {
      safeUrl = `https://${safeUrl}`;
    } else {
      return;
    }
  }
  try {
    const parsed = new URL(safeUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
    safeUrl = parsed.toString();
  } catch {
    return;
  }

  if (
    isAndroidNativeBridgeAvailable() &&
    window.StudyFeyAndroid &&
    typeof window.StudyFeyAndroid.openExternalUrl === 'function'
  ) {
    try {
      const launched = window.StudyFeyAndroid.openExternalUrl(safeUrl);
      if (launched) return;
    } catch {
      // fall through to window.open
    }
  }

  window.open(safeUrl, '_blank', 'noopener,noreferrer');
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

interface NativeHttpFetchResult {
  ok: boolean;
  status: number;
  contentType?: string;
  finalUrl?: string;
  isBase64?: boolean;
  body?: string;
  error?: string;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Fetches remote UTF-8 text (e.g. webpage HTML) via Android native bridge to avoid WebView CORS
 * restrictions, falling back to browser fetch().
 */
export async function nativeFetchUrlText(url: string): Promise<{
  text: string;
  contentType: string;
  finalUrl: string;
}> {
  if (
    isAndroidNativeBridgeAvailable() &&
    window.StudyFeyAndroid &&
    typeof window.StudyFeyAndroid.fetchUrlNative === 'function'
  ) {
    const rawJson = window.StudyFeyAndroid.fetchUrlNative(url, false);
    const parsed = JSON.parse(rawJson) as NativeHttpFetchResult;
    if (!parsed.ok) {
      throw new Error(parsed.error || `Request failed (HTTP ${parsed.status || 0}).`);
    }
    return {
      text: parsed.body || '',
      contentType: parsed.contentType || 'text/html',
      finalUrl: parsed.finalUrl || url,
    };
  }

  const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!response.ok) {
    throw new Error(`Could not fetch page (HTTP ${response.status}).`);
  }
  const text = await response.text();
  return {
    text,
    contentType: response.headers.get('content-type') || 'text/html',
    finalUrl: response.url || url,
  };
}

/**
 * Fetches a remote binary resource (e.g. inline article image or direct .mp4/.webm video)
 * via Android native bridge to avoid CORS, falling back to browser fetch().
 */
export async function nativeFetchUrlBlob(url: string): Promise<{
  blob: Blob;
  contentType: string;
  finalUrl: string;
}> {
  if (
    isAndroidNativeBridgeAvailable() &&
    window.StudyFeyAndroid &&
    typeof window.StudyFeyAndroid.fetchUrlNative === 'function'
  ) {
    const rawJson = window.StudyFeyAndroid.fetchUrlNative(url, true);
    const parsed = JSON.parse(rawJson) as NativeHttpFetchResult;
    if (!parsed.ok || !parsed.body) {
      throw new Error(parsed.error || `Binary request failed (HTTP ${parsed.status || 0}).`);
    }
    const contentType = parsed.contentType || 'application/octet-stream';
    const bytes = base64ToUint8Array(parsed.body);
    return {
      blob: new Blob([bytes.buffer as ArrayBuffer], { type: contentType.split(';')[0].trim() }),
      contentType,
      finalUrl: parsed.finalUrl || url,
    };
  }

  const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!response.ok) {
    throw new Error(`Could not download media (HTTP ${response.status}).`);
  }
  const blob = await response.blob();
  return {
    blob,
    contentType: response.headers.get('content-type') || blob.type || 'application/octet-stream',
    finalUrl: response.url || url,
  };
}

/**
 * Ensures Android runtime RECORD_AUDIO permission is granted BEFORE WebView calls getUserMedia().
 * Prevents Samsung One UI / Android WebView from cancelling PermissionRequest or throwing
 * NotReadableError while the Activity pauses/resumes for the system permission dialog.
 */
export async function ensureNativeAudioPermission(): Promise<boolean> {
  if (
    !isAndroidNativeBridgeAvailable() ||
    !window.StudyFeyAndroid ||
    typeof window.StudyFeyAndroid.hasAudioPermission !== 'function' ||
    typeof window.StudyFeyAndroid.requestAudioPermission !== 'function'
  ) {
    return true;
  }

  try {
    if (window.StudyFeyAndroid.hasAudioPermission()) {
      return true;
    }
  } catch {
    return true;
  }

  const granted = await new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      window.removeEventListener('studyfey-audio-permission', onResult);
      resolve(ok);
    };

    const timeoutId = window.setTimeout(() => {
      try {
        finish(Boolean(window.StudyFeyAndroid?.hasAudioPermission?.()));
      } catch {
        finish(false);
      }
    }, 30_000);

    const onResult = (ev: Event) => {
      const detail = (ev as CustomEvent<{ granted?: boolean }>).detail;
      finish(Boolean(detail?.granted));
    };

    window.addEventListener('studyfey-audio-permission', onResult);
    try {
      const alreadyGranted = window.StudyFeyAndroid!.requestAudioPermission!();
      if (alreadyGranted) {
        finish(true);
      }
    } catch {
      finish(false);
    }
  });

  if (granted) {
    // Allow Android Activity window focus & audio pipeline to settle after permission dialog closes
    await new Promise((resolve) => window.setTimeout(resolve, 150));
  }
  return granted;
}



