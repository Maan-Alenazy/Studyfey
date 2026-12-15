import Dexie, { type Table } from 'dexie';
import type {
  Folder,
  Note,
  Stroke,
  MindNode,
  MindEdge,
  Book,
  Deck,
  Flashcard,
  Task,
  TaskFolder,
  FeynmanSession,
} from '../types';

export class StudyFeyDatabase extends Dexie {
  folders!: Table<Folder, string>;
  taskFolders!: Table<TaskFolder, string>;
  notes!: Table<Note, string>;
  strokes!: Table<Stroke, string>;
  mindNodes!: Table<MindNode, string>;
  mindEdges!: Table<MindEdge, string>;
  books!: Table<Book, string>;
  decks!: Table<Deck, string>;
  cards!: Table<Flashcard, string>;
  tasks!: Table<Task, string>;
  feynmanSessions!: Table<FeynmanSession, string>;

  constructor() {
    super('StudyFeyDB');

    this.version(1).stores({
      folders: 'id, parentId, name, createdAt',
      notes: 'id, folderId, title, updatedAt, createdAt',
      strokes: 'id, noteId, createdAt',
      mindNodes: 'id, mastery',
      mindEdges: 'id, source, target',
      books: 'id, title, createdAt',
      decks: 'id, title, createdAt',
      cards: 'id, deckId, dueDate',
      tasks: 'id, status, priority, order, createdAt',
      feynmanSessions: 'id, status, createdAt, updatedAt',
    });

    this.version(2).stores({
      folders: 'id, parentId, name, createdAt',
      taskFolders: 'id, name, createdAt',
      notes: 'id, folderId, title, updatedAt, createdAt',
      strokes: 'id, noteId, createdAt',
      mindNodes: 'id, mastery',
      mindEdges: 'id, source, target',
      books: 'id, title, createdAt',
      decks: 'id, title, createdAt',
      cards: 'id, deckId, dueDate',
      tasks: 'id, status, priority, order, createdAt',
      feynmanSessions: 'id, status, createdAt, updatedAt',
    });

    this.version(3).stores({
      folders: 'id, parentId, name, createdAt',
      taskFolders: 'id, name, createdAt',
      notes: 'id, folderId, title, updatedAt, createdAt',
      strokes: 'id, noteId, createdAt',
      mindNodes: 'id, mastery',
      mindEdges: 'id, source, target',
      books: 'id, folderId, title, createdAt',
      decks: 'id, folderId, title, createdAt',
      cards: 'id, deckId, dueDate',
      tasks: 'id, status, priority, order, createdAt',
      feynmanSessions: 'id, status, createdAt, updatedAt',
    });
  }
}

export const db = new StudyFeyDatabase();
