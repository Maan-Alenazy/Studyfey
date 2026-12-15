export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: number;
}

export type TapePattern = 'solid' | 'stripes' | 'dots' | 'grid';
export type TapeShape = 'strip' | 'box';

export interface HideTapeRegion {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  label?: string;
  revealed?: boolean;
  shape?: TapeShape;
  startX?: number;
  startY?: number;
  endX?: number;
  endY?: number;
  thickness?: number;
  pattern?: TapePattern;
}

export interface NoteAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  durationMs?: number;
  dataUrl: string;
  createdAt: number;
}

export interface MediaAssetRecord {
  id: string;
  kind: 'image' | 'audio';
  name: string;
  mimeType: string;
  size: number;
  durationMs?: number;
  blob: Blob;
  createdAt: number;
}

export interface SerializedMediaAssetRecord {
  id: string;
  kind: 'image' | 'audio';
  name: string;
  mimeType: string;
  size: number;
  durationMs?: number;
  dataBase64: string;
  createdAt: number;
}

export interface CanvasImageItem {
  id: string;
  mediaId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  name?: string;
  createdAt: number;
}

export interface CanvasVoicePin {
  id: string;
  mediaId: string;
  x: number;
  y: number;
  label: string;
  durationMs?: number;
  createdAt: number;
}

export type NotePaperType = 'grid' | 'lined' | 'dotted' | 'blank';
export type NoteCanvasMode = 'infinite' | 'paged';
export type NotePageSize = 'a4' | 'letter' | 'wide';
export type NotePageBackground = 'dark' | 'light' | 'sepia' | 'paper' | 'cream';
export type NoteSourceFileType =
  | 'pdf'
  | 'epub'
  | 'txt'
  | 'md'
  | 'json'
  | 'csv'
  | 'docx'
  | 'pptx'
  | 'xlsx'
  | 'image'
  | 'audio';

export interface Note {
  id: string;
  folderId: string | null;
  title: string;
  content: string;
  paperType: NotePaperType;
  canvasMode?: NoteCanvasMode;
  pageCount?: number;
  pageSize?: NotePageSize;
  pageBackground?: NotePageBackground;
  tags: string[];
  linkedBookId?: string;
  sourceBlobId?: string;
  sourceFileType?: NoteSourceFileType;
  sourceFileName?: string;
  sourcePageCount?: number;
  templateId?: string;
  hideTapeRegions?: HideTapeRegion[];
  attachments?: NoteAttachment[];
  canvasImages?: CanvasImageItem[];
  canvasVoicePins?: CanvasVoicePin[];
  createdAt: number;
  updatedAt: number;
}

export interface NoteTemplate {
  id: string;
  name: string;
  description: string;
  content: string;
  paperType: NotePaperType;
  pageBackground: NotePageBackground;
  canvasMode: NoteCanvasMode;
  pageSize: NotePageSize;
  pageCount: number;
  defaultOpenIn: 'stylus' | 'split';
  isBuiltIn: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface FileBlobRecord {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  blob: Blob;
  createdAt: number;
}

export interface PageAnnotationRecord {
  noteId: string;
  pageNumber: number;
  strokes: Stroke[];
  typedNotes: string;
  updatedAt: number;
}

export interface ImportDestinationChoice {
  destination: 'notes' | 'books' | 'flashcards';
  alsoKeepInBooks?: boolean;
}

export interface FlashcardMediaRecord {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  blob: Blob;
  createdAt: number;
}

export interface SerializedFsrsCard {
  due: number;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: number; // 0 = New, 1 = Learning, 2 = Review, 3 = Relearning
  last_review?: number;
}

export interface FlashcardImportSummary {
  deckId: string;
  deckTitle: string;
  deckCount: number;
  cardCount: number;
  mediaCount: number;
  sourceFileName: string;
  usedAi?: boolean;
}

export type StrokeTool =
  | 'pen'
  | 'ballpoint'
  | 'fountain'
  | 'pencil'
  | 'highlighter'
  | 'eraser';

export interface StrokePoint {
  x: number;
  y: number;
  pressure: number;
  t?: number;
  tiltX?: number;
  tiltY?: number;
}

export interface Stroke {
  id: string;
  noteId: string;
  points: StrokePoint[];
  tool: StrokeTool;
  color: string;
  size: number;
  createdAt: number;
}

export type MindMapAttachmentType = 'note' | 'deck' | 'book' | 'exam';

export interface MindMapAttachment {
  id: string;
  type: MindMapAttachmentType;
  targetId: string;
  title: string;
  pageNumber?: number;
}

export interface MindNode {
  id: string;
  label: string;
  x: number;
  y: number;
  mastery: 'Unlearned' | 'Reviewing' | 'Mastered';
  notes: string;
  linkedNoteId?: string;
  linkedDeckId?: string;
  attachments?: MindMapAttachment[];
  color?: string;
}

export interface MindEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
}

export interface BookHighlight {
  id: string;
  text: string;
  note?: string;
  page?: number;
  createdAt: number;
}

export interface BookVoiceNote {
  id: string;
  mediaId: string;
  page: number;
  label: string;
  durationMs?: number;
  createdAt: number;
}

export interface Book {
  id: string;
  folderId?: string | null;
  title: string;
  author?: string;
  type: 'pdf' | 'epub' | 'txt' | 'md';
  contentOrData: string; // Legacy Base64 for PDF/EPUB or raw string for TXT/MD; empty when backed by blobId
  blobId?: string; // Reference to FileBlobRecord in IndexedDB for large PDF/EPUB binaries
  fileSize: number;
  progress: number;
  currentPage: number;
  totalPages: number;
  lastScrollRatio?: number;
  highlights: BookHighlight[];
  bookmarks: number[];
  voiceNotes?: BookVoiceNote[];
  createdAt: number;
}

export interface Deck {
  id: string;
  folderId?: string | null;
  title: string;
  description: string;
  createdAt: number;
}

export interface FlashcardBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlashcardSourceRef {
  noteId: string;
  noteTitle: string;
  pageNumber?: number;
  scrollPercent?: number;
  boundingBox?: FlashcardBoundingBox;
  kind?: 'markdown' | 'stylus' | 'pdf' | 'epub';
  excerpt?: string;
}

export interface QuickCardDraft {
  text?: string;
  presetFront?: string;
  presetBack?: string;
  isCloze?: boolean;
  imageDataUrl?: string;
  sourceRef: FlashcardSourceRef;
}

export interface PendingLassoCard {
  sourceRef: FlashcardSourceRef;
  deckId: string;
  frontText: string;
  backText: string;
  frontImageId?: string;
  backImageId?: string;
  frontImageDataUrl?: string;
  backImageDataUrl?: string;
  placement: 'front' | 'back';
  /** When non-null, modal is minimized while the canvas actively captures this side */
  capturingSide: 'front' | 'back' | null;
  isCloze?: boolean;
  originalText?: string;
}

export type BookNavMode = 'horizontal' | 'vertical' | 'floating';

export interface Flashcard {
  id: string;
  deckId: string;
  noteId?: string;
  feynmanSessionId?: string;
  feynmanNodeId?: string;
  front: string;
  back: string;
  /** Active Anki cloze index (1, 2, 3...) for cloze cards; defaults to 1 if unset */
  activeCloze?: number;
  frontImageId?: string;
  backImageId?: string;
  frontAudioId?: string;
  backAudioId?: string;
  frontImageDataUrl?: string; // Legacy fallback only; new images store Blobs referenced via frontImageId
  backImageDataUrl?: string; // Legacy fallback only; new images store Blobs referenced via backImageId
  sourceRef?: FlashcardSourceRef;
  fsrs?: SerializedFsrsCard;
  interval: number;
  repetition: number;
  efactor: number;
  dueDate: number;
  lastReviewed?: number;
}

export type TaskFourStatus = 'Not Started' | 'Starting' | 'Doing' | 'Finished';
export type LegacyTaskStatus = 'Backlog' | "Today's Focus" | 'In Progress' | 'Mastered';
export type TaskStatus = TaskFourStatus | LegacyTaskStatus;
export type TaskPriority = 'Low' | 'Medium' | 'High';
export type TaskHorizon = 'general' | 'today' | 'week' | 'month';

export interface TaskSubtask {
  id: string;
  title: string;
  status: TaskFourStatus;
  createdAt?: number;
}

export interface TaskFolder {
  id: string;
  name: string;
  color?: string;
  createdAt: number;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  subject: string;
  folderId?: string | null;
  horizon?: TaskHorizon;
  isGroup?: boolean;
  subtasks?: TaskSubtask[];
  dueDate?: string;
  linkedNoteId?: string;
  linkedDeckId?: string;
  order: number;
  createdAt: number;
}

export type FeynmanMasteryTag = 'Clear' | 'Fuzzy' | 'Gap';

export interface FeynmanSession {
  id: string;
  conceptName: string;
  linkedNoteId?: string;
  linkedNodeId?: string;
  explanation: string;
  gapNotes: string[];
  confusionPoints: string[];
  stylusDataUrl?: string;
  simplifiedSummary: string;
  status: 'draft' | 'reviewed' | 'mastered';
  masteryTag?: FeynmanMasteryTag;
  createdAt: number;
  updatedAt: number;
}

export interface FeyNotebookBackup {
  format: 'studyfey.fey';
  kind: 'notebook';
  version: 1;
  exportedAt: string;
  notebook: Note;
  folder: Folder | null;
  strokes: Stroke[];
  pdfReference: Book | null;
  feynmanNodes: {
    mindNodes: MindNode[];
    mindEdges: MindEdge[];
    sessions: FeynmanSession[];
  };
  hideTapeRegions: HideTapeRegion[];
  flashcards: {
    decks: Deck[];
    cards: Flashcard[];
  };
  mediaBlobs?: SerializedMediaAssetRecord[];
}

export interface FeyVaultBackup {
  format: 'studyfey.fey';
  kind: 'vault';
  version: 1;
  exportedAt: string;
  notebooks: FeyNotebookBackup[];
  folders: Folder[];
  taskFolders?: TaskFolder[];
  notes: Note[];
  strokes: Stroke[];
  mindNodes: MindNode[];
  mindEdges: MindEdge[];
  books: Book[];
  decks: Deck[];
  cards: Flashcard[];
  tasks: Task[];
  feynmanSessions: FeynmanSession[];
  mediaBlobs?: SerializedMediaAssetRecord[];
}

export type WorkspaceTab =
  | 'files'
  | 'mind'
  | 'books'
  | 'cards'
  | 'exams'
  | 'tasks'
  | 'feynman'
  | 'settings';

export type MascotCelebrationReason =
  | 'sm2_due_done'
  | 'feynman_gap_cleared'
  | 'focus_timer_done';

export * from './exam';
