import React, { useState, useEffect, useRef } from 'react';
import { Video, Square, Mic, MicOff, Check } from 'lucide-react';
import { db } from '../db';
import type { NoteAttachment } from '../types';
import {
  blobToNoteAttachment,
  startWorkspaceRecording,
  type ActiveWorkspaceRecording,
} from '../utils/workspaceRecorder';
import { playTick } from '../utils/sound';

interface WorkspaceRecorderControlProps {
  workspaceContainerRef: React.RefObject<HTMLElement | null>;
  activeNoteId?: string;
  onRecordingSaved?: (noteId: string, attachment: NoteAttachment) => void;
}

export const WorkspaceRecorderControl: React.FC<WorkspaceRecorderControlProps> = ({
  workspaceContainerRef,
  activeNoteId,
  onRecordingSaved,
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [includeMic, setIncludeMic] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [savedLabel, setSavedLabel] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sessionRef = useRef<ActiveWorkspaceRecording | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      sessionRef.current?.cancel();
    };
  }, []);

  const handleStart = async () => {
    const container = workspaceContainerRef.current;
    if (!container) return;

    setErrorMsg(null);
    try {
      const active = await startWorkspaceRecording(container, includeMic);
      sessionRef.current = active;
      setIsRecording(true);
      setElapsedSec(0);
      playTick();

      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      const name = (err as DOMException)?.name;
      if (name !== 'AbortError' && name !== 'NotAllowedError') {
        setErrorMsg('Recorder unavailable');
        setTimeout(() => setErrorMsg(null), 3000);
      }
    }
  };

  const handleStopAndSave = async () => {
    const active = sessionRef.current;
    if (!active) return;

    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }

    setIsRecording(false);
    sessionRef.current = null;

    try {
      const { blob, mimeType, durationMs } = await active.stop();
      const attachment = await blobToNoteAttachment(blob, mimeType, durationMs);

      // Resolve target active notebook (or most recently updated notebook if none active)
      let targetNote = activeNoteId ? await db.notes.get(activeNoteId) : undefined;
      if (!targetNote) {
        const recent = await db.notes.orderBy('updatedAt').reverse().first();
        targetNote = recent;
      }

      if (!targetNote) {
        setErrorMsg('No active notebook to attach to');
        setTimeout(() => setErrorMsg(null), 3000);
        return;
      }

      const nextAttachments = [...(targetNote.attachments || []), attachment];
      await db.notes.update(targetNote.id, {
        attachments: nextAttachments,
        updatedAt: Date.now(),
      });

      playTick();
      onRecordingSaved?.(targetNote.id, attachment);
      setSavedLabel(`Saved to "${targetNote.title || 'Untitled'}"`);
      setTimeout(() => setSavedLabel(null), 3500);
    } catch (err) {
      console.warn('Failed to save workspace recording:', err);
      setErrorMsg('Failed to save recording');
      setTimeout(() => setErrorMsg(null), 3000);
    }
  };

  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const secs = String(elapsedSec % 60).padStart(2, '0');

  return (
    <div className="relative flex items-center gap-1">
      {!isRecording ? (
        <div className="flex items-center bg-oled-card border border-oled-border rounded-xl p-0.5">
          <button
            type="button"
            onClick={() => setIncludeMic((prev) => !prev)}
            className={`p-1.5 rounded-lg transition ${
              includeMic
                ? 'bg-brand-500/20 text-brand-300'
                : 'text-oled-muted hover:text-white'
            }`}
            title={includeMic ? 'Microphone ON for recording' : 'Microphone OFF (click to enable)'}
            aria-label={includeMic ? 'Disable microphone' : 'Enable microphone'}
          >
            {includeMic ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={handleStart}
            className="flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-medium text-zinc-300 hover:text-white hover:bg-oled-hover transition"
            title="Record StudyFey workspace container into active notebook attachments"
          >
            <Video className="w-3.5 h-3.5 text-rose-400" />
            <span className="hidden lg:inline">Record</span>
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={handleStopAndSave}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-rose-500/20 border border-rose-500/50 text-rose-200 hover:bg-rose-500/30 text-xs font-semibold transition animate-pulse"
          title="Stop recording and save directly into active notebook attachments"
        >
          <span className="w-2 h-2 rounded-full bg-rose-400" />
          <span className="font-mono">
            {mins}:{secs}
          </span>
          <Square className="w-3 h-3 fill-rose-300 text-rose-300" />
        </button>
      )}

      {(savedLabel || errorMsg) && (
        <div
          className={`fixed right-4 top-14 z-50 px-3 py-1.5 rounded-xl border text-xs font-medium shadow-xl flex items-center gap-1.5 ${
            errorMsg
              ? 'bg-red-950/90 border-red-500/40 text-red-200'
              : 'bg-oled-panel border-emerald-500/40 text-emerald-300'
          }`}
        >
          {!errorMsg && <Check className="w-3.5 h-3.5" />}
          <span>{errorMsg || savedLabel}</span>
        </div>
      )}
    </div>
  );
};
