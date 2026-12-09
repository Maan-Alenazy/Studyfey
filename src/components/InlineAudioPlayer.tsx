import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, Trash2, Volume2 } from 'lucide-react';
import { getMediaBlob } from '../utils/mediaStore';

interface InlineAudioPlayerProps {
  mediaId: string;
  label?: string;
  compact?: boolean;
  isLightPaper?: boolean;
  onDelete?: () => void;
  className?: string;
}

const SPEED_STEPS = [1, 1.5, 2] as const;

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export const InlineAudioPlayer: React.FC<InlineAudioPlayerProps> = ({
  mediaId,
  label,
  compact = false,
  isLightPaper = false,
  onDelete,
  className = '',
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [displayName, setDisplayName] = useState<string>(label || 'Audio Note');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speedIndex, setSpeedIndex] = useState(0);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setMissing(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);

    void (async () => {
      const rec = await getMediaBlob(mediaId);
      if (!active) return;
      if (!rec || !rec.blob) {
        setMissing(true);
        setObjectUrl(null);
        return;
      }
      createdUrl = URL.createObjectURL(rec.blob);
      setObjectUrl(createdUrl);
      if (!label && rec.name) {
        setDisplayName(rec.name);
      }
      if (rec.durationMs && rec.durationMs > 0) {
        setDuration(rec.durationMs / 1000);
      }
    })();

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [mediaId, label]);

  const speed = SPEED_STEPS[speedIndex];

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed, objectUrl]);

  const handleTogglePlay = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const audio = audioRef.current;
    if (!audio || !objectUrl) return;
    if (audio.paused) {
      try {
        audio.playbackRate = speed;
        await audio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.stopPropagation();
    const nextTime = Number(e.target.value);
    setCurrentTime(nextTime);
    if (audioRef.current && Number.isFinite(nextTime)) {
      audioRef.current.currentTime = nextTime;
    }
  };

  const handleCycleSpeed = (e: React.MouseEvent) => {
    e.stopPropagation();
    setSpeedIndex((prev) => (prev + 1) % SPEED_STEPS.length);
  };

  if (missing) {
    return (
      <div
        className={`my-2 flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
          isLightPaper
            ? 'bg-zinc-100 border-zinc-300 text-zinc-500'
            : 'bg-oled-card border-oled-border text-oled-muted'
        } ${className}`}
      >
        <span className="flex items-center gap-1.5 truncate">
          <Volume2 className="w-3.5 h-3.5 opacity-60 shrink-0" />
          <span>Audio clip unavailable ({label || mediaId})</span>
        </span>
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="p-1 rounded-lg hover:bg-red-500/15 text-red-400"
            title="Remove audio"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      data-testid="inline_audio_player"
      className={`my-2 rounded-xl border transition ${
        compact ? 'px-2.5 py-2' : 'px-3 py-2.5'
      } ${
        isLightPaper
          ? 'bg-zinc-100/95 border-zinc-300 text-zinc-900'
          : 'bg-oled-card/95 border-oled-border text-white'
      } ${className}`}
    >
      {objectUrl && (
        <audio
          ref={audioRef}
          src={objectUrl}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onDurationChange={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onTimeUpdate={(e) => {
            setCurrentTime(e.currentTarget.currentTime);
          }}
          onEnded={() => {
            setIsPlaying(false);
            setCurrentTime(0);
          }}
          onPause={() => setIsPlaying(false)}
          onPlay={() => setIsPlaying(true)}
        />
      )}

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={handleTogglePlay}
          disabled={!objectUrl}
          aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
          className="w-9 h-9 rounded-full bg-brand-500 hover:bg-brand-400 text-white flex items-center justify-center shrink-0 shadow-sm disabled:opacity-40 transition"
        >
          {isPlaying ? (
            <Pause className="w-4 h-4 fill-current" />
          ) : (
            <Play className="w-4 h-4 fill-current ml-0.5" />
          )}
        </button>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span
              className={`text-xs font-semibold truncate flex items-center gap-1.5 ${
                isLightPaper ? 'text-zinc-800' : 'text-zinc-100'
              }`}
            >
              <Volume2 className="w-3.5 h-3.5 text-brand-400 shrink-0" />
              <span className="truncate">{label || displayName}</span>
            </span>
            <span
              className={`text-[10px] font-mono shrink-0 ${
                isLightPaper ? 'text-zinc-500' : 'text-oled-muted'
              }`}
            >
              {formatClock(currentTime)} / {formatClock(duration)}
            </span>
          </div>

          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 1}
            step={0.1}
            value={Math.min(currentTime, duration > 0 ? duration : 1)}
            onChange={handleSeek}
            aria-label="Audio playback progress"
            className="w-full h-1.5 accent-brand-500 cursor-pointer rounded-lg"
          />
        </div>

        <button
          type="button"
          onClick={handleCycleSpeed}
          title="Change playback speed (1x / 1.5x / 2x)"
          aria-label={`Playback speed ${speed}x`}
          className={`px-2 py-1 rounded-lg border text-[11px] font-mono font-bold shrink-0 min-h-[32px] transition ${
            speed !== 1
              ? 'bg-brand-500/20 border-brand-500/45 text-brand-300'
              : isLightPaper
              ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-zinc-200'
              : 'bg-oled-bg border-oled-border text-zinc-300 hover:text-white'
          }`}
        >
          {speed}x
        </button>

        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            title="Remove audio"
            aria-label="Remove audio"
            className="p-1.5 rounded-lg text-oled-muted hover:text-red-400 hover:bg-red-500/10 transition shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
