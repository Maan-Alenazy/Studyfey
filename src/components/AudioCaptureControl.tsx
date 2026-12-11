import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Square, Upload } from 'lucide-react';
import {
  ensureNativeAudioPermission,
  isAndroidNativeBridgeAvailable,
  openNativeFilePicker,
} from '../utils/nativeBridge';
import { saveMediaBlob } from '../utils/mediaStore';
import type { MediaAssetRecord } from '../types';

interface AudioCaptureControlProps {
  onCaptured: (record: MediaAssetRecord) => void;
  defaultLabel?: string;
  compact?: boolean;
  className?: string;
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return 'audio/webm';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // continue
    }
  }
  return '';
}

export const AudioCaptureControl: React.FC<AudioCaptureControlProps> = ({
  onCaptured,
  defaultLabel = 'Voice Note',
  compact = false,
  className = '',
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startTimeRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopTracks = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      try {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
          recorderRef.current.stop();
        }
      } catch {
        // ignore
      }
      stopTracks();
    };
  }, []);

  const acquireMicrophoneStream = async (): Promise<MediaStream> => {
    const constraintAttempts: MediaStreamConstraints[] = [
      { audio: true },
      {
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      },
      {
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
      },
    ];

    let lastError: unknown = null;
    for (let i = 0; i < constraintAttempts.length; i++) {
      try {
        return await navigator.mediaDevices.getUserMedia(constraintAttempts[i]);
      } catch (err) {
        lastError = err;
        const errName = (err as { name?: string })?.name || '';
        const errMsg = (err as { message?: string })?.message || '';
        // Do not retry if the user explicitly denied microphone permission
        if (
          errName === 'NotAllowedError' ||
          errName === 'PermissionDeniedError' ||
          errName === 'SecurityError' ||
          /permission denied/i.test(errMsg)
        ) {
          throw err;
        }
        const shouldRetry =
          errName === 'NotReadableError' ||
          errName === 'OverconstrainedError' ||
          errName === 'AbortError' ||
          /could not start audio source|audio source|device in use/i.test(errMsg);
        if (!shouldRetry || i === constraintAttempts.length - 1) {
          throw err;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 250));
      }
    }
    throw lastError ?? new Error('Unable to access microphone.');
  };

  const formatMicrophoneError = (err: unknown): string => {
    const errName = (err as { name?: string })?.name || '';
    const errMsg = (err as { message?: string })?.message || '';
    if (
      errName === 'NotAllowedError' ||
      errName === 'PermissionDeniedError' ||
      errName === 'SecurityError' ||
      /permission denied/i.test(errMsg)
    ) {
      return 'Microphone permission was denied. Enable Microphone access for StudyFey in Android Settings, or tap Attach Audio.';
    }
    if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
      return 'No microphone was detected on this device. Use Attach Audio to add a clip instead.';
    }
    if (
      errName === 'NotReadableError' ||
      /could not start audio source|audio source|device in use/i.test(errMsg)
    ) {
      return 'Could not start microphone (another app may be using it, or Android blocked mic capture). Close other audio apps, check StudyFey Microphone permission, or use Attach Audio.';
    }
    return errMsg || 'Microphone access failed. Allow microphone permission or tap Attach Audio.';
  };

  const handleStartRecording = async () => {
    setErrorMsg(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMsg('Microphone recording is not supported on this device. Use Attach Audio instead.');
      return;
    }
    const nativeGranted = await ensureNativeAudioPermission();
    if (!nativeGranted) {
      setErrorMsg(
        'Microphone permission was denied. Enable Microphone access for StudyFey in Android Settings, or tap Attach Audio.'
      );
      return;
    }
    try {
      const stream = await acquireMicrophoneStream();
      streamRef.current = stream;
      chunksRef.current = [];
      const mimeType = pickSupportedAudioMime();
      let recorder: MediaRecorder;
      try {
        recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);
      } catch {
        recorder = new MediaRecorder(stream);
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const durationMs = Math.max(500, Date.now() - startTimeRef.current);
        const resolvedMime =
          recorder.mimeType || mimeType || chunksRef.current[0]?.type || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: resolvedMime });
        stopTracks();
        setIsRecording(false);

        if (blob.size === 0) {
          setErrorMsg('No audio was captured. Please try again.');
          return;
        }

        setIsSaving(true);
        void (async () => {
          try {
            const stamp = new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });
            const saved = await saveMediaBlob(blob, {
              kind: 'audio',
              name: `${defaultLabel} (${stamp})`,
              mimeType: resolvedMime,
              durationMs,
            });
            onCaptured(saved);
          } catch (err) {
            setErrorMsg((err as Error)?.message || 'Failed to save audio clip.');
          } finally {
            setIsSaving(false);
          }
        })();
      };

      recorderRef.current = recorder;
      startTimeRef.current = Date.now();
      setElapsedSec(0);
      setIsRecording(true);
      recorder.start(250);
      timerRef.current = window.setInterval(() => {
        setElapsedSec(Math.floor((Date.now() - startTimeRef.current) / 1000));
      }, 250);
    } catch (err) {
      stopTracks();
      setIsRecording(false);
      setErrorMsg(formatMicrophoneError(err));
    }
  };

  const handleStopRecording = () => {
    try {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
    } catch {
      stopTracks();
      setIsRecording(false);
    }
  };

  const savePickedAudioFile = async (file: File) => {
    setErrorMsg(null);
    setIsSaving(true);
    try {
      const saved = await saveMediaBlob(file, {
        kind: 'audio',
        name: file.name.replace(/\.[^.]+$/, '') || defaultLabel,
        mimeType: file.type || undefined,
      });
      onCaptured(saved);
    } catch (err) {
      setErrorMsg((err as Error)?.message || 'Failed to attach audio file.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleTriggerUpload = async () => {
    setErrorMsg(null);
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker('audio/*,.mp3,.wav,.m4a,.ogg,.webm,.aac');
        if (picked) {
          await savePickedAudioFile(picked);
          return;
        }
        return;
      } catch {
        // fall through to standard file input
      }
    }
    fileInputRef.current?.click();
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        {!isRecording ? (
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleStartRecording()}
            data-testid="record_audio_button"
            className={`inline-flex items-center gap-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 font-semibold transition disabled:opacity-40 ${
              compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-2 text-xs min-h-[38px]'
            }`}
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Mic className="w-3.5 h-3.5" />
            )}
            <span>Record Audio</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleStopRecording}
            data-testid="stop_audio_button"
            className={`inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold shadow transition animate-pulse ${
              compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-2 text-xs min-h-[38px]'
            }`}
          >
            <Square className="w-3 h-3 fill-current" />
            <span>Stop · {formatTimer(elapsedSec)}</span>
          </button>
        )}

        <button
          type="button"
          disabled={isRecording || isSaving}
          onClick={() => void handleTriggerUpload()}
          data-testid="attach_audio_file_button"
          className={`inline-flex items-center gap-1.5 rounded-xl bg-oled-card hover:bg-oled-hover border border-oled-border text-zinc-200 hover:text-white font-medium transition disabled:opacity-40 ${
            compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-2 text-xs min-h-[38px]'
          }`}
        >
          <Upload className="w-3.5 h-3.5 text-brand-400" />
          <span>Attach Audio</span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm,.aac"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void savePickedAudioFile(f);
          }}
        />
      </div>

      {errorMsg && (
        <p className="text-[11px] text-rose-400 leading-snug">{errorMsg}</p>
      )}
    </div>
  );
};
