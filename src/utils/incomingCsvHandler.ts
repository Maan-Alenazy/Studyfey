import { Capacitor } from '@capacitor/core';
import type { FlashcardImportSummary } from '../types';
import {
  deriveDeckTitleFromFilename,
  importCsvTextIntoFlashcards,
} from './flashcardFileImporter';

interface CapacitorAppLaunchUrl {
  url?: string;
}

interface CapacitorPluginHandle {
  remove: () => Promise<void> | void;
}

interface CapacitorAppPluginLike {
  getLaunchUrl?: () => Promise<CapacitorAppLaunchUrl | null | undefined>;
  addListener?: (
    eventName: 'appUrlOpen',
    listenerFunc: (event: { url?: string }) => void
  ) => Promise<CapacitorPluginHandle> | CapacitorPluginHandle;
}

interface CapacitorFilesystemPluginLike {
  readFile?: (options: {
    path: string;
    encoding?: string;
  }) => Promise<{ data: string | Blob }>;
}

interface SendIntentResultLike {
  url?: string;
  title?: string;
  type?: string;
  extras?: Record<string, unknown>;
}

interface CapacitorSendIntentPluginLike {
  checkSendIntentReceived?: () => Promise<SendIntentResultLike | null | undefined>;
  finish?: () => Promise<void>;
}

function getCapacitorPlugins(): {
  App?: CapacitorAppPluginLike;
  Filesystem?: CapacitorFilesystemPluginLike;
  SendIntent?: CapacitorSendIntentPluginLike;
} {
  const cap = Capacitor as unknown as {
    Plugins?: Record<string, unknown>;
  };
  const plugins = cap.Plugins || {};
  return {
    App: plugins.App as CapacitorAppPluginLike | undefined,
    Filesystem: plugins.Filesystem as CapacitorFilesystemPluginLike | undefined,
    SendIntent: plugins.SendIntent as CapacitorSendIntentPluginLike | undefined,
  };
}

export function isCsvLikeUriOrName(uriOrName: string, mimeType?: string): boolean {
  const lower = (uriOrName || '').toLowerCase();
  const cleanPath = lower.split('?')[0].split('#')[0];
  if (cleanPath.endsWith('.csv') || cleanPath.endsWith('.tsv')) {
    return true;
  }
  const mime = (mimeType || '').toLowerCase().split(';')[0].trim();
  if (
    mime === 'text/csv' ||
    mime === 'text/comma-separated-values' ||
    mime === 'application/csv' ||
    mime === 'text/tab-separated-values'
  ) {
    return true;
  }
  try {
    const decoded = decodeURIComponent(lower);
    if (/\.csv(\b|$)/i.test(decoded)) return true;
  } catch {
    // ignore malformed percent encoding
  }
  return false;
}

export function extractFilenameFromUri(uri: string, fallbackTitle?: string): string {
  if (fallbackTitle && fallbackTitle.trim()) {
    const clean = fallbackTitle.trim();
    return clean.toLowerCase().endsWith('.csv') ? clean : `${clean}.csv`;
  }
  try {
    const decoded = decodeURIComponent(uri);
    const noQuery = decoded.split('?')[0].split('#')[0];
    const leaf = noQuery.split('/').pop() || '';
    if (leaf && leaf.trim()) {
      const cleanLeaf = leaf.replace(/^primary:/i, '').split(':').pop() || leaf;
      return cleanLeaf.trim();
    }
  } catch {
    // fallback below
  }
  const fallbackLeaf = (uri || '').split('?')[0].split('/').pop() || 'Imported_Deck.csv';
  return fallbackLeaf || 'Imported_Deck.csv';
}

function decodeBase64Utf8(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Reads a `content://` or `file://` URI using Capacitor Filesystem (when available)
 * with a Capacitor.convertFileSrc + fetch fallback.
 */
async function readTextFromCapacitorUri(uri: string): Promise<string> {
  const { Filesystem } = getCapacitorPlugins();

  if (Filesystem && typeof Filesystem.readFile === 'function') {
    try {
      const res = await Filesystem.readFile({ path: uri, encoding: 'utf8' });
      if (typeof res.data === 'string') {
        return res.data;
      }
      if (res.data instanceof Blob) {
        return await res.data.text();
      }
    } catch {
      // Some Android content:// URIs fail with utf8 encoding; retry raw base64 read
      try {
        const res = await Filesystem.readFile({ path: uri });
        if (typeof res.data === 'string') {
          return decodeBase64Utf8(res.data);
        }
        if (res.data instanceof Blob) {
          return await res.data.text();
        }
      } catch {
        // Fall through to convertFileSrc fetch
      }
    }
  }

  const webUrl =
    typeof Capacitor.convertFileSrc === 'function' ? Capacitor.convertFileSrc(uri) : uri;
  const response = await fetch(webUrl);
  if (!response.ok) {
    throw new Error(`Could not read CSV URI (HTTP ${response.status}).`);
  }
  return await response.text();
}

export interface IncomingCsvImportCallbacks {
  onImported: (summary: FlashcardImportSummary) => void;
  onError: (message: string) => void;
}

/**
 * Subscribes to Capacitor `App.appUrlOpen`, cold-start `App.getLaunchUrl()`, and `SendIntent`
 * events so StudyFey handles incoming `.csv` `content://` and `file://` URIs seamlessly on
 * Capacitor Android builds as well as StudyFey's native Kotlin WebView bridge.
 */
export function registerCapacitorIncomingCsvListener(
  callbacks: IncomingCsvImportCallbacks
): () => void {
  if (typeof window === 'undefined') return () => {};

  const handledUris = new Set<string>();
  let disposed = false;
  let appListenerHandle: CapacitorPluginHandle | null = null;

  const handleIncomingUri = async (rawUri: string, mimeType?: string, titleHint?: string) => {
    const uri = (rawUri || '').trim();
    if (!uri || disposed) return;
    if (!uri.startsWith('content://') && !uri.startsWith('file://')) return;
    if (!isCsvLikeUriOrName(uri, mimeType)) return;

    const dedupeKey = `${uri}|${titleHint || ''}`;
    if (handledUris.has(dedupeKey)) return;
    handledUris.add(dedupeKey);

    const filename = extractFilenameFromUri(uri, titleHint);
    try {
      const csvText = await readTextFromCapacitorUri(uri);
      const summary = await importCsvTextIntoFlashcards(csvText, filename);
      if (!disposed) {
        callbacks.onImported(summary);
      }
    } catch (err) {
      if (!disposed) {
        const deckGuess = deriveDeckTitleFromFilename(filename);
        callbacks.onError(
          `Could not import "${deckGuess}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  };

  const { App, SendIntent } = getCapacitorPlugins();

  // 1. Capacitor App plugin: cold start launch URL & warm resume `appUrlOpen`
  if (App) {
    if (typeof App.getLaunchUrl === 'function') {
      void Promise.resolve(App.getLaunchUrl())
        .then((res) => {
          if (res?.url) {
            void handleIncomingUri(res.url);
          }
        })
        .catch(() => {
          // ignore if unavailable
        });
    }

    if (typeof App.addListener === 'function') {
      void Promise.resolve(
        App.addListener('appUrlOpen', (event) => {
          if (event?.url) {
            void handleIncomingUri(event.url);
          }
        })
      )
        .then((handle) => {
          if (disposed) {
            void handle?.remove?.();
          } else {
            appListenerHandle = handle;
          }
        })
        .catch(() => {
          // ignore if unavailable
        });
    }
  }

  // 2. Capacitor SendIntent plugin (if present in a Capacitor Android wrapper)
  const checkSendIntent = () => {
    if (!SendIntent || typeof SendIntent.checkSendIntentReceived !== 'function') return;
    void Promise.resolve(SendIntent.checkSendIntentReceived())
      .then((result) => {
        if (result?.url) {
          void handleIncomingUri(result.url, result.type, result.title);
          void SendIntent.finish?.();
        }
      })
      .catch(() => {
        // ignore if no send intent pending
      });
  };

  checkSendIntent();

  const onSendIntentEvent = () => checkSendIntent();
  window.addEventListener('sendIntentReceived', onSendIntentEvent);

  return () => {
    disposed = true;
    window.removeEventListener('sendIntentReceived', onSendIntentEvent);
    if (appListenerHandle) {
      void appListenerHandle.remove();
      appListenerHandle = null;
    }
  };
}
