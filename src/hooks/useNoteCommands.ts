import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Note, QuickCardDraft } from '../types';
import { SlashCommandDef } from '../utils/commandRegistry';
import { filterSlashCommands } from '../components/SlashCommandMenu';
import {
  buildWikiAutocompleteItems,
  WikiAutocompleteItem,
} from '../components/WikiLinkAutocomplete';
import { EmbedPromptMode } from '../components/EmbedPromptModal';
import { ensureBlockIdAtLine } from '../utils/transclusion';
import {
  captureActiveTextareaSelection,
  NotePaletteDispatchDetail,
  openCommandPaletteWithContext,
} from '../components/CommandPaletteModal';

export interface SlashTriggerState {
  startIndex: number;
  query: string;
}

export interface WikiTriggerState {
  startIndex: number;
  isEmbed: boolean;
  query: string;
}

interface UseNoteCommandsOptions {
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  selectedNote: Note | null;
  noteTitle: string;
  noteContent: string;
  notes: Note[];
  setNoteContent: React.Dispatch<React.SetStateAction<string>>;
  onUpdateOtherNote: (noteId: string, updatedContent: string) => Promise<void> | void;
  onCreateFlashcard?: (draft: QuickCardDraft) => void;
  onOpenCommandGuide?: () => void;
  onPaletteModeChange?: (mode: 'split' | 'edit' | 'preview' | 'stylus') => void;
  onPaletteNewNote?: () => void;
  onPaletteToggleSidebar?: () => void;
  onPaletteExport?: (format: 'md' | 'pdf') => void;
  onPaletteInsertImage?: () => void;
  onPaletteRecordAudio?: () => void;
}

export function useNoteCommands({
  textareaRef,
  selectedNote,
  noteTitle,
  noteContent,
  notes,
  setNoteContent,
  onUpdateOtherNote,
  onCreateFlashcard,
  onOpenCommandGuide,
  onPaletteModeChange,
  onPaletteNewNote,
  onPaletteToggleSidebar,
  onPaletteExport,
  onPaletteInsertImage,
  onPaletteRecordAudio,
}: UseNoteCommandsOptions) {
  const [slashTrigger, setSlashTrigger] = useState<SlashTriggerState | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);

  const [wikiTrigger, setWikiTrigger] = useState<WikiTriggerState | null>(null);
  const [wikiIndex, setWikiIndex] = useState(0);

  const [embedModalMode, setEmbedModalMode] = useState<EmbedPromptMode | null>(null);
  const [pendingInsertRange, setPendingInsertRange] = useState<{
    start: number;
    end: number;
  } | null>(null);
  const lastEditorCursorRef = useRef<{
    selectionStart: number;
    selectionEnd: number;
    scrollTop: number;
  } | null>(null);

  // Close menus and reset saved cursor when switching notes
  useEffect(() => {
    setSlashTrigger(null);
    setWikiTrigger(null);
    setEmbedModalMode(null);
    lastEditorCursorRef.current = null;
  }, [selectedNote?.id]);

  // Continuously preserve the last cursor position & scroll offset inside the note textarea
  useEffect(() => {
    const recordCaret = () => {
      const ta = textareaRef.current;
      if (!ta) return;
      if (document.activeElement === ta) {
        lastEditorCursorRef.current = {
          selectionStart: ta.selectionStart ?? 0,
          selectionEnd: ta.selectionEnd ?? ta.selectionStart ?? 0,
          scrollTop: ta.scrollTop,
        };
      }
    };
    document.addEventListener('selectionchange', recordCaret);
    window.addEventListener('mouseup', recordCaret);
    window.addEventListener('keyup', recordCaret);
    return () => {
      document.removeEventListener('selectionchange', recordCaret);
      window.removeEventListener('mouseup', recordCaret);
      window.removeEventListener('keyup', recordCaret);
    };
  }, [textareaRef]);

  const detectTriggers = useCallback((value: string, caret: number) => {
    const before = value.slice(0, caret);

    // 1. Check for [[ or ![[ trigger (no closing ]] or newline)
    const wikiMatch = before.match(/(!?)\[\[([^\[\]\n]*)$/);
    if (wikiMatch && typeof wikiMatch.index === 'number') {
      setWikiTrigger({
        startIndex: wikiMatch.index,
        isEmbed: wikiMatch[1] === '!',
        query: wikiMatch[2],
      });
      setWikiIndex(0);
      setSlashTrigger(null);
      return;
    }
    setWikiTrigger(null);

    // 2. Check for `/` slash command at start of line or after whitespace
    const slashMatch = before.match(/(?:^|\s)(\/[^\s/]*)$/);
    if (slashMatch && typeof slashMatch.index === 'number') {
      const token = slashMatch[1];
      const slashPos = caret - token.length;
      setSlashTrigger({
        startIndex: slashPos,
        query: token.slice(1),
      });
      setSlashIndex(0);
      return;
    }
    setSlashTrigger(null);
  }, []);

  const replaceRangeInContent = useCallback(
    (
      start: number,
      end: number,
      insertion: string,
      cursorOffsetFromEnd = 0,
      selectText?: string,
      preserveScrollTop?: number
    ) => {
      const prevScroll = preserveScrollTop ?? textareaRef.current?.scrollTop;
      setNoteContent((prev) => {
        const safeStart = Math.max(0, Math.min(start, prev.length));
        const safeEnd = Math.max(safeStart, Math.min(end, prev.length));
        return prev.slice(0, safeStart) + insertion + prev.slice(safeEnd);
      });
      let selStart = Math.max(0, start + insertion.length - cursorOffsetFromEnd);
      let selEnd = selStart;
      if (selectText) {
        const idx = insertion.indexOf(selectText);
        if (idx !== -1) {
          selStart = start + idx;
          selEnd = selStart + selectText.length;
        }
      }
      lastEditorCursorRef.current = {
        selectionStart: selStart,
        selectionEnd: selEnd,
        scrollTop: typeof prevScroll === 'number' ? prevScroll : 0,
      };
      window.setTimeout(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(selStart, selEnd);
        if (typeof prevScroll === 'number') {
          ta.scrollTop = prevScroll;
        }
      }, 20);
    },
    [setNoteContent, textareaRef]
  );

  const insertAtCursorOrEnd = useCallback(
    (
      insertion: string,
      cursorOffsetFromEnd = 0,
      selectText?: string,
      savedSelection?: NotePaletteDispatchDetail['savedSelection']
    ) => {
      if (savedSelection) {
        const start = savedSelection.triggerStart ?? savedSelection.selectionStart;
        const end = savedSelection.triggerEnd ?? savedSelection.selectionEnd;
        replaceRangeInContent(
          start,
          end,
          insertion,
          cursorOffsetFromEnd,
          selectText,
          savedSelection.scrollTop
        );
        return;
      }
      const ta = textareaRef.current;
      if (ta && document.activeElement === ta) {
        const start = ta.selectionStart ?? noteContent.length;
        const end = ta.selectionEnd ?? start;
        replaceRangeInContent(start, end, insertion, cursorOffsetFromEnd, selectText, ta.scrollTop);
        return;
      }
      if (lastEditorCursorRef.current) {
        const { selectionStart, selectionEnd, scrollTop } = lastEditorCursorRef.current;
        const clampedStart = Math.max(0, Math.min(selectionStart, noteContent.length));
        const clampedEnd = Math.max(clampedStart, Math.min(selectionEnd, noteContent.length));
        replaceRangeInContent(
          clampedStart,
          clampedEnd,
          insertion,
          cursorOffsetFromEnd,
          selectText,
          scrollTop
        );
        return;
      }
      if (ta) {
        const start = ta.selectionStart ?? noteContent.length;
        const end = ta.selectionEnd ?? start;
        replaceRangeInContent(start, end, insertion, cursorOffsetFromEnd, selectText, ta.scrollTop);
      } else {
        const prefix = noteContent.endsWith('\n') || !noteContent ? '' : '\n';
        const nextLen = noteContent.length + prefix.length + insertion.length;
        lastEditorCursorRef.current = {
          selectionStart: nextLen,
          selectionEnd: nextLen,
          scrollTop: 0,
        };
        setNoteContent((prev) => `${prev}${prefix}${insertion}`);
      }
    },
    [noteContent, replaceRangeInContent, setNoteContent, textareaRef]
  );

  const handleSelectSlashCommand = useCallback(
    (cmd: SlashCommandDef) => {
      const ta = textareaRef.current;
      const caret = ta?.selectionStart ?? noteContent.length;
      const start = slashTrigger ? slashTrigger.startIndex : caret;
      setSlashTrigger(null);

      if (cmd.actionType === 'insert') {
        const resolved = cmd.dynamicTemplate ? cmd.dynamicTemplate() : cmd.template;
        if (resolved !== undefined) {
          replaceRangeInContent(
            start,
            caret,
            resolved,
            cmd.cursorOffsetFromEnd ?? 0,
            cmd.selectText
          );
        }
        return;
      }

      if (cmd.actionType === 'transclude-picker') {
        replaceRangeInContent(start, caret, '![[');
        setWikiTrigger({ startIndex: start, isEmbed: true, query: '' });
        setWikiIndex(0);
        return;
      }

      if (cmd.actionType === 'wikilink-picker') {
        replaceRangeInContent(start, caret, '[[');
        setWikiTrigger({ startIndex: start, isEmbed: false, query: '' });
        setWikiIndex(0);
        return;
      }

      if (cmd.actionType === 'palette') {
        const snap = captureActiveTextareaSelection(ta, { start, end: caret });
        openCommandPaletteWithContext({ savedSelection: snap });
        return;
      }

      if (
        cmd.actionType === 'modal-web' ||
        cmd.actionType === 'modal-video' ||
        cmd.actionType === 'modal-image'
      ) {
        // Remove the typed /command right away and record insertion point
        replaceRangeInContent(start, caret, '');
        setPendingInsertRange({ start, end: start });
        setEmbedModalMode(
          cmd.actionType === 'modal-web'
            ? 'web'
            : cmd.actionType === 'modal-video'
              ? 'video'
              : 'image'
        );
        return;
      }

      if (cmd.actionType === 'flashcard') {
        replaceRangeInContent(start, caret, '');
        if (selectedNote && onCreateFlashcard) {
          const lineStart = noteContent.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
          const lineEndIdx = noteContent.indexOf('\n', caret);
          const lineEnd = lineEndIdx === -1 ? noteContent.length : lineEndIdx;
          const currentLine = (
            noteContent.slice(lineStart, start) + noteContent.slice(caret, lineEnd)
          ).trim();
          onCreateFlashcard({
            text: currentLine || noteTitle || selectedNote.title,
            sourceRef: {
              noteId: selectedNote.id,
              noteTitle: noteTitle || selectedNote.title,
              kind: 'markdown',
              excerpt: (currentLine || selectedNote.title).slice(0, 120),
            },
          });
        }
        return;
      }

      if (cmd.actionType === 'help') {
        replaceRangeInContent(start, caret, '');
        onOpenCommandGuide?.();
      }
    },
    [
      noteContent,
      noteTitle,
      onCreateFlashcard,
      onOpenCommandGuide,
      replaceRangeInContent,
      selectedNote,
      slashTrigger,
      textareaRef,
    ]
  );

  const handleSelectWikiItem = useCallback(
    async (item: WikiAutocompleteItem) => {
      if (!wikiTrigger) return;
      const ta = textareaRef.current;
      const caret = ta?.selectionStart ?? noteContent.length;
      let insertValue = item.insertValue;

      // Auto-generate ^block-id on source note if user picked a block without an ID
      if (
        item.kind === 'block' &&
        item.targetNoteId &&
        typeof item.targetLineIndex === 'number'
      ) {
        const target = notes.find((n) => n.id === item.targetNoteId);
        if (target) {
          const ensured = ensureBlockIdAtLine(target.content || '', item.targetLineIndex);
          if (ensured.changed) {
            await onUpdateOtherNote(target.id, ensured.updatedContent);
          }
          insertValue = `${target.title}#^${ensured.blockId}`;
        }
      }

      const prefix = wikiTrigger.isEmbed ? '![[' : '[[';
      const fullInsert = `${prefix}${insertValue}]]`;
      const start = wikiTrigger.startIndex;
      setWikiTrigger(null);
      replaceRangeInContent(start, caret, fullInsert);
    },
    [wikiTrigger, textareaRef, noteContent.length, notes, onUpdateOtherNote, replaceRangeInContent]
  );

  const handleInsertEmbedDirective = useCallback(
    (directive: string) => {
      const range = pendingInsertRange;
      setPendingInsertRange(null);
      if (range) {
        const needsLeadingNewline =
          range.start > 0 && noteContent[range.start - 1] !== '\n';
        const snippet = `${needsLeadingNewline ? '\n' : ''}${directive}\n`;
        replaceRangeInContent(range.start, range.end, snippet);
      } else {
        insertAtCursorOrEnd(`\n${directive}\n`);
      }
    },
    [pendingInsertRange, noteContent, replaceRangeInContent, insertAtCursorOrEnd]
  );

  const handlePinTimestampToNote = useCallback(
    (formattedTime: string) => {
      const chip = `[${formattedTime}] `;
      insertAtCursorOrEnd(chip);
    },
    [insertAtCursorOrEnd]
  );

  const handleEditorChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const ta = e.target;
      let nextVal = ta.value;
      let caret = ta.selectionStart ?? nextVal.length;
      const nativeInput = e.nativeEvent as InputEvent | undefined;
      const inputType = nativeInput?.inputType || '';

      // Touch-friendly double-slash (`//`) trigger for Android/tablet virtual keyboards:
      // Removes `//` immediately and opens CommandPaletteModal right at the caret without disturbing scroll.
      // Ignores pastes, drops, deletions, and URL protocols like `https://` or `http://`.
      const isPasteOrDrop =
        inputType === 'insertFromPaste' ||
        inputType === 'insertFromDrop' ||
        inputType === 'insertFromYank';
      const isDeletion =
        inputType.startsWith('delete') || nextVal.length < noteContent.length;
      if (
        !isPasteOrDrop &&
        !isDeletion &&
        caret >= 2 &&
        nextVal.slice(caret - 2, caret) === '//'
      ) {
        const charBefore = caret >= 3 ? nextVal[caret - 3] : '';
        if (charBefore !== ':' && charBefore !== '/') {
          const cleanedVal = nextVal.slice(0, caret - 2) + nextVal.slice(caret);
          const newCaret = caret - 2;
          const prevScrollTop = ta.scrollTop;
          setNoteContent(cleanedVal);
          lastEditorCursorRef.current = {
            selectionStart: newCaret,
            selectionEnd: newCaret,
            scrollTop: prevScrollTop,
          };
          setSlashTrigger(null);
          setWikiTrigger(null);
          window.setTimeout(() => {
            const el = textareaRef.current;
            if (!el) return;
            try {
              el.setSelectionRange(newCaret, newCaret);
              el.scrollTop = prevScrollTop;
            } catch {
              // ignore if textarea detached
            }
          }, 0);
          openCommandPaletteWithContext({
            savedSelection: {
              textarea: ta,
              restoreElement: ta,
              selectionStart: newCaret,
              selectionEnd: newCaret,
              scrollTop: prevScrollTop,
            },
          });
          return;
        }
      }

      // Instant Markdown auto-shortcuts on Space at line start:
      // `[] ` -> `- [ ] `
      // `" ` -> `> `
      // `>> ` -> collapsible `:::toggle ` block
      const lineStart = nextVal.lastIndexOf('\n', Math.max(0, caret - 1)) + 1;
      const lineBeforeCaret = nextVal.slice(lineStart, caret);

      if (lineBeforeCaret === '[] ') {
        const replacement = '- [ ] ';
        nextVal = nextVal.slice(0, lineStart) + replacement + nextVal.slice(caret);
        caret = lineStart + replacement.length;
        setNoteContent(nextVal);
        window.setTimeout(() => {
          textareaRef.current?.setSelectionRange(caret, caret);
        }, 0);
        setSlashTrigger(null);
        setWikiTrigger(null);
        return;
      }

      if (lineBeforeCaret === '" ') {
        const replacement = '> ';
        nextVal = nextVal.slice(0, lineStart) + replacement + nextVal.slice(caret);
        caret = lineStart + replacement.length;
        setNoteContent(nextVal);
        window.setTimeout(() => {
          textareaRef.current?.setSelectionRange(caret, caret);
        }, 0);
        setSlashTrigger(null);
        setWikiTrigger(null);
        return;
      }

      if (lineBeforeCaret === '>> ') {
        const replacement = ':::toggle Title\nHidden answer or details...\n:::\n';
        nextVal = nextVal.slice(0, lineStart) + replacement + nextVal.slice(caret);
        const selStart = lineStart + ':::toggle '.length;
        const selEnd = selStart + 'Title'.length;
        setNoteContent(nextVal);
        window.setTimeout(() => {
          textareaRef.current?.setSelectionRange(selStart, selEnd);
        }, 0);
        setSlashTrigger(null);
        setWikiTrigger(null);
        return;
      }

      setNoteContent(nextVal);
      lastEditorCursorRef.current = {
        selectionStart: caret,
        selectionEnd: ta.selectionEnd ?? caret,
        scrollTop: ta.scrollTop,
      };
      detectTriggers(nextVal, caret);
    },
    [detectTriggers, noteContent.length, setNoteContent, textareaRef]
  );

  const handleEditorKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      // Direct `/` + Enter trigger whenever the character immediately before selectionStart is `/`
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const ta = e.currentTarget;
        const caret = ta.selectionStart ?? 0;
        const selEnd = ta.selectionEnd ?? caret;
        if (caret > 0 && caret === selEnd && ta.value[caret - 1] === '/') {
          e.preventDefault();
          const snap = captureActiveTextareaSelection(ta, {
            start: caret - 1,
            end: caret,
          });
          setSlashTrigger(null);
          openCommandPaletteWithContext({ savedSelection: snap });
          return;
        }
      }

      // 1. Slash command keyboard navigation
      if (slashTrigger) {
        const items = filterSlashCommands(slashTrigger.query);
        if (e.key === 'Escape') {
          e.preventDefault();
          setSlashTrigger(null);
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSlashIndex((i) => (items.length ? (i + 1) % items.length : 0));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSlashIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
          return;
        }
        if (e.key === 'Enter') {
          const trimmedQuery = slashTrigger.query.trim().toLowerCase();
          // Typing `/` + Enter OR `/commands` + Enter opens the non-destructive Floating Command Palette
          if (trimmedQuery === '' || trimmedQuery === 'commands') {
            e.preventDefault();
            const ta = e.currentTarget;
            const caret = ta.selectionStart ?? noteContent.length;
            const snap = captureActiveTextareaSelection(ta, {
              start: slashTrigger.startIndex,
              end: caret,
            });
            setSlashTrigger(null);
            openCommandPaletteWithContext({ savedSelection: snap });
            return;
          }
          if (items[slashIndex]) {
            e.preventDefault();
            handleSelectSlashCommand(items[slashIndex]);
            return;
          }
        }
        if (e.key === 'Tab' && items[slashIndex]) {
          e.preventDefault();
          handleSelectSlashCommand(items[slashIndex]);
          return;
        }
      }

      // 2. WikiLink / Transclusion autocomplete keyboard navigation
      if (wikiTrigger) {
        const items = buildWikiAutocompleteItems(notes, wikiTrigger.query, selectedNote?.id);
        if (e.key === 'Escape') {
          e.preventDefault();
          setWikiTrigger(null);
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setWikiIndex((i) => (items.length ? (i + 1) % items.length : 0));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setWikiIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
          return;
        }
        if ((e.key === 'Enter' || e.key === 'Tab') && items[wikiIndex]) {
          e.preventDefault();
          void handleSelectWikiItem(items[wikiIndex]);
          return;
        }
      }

      // 3. Auto-expand `$$` + Enter into KaTeX block
      if (e.key === 'Enter' && !e.shiftKey) {
        const ta = e.currentTarget;
        const caret = ta.selectionStart ?? 0;
        const lineStart = ta.value.lastIndexOf('\n', Math.max(0, caret - 1)) + 1;
        const currentLine = ta.value.slice(lineStart, caret).trim();
        if (currentLine === '$$') {
          e.preventDefault();
          replaceRangeInContent(lineStart, caret, '$$\n\n$$', 3);
          return;
        }
      }
    },
    [
      slashTrigger,
      slashIndex,
      handleSelectSlashCommand,
      wikiTrigger,
      notes,
      selectedNote?.id,
      wikiIndex,
      handleSelectWikiItem,
      replaceRangeInContent,
    ]
  );

  // Listen for Command Palette (Ctrl+P) actions targeting the Notes workspace
  useEffect(() => {
    const onPalette = (ev: Event) => {
      const detail = (ev as CustomEvent<NotePaletteDispatchDetail>).detail;
      if (!detail) return;

      const saved = detail.savedSelection;
      const fallbackCursor = lastEditorCursorRef.current;
      const prepareEmbedInsert = (mode: EmbedPromptMode) => {
        if (saved) {
          const start = saved.triggerStart ?? saved.selectionStart;
          const end = saved.triggerEnd ?? saved.selectionEnd;
          if (saved.triggerStart !== undefined && saved.triggerEnd !== undefined) {
            replaceRangeInContent(start, end, '', 0, undefined, saved.scrollTop);
          }
          setPendingInsertRange({ start, end: start });
        } else if (fallbackCursor) {
          const pos = Math.max(0, Math.min(fallbackCursor.selectionStart, noteContent.length));
          setPendingInsertRange({ start: pos, end: pos });
        } else {
          const ta = textareaRef.current;
          if (ta) {
            const pos = ta.selectionStart ?? noteContent.length;
            setPendingInsertRange({ start: pos, end: pos });
          } else {
            setPendingInsertRange(null);
          }
        }
        setEmbedModalMode(mode);
      };

      switch (detail.action) {
        case 'embed-web':
          prepareEmbedInsert('web');
          break;
        case 'embed-video':
          prepareEmbedInsert('video');
          break;
        case 'embed-image':
          prepareEmbedInsert('image');
          break;
        case 'insert-image-file': {
          if (saved && saved.triggerStart !== undefined && saved.triggerEnd !== undefined) {
            replaceRangeInContent(saved.triggerStart, saved.triggerEnd, '', 0, undefined, saved.scrollTop);
          }
          onPaletteInsertImage?.();
          break;
        }
        case 'record-audio': {
          if (saved && saved.triggerStart !== undefined && saved.triggerEnd !== undefined) {
            replaceRangeInContent(saved.triggerStart, saved.triggerEnd, '', 0, undefined, saved.scrollTop);
          }
          onPaletteRecordAudio?.();
          break;
        }
        case 'embed-note': {
          onPaletteModeChange?.('split');
          const ta = textareaRef.current;
          const start =
            saved?.triggerStart ??
            saved?.selectionStart ??
            fallbackCursor?.selectionStart ??
            ta?.selectionStart ??
            noteContent.length;
          const end = saved?.triggerEnd ?? saved?.selectionEnd ?? fallbackCursor?.selectionEnd ?? start;
          replaceRangeInContent(start, end, '![[', 0, undefined, saved?.scrollTop ?? fallbackCursor?.scrollTop);
          setWikiTrigger({ startIndex: start, isEmbed: true, query: '' });
          setWikiIndex(0);
          break;
        }
        case 'insert-wikilink': {
          const ta = textareaRef.current;
          const start =
            saved?.triggerStart ??
            saved?.selectionStart ??
            fallbackCursor?.selectionStart ??
            ta?.selectionStart ??
            noteContent.length;
          const end = saved?.triggerEnd ?? saved?.selectionEnd ?? fallbackCursor?.selectionEnd ?? start;
          replaceRangeInContent(start, end, '[[', 0, undefined, saved?.scrollTop ?? fallbackCursor?.scrollTop);
          setWikiTrigger({ startIndex: start, isEmbed: false, query: '' });
          setWikiIndex(0);
          break;
        }
        case 'insert-h1':
          insertAtCursorOrEnd('# Heading 1', 0, 'Heading 1', saved);
          break;
        case 'insert-h2':
          insertAtCursorOrEnd('## Heading 2', 0, 'Heading 2', saved);
          break;
        case 'insert-h3':
          insertAtCursorOrEnd('### Heading 3', 0, 'Heading 3', saved);
          break;
        case 'insert-divider':
          insertAtCursorOrEnd('\n---\n', 0, undefined, saved);
          break;
        case 'insert-cloze':
          insertAtCursorOrEnd('{{c1::key term}}', 0, 'key term', saved);
          break;
        case 'insert-checklist':
          insertAtCursorOrEnd('- [ ] Task item', 0, 'Task item', saved);
          break;
        case 'insert-toc':
          insertAtCursorOrEnd('\n::toc\n', 0, undefined, saved);
          break;
        case 'insert-toggle':
          insertAtCursorOrEnd(
            '\n:::toggle Question or Toggle Title\nWrite hidden details or answer here...\n:::\n',
            0,
            'Question or Toggle Title',
            saved
          );
          break;
        case 'insert-callout':
          insertAtCursorOrEnd(
            '\n:::callout info Key Insight\nWrite your takeaway here...\n:::\n',
            0,
            'Key Insight',
            saved
          );
          break;
        case 'insert-math':
          insertAtCursorOrEnd('\n$$\nE = mc^2\n$$\n', 0, 'E = mc^2', saved);
          break;
        case 'insert-matrix':
          insertAtCursorOrEnd(
            '\n$$\n\\begin{bmatrix}\na & b \\\\\nc & d\n\\end{bmatrix}\n$$\n',
            0,
            'a & b',
            saved
          );
          break;
        case 'insert-date': {
          const now = new Date();
          const formatted = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
            2,
            '0'
          )}-${String(now.getDate()).padStart(2, '0')}`;
          insertAtCursorOrEnd(formatted, 0, undefined, saved);
          break;
        }
        case 'insert-table':
          insertAtCursorOrEnd(
            '\n| Concept | Formula | Notes |\n| --- | --- | --- |\n| Item 1 | $x = y$ | Key detail |\n',
            0,
            'Item 1',
            saved
          );
          break;
        case 'insert-code':
          insertAtCursorOrEnd('\n```python\n# Code here\n```\n', 0, '# Code here', saved);
          break;
        case 'insert-feynman':
          insertAtCursorOrEnd(
            '\n## Feynman Breakdown: Topic Name\n\n**Plain-English Explanation:**\nExplain this simply as if teaching a beginner...\n\n**Knowledge Gaps Spotted:**\n- \n\n**Analogy / Intuition:**\n- \n',
            0,
            'Topic Name',
            saved
          );
          break;
        case 'insert-cornell':
          insertAtCursorOrEnd(
            '\n## Cornell Topic\n\n### Cue Questions\n- What is the core mechanism?\n\n### Key Notes\n- \n\n### 2-Sentence Summary\n> \n',
            0,
            'Cornell Topic',
            saved
          );
          break;
        case 'insert-proof':
          insertAtCursorOrEnd(
            '\n:::callout info Theorem Name\nState the theorem or proposition here.\n:::\n\n**Proof:**\n$$\n\\text{Start derivation here}\n$$\n$\\blacksquare$\n',
            0,
            'Theorem Name',
            saved
          );
          break;
        case 'mode-split':
          onPaletteModeChange?.('split');
          break;
        case 'mode-edit':
          onPaletteModeChange?.('edit');
          break;
        case 'mode-preview':
          onPaletteModeChange?.('preview');
          break;
        case 'mode-stylus':
          onPaletteModeChange?.('stylus');
          break;
        case 'new-note':
          onPaletteNewNote?.();
          break;
        case 'toggle-sidebar':
          onPaletteToggleSidebar?.();
          break;
        case 'export-md':
          onPaletteExport?.('md');
          break;
        case 'export-pdf':
          onPaletteExport?.('pdf');
          break;
        case 'jump-heading':
          if (selectedNote && detail.headingSlug) {
            const el = document.getElementById(
              `heading-${selectedNote.id}-${detail.headingSlug}`
            );
            el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
          break;
      }
    };

    window.addEventListener('studyfey-note-palette-action', onPalette);
    return () => window.removeEventListener('studyfey-note-palette-action', onPalette);
  }, [
    insertAtCursorOrEnd,
    noteContent.length,
    onPaletteExport,
    onPaletteInsertImage,
    onPaletteModeChange,
    onPaletteNewNote,
    onPaletteRecordAudio,
    onPaletteToggleSidebar,
    replaceRangeInContent,
    selectedNote,
    textareaRef,
  ]);

  return {
    slashTrigger,
    slashIndex,
    setSlashIndex,
    closeSlashMenu: () => setSlashTrigger(null),
    handleSelectSlashCommand,
    wikiTrigger,
    wikiIndex,
    setWikiIndex,
    closeWikiMenu: () => setWikiTrigger(null),
    handleSelectWikiItem,
    embedModalMode,
    closeEmbedModal: () => setEmbedModalMode(null),
    handleInsertEmbedDirective,
    handlePinTimestampToNote,
    handleEditorChange,
    handleEditorKeyDown,
  };
}
