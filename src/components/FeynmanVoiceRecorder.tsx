import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square, Trash2, Volume2, AlertCircle } from 'lucide-react';
import { ensureNativeAudioPermission } from '../utils/nativeBridge';

interface FeynmanVoiceRecorderProps {
  onTranscriptChunk: (text: string) => void;
  onStatusMessage?: (msg: string) => void;
}

type VoiceLang = 'en-US' | 'ar-SA';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export const FeynmanVoiceRecorder: React.FC<FeynmanVoiceRecorderProps> = ({
  onTranscriptChunk,
  onStatusMessage,
}) => {
  const [lang, setLang] = useState<VoiceLang>('en-US');
  const [isRecording, setIsRecording] = useState(false);
  const [mode, setMode] = useState<'idle' | 'speech' | 'audio'>('idle');
  const [interimText, setInterimText] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [audioClipUrl, setAudioClipUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const shouldKeepRecordingRef = useRef(false);

  useEffect(() => {
    return () => {
      shouldKeepRecordingRef.current = false;
      if (timerRef.current) window.clearInterval(timerRef.current);
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore
      }
      try {
        mediaRecorderRef.current?.stop();
      } catch {
        // ignore
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (audioClipUrl) URL.revokeObjectURL(audioClipUrl);
    };
  }, [audioClipUrl]);

  const startTimer = () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    setElapsedSec(0);
    timerRef.current = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
  };

  const stopTimer = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const stopRecording = () => {
    shouldKeepRecordingRef.current = false;
    stopTimer();
    setInterimText('');

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }

    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    setIsRecording(false);
    setMode('idle');
  };

  const startAudioFallback = async (reason?: string) => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      const msg =
        reason ||
        'Voice dictation & microphone recording are unavailable in this browser.';
      setErrorMsg(msg);
      onStatusMessage?.(msg);
      return;
    }

    try {
      const nativeGranted = await ensureNativeAudioPermission();
      if (!nativeGranted) {
        const msg =
          'Microphone permission was denied. Allow microphone access in browser/app settings to record.';
        setErrorMsg(msg);
        onStatusMessage?.(msg);
        stopRecording();
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size > 0) {
          if (audioClipUrl) URL.revokeObjectURL(audioClipUrl);
          const url = URL.createObjectURL(blob);
          setAudioClipUrl(url);
          onStatusMessage?.(
            'Voice memo recorded! Play it back below to transcribe your explanation.'
          );
        }
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
      };

      recorder.start();
      setIsRecording(true);
      setMode('audio');
      setErrorMsg(null);
      startTimer();
      onStatusMessage?.(
        reason ||
          'Live speech-to-text is unavailable here — recording an offline voice memo instead.'
      );
    } catch (err) {
      const denied =
        err instanceof DOMException &&
        (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
      const msg = denied
        ? 'Microphone permission was denied. Allow microphone access in browser/app settings to record.'
        : 'Could not start microphone recording on this device.';
      setErrorMsg(msg);
      onStatusMessage?.(msg);
      stopRecording();
    }
  };

  const startRecording = async () => {
    setErrorMsg(null);
    const SpeechCtor = getSpeechRecognitionCtor();

    if (!SpeechCtor) {
      await startAudioFallback(
        'Speech-to-text is not supported in this WebView/browser — switched to offline audio memo recording.'
      );
      return;
    }

    try {
      const recognition = new SpeechCtor();
      recognition.lang = lang;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognitionRef.current = recognition;
      shouldKeepRecordingRef.current = true;

      recognition.onstart = () => {
        setIsRecording(true);
        setMode('speech');
        startTimer();
      };

      recognition.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript || '';
          if (res.isFinal) {
            finalChunk += text + ' ';
          } else {
            interimChunk += text;
          }
        }
        setInterimText(interimChunk.trim());
        if (finalChunk.trim()) {
          onTranscriptChunk(finalChunk.trim());
        }
      };

      recognition.onerror = (event) => {
        const code = event.error || 'unknown';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          const msg =
            'Microphone permission denied. Please grant mic access to use voice dictation.';
          setErrorMsg(msg);
          onStatusMessage?.(msg);
          stopRecording();
        } else if (code === 'no-speech') {
          // Benign pause — keep listening
        } else {
          // Speech service offline or unsupported on WebView -> fall back to MediaRecorder
          shouldKeepRecordingRef.current = false;
          try {
            recognition.abort();
          } catch {
            // ignore
          }
          recognitionRef.current = null;
          stopTimer();
          setIsRecording(false);
          setMode('idle');
          void startAudioFallback(
            'Live speech recognition could not connect — recording offline audio memo instead.'
          );
        }
      };

      recognition.onend = () => {
        if (shouldKeepRecordingRef.current) {
          // Auto-restart on browsers that pause continuous dictation after silence
          try {
            recognition.start();
            return;
          } catch {
            // fall through to clean stop
          }
        }
        stopTimer();
        setIsRecording(false);
        setMode('idle');
        setInterimText('');
      };

      recognition.start();
    } catch {
      await startAudioFallback(
        'Could not launch live dictation — recording offline audio memo instead.'
      );
    }
  };

  const formatDuration = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins}:${rem.toString().padStart(2, '0')}`;
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => (isRecording ? stopRecording() : void startRecording())}
          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all min-h-[36px] ${
            isRecording
              ? 'bg-rose-600 hover:bg-rose-500 border-rose-500 text-white shadow-lg shadow-rose-950/30'
              : 'bg-oled-card hover:bg-oled-surface border-oled-border hover:border-cyan-500/40 text-oled-text'
          }`}
        >
          {isRecording ? (
            <>
              <span className="w-2 h-2 rounded-full bg-white animate-ping" />
              <Square size={12} className="fill-current" />
              <span>
                Stop ({formatDuration(elapsedSec)})
              </span>
            </>
          ) : (
            <>
              <Mic size={13} className="text-rose-400" />
              <span>Record Voice</span>
            </>
          )}
        </button>

        {/* Language Toggle EN / AR */}
        <div className="inline-flex items-center rounded-xl bg-oled-card border border-oled-border p-0.5">
          <button
            type="button"
            disabled={isRecording}
            onClick={() => setLang('en-US')}
            className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
              lang === 'en-US'
                ? 'bg-cyan-500/20 text-cyan-400'
                : 'text-oled-muted hover:text-oled-text'
            } disabled:opacity-50`}
            title="Dictate in English"
          >
            EN
          </button>
          <button
            type="button"
            disabled={isRecording}
            onClick={() => setLang('ar-SA')}
            className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
              lang === 'ar-SA'
                ? 'bg-cyan-500/20 text-cyan-400'
                : 'text-oled-muted hover:text-oled-text'
            } disabled:opacity-50`}
            title="Dictate in Arabic (العربية)"
          >
            عربي
          </button>
        </div>

        {isRecording && (
          <span className="text-[11px] text-rose-400 font-medium">
            {mode === 'speech'
              ? lang === 'ar-SA'
                ? 'جاري الاستماع والنسخ...'
                : 'Listening & transcribing...'
              : 'Recording offline voice memo...'}
          </span>
        )}
      </div>

      {interimText && (
        <div
          dir="auto"
          className="px-3 py-2 rounded-xl bg-cyan-500/10 border border-cyan-500/25 text-xs text-oled-text italic"
        >
          {interimText}
        </div>
      )}

      {errorMsg && (
        <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400">
          <AlertCircle size={14} className="shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {audioClipUrl && (
        <div className="flex flex-wrap items-center gap-2.5 p-2.5 rounded-xl bg-oled-card border border-oled-border">
          <Volume2 size={15} className="text-cyan-400 shrink-0" />
          <audio controls src={audioClipUrl} className="h-8 flex-1 min-w-[180px]" />
          <button
            type="button"
            onClick={() => {
              URL.revokeObjectURL(audioClipUrl);
              setAudioClipUrl(null);
            }}
            className="p-1.5 rounded-lg text-oled-muted hover:text-rose-400 hover:bg-oled-surface transition-colors"
            title="Delete audio memo"
          >
            <Trash2 size={14} />
          </button>
        </div>
      )}
    </div>
  );
};
