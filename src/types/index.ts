export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: number;
}

export interface HideTapeRegion {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  label?: string;
  revealed?: boolean;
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

export type NotePaperType = 'grid' | 'lined' | 'dotted' | 'blank';
export type NoteCanvasMode = 'infinite' | 'paged';
export type NotePageSize = 'a4' | 'letter' | 'wide';
export type NotePageBackground = 'dark' | 'paper' | 'cream';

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
  hideTapeRegions?: HideTapeRegion[];
  attachments?: NoteAttachment[];
  createdAt: number;
  updatedAt: number;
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

export interface MindNode {
  id: string;
  label: string;
  x: number;
  y: number;
  mastery: 'Unlearned' | 'Reviewing' | 'Mastered';
  notes: string;
  linkedNoteId?: string;
  linkedDeckId?: string;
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

export interface Book {
  id: string;
  title: string;
  author?: string;
  type: 'pdf' | 'epub' | 'txt' | 'md';
  contentOrData: string; // Base64 for PDF/EPUB or raw string for TXT/MD
  fileSize: number;
  progress: number;
  currentPage: number;
  totalPages: number;
  lastScrollRatio?: number;
  highlights: BookHighlight[];
  bookmarks: number[];
  createdAt: number;
}

export interface Deck {
  id: string;
  title: string;
  description: string;
  createdAt: number;
}

export interface Flashcard {
  id: string;
  deckId: string;
  noteId?: string;
  feynmanSessionId?: string;
  feynmanNodeId?: string;
  front: string;
  back: string;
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
}

export type WorkspaceTab =
  | 'files'
  | 'mind'
  | 'books'
  | 'cards'
  | 'tasks'
  | 'feynman'
  | 'settings';

export type MascotCelebrationReason =
  | 'sm2_due_done'
  | 'feynman_gap_cleared'
  | 'focus_timer_done';
