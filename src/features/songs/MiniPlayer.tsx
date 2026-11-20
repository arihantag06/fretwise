import type { PointerEvent } from 'react';
import { Icon } from '../../components/Icon';
import { parseSongTitle } from '../../lyrics/search';

interface Props {
  /** Song or video title; "Artist - Song" is shown as song with the artist underneath. */
  title: string;
  /** Shown under the title when it names no artist. */
  fallbackSubtitle: string;
  artwork?: string;
  playing: boolean;
  time: number;
  duration: number;
  onToggle: () => void;
  /** Moves the playhead without changing whether it's playing. */
  onScrub: (t: number) => void;
}

const SKIP_SECONDS = 5;

/** Playback controls fixed to the bottom of the screen, so the song can be paused from anywhere on the page. */
export function MiniPlayer({ title, fallbackSubtitle, artwork, playing, time, duration, onToggle, onScrub }: Props) {
  const { artist, title: song } = parseSongTitle(title);
  const clamp = (t: number) => Math.min(Math.max(0, t), duration || t);
  const scrubTo = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (duration) onScrub(clamp(((e.clientX - box.left) / box.width) * duration));
  };

  return (
    <div className="mini-player" role="region" aria-label="Player">
      {artwork
        ? <img className="mini-art" src={artwork} alt="" />
        : <span className="mini-art placeholder"><Icon name="songs" size={20} /></span>}
      <div className="mini-info">
        <span className="mini-title">{song || title}</span>
        <span className="mini-subtitle">{artist || fallbackSubtitle}</span>
      </div>
      <div className="mini-controls">
        <button className="mini-btn" onClick={() => onScrub(clamp(time - SKIP_SECONDS))} aria-label={`Back ${SKIP_SECONDS} seconds`}>
          <Icon name="back" size={18} filled />
        </button>
        <button className="mini-btn primary" onClick={onToggle} aria-label={playing ? 'Pause' : 'Play'}>
          <Icon name={playing ? 'pause' : 'resume'} size={16} filled />
        </button>
        <button className="mini-btn" onClick={() => onScrub(clamp(time + SKIP_SECONDS))} aria-label={`Forward ${SKIP_SECONDS} seconds`}>
          <Icon name="forward" size={18} filled />
        </button>
      </div>
      <div className="mini-progress" onPointerDown={scrubTo} aria-hidden>
        <div className="mini-progress-fill" style={{ width: `${duration ? Math.min(100, (time / duration) * 100) : 0}%` }} />
      </div>
    </div>
  );
}
