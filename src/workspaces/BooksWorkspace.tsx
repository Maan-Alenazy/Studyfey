import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  BookOpen,
  Upload,
  Bookmark,
  Highlighter,
  Plus,
  Trash2,
  FileText,
  Sparkles,
  Layers,
  ChevronRight,
  ChevronLeft,
  Check,
  X,
  Type,
  List,
  Sun,
  Moon,
  Coffee,
  Brain,
  ExternalLink,
  RefreshCw,
  Download,
  ArrowLeftRight,
  ArrowUpDown,
  PanelTop,
  PanelLeftOpen,
  PanelLeftClose,
  Archive,
  Mic,
  PenTool,
} from 'lucide-react';
import { db } from '../db';
import { hasUserClearedSamples } from '../db/seed';
import type {
  Book,
  BookHighlight,
  BookVoiceNote,
  Deck,
  FeynmanSession,
  Flashcard,
  Note,
} from '../types';
import { MarkdownWithMath } from '../utils/katex';
import { parseEpubFromBlob, parseEpubFromDataUrl, type ParsedEpub } from '../utils/epubParser';
import { deleteFileBlob, getFileBlob, saveFileBlob } from '../db/mediaAndTemplatesDb';
import { readPdfPageCountOnly } from '../utils/pdfStreamLoader';
import {
  PdfReaderView,
  type PdfTocEntry,
  type ReaderTheme,
} from '../components/PdfReaderView';
import { extractTextToc, formatPlainTextParagraphs } from '../utils/textReaderUtils';
import {
  exportAllBooksAsZip,
  exportBookFile,
  exportBookHighlights,
  IMPORT_FILE_ACCEPT,
  validateImportFile,
} from '../utils/fileExport';
import {
  isAndroidNativeBridgeAvailable,
  openNativeFilePicker,
} from '../utils/nativeBridge';
import {
  BOOK_NAV_SETTINGS_EVENT,
  loadBookNavSettings,
  saveBookNavSettings,
} from '../utils/bookNavSettings';
import type { BookNavMode } from '../types';
import { OrientationToggleButton } from '../components/OrientationToggleButton';
import { AudioCaptureControl } from '../components/AudioCaptureControl';
import { InlineAudioPlayer } from '../components/InlineAudioPlayer';
import { deleteMediaBlob } from '../utils/mediaStore';
import { sendPdfBookPageToStylusCanvas } from '../utils/universalImporter';

interface BooksWorkspaceProps {
  initialBookId?: string;
  initialBookPage?: number;
  refreshTick?: number;
  onNavigateToCards?: (deckId: string) => void;
  onNavigateToNotes?: (noteId: string) => void;
  onOpenNoteInCanvas?: (noteId: string) => void;
  onNavigateToFeynmanSession?: (sessionId: string) => void;
  onRequestImportFile?: (
    file: File,
    context?: { defaultDestination?: 'notes' | 'books' | 'flashcards' }
  ) => void;
}

const DEFAULT_BOOK_CONTENT = `# Quantum Mechanics & Modern Physics: A Primer for Stylus Thinkers

## Chapter 1: The Failure of Classical Physics

Toward the close of the nineteenth century, physicists believed the fundamental laws of nature were largely understood. Newtonian mechanics accurately charted the orbits of the planets; Maxwell's equations bound electricity, magnetism, and optics into a symmetric electromagnetic theory; and thermodynamics governed energy transformations.

Yet anomalous phenomena persisted at the microscale:
1. **Blackbody Radiation**: Classical Rayleigh-Jeans theory predicted the "Ultraviolet Catastrophe"—infinite radiation power at short wavelengths. Max Planck solved this in 1900 by proposing that oscillators exchange energy only in discrete packets called quanta:
   $$E = h\\nu = \\hbar\\omega$$
   where $h \\approx 6.626 \\times 10^{-34} \\, \\text{J}\\cdot\\text{s}$.

2. **The Photoelectric Effect**: Heinrich Hertz and Wilhelm Hallwachs observed that light striking clean metal ejects electrons. Classically, increasing light intensity should supply higher kinetic energy; experimentally, kinetic energy depends strictly on light *frequency*, and emission ceases below a threshold frequency $\\nu_0$. In 1905, Albert Einstein posited light consists of localized quanta (photons):
   $$K_{\\max} = h\\nu - \\Phi$$
   where $\\Phi$ is the material work function.

---

## Chapter 2: Wave-Particle Duality & De Broglie Waves

In 1924, Louis de Broglie posed a radical symmetry: if electromagnetic waves possess particle-like momentum ($p = h/\\lambda$), then matter particles must possess wave properties:
$$\\lambda = \\frac{h}{p}$$

Davisson and Germer confirmed matter diffraction in 1927 using nickel crystals, inaugurating wave mechanics.

---

## Chapter 3: The Schrödinger Wave Equation

Erwin Schrödinger formulated the fundamental wave equation describing how a quantum state evolves over time:

### Time-Dependent Schrödinger Equation (TDSE)
$$i\\hbar \\frac{\\partial}{\\partial t} \\Psi(\\mathbf{r}, t) = \\hat{H}\\Psi(\\mathbf{r}, t)$$

where the Hamiltonian operator for a particle in potential $V(\\mathbf{r})$ is:
$$\\hat{H} = -\\frac{\\hbar^2}{2m}\\nabla^2 + V(\\mathbf{r})$$

### The Born Probability Interpretation
Max Born demonstrated that the wave function $\\Psi$ itself is not directly physical, but its absolute square represents a probability density:
$$P(\\mathbf{r}, t) = |\\Psi(\\mathbf{r}, t)|^2 = \\Psi^* \\Psi$$

with normalization condition:
$$\\int_{-\\infty}^{\\infty} |\\Psi(\\mathbf{r}, t)|^2 \\, d^3\\mathbf{r} = 1$$

---

## Chapter 4: Heisenberg's Uncertainty Principle

Werner Heisenberg discovered that complementary non-commuting observables (such as position and momentum) cannot be simultaneously determined with arbitrary precision:
$$\\Delta x \\cdot \\Delta p_x \\ge \\frac{\\hbar}{2}$$

Similarly, energy and time satisfy:
$$\\Delta E \\cdot \\Delta t \\ge \\frac{\\hbar}{2}$$
`;

const LS_READER_THEME = 'studyfey_reader_theme';
const LS_BOOK_THEMES = 'studyfey_book_themes';
const LS_READER_FONT_SIZE = 'studyfey_reader_font_size';

function loadBookThemeMap(): Record<string, ReaderTheme> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LS_BOOK_THEMES);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveBookThemeForId(bookId: string, theme: ReaderTheme): void {
  if (typeof localStorage === 'undefined' || !bookId) return;
  try {
    const current = loadBookThemeMap();
    current[bookId] = theme;
    localStorage.setItem(LS_BOOK_THEMES, JSON.stringify(current));
  } catch {
    // ignore storage errors
  }
}

interface TextBookPageSection {
  id: string;
  title: string;
  content: string;
}

function splitTextBookIntoPages(content: string, type: 'md' | 'txt'): TextBookPageSection[] {
  const raw = (content || '').trim();
  if (!raw) {
    return [{ id: 'sec-1', title: 'Page 1', content: '' }];
  }

  if (type === 'md') {
    // 1. Prefer splitting on horizontal rules (---)
    const hrParts = raw
      .split(/\n\s*---+\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (hrParts.length > 1) {
      return hrParts.map((part, idx) => {
        const headingMatch = part.match(/^#{1,3}\s+(.+)$/m);
        return {
          id: `md-sec-${idx + 1}`,
          title: headingMatch ? headingMatch[1].trim() : `Section ${idx + 1}`,
          content: part,
        };
      });
    }

    // 2. Next try splitting on ## / # headings
    const headingParts = raw
      .split(/\n(?=#{1,2}\s)/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (headingParts.length > 1) {
      return headingParts.map((part, idx) => {
        const headingMatch = part.match(/^#{1,3}\s+(.+)$/m);
        return {
          id: `md-sec-${idx + 1}`,
          title: headingMatch ? headingMatch[1].trim() : `Section ${idx + 1}`,
          content: part,
        };
      });
    }
  }

  // 3. Chunk paragraphs into ~1800-char readable pages
  const paras =
    type === 'txt'
      ? formatPlainTextParagraphs(raw)
      : raw.split(/\n\n+/).map((p) => p.trim()).filter(Boolean);

  const pages: TextBookPageSection[] = [];
  let bucket: string[] = [];
  let bucketLen = 0;

  for (const p of paras) {
    if (bucket.length > 0 && bucketLen + p.length > 1800) {
      pages.push({
        id: `txt-page-${pages.length + 1}`,
        title: `Page ${pages.length + 1}`,
        content: bucket.join('\n\n'),
      });
      bucket = [];
      bucketLen = 0;
    }
    bucket.push(p);
    bucketLen += p.length;
  }
  if (bucket.length > 0) {
    pages.push({
      id: `txt-page-${pages.length + 1}`,
      title: `Page ${pages.length + 1}`,
      content: bucket.join('\n\n'),
    });
  }

  return pages.length > 0 ? pages : [{ id: 'sec-1', title: 'Page 1', content: raw }];
}

function deriveShortConceptTitle(bookTitle: string, passage: string): string {
  const cleaned = passage.replace(/\s+/g, ' ').trim();
  const words = cleaned.split(' ').slice(0, 6).join(' ');
  const prefix = bookTitle.split(':')[0].trim().slice(0, 26);
  return `${prefix}: ${words}${cleaned.split(' ').length > 6 ? '...' : ''}`;
}

export const BooksWorkspace: React.FC<BooksWorkspaceProps> = ({
  initialBookId,
  initialBookPage,
  refreshTick,
  onNavigateToCards,
  onNavigateToNotes,
  onOpenNoteInCanvas,
  onNavigateToFeynmanSession,
  onRequestImportFile,
}) => {
  const [books, setBooks] = useState<Book[]>([]);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
  const [decks, setDecks] = useState<Deck[]>([]);

  // Parsed EPUB state
  const [parsedEpub, setParsedEpub] = useState<ParsedEpub | null>(null);
  const [epubLoading, setEpubLoading] = useState(false);
  const [epubError, setEpubError] = useState<string | null>(null);

  // PDF TOC outline state
  const [pdfOutline, setPdfOutline] = useState<PdfTocEntry[]>([]);

  // Reader UI controls
  const [isLibraryOpen, setIsLibraryOpen] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 640
  );
  const [isTocOpen, setIsTocOpen] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 1024
  );
  const [isBookExportOpen, setIsBookExportOpen] = useState(false);
  const [isVoiceNotesOpen, setIsVoiceNotesOpen] = useState(false);
  const [voiceNotesScope, setVoiceNotesScope] = useState<'page' | 'all'>('page');
  const [isSendingToCanvas, setIsSendingToCanvas] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'card' | 'note' | 'highlights'>('card');

  const [readerTheme, setReaderTheme] = useState<ReaderTheme>(() => {
    if (typeof localStorage === 'undefined') return 'dark';
    const saved = localStorage.getItem(LS_READER_THEME);
    return saved === 'light' || saved === 'sepia' || saved === 'dark' ? saved : 'dark';
  });

  const [fontSize, setFontSize] = useState<number>(() => {
    if (typeof localStorage === 'undefined') return 16;
    const saved = parseInt(localStorage.getItem(LS_READER_FONT_SIZE) || '16', 10);
    return Number.isFinite(saved) && saved >= 12 && saved <= 28 ? saved : 16;
  });

  // Navigation mode for Books (default: 'horizontal' Side Scrolling)
  const [booksNavMode, setBooksNavMode] = useState<BookNavMode>(
    () => loadBookNavSettings().booksNavMode
  );
  const epubHorizontalStripRef = useRef<HTMLDivElement | null>(null);
  const epubChapterRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const epubProgrammaticScrollRef = useRef<number>(0);

  const textHorizontalStripRef = useRef<HTMLDivElement | null>(null);
  const textSectionRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const textProgrammaticScrollRef = useRef<number>(0);

  useEffect(() => {
    const syncNav = () => setBooksNavMode(loadBookNavSettings().booksNavMode);
    window.addEventListener(BOOK_NAV_SETTINGS_EVENT, syncNav);
    return () => window.removeEventListener(BOOK_NAV_SETTINGS_EVENT, syncNav);
  }, []);

  const handleSetBooksNavMode = (mode: BookNavMode) => {
    setBooksNavMode(mode);
    saveBookNavSettings({ booksNavMode: mode });
  };

  // Active text selection floating action bar
  const [selectedPassage, setSelectedPassage] = useState<string>('');
  const [studyToast, setStudyToast] = useState<{
    kind: 'highlight' | 'card' | 'feynman' | 'error';
    message: string;
    targetId?: string;
  } | null>(null);

  // Quick Flashcard creation state
  const [cardFront, setCardFront] = useState('');
  const [cardBack, setCardBack] = useState('');
  const [selectedDeckId, setSelectedDeckId] = useState<string>('');
  const [cardCreatedMsg, setCardCreatedMsg] = useState(false);

  // Quick Note creation state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteCreatedMsg, setNoteCreatedMsg] = useState(false);

  const contentAreaRef = useRef<HTMLDivElement | null>(null);
  const scrollRestorePendingRef = useRef<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);
  const bookImportInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback(
    (kind: 'highlight' | 'card' | 'feynman' | 'error', message: string, targetId?: string) => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      setStudyToast({ kind, message, targetId });
      toastTimerRef.current = window.setTimeout(() => setStudyToast(null), 5000);
    },
    []
  );

  const handleAttachBookVoiceNote = async (mediaId: string, label: string) => {
    if (!selectedBook) return;
    const page = Math.max(1, selectedBook.currentPage || 1);
    const nextVoiceNote: BookVoiceNote = {
      id: `bvn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      page,
      mediaId,
      label: label || `${selectedBook.type === 'epub' ? 'Chapter' : 'Page'} ${page} Voice Note`,
      createdAt: Date.now(),
    };
    const nextVoiceNotes = [nextVoiceNote, ...(selectedBook.voiceNotes || [])];
    await db.books.update(selectedBook.id, { voiceNotes: nextVoiceNotes });
    const updatedBook: Book = { ...selectedBook, voiceNotes: nextVoiceNotes };
    setSelectedBook(updatedBook);
    setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));
    showToast(
      'highlight',
      `Attached voice note to ${selectedBook.type === 'epub' ? 'Chapter' : 'Page'} ${page}.`
    );
  };

  const handleDeleteBookVoiceNote = async (voiceNoteId: string) => {
    if (!selectedBook) return;
    const existing = selectedBook.voiceNotes || [];
    const target = existing.find((v) => v.id === voiceNoteId);
    const nextVoiceNotes = existing.filter((v) => v.id !== voiceNoteId);
    await db.books.update(selectedBook.id, { voiceNotes: nextVoiceNotes });
    const updatedBook: Book = { ...selectedBook, voiceNotes: nextVoiceNotes };
    setSelectedBook(updatedBook);
    setBooks((prev) => prev.map((b) => (b.id === updatedBook.id ? updatedBook : b)));
    if (target) {
      void deleteMediaBlob(target.mediaId).catch(() => {});
    }
  };

  const handleSendCurrentPdfPageToCanvas = async () => {
    if (!selectedBook || selectedBook.type !== 'pdf' || isSendingToCanvas) return;
    setIsSendingToCanvas(true);
    try {
      const currentPage = Math.max(1, selectedBook.currentPage || 1);
      const createdNote = await sendPdfBookPageToStylusCanvas(selectedBook, currentPage);
      showToast(
        'highlight',
        `Sent Page ${currentPage} of "${selectedBook.title}" to S-Pen Canvas.`
      );
      if (onOpenNoteInCanvas) {
        onOpenNoteInCanvas(createdNote.id);
      } else if (onNavigateToNotes) {
        onNavigateToNotes(createdNote.id);
      }
    } catch (err) {
      showToast(
        'error',
        `Could not send PDF page to S-Pen Canvas: ${(err as Error).message}`
      );
    } finally {
      setIsSendingToCanvas(false);
    }
  };

  // Sync per-book reading theme when switching books
  useEffect(() => {
    if (!selectedBook?.id) return;
    const perBook = loadBookThemeMap()[selectedBook.id];
    if (perBook === 'light' || perBook === 'sepia' || perBook === 'dark') {
      setReaderTheme(perBook);
    }
  }, [selectedBook?.id]);

  const handleSelectReaderTheme = useCallback(
    (nextTheme: ReaderTheme) => {
      setReaderTheme(nextTheme);
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LS_READER_THEME, nextTheme);
      }
      if (selectedBook?.id) {
        saveBookThemeForId(selectedBook.id, nextTheme);
      }
    },
    [selectedBook?.id]
  );

  // Persist font size & global default theme
  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_READER_THEME, readerTheme);
    }
  }, [readerTheme]);

  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_READER_FONT_SIZE, String(fontSize));
    }
  }, [fontSize]);

  // Load books & decks from IndexedDB
  useEffect(() => {
    loadBooks();
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [initialBookId, initialBookPage, refreshTick]);

  const loadBooks = async () => {
    try {
      const [allBooks, allDecks] = await Promise.all([
        db.books.toArray(),
        db.decks.toArray(),
      ]);

      if (allBooks.length === 0) {
        if (hasUserClearedSamples()) {
          setBooks([]);
          setSelectedBook(null);
        } else {
          const starterBook: Book = {
            id: 'book-primer',
            title: 'Quantum Mechanics & Modern Physics: Primer',
            type: 'md',
            contentOrData: DEFAULT_BOOK_CONTENT,
            fileSize: 4200,
            progress: 15,
            currentPage: 1,
            totalPages: 12,
            highlights: [
              {
                id: 'hl-1',
                text: 'Planck proposed that oscillators exchange energy only in discrete packets called quanta: E = hν',
                note: 'Crucial for flashcard creation',
                page: 1,
                createdAt: Date.now() - 3600000,
              },
            ],
            bookmarks: [1, 3],
            createdAt: Date.now(),
          };
          await db.books.add(starterBook);
          setBooks([starterBook]);
          setSelectedBook(starterBook);
        }
      } else {
        setBooks(allBooks);
        if (initialBookId) {
          const target = allBooks.find((b) => b.id === initialBookId);
          if (target) {
            if (initialBookPage && initialBookPage >= 1) {
              const clampedPage = Math.min(
                Math.max(1, target.totalPages || initialBookPage),
                Math.max(1, initialBookPage)
              );
              const targetRatio =
                target.type === 'md' || target.type === 'txt'
                  ? Math.min(0.95, Math.max(0, (clampedPage - 1) / Math.max(1, target.totalPages || 1)))
                  : target.lastScrollRatio;
              const jumpedBook: Book = {
                ...target,
                currentPage: clampedPage,
                lastScrollRatio: targetRatio,
              };
              setSelectedBook(jumpedBook);
              void db.books.update(target.id, {
                currentPage: clampedPage,
                ...(targetRatio !== undefined ? { lastScrollRatio: targetRatio } : {}),
              });
            } else {
              setSelectedBook(target);
            }
          } else if (!selectedBook) {
            setSelectedBook(allBooks[0]);
          }
        } else if (!selectedBook && allBooks.length > 0) {
          setSelectedBook(allBooks[0]);
        }
      }

      setDecks(allDecks);
      if (allDecks.length > 0) setSelectedDeckId(allDecks[0].id);
    } catch (err) {
      console.warn('Error loading books:', err);
    }
  };

  // Helper to update selectedBook & books list & IndexedDB in sync
  const updateBookProgressState = useCallback(
    async (bookId: string, patch: Partial<Book>) => {
      setBooks((prev) => prev.map((b) => (b.id === bookId ? { ...b, ...patch } : b)));
      setSelectedBook((prev) => (prev && prev.id === bookId ? { ...prev, ...patch } : prev));
      try {
        await db.books.update(bookId, patch);
      } catch (err) {
        console.warn('Failed to persist book progress:', err);
      }
    },
    []
  );

  // Load EPUB chapters whenever an EPUB book is selected
  useEffect(() => {
    setSelectedPassage('');
    setPdfOutline([]);
    scrollRestorePendingRef.current = true;

    if (!selectedBook || selectedBook.type !== 'epub') {
      setParsedEpub(null);
      setEpubError(null);
      setEpubLoading(false);
      return;
    }

    let cancelled = false;
    setEpubLoading(true);
    setEpubError(null);

    const loadEpub = async (): Promise<ParsedEpub> => {
      if (selectedBook.blobId) {
        const stored = await getFileBlob(selectedBook.blobId);
        if (!stored?.blob) {
          throw new Error('Stored EPUB binary could not be found in IndexedDB.');
        }
        return parseEpubFromBlob(stored.blob, selectedBook.blobId);
      }
      return parseEpubFromDataUrl(selectedBook.contentOrData, selectedBook.id);
    };

    loadEpub()
      .then((parsed) => {
        if (cancelled) return;
        setParsedEpub(parsed);
        setEpubLoading(false);
        const chapterTotal = Math.max(1, parsed.chapters.length);
        if (selectedBook.totalPages !== chapterTotal) {
          updateBookProgressState(selectedBook.id, { totalPages: chapterTotal });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setEpubError((err as Error).message || 'Failed to parse EPUB archive.');
        setEpubLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedBook?.id, selectedBook?.type, selectedBook?.blobId]);

  // Restore scroll position for .txt, .md, and .epub when book/chapter finishes loading
  useEffect(() => {
    if (!selectedBook || selectedBook.type === 'pdf') return;
    if (selectedBook.type === 'epub' && epubLoading) return;
    if (!scrollRestorePendingRef.current) return;

    const area = contentAreaRef.current;
    if (!area) return;

    scrollRestorePendingRef.current = false;
    const ratio = selectedBook.lastScrollRatio ?? 0;
    if (ratio > 0.01) {
      window.requestAnimationFrame(() => {
        const maxScroll = Math.max(0, area.scrollHeight - area.clientHeight);
        area.scrollTop = Math.round(maxScroll * Math.min(1, ratio));
      });
    } else {
      area.scrollTop = 0;
    }
  }, [selectedBook?.id, selectedBook?.currentPage, epubLoading]);

  // Multi-format import (.pdf, .epub, .txt, .md, .json, .csv) routed through Destination Chooser when available
  const processUploadedBookFile = (file: File) => {
    const check = validateImportFile(file);
    if (!check.valid) {
      showToast(
        'error',
        check.error || 'Unsupported file type. Only PDF, EPUB, TXT, MD, JSON, and CSV files are supported.'
      );
      return;
    }

    if (onRequestImportFile) {
      onRequestImportFile(file, { defaultDestination: 'books' });
      return;
    }

    const type = check.ext as Book['type'];
    const reader = new FileReader();

    reader.onerror = () => {
      showToast('error', `Could not read "${file.name}". Please try again.`);
    };

    if (type === 'pdf' || type === 'epub') {
      void (async () => {
        try {
          const mime = type === 'pdf' ? 'application/pdf' : 'application/epub+zip';
          // Never convert PDFs/EPUBs to Base64 strings — persist the native File/Blob directly in IndexedDB
          const blobRecord = await saveFileBlob(file, file.name, file.type || mime);
          let resolvedTitle = file.name.replace(/\.[^/.]+$/, '');
          let resolvedAuthor: string | undefined;
          let totalPages = 1;
          const bookId = `book-${Date.now()}`;

          if (type === 'pdf') {
            try {
              totalPages = await readPdfPageCountOnly(file);
            } catch (err) {
              console.warn('PDF metadata page-count warning:', err);
            }
          } else if (type === 'epub') {
            try {
              const parsed = await parseEpubFromBlob(file, blobRecord.id);
              if (parsed.title && parsed.title !== 'Untitled EPUB') {
                resolvedTitle = parsed.title;
              }
              if (parsed.author) resolvedAuthor = parsed.author;
              totalPages = Math.max(1, parsed.chapters.length);
            } catch (err) {
              console.warn('EPUB metadata pre-parse warning:', err);
            }
          }

          const newBook: Book = {
            id: bookId,
            title: resolvedTitle,
            author: resolvedAuthor,
            type,
            contentOrData: '',
            blobId: blobRecord.id,
            fileSize: file.size,
            progress: 0,
            currentPage: 1,
            totalPages,
            lastScrollRatio: 0,
            highlights: [],
            bookmarks: [],
            createdAt: Date.now(),
          };
          await db.books.add(newBook);
          setBooks((prev) => [newBook, ...prev]);
          setSelectedBook(newBook);
          showToast('highlight', `Imported "${resolvedTitle}" (.${type}) into Books Library.`);
        } catch (err) {
          showToast('error', `Failed to import "${file.name}": ${(err as Error).message}`);
        }
      })();
    } else {
      reader.onload = async (event) => {
        try {
          const textContent = (event.target?.result as string) || '';
          const resolvedTitle = file.name.replace(/\.[^/.]+$/, '');
          const newBook: Book = {
            id: `book-${Date.now()}`,
            title: resolvedTitle,
            type,
            contentOrData: textContent,
            fileSize: file.size,
            progress: 0,
            currentPage: 1,
            totalPages: Math.max(1, Math.ceil(textContent.length / 1800)),
            lastScrollRatio: 0,
            highlights: [],
            bookmarks: [],
            createdAt: Date.now(),
          };
          await db.books.add(newBook);
          setBooks((prev) => [newBook, ...prev]);
          setSelectedBook(newBook);
          showToast('highlight', `Imported "${resolvedTitle}" (.${type}) into Books Library.`);
        } catch (err) {
          showToast('error', `Failed to import "${file.name}": ${(err as Error).message}`);
        }
      };
      reader.readAsText(file);
    }
  };

  const handleUploadFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    processUploadedBookFile(file);
  };

  const triggerBookImport = async () => {
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker(IMPORT_FILE_ACCEPT);
        if (picked) {
          processUploadedBookFile(picked);
        }
      } catch (err) {
        showToast('error', 'Import failed: ' + (err as Error).message);
      }
      return;
    }
    bookImportInputRef.current?.click();
  };

  // Delete book
  const handleDeleteBook = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (window.confirm('Delete this book from your local library?')) {
      const target = books.find((b) => b.id === id);
      await db.books.delete(id);
      if (target?.blobId) {
        const stillUsedByNote = await db.notes
          .filter((n) => n.sourceBlobId === target.blobId)
          .count();
        const stillUsedByBook = await db.books
          .filter((b) => b.blobId === target.blobId)
          .count();
        if (stillUsedByNote === 0 && stillUsedByBook === 0) {
          await deleteFileBlob(target.blobId).catch(() => {});
        }
      }
      setBooks((prev) => prev.filter((b) => b.id !== id));
      if (selectedBook?.id === id) setSelectedBook(null);
    }
  };

  // Capture selection across .epub, .txt, .md, and .pdf
  const handleCaptureSelection = useCallback(() => {
    const selection = window.getSelection();
    const selectedText = selection?.toString().replace(/\s+/g, ' ').trim();
    if (selectedText && selectedText.length >= 2) {
      setSelectedPassage(selectedText);
      setCardBack(selectedText);
      setCardFront(
        `Explain from "${selectedBook?.title || 'Book'}": "${selectedText.slice(0, 55)}${
          selectedText.length > 55 ? '...' : ''
        }"`
      );
      setNoteContent(selectedText);
    } else if (!selectedText) {
      setSelectedPassage('');
    }
  }, [selectedBook?.title]);

  // Ensure a target deck exists for 1-tap flashcards
  const ensureTargetDeck = async (): Promise<Deck> => {
    if (selectedDeckId) {
      const found = decks.find((d) => d.id === selectedDeckId);
      if (found) return found;
    }
    if (decks.length > 0) return decks[0];
    const existing = await db.decks.toArray();
    if (existing.length > 0) {
      setDecks(existing);
      setSelectedDeckId(existing[0].id);
      return existing[0];
    }
    const created: Deck = {
      id: `deck-reading-${Date.now()}`,
      title: 'Reading Highlights',
      description: 'Flashcards created directly from Digital Reader Hub highlights.',
      createdAt: Date.now(),
    };
    await db.decks.add(created);
    setDecks([created]);
    setSelectedDeckId(created.id);
    return created;
  };

  // Save highlight helper
  const saveHighlight = async (text: string, noteLabel?: string): Promise<BookHighlight | null> => {
    if (!selectedBook || !text.trim()) return null;
    const hl: BookHighlight = {
      id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      text: text.trim(),
      note: noteLabel,
      page: selectedBook.currentPage || 1,
      createdAt: Date.now(),
    };
    const nextHighlights = [hl, ...selectedBook.highlights];
    await updateBookProgressState(selectedBook.id, { highlights: nextHighlights });
    return hl;
  };

  // 1-Tap Study Action 1: Save Highlight
  const handleOneTapHighlight = async (passage = selectedPassage) => {
    if (!passage.trim()) return;
    await saveHighlight(passage, `Saved from page/section ${selectedBook?.currentPage || 1}`);
    setSelectedPassage('');
    window.getSelection()?.removeAllRanges();
    showToast('highlight', 'Passage highlighted and saved to Marks.');
  };

  // 1-Tap Study Action 2: Send Highlight straight to new SM-2 Flashcard
  const handleOneTapToFlashcard = async (passage = selectedPassage) => {
    if (!selectedBook || !passage.trim()) return;
    const deck = await ensureTargetDeck();
    const now = Date.now();
    const cleanPassage = passage.trim();
    const snippet =
      cleanPassage.length > 72 ? `${cleanPassage.slice(0, 72)}...` : cleanPassage;

    const newCard: Flashcard = {
      id: `card-book-${now}`,
      deckId: deck.id,
      front: `${selectedBook.title} (p.${selectedBook.currentPage || 1}): Explain "${snippet}"`,
      back: cleanPassage,
      interval: 1,
      repetition: 0,
      efactor: 2.5,
      dueDate: now,
    };

    await db.cards.add(newCard);
    await saveHighlight(cleanPassage, `Sent to SM-2 deck "${deck.title}"`);
    setSelectedPassage('');
    window.getSelection()?.removeAllRanges();
    showToast('card', `SM-2 Flashcard added to "${deck.title}"!`, deck.id);
  };

  // 1-Tap Study Action 3: Send Highlight straight to new Feynman Workspace Node
  const handleOneTapToFeynman = async (passage = selectedPassage) => {
    if (!selectedBook || !passage.trim()) return;
    const now = Date.now();
    const cleanPassage = passage.trim();
    const conceptTitle = deriveShortConceptTitle(selectedBook.title, cleanPassage);

    const newSession: FeynmanSession = {
      id: `feynman-book-${now}`,
      conceptName: conceptTitle,
      explanation: `> "${cleanPassage}"\n\n(From ${selectedBook.title}, ${
        selectedBook.type === 'epub' ? 'Chapter' : 'Page'
      } ${selectedBook.currentPage || 1})\n\nMy plain-language explanation:\n`,
      gapNotes: [],
      confusionPoints: [
        `Break down the core mechanism behind: "${cleanPassage.slice(0, 110)}${
          cleanPassage.length > 110 ? '...' : ''
        }"`,
      ],
      simplifiedSummary: '',
      status: 'draft',
      masteryTag: 'Gap',
      createdAt: now,
      updatedAt: now,
    };

    await db.feynmanSessions.add(newSession);
    await saveHighlight(cleanPassage, 'Sent to Feynman Studio node');
    setSelectedPassage('');
    window.getSelection()?.removeAllRanges();
    showToast('feynman', `Created Feynman node "${conceptTitle}"!`, newSession.id);
  };

  // Drawer Quick Flashcard creation
  const handleCreateQuickCard = async () => {
    if (!cardFront.trim() || !cardBack.trim()) return;
    const deck = await ensureTargetDeck();

    const newCard: Flashcard = {
      id: `card-${Date.now()}`,
      deckId: deck.id,
      front: cardFront.trim(),
      back: cardBack.trim(),
      interval: 1,
      repetition: 0,
      efactor: 2.5,
      dueDate: Date.now(),
    };

    await db.cards.add(newCard);
    setCardCreatedMsg(true);
    setCardFront('');
    setCardBack('');
    setTimeout(() => setCardCreatedMsg(false), 2500);
  };

  // Drawer Quick Note creation
  const handleCreateQuickNote = async () => {
    if (!noteTitle.trim()) return;

    const newNote: Note = {
      id: `note-${Date.now()}`,
      folderId: null,
      title: noteTitle.trim(),
      content: `# ${noteTitle}\n\n*Captured from: ${selectedBook?.title}*\n\n${noteContent}`,
      paperType: 'grid',
      tags: ['Textbook Excerpt'],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    await db.notes.add(newNote);
    setNoteCreatedMsg(true);
    setNoteTitle('');
    setNoteContent('');
    setTimeout(() => setNoteCreatedMsg(false), 2500);
  };

  // Toggle bookmark on current page / chapter
  const handleToggleBookmark = async () => {
    if (!selectedBook) return;
    const page = selectedBook.currentPage || 1;
    const exists = selectedBook.bookmarks.includes(page);
    const updatedBookmarks = exists
      ? selectedBook.bookmarks.filter((p) => p !== page)
      : [...selectedBook.bookmarks, page].sort((a, b) => a - b);

    await updateBookProgressState(selectedBook.id, { bookmarks: updatedBookmarks });
  };

  // Jump to bookmark or chapter/page
  const handleJumpToPageOrChapter = async (targetPage: number, scrollRatio?: number) => {
    if (!selectedBook) return;
    const effectiveTotal =
      selectedBook.type === 'md' || selectedBook.type === 'txt'
        ? Math.max(1, textBookPages.length)
        : Math.max(1, selectedBook.totalPages);
    const clampedPage = Math.min(Math.max(1, targetPage), effectiveTotal);

    if (selectedBook.type === 'epub') {
      const pct = Math.round((clampedPage / effectiveTotal) * 100);
      await updateBookProgressState(selectedBook.id, {
        currentPage: clampedPage,
        totalPages: effectiveTotal,
        progress: pct,
        lastScrollRatio: scrollRatio ?? 0,
      });
      if (booksNavMode === 'floating') {
        if (contentAreaRef.current) contentAreaRef.current.scrollTop = 0;
      } else if (booksNavMode === 'horizontal') {
        const chEl = epubChapterRefs.current.get(clampedPage - 1);
        const strip = epubHorizontalStripRef.current;
        if (chEl && strip) {
          epubProgrammaticScrollRef.current = Date.now();
          const targetLeft = Math.max(
            0,
            chEl.offsetLeft - Math.max(0, (strip.clientWidth - chEl.offsetWidth) / 2)
          );
          strip.scrollTo({ left: targetLeft, behavior: 'smooth' });
        }
      } else {
        const chEl = epubChapterRefs.current.get(clampedPage - 1);
        const area = contentAreaRef.current;
        if (chEl && area) {
          epubProgrammaticScrollRef.current = Date.now();
          const aRect = area.getBoundingClientRect();
          const eRect = chEl.getBoundingClientRect();
          const targetTop = Math.max(0, area.scrollTop + (eRect.top - aRect.top) - 16);
          area.scrollTo({ top: targetTop, behavior: 'smooth' });
        }
      }
    } else if (selectedBook.type === 'pdf') {
      const pct = Math.round((clampedPage / effectiveTotal) * 100);
      await updateBookProgressState(selectedBook.id, {
        currentPage: clampedPage,
        progress: pct,
      });
    } else {
      const pct = Math.round((clampedPage / effectiveTotal) * 100);
      const ratio =
        scrollRatio !== undefined
          ? scrollRatio
          : effectiveTotal > 1
          ? (clampedPage - 1) / (effectiveTotal - 1)
          : 0;
      await updateBookProgressState(selectedBook.id, {
        currentPage: clampedPage,
        totalPages: effectiveTotal,
        progress: pct,
        lastScrollRatio: ratio,
      });
      if (booksNavMode === 'floating') {
        if (contentAreaRef.current) contentAreaRef.current.scrollTop = 0;
      } else if (booksNavMode === 'horizontal') {
        const secEl = textSectionRefs.current.get(clampedPage - 1);
        const strip = textHorizontalStripRef.current;
        if (secEl && strip) {
          textProgrammaticScrollRef.current = Date.now();
          const targetLeft = Math.max(
            0,
            secEl.offsetLeft - Math.max(0, (strip.clientWidth - secEl.offsetWidth) / 2)
          );
          strip.scrollTo({ left: targetLeft, behavior: 'smooth' });
        }
      } else {
        const secEl = textSectionRefs.current.get(clampedPage - 1);
        const area = contentAreaRef.current;
        if (secEl && area) {
          textProgrammaticScrollRef.current = Date.now();
          const aRect = area.getBoundingClientRect();
          const eRect = secEl.getBoundingClientRect();
          const targetTop = Math.max(0, area.scrollTop + (eRect.top - aRect.top) - 16);
          area.scrollTo({ top: targetTop, behavior: 'smooth' });
        } else if (area) {
          const maxScroll = Math.max(0, area.scrollHeight - area.clientHeight);
          area.scrollTo({ top: Math.round(maxScroll * ratio), behavior: 'smooth' });
        }
      }
    }
  };

  // Handle EPUB internal link clicks
  const handleEpubContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!parsedEpub || !selectedBook) return;
    const anchor = (e.target as HTMLElement).closest('[data-epub-href]');
    if (!anchor) return;
    const rawHref = anchor.getAttribute('data-epub-href') || '';
    const [filePart] = rawHref.split('#');
    if (!filePart) return;
    const matchIdx = parsedEpub.chapters.findIndex(
      (ch) => ch.href.endsWith(filePart) || filePart.endsWith(ch.href)
    );
    if (matchIdx >= 0) {
      e.preventDefault();
      handleJumpToPageOrChapter(matchIdx + 1, 0);
    }
  };

  // Track automatic reading progress on vertical scroll (.txt, .md, .epub)
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (!selectedBook || selectedBook.type === 'pdf') return;
    if (booksNavMode === 'horizontal') return;
    const target = e.currentTarget;
    const maxScroll = Math.max(1, target.scrollHeight - target.clientHeight);
    const ratio = Math.min(1, Math.max(0, target.scrollTop / maxScroll));

    if (selectedBook.type === 'epub') {
      const totalCh = Math.max(1, parsedEpub?.chapters.length || selectedBook.totalPages || 1);
      if (booksNavMode === 'vertical') {
        if (Date.now() - epubProgrammaticScrollRef.current < 450) return;
        const aRect = target.getBoundingClientRect();
        const readingLineY = aRect.top + aRect.height * 0.3;
        let bestIdx = Math.max(0, (selectedBook.currentPage || 1) - 1);
        let bestDist = Infinity;
        epubChapterRefs.current.forEach((el, idx) => {
          const r = el.getBoundingClientRect();
          const dist = Math.abs(r.top - readingLineY);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = idx;
          }
        });
        const nextCh = Math.min(totalCh, bestIdx + 1);
        const pct = Math.round((nextCh / totalCh) * 100);
        if (nextCh !== selectedBook.currentPage || Math.abs(selectedBook.progress - pct) >= 2) {
          updateBookProgressState(selectedBook.id, {
            currentPage: nextCh,
            totalPages: totalCh,
            progress: pct,
            lastScrollRatio: ratio,
          });
        }
        return;
      }

      const currCh = Math.min(totalCh, Math.max(1, selectedBook.currentPage || 1));
      const overallPct = Math.round((((currCh - 1) + ratio) / totalCh) * 100);
      if (
        Math.abs(selectedBook.progress - overallPct) >= 2 ||
        Math.abs((selectedBook.lastScrollRatio || 0) - ratio) >= 0.08
      ) {
        updateBookProgressState(selectedBook.id, {
          progress: overallPct,
          lastScrollRatio: ratio,
        });
      }
      return;
    }

    // Markdown / Plain Text in vertical mode
    if (booksNavMode === 'vertical') {
      if (Date.now() - textProgrammaticScrollRef.current < 450) return;
      const total = Math.max(1, textBookPages.length);
      const aRect = target.getBoundingClientRect();
      const readingLineY = aRect.top + aRect.height * 0.3;
      let bestIdx = Math.max(0, (selectedBook.currentPage || 1) - 1);
      let bestDist = Infinity;
      textSectionRefs.current.forEach((el, idx) => {
        const r = el.getBoundingClientRect();
        const dist = Math.abs(r.top - readingLineY);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      });
      const computedPage = Math.min(total, bestIdx + 1);
      const scrollProgress = Math.round(ratio * 100);
      if (
        Math.abs(selectedBook.progress - scrollProgress) >= 2 ||
        computedPage !== selectedBook.currentPage
      ) {
        updateBookProgressState(selectedBook.id, {
          progress: scrollProgress,
          currentPage: computedPage,
          totalPages: total,
          lastScrollRatio: ratio,
        });
      }
    }
  };

  // Text TOC for .md and .txt books
  const textTocItems = useMemo(() => {
    if (!selectedBook || (selectedBook.type !== 'md' && selectedBook.type !== 'txt')) {
      return [];
    }
    return extractTextToc(selectedBook.contentOrData, selectedBook.type);
  }, [selectedBook?.id, selectedBook?.type, selectedBook?.contentOrData]);

  // Paginated sections for .md and .txt books (enables Side Scroll, Scroll Down, & Floating Bar)
  const textBookPages = useMemo(() => {
    if (!selectedBook || (selectedBook.type !== 'md' && selectedBook.type !== 'txt')) {
      return [];
    }
    return splitTextBookIntoPages(selectedBook.contentOrData, selectedBook.type);
  }, [selectedBook?.id, selectedBook?.type, selectedBook?.contentOrData]);

  // Keep MD/TXT totalPages synced with paginated sections count
  useEffect(() => {
    if (!selectedBook || (selectedBook.type !== 'md' && selectedBook.type !== 'txt')) return;
    const total = Math.max(1, textBookPages.length);
    if (selectedBook.totalPages !== total) {
      updateBookProgressState(selectedBook.id, {
        totalPages: total,
        currentPage: Math.min(Math.max(1, selectedBook.currentPage || 1), total),
      });
    }
  }, [selectedBook?.id, selectedBook?.type, textBookPages.length]);

  // Align EPUB or MD/TXT scroll viewport cleanly whenever booksNavMode changes
  useEffect(() => {
    if (!selectedBook || selectedBook.type === 'pdf') return;
    if (selectedBook.type === 'epub' && epubLoading) return;
    const timer = window.setTimeout(() => {
      const idx = Math.max(0, (selectedBook.currentPage || 1) - 1);
      if (booksNavMode === 'floating') {
        if (contentAreaRef.current) contentAreaRef.current.scrollTop = 0;
        return;
      }
      if (selectedBook.type === 'epub') {
        const chEl = epubChapterRefs.current.get(idx);
        if (!chEl) return;
        epubProgrammaticScrollRef.current = Date.now();
        if (booksNavMode === 'horizontal' && epubHorizontalStripRef.current) {
          const strip = epubHorizontalStripRef.current;
          const targetLeft = Math.max(
            0,
            chEl.offsetLeft - Math.max(0, (strip.clientWidth - chEl.offsetWidth) / 2)
          );
          strip.scrollTo({ left: targetLeft, behavior: 'auto' });
        } else if (booksNavMode === 'vertical' && contentAreaRef.current) {
          const area = contentAreaRef.current;
          const aRect = area.getBoundingClientRect();
          const eRect = chEl.getBoundingClientRect();
          area.scrollTo({
            top: Math.max(0, area.scrollTop + (eRect.top - aRect.top) - 16),
            behavior: 'auto',
          });
        }
      } else {
        const secEl = textSectionRefs.current.get(idx);
        if (!secEl) return;
        textProgrammaticScrollRef.current = Date.now();
        if (booksNavMode === 'horizontal' && textHorizontalStripRef.current) {
          const strip = textHorizontalStripRef.current;
          const targetLeft = Math.max(
            0,
            secEl.offsetLeft - Math.max(0, (strip.clientWidth - secEl.offsetWidth) / 2)
          );
          strip.scrollTo({ left: targetLeft, behavior: 'auto' });
        } else if (booksNavMode === 'vertical' && contentAreaRef.current) {
          const area = contentAreaRef.current;
          const aRect = area.getBoundingClientRect();
          const eRect = secEl.getBoundingClientRect();
          area.scrollTo({
            top: Math.max(0, area.scrollTop + (eRect.top - aRect.top) - 16),
            behavior: 'auto',
          });
        }
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [booksNavMode, selectedBook?.id, selectedBook?.type, epubLoading]);

  const activeTextPageIdx = useMemo(() => {
    if (textBookPages.length === 0 || !selectedBook) return 0;
    return Math.min(
      Math.max(0, (selectedBook.currentPage || 1) - 1),
      textBookPages.length - 1
    );
  }, [textBookPages.length, selectedBook?.currentPage]);

  const activeEpubChapterIdx = useMemo(() => {
    if (!parsedEpub || !selectedBook) return 0;
    return Math.min(
      Math.max(0, (selectedBook.currentPage || 1) - 1),
      Math.max(0, parsedEpub.chapters.length - 1)
    );
  }, [parsedEpub, selectedBook?.currentPage]);

  const activeEpubChapter = parsedEpub?.chapters[activeEpubChapterIdx] || null;
  const isCurrentBookmarked = Boolean(
    selectedBook && selectedBook.bookmarks.includes(selectedBook.currentPage || 1)
  );

  const surfaceThemeClass =
    readerTheme === 'light'
      ? 'reader-light'
      : readerTheme === 'sepia'
      ? 'reader-sepia'
      : 'reader-dark';

  return (
    <div className="flex h-full w-full bg-oled-bg text-oled-text overflow-hidden select-none relative">
      {/* Study / Import Notification Toast (visible even when no book is open) */}
      {studyToast && (
        <div
          className={`absolute top-4 right-6 z-50 flex items-center gap-3 px-4 py-2.5 rounded-2xl border shadow-2xl text-xs animate-in fade-in slide-in-from-top-2 max-w-[90vw] ${
            studyToast.kind === 'error'
              ? 'bg-red-950/95 border-red-500/40 text-red-200'
              : 'bg-oled-panel border-brand-500/40 text-white'
          }`}
        >
          {studyToast.kind === 'error' ? (
            <X className="w-4 h-4 text-red-400 flex-shrink-0" />
          ) : (
            <Check className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          )}
          <span>{studyToast.message}</span>
          {studyToast.kind === 'card' && studyToast.targetId && onNavigateToCards && (
            <button
              type="button"
              onClick={() => onNavigateToCards(studyToast.targetId!)}
              className="px-2 py-0.5 rounded-lg bg-brand-500/20 text-brand-300 hover:bg-brand-500/30 font-semibold flex items-center gap-1"
            >
              <span>Open Cards</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          )}
          {studyToast.kind === 'feynman' &&
            studyToast.targetId &&
            onNavigateToFeynmanSession && (
              <button
                type="button"
                onClick={() => onNavigateToFeynmanSession(studyToast.targetId!)}
                className="px-2 py-0.5 rounded-lg bg-accent-500/20 text-accent-300 hover:bg-accent-500/30 font-semibold flex items-center gap-1"
              >
                <span>Open Feynman</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
          <button
            type="button"
            onClick={() => setStudyToast(null)}
            className="p-0.5 opacity-70 hover:opacity-100"
            aria-label="Dismiss toast"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Hidden book import input for browser fallback */}
      <input
        ref={bookImportInputRef}
        type="file"
        accept={IMPORT_FILE_ACCEPT}
        onChange={handleUploadFile}
        className="sr-only"
      />

      {/* Books Left Sidebar (slide-over drawer on phones < 640px, docked on sm:+) */}
      {isLibraryOpen && (
      <>
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-[1px] z-30 sm:hidden"
        onClick={() => setIsLibraryOpen(false)}
        aria-hidden="true"
      />
      <aside className="fixed inset-y-0 left-0 z-40 sm:static sm:z-auto w-[82vw] max-w-[300px] sm:w-72 bg-oled-panel border-r border-oled-border flex flex-col h-full flex-shrink-0 shadow-2xl sm:shadow-none">
        <div className="p-4 border-b border-oled-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-brand-400" />
            <h2 className="text-sm font-bold text-white">Digital Reader Hub</h2>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void triggerBookImport()}
              className="p-1.5 rounded-xl bg-brand-500/20 text-brand-300 hover:bg-brand-500/30 cursor-pointer transition"
              title="Import PDF, EPUB, TXT, or MD book"
              aria-label="Import PDF, EPUB, TXT, or MD book"
            >
              <Upload className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setIsLibraryOpen(false)}
              className="sm:hidden p-1.5 rounded-xl text-oled-muted hover:text-white hover:bg-oled-hover transition"
              aria-label="Close Library Drawer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Supported formats hint */}
        <div className="px-4 py-2 border-b border-oled-border text-[10px] text-oled-muted flex items-center justify-between">
          <span>Offline Library ({books.length})</span>
          <span className="font-mono text-zinc-400">.PDF • .EPUB • .MD • .TXT • .JSON • .CSV</span>
        </div>

        {/* Books List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {books.map((b) => {
            const isSelected = selectedBook?.id === b.id;
            return (
              <div
                key={b.id}
                onClick={() => {
                  scrollRestorePendingRef.current = true;
                  setSelectedBook(b);
                  if (typeof window !== 'undefined' && window.innerWidth < 640) {
                    setIsLibraryOpen(false);
                  }
                }}
                className={`group p-3 rounded-2xl border cursor-pointer transition ${
                  isSelected
                    ? 'bg-zinc-800 border-brand-500 shadow-md'
                    : 'bg-oled-card border-oled-border hover:border-zinc-600'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-white line-clamp-2 leading-snug">
                      {b.title}
                    </h4>
                    {b.author && (
                      <p className="text-[10px] text-oled-muted truncate mt-0.5">{b.author}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-0.5 flex-shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        exportBookFile(b);
                        showToast('highlight', `Exported "${b.title}.${b.type}".`);
                      }}
                      className="opacity-0 group-hover:opacity-100 p-1 text-zinc-500 hover:text-brand-400 transition"
                      title={`Export original .${b.type} file`}
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => handleDeleteBook(b.id, e)}
                      className="opacity-0 group-hover:opacity-100 p-1 text-zinc-500 hover:text-red-400 transition"
                      title="Delete book"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between mt-2.5 text-[10px] text-oled-muted">
                  <span
                    className={`uppercase font-mono font-semibold px-1.5 py-0.5 rounded border ${
                      b.type === 'epub'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : b.type === 'pdf'
                        ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                        : 'bg-zinc-900 border-oled-border text-zinc-300'
                    }`}
                  >
                    {b.type}
                  </span>
                  <span>
                    {b.type === 'epub' ? 'Ch ' : 'p.'}
                    {b.currentPage || 1}/{b.totalPages || 1} • {b.progress}%
                  </span>
                </div>

                {/* Mini progress bar */}
                <div className="w-full bg-zinc-900 h-1 rounded-full mt-1.5 overflow-hidden">
                  <div
                    className="bg-brand-500 h-full rounded-full transition-all"
                    style={{ width: `${b.progress}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </aside>
      </>
      )}

      {/* Main Reading View */}
      {selectedBook ? (
        <main className="flex-1 min-w-0 flex flex-col h-full overflow-hidden bg-oled-bg relative">
          {/* Top Reader Controls Header */}
          <header className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 md:px-6 py-2.5 bg-oled-panel border-b border-oled-border z-20">
            <div className="flex items-center gap-2 min-w-0">
              {/* Library Sidebar Toggle */}
              <button
                type="button"
                onClick={() => setIsLibraryOpen((prev) => !prev)}
                className={`p-1.5 rounded-xl border transition flex-shrink-0 ${
                  isLibraryOpen
                    ? 'bg-brand-500/20 border-brand-500 text-brand-300'
                    : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
                }`}
                title={isLibraryOpen ? 'Hide Library' : 'Show Library'}
                aria-label="Toggle Library Drawer"
              >
                {isLibraryOpen ? (
                  <PanelLeftClose className="w-4 h-4" />
                ) : (
                  <PanelLeftOpen className="w-4 h-4 text-brand-400" />
                )}
              </button>

              {/* TOC Toggle */}
              <button
                type="button"
                onClick={() => setIsTocOpen((prev) => !prev)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium transition ${
                  isTocOpen
                    ? 'bg-brand-500/20 border-brand-500 text-brand-300'
                    : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
                }`}
                title="Table of Contents"
              >
                <List className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">TOC</span>
              </button>

              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white truncate max-w-xs md:max-w-md">
                  {selectedBook.title}
                </h3>
                <div className="flex items-center gap-2 text-[11px] font-mono">
                  <span className="text-brand-400">{selectedBook.progress}% Read</span>
                  <span className="text-zinc-600">•</span>
                  <span className="text-oled-muted">
                    {selectedBook.type === 'epub' ? 'Chapter' : 'Page'}{' '}
                    {selectedBook.currentPage || 1} of {selectedBook.totalPages || 1}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Light / Sepia / Dark Book Mode Switcher */}
              <div
                className="flex items-center gap-0.5 bg-oled-card p-1 rounded-xl border border-oled-border"
                title="Book Reading Mode (Light / Sepia / Dark)"
              >
                <button
                  type="button"
                  onClick={() => handleSelectReaderTheme('light')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition border ${
                    readerTheme === 'light'
                      ? 'floating-nav-bar-light shadow-sm'
                      : 'border-transparent text-oled-muted hover:text-oled-text'
                  }`}
                  title="Light Mode for this book"
                >
                  <Sun className="w-3.5 h-3.5" />
                  <span>Light</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectReaderTheme('sepia')}
                  className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition border ${
                    readerTheme === 'sepia'
                      ? 'bg-[#e6d5b8] text-[#3d2e1e] border-[#c8b28c] shadow-sm'
                      : 'border-transparent text-oled-muted hover:text-oled-text'
                  }`}
                  title="Sepia Mode for this book"
                >
                  <Coffee className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Sepia</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectReaderTheme('dark')}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition border ${
                    readerTheme === 'dark'
                      ? 'floating-nav-bar-dark shadow-sm'
                      : 'border-transparent text-oled-muted hover:text-oled-text'
                  }`}
                  title="Dark Mode for this book"
                >
                  <Moon className="w-3.5 h-3.5" />
                  <span>Dark</span>
                </button>
              </div>

              {/* 3-Way Page Navigation Mode Switcher (PDF / EPUB / MD / TXT) */}
              <div
                className="flex items-center gap-0.5 bg-oled-card p-1 rounded-xl border border-oled-border"
                title="Page Navigation Mode (Side Scrolling, Scroll Down, or Floating Bar)"
              >
                {(
                  [
                    { id: 'horizontal', label: 'Side', icon: ArrowLeftRight, title: 'Side Scrolling (Swipe left & right)' },
                    { id: 'vertical', label: 'Scroll', icon: ArrowUpDown, title: 'Scroll Down (Continuous up/down)' },
                    { id: 'floating', label: 'Bar', icon: PanelTop, title: 'Floating Top Bar (Back / Forward)' },
                  ] as const
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = booksNavMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSetBooksNavMode(opt.id)}
                      className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
                        active
                          ? 'bg-brand-500 text-white shadow-sm'
                          : 'text-oled-muted hover:text-oled-text'
                      }`}
                      title={opt.title}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Font scaling control */}
              <div className="hidden sm:flex items-center gap-1.5 bg-oled-card px-2.5 py-1 rounded-xl border border-oled-border text-xs text-oled-muted">
                <Type className="w-3.5 h-3.5" />
                <button
                  type="button"
                  onClick={() => setFontSize((s) => Math.max(12, s - 2))}
                  className="px-1.5 hover:text-white"
                  title="Decrease font / zoom size"
                >
                  A-
                </button>
                <span className="font-mono text-zinc-300">{fontSize}px</span>
                <button
                  type="button"
                  onClick={() => setFontSize((s) => Math.min(28, s + 2))}
                  className="px-1.5 hover:text-white"
                  title="Increase font / zoom size"
                >
                  A+
                </button>
              </div>

              {/* Bookmark toggle */}
              <button
                type="button"
                onClick={handleToggleBookmark}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition ${
                  isCurrentBookmarked
                    ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                    : 'bg-oled-card border-oled-border hover:bg-oled-hover text-amber-400'
                }`}
                title={isCurrentBookmarked ? 'Remove bookmark' : 'Bookmark current page/chapter'}
              >
                <Bookmark
                  className={`w-4 h-4 ${isCurrentBookmarked ? 'fill-amber-400' : 'fill-amber-400/20'}`}
                />
                <span className="hidden sm:inline">
                  {isCurrentBookmarked ? 'Bookmarked' : 'Bookmark'}
                </span>
              </button>

              {/* Export Book, Highlights, or All Books Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsBookExportOpen((prev) => !prev)}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium transition ${
                    isBookExportOpen
                      ? 'bg-brand-500/20 border-brand-500 text-brand-300'
                      : 'bg-oled-card border-oled-border hover:bg-oled-hover text-zinc-200 hover:text-white'
                  }`}
                  title="Export book file, highlights, or full library"
                >
                  <Download className="w-3.5 h-3.5 text-brand-400" />
                  <span className="hidden lg:inline">Export</span>
                </button>
                {isBookExportOpen && (
                  <div className="absolute right-0 top-10 w-56 bg-oled-panel border border-oled-border rounded-xl shadow-2xl p-1.5 z-50 text-xs">
                    <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-oled-muted border-b border-oled-border mb-1">
                      Export Books
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIsBookExportOpen(false);
                        void exportBookFile(selectedBook);
                        showToast('highlight', `Exported "${selectedBook.title}.${selectedBook.type}".`);
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:bg-oled-hover transition text-left"
                    >
                      <span>Current Book File</span>
                      <span className="text-[10px] font-mono text-oled-muted uppercase">.{selectedBook.type}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsBookExportOpen(false);
                        void exportBookHighlights(selectedBook, 'md');
                        showToast('highlight', 'Exported highlights & bookmarks (.md).');
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:bg-oled-hover transition text-left"
                    >
                      <span>Highlights &amp; Marks</span>
                      <span className="text-[10px] font-mono text-oled-muted">.md</span>
                    </button>
                    <div className="my-1 border-t border-oled-border" />
                    <button
                      type="button"
                      onClick={async () => {
                        setIsBookExportOpen(false);
                        try {
                          const res = await exportAllBooksAsZip();
                          if (!res.cancelled) {
                            showToast('highlight', `Exported all ${res.count} books & highlights (.zip).`);
                          }
                        } catch (err) {
                          showToast('error', `Export failed: ${(err as Error).message}`);
                        }
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-amber-300 hover:bg-oled-hover transition text-left font-medium"
                    >
                      <span className="flex items-center gap-1.5">
                        <Archive className="w-3.5 h-3.5 text-amber-400" />
                        <span>All Books Library</span>
                      </span>
                      <span className="text-[10px] font-mono text-oled-muted">.zip</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Send Current PDF Page to S-Pen Canvas for Direct Stylus Annotation */}
              {selectedBook.type === 'pdf' && (
                <button
                  type="button"
                  disabled={isSendingToCanvas}
                  onClick={() => void handleSendCurrentPdfPageToCanvas()}
                  data-testid="send_pdf_page_to_canvas_button"
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-accent-500/20 border border-accent-500/45 hover:bg-accent-500/30 text-accent-200 text-xs font-semibold transition disabled:opacity-50"
                  title="Render current PDF page as an S-Pen Canvas background for direct annotation"
                >
                  {isSendingToCanvas ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <PenTool className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden lg:inline">
                    {isSendingToCanvas ? 'Rendering...' : 'Send Page to Canvas'}
                  </span>
                </button>
              )}

              {/* Voice Notes for Current Page */}
              {(() => {
                const allVoiceNotes = selectedBook.voiceNotes || [];
                const currentPageVoiceCount = allVoiceNotes.filter(
                  (v) => v.page === (selectedBook.currentPage || 1)
                ).length;
                return (
                  <button
                    type="button"
                    onClick={() => setIsVoiceNotesOpen((prev) => !prev)}
                    data-testid="book_voice_notes_button"
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium transition ${
                      isVoiceNotesOpen || currentPageVoiceCount > 0
                        ? 'bg-rose-500/20 border-rose-500/45 text-rose-300'
                        : 'bg-oled-card border-oled-border hover:bg-oled-hover text-zinc-200 hover:text-white'
                    }`}
                    title="Attach or play voice-note annotations on this page"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span className="hidden lg:inline">Voice Note</span>
                    {allVoiceNotes.length > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-rose-500/30 text-[10px] font-mono font-bold">
                        {currentPageVoiceCount > 0 ? currentPageVoiceCount : allVoiceNotes.length}
                      </span>
                    )}
                  </button>
                );
              })()}

              {/* Screen Orientation Toggle */}
              <OrientationToggleButton compact />

              {/* Side capture drawer trigger */}
              <button
                type="button"
                onClick={() => setIsDrawerOpen(!isDrawerOpen)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition ${
                  isDrawerOpen
                    ? 'bg-brand-500 text-white shadow-sm'
                    : 'bg-zinc-800 text-zinc-300 hover:text-white border border-oled-border'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Quick Capture</span>
              </button>
            </div>
          </header>

          {/* Expandable Book Page Voice Notes Panel */}
          {isVoiceNotesOpen && (() => {
            const currentPageNum = selectedBook.currentPage || 1;
            const unitLabel = selectedBook.type === 'epub' ? 'Chapter' : 'Page';
            const allVoiceNotes = selectedBook.voiceNotes || [];
            const pageVoiceNotes = allVoiceNotes.filter((v) => v.page === currentPageNum);
            const visibleNotes = voiceNotesScope === 'page' ? pageVoiceNotes : allVoiceNotes;

            return (
              <div className="px-4 py-3 bg-oled-panel/95 border-b border-oled-border z-20 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-rose-300 flex items-center gap-1.5">
                      <Mic className="w-3.5 h-3.5" />
                      <span>
                        Voice Annotations · {unitLabel} {currentPageNum}
                      </span>
                    </span>
                    <div className="flex items-center gap-1 bg-oled-card p-0.5 rounded-lg border border-oled-border text-[10px]">
                      <button
                        type="button"
                        onClick={() => setVoiceNotesScope('page')}
                        className={`px-2 py-0.5 rounded-md font-semibold transition ${
                          voiceNotesScope === 'page'
                            ? 'bg-brand-500 text-white'
                            : 'text-oled-muted hover:text-white'
                        }`}
                      >
                        This {unitLabel} ({pageVoiceNotes.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setVoiceNotesScope('all')}
                        className={`px-2 py-0.5 rounded-md font-semibold transition ${
                          voiceNotesScope === 'all'
                            ? 'bg-brand-500 text-white'
                            : 'text-oled-muted hover:text-white'
                        }`}
                      >
                        All ({allVoiceNotes.length})
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <AudioCaptureControl
                      compact
                      defaultLabel={`${selectedBook.title.slice(0, 20)} · ${
                        selectedBook.type === 'epub' ? 'Ch' : 'p.'
                      }${currentPageNum}`}
                      onCaptured={(rec) => {
                        void handleAttachBookVoiceNote(rec.id, rec.name);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setIsVoiceNotesOpen(false)}
                      className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover"
                      aria-label="Close voice notes"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {visibleNotes.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                    {visibleNotes.map((vn) => (
                      <div
                        key={vn.id}
                        className="rounded-xl bg-oled-card/80 border border-oled-border p-2 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] text-oled-muted px-1">
                          <button
                            type="button"
                            onClick={() => handleJumpToPageOrChapter(vn.page)}
                            className="font-mono font-semibold text-brand-300 hover:underline"
                          >
                            {unitLabel} {vn.page}
                          </button>
                          <span>{new Date(vn.createdAt).toLocaleDateString()}</span>
                        </div>
                        <InlineAudioPlayer
                          mediaId={vn.mediaId}
                          label={vn.label}
                          compact
                          onDelete={() => void handleDeleteBookVoiceNote(vn.id)}
                          className="!my-0"
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-oled-muted">
                    No voice notes attached to {unitLabel} {currentPageNum} yet. Record or upload an
                    audio clip to annotate this page.
                  </p>
                )}
              </div>
            );
          })()}

          {/* Reader Body + Optional TOC + Side Capture Drawer */}
          <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden relative">
            {/* Table of Contents Slide-In Drawer */}
            {isTocOpen && (
              <aside className="absolute inset-y-0 left-0 sm:static w-[78vw] max-w-[270px] sm:w-64 bg-oled-panel border-r border-oled-border flex flex-col h-full z-30 flex-shrink-0 shadow-2xl sm:shadow-none animate-in slide-in-from-left duration-150">
                <div className="px-4 py-3 border-b border-oled-border flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-oled-muted flex items-center gap-1.5">
                    <List className="w-3.5 h-3.5 text-brand-400" />
                    Table of Contents
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsTocOpen(false)}
                    className="p-1 text-oled-muted hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-2 space-y-1">
                  {selectedBook.type === 'epub' &&
                    (parsedEpub?.toc || []).map((item) => {
                      const active = activeEpubChapterIdx === item.chapterIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            handleJumpToPageOrChapter(item.chapterIndex + 1, 0);
                          }}
                          style={{ paddingLeft: `${10 + item.depth * 12}px` }}
                          className={`w-full text-left pr-2.5 py-2 rounded-xl text-xs transition flex items-center justify-between gap-2 ${
                            active
                              ? 'bg-brand-500/20 text-brand-300 font-semibold'
                              : 'text-zinc-300 hover:bg-oled-hover hover:text-white'
                          }`}
                        >
                          <span className="truncate">{item.label}</span>
                          <span className="text-[10px] font-mono text-oled-muted">
                            {item.chapterIndex + 1}
                          </span>
                        </button>
                      );
                    })}

                  {selectedBook.type === 'pdf' &&
                    (pdfOutline.length > 0 ? (
                      pdfOutline.map((item) => {
                        const active = selectedBook.currentPage === item.pageNumber;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleJumpToPageOrChapter(item.pageNumber)}
                            style={{ paddingLeft: `${10 + item.depth * 12}px` }}
                            className={`w-full text-left pr-2.5 py-2 rounded-xl text-xs transition flex items-center justify-between gap-2 ${
                              active
                                ? 'bg-brand-500/20 text-brand-300 font-semibold'
                                : 'text-zinc-300 hover:bg-oled-hover hover:text-white'
                            }`}
                          >
                            <span className="truncate">{item.label}</span>
                            <span className="text-[10px] font-mono text-oled-muted">
                              p.{item.pageNumber}
                            </span>
                          </button>
                        );
                      })
                    ) : (() => {
                      const total = Math.max(1, selectedBook.totalPages);
                      const cur = Math.min(Math.max(1, selectedBook.currentPage || 1), total);
                      const windowRadius = 15;
                      const startPage = Math.max(1, cur - windowRadius);
                      const endPage = Math.min(total, cur + windowRadius);
                      const pageWindow: number[] = [];
                      for (let p = startPage; p <= endPage; p++) {
                        pageWindow.push(p);
                      }
                      return (
                        <div className="space-y-1">
                          {startPage > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                handleJumpToPageOrChapter(Math.max(1, startPage - windowRadius))
                              }
                              className="w-full text-center px-2 py-1.5 rounded-xl text-[11px] font-mono text-brand-300 bg-brand-500/10 hover:bg-brand-500/20 transition"
                            >
                              ↑ Earlier pages (1–{startPage - 1})
                            </button>
                          )}
                          {pageWindow.map((pageNum) => {
                            const active = cur === pageNum;
                            return (
                              <button
                                key={`pdf-p-${pageNum}`}
                                type="button"
                                onClick={() => handleJumpToPageOrChapter(pageNum)}
                                className={`w-full text-left px-3 py-1.5 rounded-xl text-xs transition flex items-center justify-between ${
                                  active
                                    ? 'bg-brand-500/20 text-brand-300 font-semibold'
                                    : 'text-zinc-300 hover:bg-oled-hover hover:text-white'
                                }`}
                              >
                                <span>Page {pageNum}</span>
                                {selectedBook.bookmarks.includes(pageNum) && (
                                  <Bookmark className="w-3 h-3 text-amber-400 fill-amber-400" />
                                )}
                              </button>
                            );
                          })}
                          {endPage < total && (
                            <button
                              type="button"
                              onClick={() =>
                                handleJumpToPageOrChapter(Math.min(total, endPage + windowRadius))
                              }
                              className="w-full text-center px-2 py-1.5 rounded-xl text-[11px] font-mono text-brand-300 bg-brand-500/10 hover:bg-brand-500/20 transition"
                            >
                              ↓ More pages ({endPage + 1}–{total})
                            </button>
                          )}
                        </div>
                      );
                    })())}

                  {(selectedBook.type === 'md' || selectedBook.type === 'txt') &&
                    textTocItems.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          const total = Math.max(1, selectedBook.totalPages);
                          const approxPage = Math.min(
                            total,
                            Math.max(1, Math.round(item.ratio * (total - 1)) + 1)
                          );
                          handleJumpToPageOrChapter(approxPage, item.ratio);
                        }}
                        style={{ paddingLeft: `${10 + item.depth * 12}px` }}
                        className="w-full text-left pr-2.5 py-2 rounded-xl text-xs text-zinc-300 hover:bg-oled-hover hover:text-white transition flex items-center justify-between gap-2"
                      >
                        <span className="truncate">{item.label}</span>
                        <span className="text-[10px] font-mono text-oled-muted">
                          {Math.round(item.ratio * 100)}%
                        </span>
                      </button>
                    ))}
                </div>
              </aside>
            )}

            {/* Main Reading Surface (PDF / EPUB / MD / TXT) */}
            <div
              ref={contentAreaRef}
              onScroll={handleScroll}
              onMouseUp={handleCaptureSelection}
              onTouchEnd={handleCaptureSelection}
              className={`ebook-reader-surface ${surfaceThemeClass} flex-1 min-w-0 h-full overflow-y-auto ${
                selectedBook.type === 'pdf' ? 'overflow-x-auto' : 'overflow-x-hidden'
              } p-4 sm:p-6 md:p-10 transition-colors duration-200 selection:bg-brand-500/40 select-text`}
              style={{
                fontSize: `${fontSize}px`,
                WebkitOverflowScrolling: 'touch',
                overflowAnchor: 'none',
              }}
            >
              <div
                className={
                  booksNavMode === 'horizontal'
                    ? 'w-full min-w-0 max-w-5xl mx-auto'
                    : 'w-full min-w-0 max-w-3xl mx-auto'
                }
              >
                {/* 1. PDF Reader */}
                {selectedBook.type === 'pdf' && (
                  <PdfReaderView
                    bookId={selectedBook.id}
                    title={selectedBook.title}
                    contentOrData={selectedBook.contentOrData}
                    blobId={selectedBook.blobId}
                    currentPage={selectedBook.currentPage || 1}
                    readerTheme={readerTheme}
                    fontSize={fontSize}
                    navMode={booksNavMode}
                    onPageChange={(page, total) => {
                      const pct = Math.round((page / Math.max(1, total)) * 100);
                      updateBookProgressState(selectedBook.id, {
                        currentPage: page,
                        totalPages: total,
                        progress: pct,
                      });
                    }}
                    onOutlineLoaded={setPdfOutline}
                    onSelectionCapture={handleCaptureSelection}
                  />
                )}

                {/* 2. EPUB Reader (Supports Side Scrolling, Scroll Down, & Floating Top Bar) */}
                {selectedBook.type === 'epub' && (
                  <div className="space-y-4 relative">
                    {epubLoading ? (
                      <div className="py-24 flex flex-col items-center gap-3 text-xs opacity-70">
                        <RefreshCw className="w-6 h-6 animate-spin text-brand-400" />
                        <span>Unpacking EPUB chapters...</span>
                      </div>
                    ) : epubError ? (
                      <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs text-red-400">
                        {epubError}
                      </div>
                    ) : parsedEpub && parsedEpub.chapters.length > 0 ? (
                      booksNavMode === 'floating' ? (
                        <>
                          {/* Mode 3: Adaptive High-Contrast Floating Top Bar (White on dark bg, Black on light bg) */}
                          <div className="sticky top-2 z-30 flex justify-center pointer-events-none">
                            <div
                              className={`pointer-events-auto inline-flex items-center gap-2 px-3 py-1.5 rounded-full backdrop-blur-md border text-xs shadow-2xl select-none ${
                                readerTheme === 'dark'
                                  ? 'floating-nav-bar-light'
                                  : 'floating-nav-bar-dark'
                              }`}
                            >
                              <button
                                type="button"
                                disabled={activeEpubChapterIdx <= 0}
                                onClick={() =>
                                  handleJumpToPageOrChapter(activeEpubChapterIdx, 0)
                                }
                                className="flex items-center gap-0.5 px-2.5 py-1 rounded-full disabled:opacity-35 font-semibold transition"
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                                <span>Back</span>
                              </button>
                              <span className="px-2.5 border-x nav-bar-divider font-mono text-[11px] font-semibold">
                                Ch {activeEpubChapterIdx + 1} / {parsedEpub.chapters.length}
                              </span>
                              <button
                                type="button"
                                disabled={activeEpubChapterIdx >= parsedEpub.chapters.length - 1}
                                onClick={() =>
                                  handleJumpToPageOrChapter(activeEpubChapterIdx + 2, 0)
                                }
                                className="flex items-center gap-0.5 px-2.5 py-1 rounded-full disabled:opacity-35 font-semibold transition"
                              >
                                <span>Forward</span>
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {activeEpubChapter && (
                            <>
                              <div className="pb-4 border-b border-current/15 flex items-center justify-between gap-3">
                                <div>
                                  <span className="text-[11px] uppercase tracking-wider font-mono opacity-60 block">
                                    Chapter {activeEpubChapterIdx + 1} of{' '}
                                    {parsedEpub.chapters.length}
                                  </span>
                                  <h1 className="text-xl font-bold mt-0.5">
                                    {activeEpubChapter.title}
                                  </h1>
                                </div>
                              </div>
                              <article
                                onClick={handleEpubContainerClick}
                                className="epub-prose leading-relaxed font-serif"
                                dangerouslySetInnerHTML={{ __html: activeEpubChapter.html }}
                              />
                            </>
                          )}
                        </>
                      ) : booksNavMode === 'horizontal' ? (
                        <div className="space-y-3">
                          {/* Adaptive High-Contrast Side-Scrolling Indicator */}
                          {parsedEpub.chapters.length > 1 && (
                            <div className="flex justify-center">
                              <div
                                className={`inline-flex items-center gap-2 px-3 py-1 rounded-full border text-[11px] font-semibold shadow-md select-none ${
                                  readerTheme === 'dark'
                                    ? 'floating-nav-bar-light'
                                    : 'floating-nav-bar-dark'
                                }`}
                              >
                                <button
                                  type="button"
                                  disabled={activeEpubChapterIdx <= 0}
                                  onClick={() =>
                                    handleJumpToPageOrChapter(activeEpubChapterIdx, 0)
                                  }
                                  className="p-0.5 rounded disabled:opacity-30 transition"
                                >
                                  <ChevronLeft className="w-3.5 h-3.5" />
                                </button>
                                <span className="font-mono">
                                  Side Scroll · Ch {activeEpubChapterIdx + 1} /{' '}
                                  {parsedEpub.chapters.length}
                                </span>
                                <button
                                  type="button"
                                  disabled={activeEpubChapterIdx >= parsedEpub.chapters.length - 1}
                                  onClick={() =>
                                    handleJumpToPageOrChapter(activeEpubChapterIdx + 2, 0)
                                  }
                                  className="p-0.5 rounded disabled:opacity-30 transition"
                                >
                                  <ChevronRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}

                          <div
                            ref={epubHorizontalStripRef}
                            onScroll={() => {
                              if (Date.now() - epubProgrammaticScrollRef.current < 450) return;
                              const strip = epubHorizontalStripRef.current;
                              if (!strip || !selectedBook) return;
                              const stripRect = strip.getBoundingClientRect();
                              const cx = stripRect.left + stripRect.width / 2;
                              let bestIdx = activeEpubChapterIdx;
                              let bestDist = Infinity;
                              epubChapterRefs.current.forEach((el, idx) => {
                                const r = el.getBoundingClientRect();
                                const d = Math.abs(r.left + r.width / 2 - cx);
                                if (d < bestDist) {
                                  bestDist = d;
                                  bestIdx = idx;
                                }
                              });
                              if (bestIdx + 1 !== (selectedBook.currentPage || 1)) {
                                const total = parsedEpub.chapters.length;
                                updateBookProgressState(selectedBook.id, {
                                  currentPage: bestIdx + 1,
                                  totalPages: total,
                                  progress: Math.round(((bestIdx + 1) / total) * 100),
                                });
                              }
                            }}
                            onWheel={(e) => {
                              const strip = epubHorizontalStripRef.current;
                              if (!strip || parsedEpub.chapters.length <= 1) return;
                              if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && Math.abs(e.deltaY) > 0) {
                                const slide = (e.target as HTMLElement | null)?.closest(
                                  '[data-epub-slide]'
                                ) as HTMLElement | null;
                                const slideCanScrollY = slide
                                  ? slide.scrollHeight > slide.clientHeight + 6
                                  : false;
                                const atTop = !slide || slide.scrollTop <= 0;
                                const atBottom =
                                  !slide || slide.scrollTop + slide.clientHeight >= slide.scrollHeight - 4;
                                if (!slideCanScrollY || (e.deltaY < 0 && atTop) || (e.deltaY > 0 && atBottom)) {
                                  const canLeft = strip.scrollLeft > 0;
                                  const canRight =
                                    strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2;
                                  if ((e.deltaY < 0 && canLeft) || (e.deltaY > 0 && canRight)) {
                                    strip.scrollLeft += e.deltaY;
                                  }
                                }
                              }
                            }}
                            style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-x pan-y' }}
                            className="w-full min-w-0 flex flex-row overflow-x-auto overflow-y-hidden snap-x snap-mandatory overscroll-x-contain gap-6 pb-4"
                          >
                            {parsedEpub.chapters.map((ch, idx) => (
                              <div
                                key={`epub-h-${ch.id}-${idx}`}
                                data-epub-slide="true"
                                ref={(el) => {
                                  if (el) epubChapterRefs.current.set(idx, el);
                                  else epubChapterRefs.current.delete(idx);
                                }}
                                className="w-full flex-shrink-0 snap-center px-2 sm:px-6 max-h-[calc(100vh-14rem)] overflow-y-auto"
                              >
                                <div className="max-w-3xl mx-auto">
                                  <div className="pb-4 mb-5 border-b border-current/15">
                                    <span className="text-[11px] uppercase tracking-wider font-mono opacity-60 block">
                                      Chapter {idx + 1} of {parsedEpub.chapters.length}
                                    </span>
                                    <h1 className="text-xl font-bold mt-0.5">{ch.title}</h1>
                                  </div>
                                  <article
                                    onClick={handleEpubContainerClick}
                                    className="epub-prose leading-relaxed font-serif"
                                    dangerouslySetInnerHTML={{ __html: ch.html }}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        /* Mode 2: Continuous Scroll Down */
                        <div className="space-y-12 pb-12">
                          {parsedEpub.chapters.map((ch, idx) => (
                            <section
                              key={`epub-v-${ch.id}-${idx}`}
                              ref={(el) => {
                                if (el) epubChapterRefs.current.set(idx, el as HTMLDivElement);
                                else epubChapterRefs.current.delete(idx);
                              }}
                              className="pb-8 border-b border-current/15 last:border-b-0"
                            >
                              <div className="pb-4 mb-5 border-b border-current/10">
                                <span className="text-[11px] uppercase tracking-wider font-mono opacity-60 block">
                                  Chapter {idx + 1} of {parsedEpub.chapters.length}
                                </span>
                                <h1 className="text-xl font-bold mt-0.5">{ch.title}</h1>
                              </div>
                              <article
                                onClick={handleEpubContainerClick}
                                className="epub-prose leading-relaxed font-serif"
                                dangerouslySetInnerHTML={{ __html: ch.html }}
                              />
                            </section>
                          ))}
                        </div>
                      )
                    ) : (
                      <p className="text-xs opacity-60">No readable chapters found in EPUB.</p>
                    )}
                  </div>
                )}

                {/* 3 & 4. Markdown / Plain Text Reader (Supports Side Scrolling, Scroll Down, & Floating Top Bar) */}
                {(selectedBook.type === 'md' || selectedBook.type === 'txt') && (
                  <div className="space-y-4 relative w-full min-w-0">
                    {booksNavMode === 'floating' ? (
                      <>
                        {/* Mode 3: Adaptive High-Contrast Floating Top Bar */}
                        <div className="sticky top-2 z-30 flex justify-center pointer-events-none">
                          <div
                            className={`pointer-events-auto inline-flex items-center gap-2 px-3 py-1.5 rounded-full backdrop-blur-md border text-xs shadow-2xl select-none ${
                              readerTheme === 'dark'
                                ? 'floating-nav-bar-light'
                                : 'floating-nav-bar-dark'
                            }`}
                          >
                            <button
                              type="button"
                              disabled={activeTextPageIdx <= 0}
                              onClick={() => handleJumpToPageOrChapter(activeTextPageIdx, 0)}
                              className="flex items-center gap-0.5 px-2.5 py-1 rounded-full disabled:opacity-35 font-semibold transition"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                              <span>Back</span>
                            </button>
                            <span className="px-2.5 border-x nav-bar-divider font-mono text-[11px] font-semibold">
                              Page {activeTextPageIdx + 1} / {Math.max(1, textBookPages.length)}
                            </span>
                            <button
                              type="button"
                              disabled={activeTextPageIdx >= textBookPages.length - 1}
                              onClick={() => handleJumpToPageOrChapter(activeTextPageIdx + 2, 0)}
                              className="flex items-center gap-0.5 px-2.5 py-1 rounded-full disabled:opacity-35 font-semibold transition"
                            >
                              <span>Forward</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {textBookPages[activeTextPageIdx] && (
                          selectedBook.type === 'md' ? (
                            <article className="leading-relaxed font-sans">
                              <MarkdownWithMath content={textBookPages[activeTextPageIdx].content} />
                            </article>
                          ) : (
                            <article className="leading-relaxed font-serif space-y-5">
                              {formatPlainTextParagraphs(textBookPages[activeTextPageIdx].content).map(
                                (para, idx) => (
                                  <p key={idx} className="leading-[1.8] whitespace-pre-wrap">
                                    {para}
                                  </p>
                                )
                              )}
                            </article>
                          )
                        )}
                      </>
                    ) : booksNavMode === 'horizontal' ? (
                      <div className="space-y-3 w-full min-w-0">
                        {textBookPages.length > 1 && (
                          <div className="flex justify-center">
                            <div
                              className={`inline-flex items-center gap-2 px-3 py-1 rounded-full border text-[11px] font-semibold shadow-md select-none ${
                                readerTheme === 'dark'
                                  ? 'floating-nav-bar-light'
                                  : 'floating-nav-bar-dark'
                              }`}
                            >
                              <button
                                type="button"
                                disabled={activeTextPageIdx <= 0}
                                onClick={() => handleJumpToPageOrChapter(activeTextPageIdx, 0)}
                                className="p-0.5 rounded disabled:opacity-30 transition"
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                              </button>
                              <span className="font-mono">
                                Side Scroll · Page {activeTextPageIdx + 1} / {textBookPages.length}
                              </span>
                              <button
                                type="button"
                                disabled={activeTextPageIdx >= textBookPages.length - 1}
                                onClick={() => handleJumpToPageOrChapter(activeTextPageIdx + 2, 0)}
                                className="p-0.5 rounded disabled:opacity-30 transition"
                              >
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        )}

                        <div
                          ref={textHorizontalStripRef}
                          onScroll={() => {
                            if (Date.now() - textProgrammaticScrollRef.current < 450) return;
                            const strip = textHorizontalStripRef.current;
                            if (!strip || !selectedBook) return;
                            const stripRect = strip.getBoundingClientRect();
                            const cx = stripRect.left + stripRect.width / 2;
                            let bestIdx = activeTextPageIdx;
                            let bestDist = Infinity;
                            textSectionRefs.current.forEach((el, idx) => {
                              const r = el.getBoundingClientRect();
                              const d = Math.abs(r.left + r.width / 2 - cx);
                              if (d < bestDist) {
                                bestDist = d;
                                bestIdx = idx;
                              }
                            });
                            if (bestIdx + 1 !== (selectedBook.currentPage || 1)) {
                              const total = Math.max(1, textBookPages.length);
                              updateBookProgressState(selectedBook.id, {
                                currentPage: bestIdx + 1,
                                totalPages: total,
                                progress: Math.round(((bestIdx + 1) / total) * 100),
                              });
                            }
                          }}
                          onWheel={(e) => {
                            const strip = textHorizontalStripRef.current;
                            if (!strip || textBookPages.length <= 1) return;
                            if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && Math.abs(e.deltaY) > 0) {
                              const slide = (e.target as HTMLElement | null)?.closest(
                                '[data-text-slide]'
                              ) as HTMLElement | null;
                              const slideCanScrollY = slide
                                ? slide.scrollHeight > slide.clientHeight + 6
                                : false;
                              const atTop = !slide || slide.scrollTop <= 0;
                              const atBottom =
                                !slide || slide.scrollTop + slide.clientHeight >= slide.scrollHeight - 4;
                              if (!slideCanScrollY || (e.deltaY < 0 && atTop) || (e.deltaY > 0 && atBottom)) {
                                const canLeft = strip.scrollLeft > 0;
                                const canRight =
                                  strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2;
                                if ((e.deltaY < 0 && canLeft) || (e.deltaY > 0 && canRight)) {
                                  strip.scrollLeft += e.deltaY;
                                }
                              }
                            }
                          }}
                          style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-x pan-y' }}
                          className="w-full min-w-0 flex flex-row overflow-x-auto overflow-y-hidden snap-x snap-mandatory overscroll-x-contain gap-6 pb-4"
                        >
                          {textBookPages.map((sec, idx) => (
                            <div
                              key={`txt-h-${sec.id}`}
                              data-text-slide="true"
                              ref={(el) => {
                                if (el) textSectionRefs.current.set(idx, el);
                                else textSectionRefs.current.delete(idx);
                              }}
                              className="w-full flex-shrink-0 snap-center px-2 sm:px-6 max-h-[calc(100dvh-14rem)] overflow-y-auto"
                            >
                              <div className="max-w-3xl mx-auto">
                                {selectedBook.type === 'md' ? (
                                  <article className="leading-relaxed font-sans">
                                    <MarkdownWithMath content={sec.content} />
                                  </article>
                                ) : (
                                  <article className="leading-relaxed font-serif space-y-5">
                                    {formatPlainTextParagraphs(sec.content).map((para, pIdx) => (
                                      <p key={pIdx} className="leading-[1.8] whitespace-pre-wrap">
                                        {para}
                                      </p>
                                    ))}
                                  </article>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      /* Mode 2: Continuous Scroll Down */
                      <div className="space-y-10 pb-12">
                        {textBookPages.map((sec, idx) => (
                          <section
                            key={`txt-v-${sec.id}`}
                            ref={(el) => {
                              if (el) textSectionRefs.current.set(idx, el as HTMLDivElement);
                              else textSectionRefs.current.delete(idx);
                            }}
                            className="pb-6 border-b border-current/15 last:border-b-0"
                          >
                            {selectedBook.type === 'md' ? (
                              <article className="leading-relaxed font-sans">
                                <MarkdownWithMath content={sec.content} />
                              </article>
                            ) : (
                              <article className="leading-relaxed font-serif space-y-5">
                                {formatPlainTextParagraphs(sec.content).map((para, pIdx) => (
                                  <p key={pIdx} className="leading-[1.8] whitespace-pre-wrap">
                                    {para}
                                  </p>
                                ))}
                              </article>
                            )}
                          </section>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 1-Tap Study Selection Action Bar (works across .epub, .txt, .md, and .pdf) */}
            {selectedPassage && (
              <div className="fixed md:absolute bottom-5 left-1/2 -translate-x-1/2 z-40 max-w-[92vw] bg-oled-panel/95 backdrop-blur-md border border-brand-500/40 rounded-2xl shadow-2xl px-3 py-2 flex flex-wrap items-center gap-2 animate-in fade-in slide-in-from-bottom-2 select-none">
                <span className="hidden sm:inline text-[11px] text-oled-muted max-w-[180px] truncate italic border-r border-oled-border pr-2">
                  "{selectedPassage}"
                </span>

                <button
                  type="button"
                  onClick={() => handleOneTapHighlight()}
                  className="px-2.5 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/35 hover:bg-amber-500/25 text-amber-300 text-xs font-semibold flex items-center gap-1.5 transition"
                >
                  <Highlighter className="w-3.5 h-3.5" />
                  <span>Highlight</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOneTapToFlashcard()}
                  data-testid="create_flashcard_from_selection_button"
                  className="px-2.5 py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold flex items-center gap-1.5 transition shadow-sm"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>→ FSRS Flashcard</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOneTapToFeynman()}
                  className="px-2.5 py-1.5 rounded-xl bg-accent-500 hover:bg-accent-600 text-white text-xs font-semibold flex items-center gap-1.5 transition shadow-sm"
                >
                  <Brain className="w-3.5 h-3.5" />
                  <span>→ Feynman Node</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedPassage('')}
                  className="p-1 text-oled-muted hover:text-white"
                  title="Dismiss"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Side-by-Side Quick Note / Flashcard Capture Drawer (bottom sheet on phones, slide-over on tablets, docked on desktop) */}
            {isDrawerOpen && (
              <>
                <div
                  className="fixed inset-0 z-20 bg-black/50 sm:hidden"
                  onClick={() => setIsDrawerOpen(false)}
                />
                <aside className="fixed inset-x-0 bottom-0 h-[78dvh] rounded-t-2xl border-t pb-safe sm:pb-0 sm:absolute sm:inset-y-0 sm:right-0 sm:left-auto sm:h-full sm:w-[88vw] sm:max-w-[360px] sm:rounded-none sm:border-t-0 sm:border-l lg:static lg:w-80 xl:w-96 bg-oled-panel border-oled-border flex flex-col z-30 shadow-2xl animate-in slide-in-from-bottom sm:slide-in-from-right duration-200 select-none overflow-hidden">
                  <div className="sm:hidden flex items-center justify-between px-4 pt-2.5 pb-1.5 border-b border-oled-border/60 bg-oled-card flex-shrink-0">
                    <span className="w-8" />
                    <div className="w-10 h-1 rounded-full bg-zinc-600" />
                    <button
                      type="button"
                      onClick={() => setIsDrawerOpen(false)}
                      className="p-1.5 rounded-lg text-oled-muted hover:text-white"
                      aria-label="Close capture drawer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {/* Tabs */}
                  <div className="flex border-b border-oled-border bg-oled-card flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => setDrawerTab('card')}
                    className={`flex-1 py-3 text-xs font-bold uppercase tracking-wider transition border-b-2 flex items-center justify-center gap-1.5 ${
                      drawerTab === 'card'
                        ? 'border-brand-500 text-brand-400 bg-oled-panel'
                        : 'border-transparent text-oled-muted hover:text-white'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Flashcard
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerTab('note')}
                    className={`flex-1 py-3 text-xs font-bold uppercase tracking-wider transition border-b-2 flex items-center justify-center gap-1.5 ${
                      drawerTab === 'note'
                        ? 'border-brand-500 text-brand-400 bg-oled-panel'
                        : 'border-transparent text-oled-muted hover:text-white'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Note
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerTab('highlights')}
                    className={`flex-1 py-3 text-xs font-bold uppercase tracking-wider transition border-b-2 flex items-center justify-center gap-1.5 ${
                      drawerTab === 'highlights'
                        ? 'border-brand-500 text-brand-400 bg-oled-panel'
                        : 'border-transparent text-oled-muted hover:text-white'
                    }`}
                  >
                    <Bookmark className="w-3.5 h-3.5" />
                    Marks
                  </button>
                </div>

                {/* Tab 1: Quick Flashcard Drawer */}
                {drawerTab === 'card' && (
                  <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    <div className="text-xs text-oled-muted">
                      Select any passage in <strong className="text-zinc-300">.epub</strong>,{' '}
                      <strong className="text-zinc-300">.pdf</strong>,{' '}
                      <strong className="text-zinc-300">.md</strong>, or{' '}
                      <strong className="text-zinc-300">.txt</strong> for 1-tap Flashcard or Feynman Node creation.
                    </div>

                    {cardCreatedMsg && (
                      <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/25 text-emerald-300 text-xs flex items-center gap-2">
                        <Check className="w-4 h-4" />
                        Card added to deck!
                      </div>
                    )}

                    <div>
                      <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                        Target Deck
                      </label>
                      <select
                        value={selectedDeckId}
                        onChange={(e) => setSelectedDeckId(e.target.value)}
                        className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                      >
                        {decks.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.title}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                        Front (Prompt / Equation)
                      </label>
                      <textarea
                        value={cardFront}
                        onChange={(e) => setCardFront(e.target.value)}
                        placeholder="e.g. State Planck's constant quantum formula"
                        rows={2}
                        className="w-full bg-oled-card border border-oled-border rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-brand-500 resize-none font-mono"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                        Back (Answer / Explanation)
                      </label>
                      <textarea
                        value={cardBack}
                        onChange={(e) => setCardBack(e.target.value)}
                        placeholder="e.g. $$E = h\nu$$"
                        rows={4}
                        className="w-full bg-oled-card border border-oled-border rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-brand-500 resize-none font-mono"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleCreateQuickCard}
                      disabled={!cardFront.trim() || !cardBack.trim()}
                      className="w-full py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 disabled:opacity-40 text-white font-medium text-xs transition flex items-center justify-center gap-2 shadow-sm"
                    >
                      <Plus className="w-4 h-4" />
                      Add to SM-2 Deck
                    </button>
                  </div>
                )}

                {/* Tab 2: Quick Note Drawer */}
                {drawerTab === 'note' && (
                  <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    {noteCreatedMsg && (
                      <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/25 text-emerald-300 text-xs flex items-center gap-2">
                        <Check className="w-4 h-4" />
                        Note saved to Files vault!
                      </div>
                    )}

                    <div>
                      <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                        Note Title
                      </label>
                      <input
                        type="text"
                        value={noteTitle}
                        onChange={(e) => setNoteTitle(e.target.value)}
                        placeholder="e.g. Planck Quanta Derivation"
                        className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                        Content Excerpt / Thoughts
                      </label>
                      <textarea
                        value={noteContent}
                        onChange={(e) => setNoteContent(e.target.value)}
                        placeholder="Captured text, formulas, or summaries..."
                        rows={6}
                        className="w-full bg-oled-card border border-oled-border rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-brand-500 resize-none font-mono leading-relaxed"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleCreateQuickNote}
                      disabled={!noteTitle.trim()}
                      className="w-full py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 disabled:opacity-40 text-white font-medium text-xs transition flex items-center justify-center gap-2 shadow-sm"
                    >
                      <Plus className="w-4 h-4" />
                      Save to Vault
                    </button>
                  </div>
                )}

                {/* Tab 3: Highlights & Bookmarks */}
                {drawerTab === 'highlights' && (
                  <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    <h4 className="text-[11px] uppercase font-bold text-oled-muted">
                      Bookmarks ({selectedBook.bookmarks.length})
                    </h4>
                    {selectedBook.bookmarks.length === 0 ? (
                      <p className="text-xs text-zinc-500 italic">No bookmarks saved yet.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {selectedBook.bookmarks.map((bm) => (
                          <button
                            key={bm}
                            type="button"
                            onClick={() => handleJumpToPageOrChapter(bm, 0)}
                            className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/25 hover:bg-amber-500/25 text-amber-300 text-xs font-mono font-bold transition"
                            title={`Jump to ${selectedBook.type === 'epub' ? 'Chapter' : 'Page'} ${bm}`}
                          >
                            {selectedBook.type === 'epub' ? `Ch ${bm}` : `Page ${bm}`}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-oled-border">
                      <h4 className="text-[11px] uppercase font-bold text-oled-muted">
                        Saved Highlights ({selectedBook.highlights.length})
                      </h4>
                      {selectedBook.highlights.length > 0 && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              exportBookHighlights(selectedBook, 'md');
                              showToast('highlight', 'Exported highlights as Markdown (.md).');
                            }}
                            className="px-2 py-0.5 rounded-lg bg-oled-card border border-oled-border hover:border-brand-500 text-[10px] font-mono text-brand-300 transition"
                            title="Export highlights as .md"
                          >
                            .md
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              exportBookHighlights(selectedBook, 'txt');
                              showToast('highlight', 'Exported highlights as Plain Text (.txt).');
                            }}
                            className="px-2 py-0.5 rounded-lg bg-oled-card border border-oled-border hover:border-brand-500 text-[10px] font-mono text-zinc-300 transition"
                            title="Export highlights as .txt"
                          >
                            .txt
                          </button>
                        </div>
                      )}
                    </div>
                    {selectedBook.highlights.length === 0 ? (
                      <p className="text-xs text-zinc-500 italic">
                        Highlight any passage in the book to convert it to a flashcard or Feynman node.
                      </p>
                    ) : (
                      selectedBook.highlights.map((hl) => (
                        <div
                          key={hl.id}
                          className="p-2.5 rounded-xl bg-oled-card border border-oled-border text-xs space-y-2"
                        >
                          <p className="text-zinc-300 italic border-l-2 border-brand-400 pl-2">
                            "{hl.text}"
                          </p>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] text-oled-muted font-mono">
                              {hl.page ? `${selectedBook.type === 'epub' ? 'Ch' : 'p.'} ${hl.page}` : ''}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleOneTapToFlashcard(hl.text)}
                                className="px-2 py-0.5 rounded-lg bg-brand-500/15 border border-brand-500/30 text-brand-300 hover:bg-brand-500/25 text-[10px] font-semibold"
                              >
                                → Card
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOneTapToFeynman(hl.text)}
                                className="px-2 py-0.5 rounded-lg bg-accent-500/15 border border-accent-500/30 text-accent-300 hover:bg-accent-500/25 text-[10px] font-semibold"
                              >
                                → Feynman
                              </button>
                            </div>
                          </div>
                          {hl.note && <p className="text-brand-300 text-[11px]">{hl.note}</p>}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </aside>
              </>
            )}
          </div>
        </main>
      ) : (
        <main className="flex-1 flex flex-col items-center justify-center text-center p-8 text-oled-muted gap-3">
          <BookOpen className="w-12 h-12 text-zinc-700" />
          <h3 className="text-base font-semibold text-zinc-400">No Book Selected</h3>
          <p className="text-xs text-zinc-500 max-w-xs">
            Import a .pdf, .epub, .md, or .txt file or choose one from your offline library to begin reading.
          </p>
          <button
            type="button"
            onClick={() => setIsLibraryOpen(true)}
            className="sm:hidden px-4 py-2 rounded-xl bg-brand-500 text-white text-xs font-semibold"
          >
            Open Library
          </button>
        </main>
      )}
    </div>
  );
};
