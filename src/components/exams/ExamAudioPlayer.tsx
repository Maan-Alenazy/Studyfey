import React, { useEffect, useRef, useState } from 'react';
import { Lock, Pause, Play, Volume2 } from 'lucide-react';
import { useMediaBlobUrl } from '../../db/examsStore';

export interface ExamAudioPlayerProps {
  mediaId?: string;
  /** Optional play limit (0 or undefined = unlimited) */
  maxPlays?: number;
  /** Persisted play count from IndexedDB attempt */
  playsUsed: number;
  /** True during post-exam review (unlocks replay freely) */
  isReviewMode?: boolean;
  onIncrementPlayCount?: () => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const ExamAudioPlayer: React.FC<ExamAudioPlayerProps> = ({
  mediaId,
  maxPlays = 0,
  playsUsed,
  isReviewMode = false,
  onIncrementPlayCount,
}) => {
  const { url, loading, error } = useMediaBlobUrl(mediaId);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const hasCountedCurrentRunRef = useRef<boolean>(false);

  const hasLimit = !isReviewMode && maxPlays > 0;
  const remaining = hasLimit ? Math.max(0, maxPlays - playsUsed) : Infinity;
  const isLocked = hasLimit && remaining <= 0 && !isPlaying;

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    hasCountedCurrentRunRef.current = false;
  }, [mediaId]);

  const handleTogglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || !url) return;

    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
      return;
    }

    if (isLocked) return;

    try {
      // Count a play once per start (so pausing & resuming mid-clip does not burn another play)
      if (!hasCountedCurrentRunRef.current) {
        hasCountedCurrentRunRef.current = true;
        if (!isReviewMode && onIncrementPlayCount) {
          onIncrementPlayCount();
        }
      }
      await audio.play();
      setIsPlaying(true);
    } catch {
      setIsPlaying(false);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const audio = audioRef.current;
    if (!audio) return;
    const nextTime = Number(e.target.value);
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  if (!mediaId) {
    return (
      <div className="p-3 rounded-xl border border-oled-border bg-oled-card text-xs text-oled-muted">
        No audio clip attached to this listening question.
      </div>
    );
  }

  if (loading) {
    return (
      <div className="p-3 rounded-xl border border-oled-border bg-oled-card text-xs text-oled-muted">
        Loading audio track...
      </div>
    );
  }

  if (error || !url) {
    return (
      <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-300">
        Audio track could not be loaded from offline storage.
      </div>
    );
  }

  return (
    <div className="p-3 rounded-xl border border-brand-500/30 bg-brand-500/10 space-y-2">
      <audio
        ref={audioRef}
        src={url}
        preload="metadata"
        onLoadedMetadata={(e) => {
          setDuration(e.currentTarget.duration || 0);
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime || 0);
        }}
        onEnded={() => {
          setIsPlaying(false);
          hasCountedCurrentRunRef.current = false;
        }}
        onPause={() => setIsPlaying(false)}
        onPlay={() => setIsPlaying(true)}
      />

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void handleTogglePlay()}
          disabled={isLocked}
          data-testid="exam_audio_play_button"
          aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
          className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 transition shadow ${
            isLocked
              ? 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
              : 'bg-brand-500 hover:bg-brand-600 text-white'
          }`}
        >
          {isLocked ? (
            <Lock className="w-4 h-4" />
          ) : isPlaying ? (
            <Pause className="w-4 h-4 fill-current" />
          ) : (
            <Play className="w-4 h-4 fill-current ml-0.5" />
          )}
        </button>

        <div className="flex-1 min-w-0 space-y-1">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-white">
              <Volume2 className="w-3.5 h-3.5 text-brand-400" />
              <span>Listening Track</span>
            </span>
            {hasLimit ? (
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                  remaining > 0
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                }`}
              >
                {remaining > 0
                  ? `${remaining} ${remaining === 1 ? 'play' : 'plays'} remaining`
                  : 'Play limit reached'}
              </span>
            ) : (
              <span className="text-[11px] text-oled-muted">
                {isReviewMode ? 'Unlimited replay (Review)' : 'Unlimited plays'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono text-zinc-300 w-9 shrink-0">
              {formatTime(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : 1}
              step={0.1}
              value={Math.min(currentTime, duration > 0 ? duration : 1)}
              disabled={isLocked}
              onChange={handleSeek}
              aria-label="Audio scrub bar"
              className="flex-1 accent-brand-400 h-1.5 bg-zinc-700 rounded-lg cursor-pointer disabled:opacity-40"
            />
            <span className="text-[11px] font-mono text-zinc-400 w-9 text-right shrink-0">
              {formatTime(duration)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
