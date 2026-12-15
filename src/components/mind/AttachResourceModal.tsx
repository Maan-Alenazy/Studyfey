import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  FileText,
  GraduationCap,
  Layers,
  Paperclip,
  Plus,
  Search,
  X,
} from 'lucide-react';
import type {
  Book,
  Deck,
  Exam,
  MindMapAttachment,
  MindMapAttachmentType,
  Note,
} from '../../types';

interface AttachResourceModalProps {
  isOpen: boolean;
  nodeLabel: string;
  existingAttachments: MindMapAttachment[];
  notes: Note[];
  decks: Deck[];
  books: Book[];
  exams: Exam[];
  onClose: () => void;
  onAttach: (attachment: MindMapAttachment) => void;
}

export const AttachResourceModal: React.FC<AttachResourceModalProps> = ({
  isOpen,
  nodeLabel,
  existingAttachments,
  notes,
  decks,
  books,
  exams,
  onClose,
  onAttach,
}) => {
  const [activeTab, setActiveTab] = useState<MindMapAttachmentType>('note');
  const [query, setQuery] = useState('');
  const [bookPageInputs, setBookPageInputs] = useState<Record<string, string>>({});

  const normalizedQuery = query.trim().toLowerCase();

  const filteredNotes = useMemo(
    () =>
      notes.filter(
        (n) =>
          !normalizedQuery ||
          n.title.toLowerCase().includes(normalizedQuery) ||
          n.content.toLowerCase().includes(normalizedQuery)
      ),
    [notes, normalizedQuery]
  );

  const filteredDecks = useMemo(
    () =>
      decks.filter(
        (d) =>
          !normalizedQuery ||
          d.title.toLowerCase().includes(normalizedQuery) ||
          (d.description || '').toLowerCase().includes(normalizedQuery)
      ),
    [decks, normalizedQuery]
  );

  const filteredBooks = useMemo(
    () =>
      books.filter(
        (b) =>
          !normalizedQuery ||
          b.title.toLowerCase().includes(normalizedQuery) ||
          (b.author || '').toLowerCase().includes(normalizedQuery)
      ),
    [books, normalizedQuery]
  );

  const filteredExams = useMemo(
    () =>
      exams.filter(
        (ex) =>
          !normalizedQuery ||
          ex.title.toLowerCase().includes(normalizedQuery) ||
          (ex.subject || '').toLowerCase().includes(normalizedQuery)
      ),
    [exams, normalizedQuery]
  );

  if (!isOpen) return null;

  const isAttached = (
    type: MindMapAttachmentType,
    targetId: string,
    pageNumber?: number
  ) =>
    existingAttachments.some(
      (a) =>
        a.type === type &&
        a.targetId === targetId &&
        (type !== 'book' || (a.pageNumber ?? undefined) === pageNumber)
    );

  const createAttachment = (
    type: MindMapAttachmentType,
    targetId: string,
    title: string,
    pageNumber?: number
  ) => {
    const cleanPage =
      typeof pageNumber === 'number' && Number.isFinite(pageNumber) && pageNumber >= 1
        ? Math.floor(pageNumber)
        : undefined;
    onAttach({
      id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      targetId,
      title,
      ...(cleanPage !== undefined ? { pageNumber: cleanPage } : {}),
    });
  };

  const tabs: Array<{
    id: MindMapAttachmentType;
    label: string;
    count: number;
    icon: React.ReactNode;
  }> = [
    {
      id: 'note',
      label: 'Notes',
      count: filteredNotes.length,
      icon: <FileText className="w-3.5 h-3.5 text-sky-400" />,
    },
    {
      id: 'deck',
      label: 'Decks',
      count: filteredDecks.length,
      icon: <Layers className="w-3.5 h-3.5 text-amber-400" />,
    },
    {
      id: 'book',
      label: 'Books / PDFs',
      count: filteredBooks.length,
      icon: <BookOpen className="w-3.5 h-3.5 text-emerald-400" />,
    },
    {
      id: 'exam',
      label: 'Exams',
      count: filteredExams.length,
      icon: <GraduationCap className="w-3.5 h-3.5 text-violet-400" />,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-oled-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-brand-500/15 border border-brand-500/35 flex items-center justify-center flex-shrink-0">
              <Paperclip className="w-4 h-4 text-brand-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white">Attach Resource to Concept</h3>
              <p className="text-[11px] text-oled-muted truncate">
                Linking to: <span className="text-brand-300 font-semibold">{nodeLabel}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
            aria-label="Close Attach Resource Modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search + 4 Tabs */}
        <div className="p-3 border-b border-oled-border space-y-2.5 bg-oled-card/30">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-oled-muted" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search notes, decks, textbooks, or exams..."
              className="w-full bg-oled-card border border-oled-border rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder-oled-muted focus:outline-none focus:border-brand-500 transition"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition border ${
                  activeTab === tab.id
                    ? 'bg-brand-500/20 border-brand-500/50 text-white'
                    : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
                }`}
              >
                {tab.icon}
                <span className="truncate">{tab.label}</span>
                <span className="text-[10px] font-mono opacity-75">({tab.count})</span>
              </button>
            ))}
          </div>
        </div>

        {/* Resource List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {activeTab === 'note' && (
            <>
              {filteredNotes.map((note) => {
                const already = isAttached('note', note.id);
                return (
                  <div
                    key={note.id}
                    className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-oled-card border border-oled-border hover:border-sky-500/40 transition"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-4 h-4 text-sky-400 flex-shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">
                          {note.title || 'Untitled Note'}
                        </p>
                        <p className="text-[11px] text-oled-muted truncate">
                          {note.canvasMode === 'paged'
                            ? `Paged Note • ${note.pageCount || 1}p`
                            : 'Infinite Canvas Note'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={already}
                      onClick={() =>
                        createAttachment('note', note.id, note.title || 'Untitled Note')
                      }
                      className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold transition flex-shrink-0 ${
                        already
                          ? 'bg-emerald-500/15 text-emerald-300 cursor-default'
                          : 'bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-500/35'
                      }`}
                    >
                      {already ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Attached</span>
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" />
                          <span>Attach</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
              {filteredNotes.length === 0 && (
                <p className="text-center text-xs text-oled-muted py-8">
                  No matching notes found in your File Vault.
                </p>
              )}
            </>
          )}

          {activeTab === 'deck' && (
            <>
              {filteredDecks.map((deck) => {
                const already = isAttached('deck', deck.id);
                return (
                  <div
                    key={deck.id}
                    className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-oled-card border border-oled-border hover:border-amber-500/40 transition"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Layers className="w-4 h-4 text-amber-400 flex-shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{deck.title}</p>
                        <p className="text-[11px] text-oled-muted truncate">
                          {deck.description || 'FSRS Flashcard Deck'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={already}
                      onClick={() => createAttachment('deck', deck.id, deck.title)}
                      className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold transition flex-shrink-0 ${
                        already
                          ? 'bg-emerald-500/15 text-emerald-300 cursor-default'
                          : 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/35'
                      }`}
                    >
                      {already ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Attached</span>
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" />
                          <span>Attach</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
              {filteredDecks.length === 0 && (
                <p className="text-center text-xs text-oled-muted py-8">
                  No matching flashcard decks found.
                </p>
              )}
            </>
          )}

          {activeTab === 'book' && (
            <>
              {filteredBooks.map((book) => {
                const rawPage = (bookPageInputs[book.id] ?? '').trim();
                const parsedPage = rawPage ? parseInt(rawPage, 10) : undefined;
                const validPage =
                  parsedPage && Number.isFinite(parsedPage) && parsedPage >= 1
                    ? Math.min(Math.max(1, parsedPage), Math.max(1, book.totalPages || parsedPage))
                    : undefined;
                const already = isAttached('book', book.id, validPage);

                return (
                  <div
                    key={book.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-2.5 rounded-xl bg-oled-card border border-oled-border hover:border-emerald-500/40 transition"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <BookOpen className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{book.title}</p>
                        <p className="text-[11px] text-oled-muted truncate">
                          {book.type.toUpperCase()} • {book.totalPages || 1}{' '}
                          {(book.totalPages || 1) === 1 ? 'page' : 'pages'} (last on p.
                          {book.currentPage || 1})
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      <label className="flex items-center gap-1 text-[11px] text-oled-muted">
                        <span>Page</span>
                        <input
                          type="number"
                          min={1}
                          max={Math.max(1, book.totalPages || 9999)}
                          placeholder={String(book.currentPage || 1)}
                          value={bookPageInputs[book.id] ?? ''}
                          onChange={(e) =>
                            setBookPageInputs((prev) => ({
                              ...prev,
                              [book.id]: e.target.value,
                            }))
                          }
                          className="w-16 bg-oled-bg border border-oled-border rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-emerald-500"
                        />
                      </label>

                      <button
                        type="button"
                        disabled={already}
                        onClick={() =>
                          createAttachment('book', book.id, book.title, validPage)
                        }
                        className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                          already
                            ? 'bg-emerald-500/15 text-emerald-300 cursor-default'
                            : 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/35'
                        }`}
                      >
                        {already ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Attached</span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            <span>Attach</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
              {filteredBooks.length === 0 && (
                <p className="text-center text-xs text-oled-muted py-8">
                  No imported books or PDFs found.
                </p>
              )}
            </>
          )}

          {activeTab === 'exam' && (
            <>
              {filteredExams.map((exam) => {
                const already = isAttached('exam', exam.id);
                return (
                  <div
                    key={exam.id}
                    className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-oled-card border border-oled-border hover:border-violet-500/40 transition"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <GraduationCap className="w-4 h-4 text-violet-400 flex-shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{exam.title}</p>
                        <p className="text-[11px] text-oled-muted truncate">
                          {exam.questions.length}{' '}
                          {exam.questions.length === 1 ? 'question' : 'questions'}
                          {exam.subject ? ` • ${exam.subject}` : ''}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={already}
                      onClick={() => createAttachment('exam', exam.id, exam.title)}
                      className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold transition flex-shrink-0 ${
                        already
                          ? 'bg-emerald-500/15 text-emerald-300 cursor-default'
                          : 'bg-violet-500/20 hover:bg-violet-500/30 text-violet-200 border border-violet-500/35'
                      }`}
                    >
                      {already ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Attached</span>
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" />
                          <span>Attach</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
              {filteredExams.length === 0 && (
                <p className="text-center text-xs text-oled-muted py-8">
                  No matching exams found in the Exam Simulator.
                </p>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-oled-border flex items-center justify-between bg-oled-card/40">
          <span className="text-[11px] text-oled-muted">
            {existingAttachments.length}{' '}
            {existingAttachments.length === 1 ? 'resource' : 'resources'} attached to this node
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-xs font-semibold text-white transition"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
