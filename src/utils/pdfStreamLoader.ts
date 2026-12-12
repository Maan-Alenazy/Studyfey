import {
  GlobalWorkerOptions,
  PDFDataRangeTransport,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Configure local bundled pdfjs worker — 100% offline, zero CDN dependency
GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/**
 * PDFs larger than 2 MB are streamed lazily via PDFDataRangeTransport over Blob.slice()
 * so huge 1,000+ page textbooks never copy the entire ArrayBuffer into WebView RAM.
 */
export const PDF_RANGE_STREAM_THRESHOLD_BYTES = 2 * 1024 * 1024;

/**
 * Large binary threshold (15 MB): never convert PDFs above this size to Base64 strings.
 */
export const PDF_LARGE_FILE_BYTES = 15 * 1024 * 1024;

/**
 * Range chunk size for lazy Blob slicing (256 KB per range request).
 */
export const PDF_RANGE_CHUNK_SIZE_BYTES = 256 * 1024;

/**
 * Custom PDFDataRangeTransport backed by a disk-backed File/Blob in IndexedDB.
 * Reads only the exact byte ranges pdf.js requests (xref table, outline, active page)
 * via `blob.slice(begin, end).arrayBuffer()`, keeping JS heap usage flat even on
 * 200+ MB / 2,000-page PDF textbooks.
 */
class BlobPdfRangeTransport extends PDFDataRangeTransport {
  private readonly blob: Blob;
  private aborted = false;

  constructor(blob: Blob) {
    super(blob.size, null);
    this.blob = blob;
  }

  override requestDataRange(begin: number, end: number): void {
    if (this.aborted) return;
    const safeBegin = Math.max(0, Math.min(begin, this.blob.size));
    const safeEnd = Math.max(safeBegin, Math.min(end, this.blob.size));

    this.blob
      .slice(safeBegin, safeEnd)
      .arrayBuffer()
      .then((buffer) => {
        if (this.aborted) return;
        this.onDataRange(safeBegin, new Uint8Array(buffer));
      })
      .catch((err) => {
        if (this.aborted) return;
        console.warn(`PDF range read failed [${safeBegin}, ${safeEnd}):`, err);
        this.onDataRange(safeBegin, new Uint8Array(0));
      });
  }

  override abort(): void {
    this.aborted = true;
    super.abort();
  }
}

/**
 * Opens a PDF document from a File/Blob without loading the entire file into RAM.
 * - For blobs > 2 MB: uses chunked Blob.slice() range requests (`disableAutoFetch: true`,
 *   `disableStream: true`) so pdf.js only reads metadata + requested pages on demand.
 * - For small blobs <= 2 MB: passes a single Uint8Array buffer directly.
 */
export async function openPdfDocumentFromBlob(blob: Blob): Promise<PDFDocumentLoadingTask> {
  if (blob.size > PDF_RANGE_STREAM_THRESHOLD_BYTES) {
    const transport = new BlobPdfRangeTransport(blob);
    return getDocument({
      range: transport,
      rangeChunkSize: PDF_RANGE_CHUNK_SIZE_BYTES,
      disableAutoFetch: true,
      disableStream: true,
    });
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  return getDocument({ data: bytes });
}

/**
 * Opens a PDF document solely to read `numPages` metadata (zero page rendering,
 * zero text extraction), then immediately cleans up and destroys the worker task.
 */
export async function readPdfPageCountOnly(blob: Blob): Promise<number> {
  let task: PDFDocumentLoadingTask | null = null;
  let doc: PDFDocumentProxy | null = null;
  try {
    task = await openPdfDocumentFromBlob(blob);
    doc = await task.promise;
    return Math.max(1, doc.numPages || 1);
  } finally {
    if (doc) {
      await doc.cleanup().catch(() => {});
    }
    if (task) {
      await task.destroy().catch(() => {});
    }
  }
}

/**
 * Releases a PDFPageProxy's internal operator lists, fonts, and decoded image caches.
 */
export function cleanupPdfPageProxy(page: PDFPageProxy | null | undefined): void {
  if (!page) return;
  try {
    page.cleanup();
  } catch {
    // ignore cleanup error if document already destroyed
  }
}

/**
 * Immediately frees GPU/backing-store memory for an HTMLCanvasElement in Android WebView.
 */
export function releasePdfCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  try {
    const ctx = canvas.getContext('2d');
    if (ctx && canvas.width > 0 && canvas.height > 0) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // ignore
  }
}
