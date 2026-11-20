import { useMemo, useRef, useState } from 'react';
import { useFollowScroll } from '../../components/scroll';
import { isSynced, parseLyrics, shiftLyrics, toLrc } from '../../lyrics/lyrics';
import { setLyrics, useLyrics } from '../../store/lyrics';
import { LyricsSearch } from './LyricsSearch';

interface Props {
  songKey: string;
  /** Song or video title, used to search for lyrics online. */
  title: string;
  duration: number;
  currentTime?: number;
  onSeek?: (t: number) => void;
}

const LOOKAHEAD = 0.15;

export function LyricsPanel({ songKey, title, duration, currentTime, onSeek }: Props) {
  const stored = useLyrics(songKey);
  const [editing, setEditing] = useState(false);
  const [searching, setSearching] = useState(false);
  const [draft, setDraft] = useState('');
  const [stamps, setStamps] = useState<number[] | null>(null);

  const lines = useMemo(() => (stored ? parseLyrics(stored) : []), [stored]);
  const synced = isSynced(lines);
  const playing = currentTime !== undefined;
  const active = synced && playing
    ? lines.reduce((acc, l, i) => (l.time! <= currentTime + LOOKAHEAD ? i : acc), -1)
    : -1;
  const { containerRef, itemRefs, scrollHandlers } = useFollowScroll(stamps ? stamps.length : active);
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;

  const syncedLines = useMemo(() => lines.map((line, i) => (
    <div
      key={i}
      ref={(el) => { itemRefs.current[i] = el; }}
      className={`lyric-line ${i === active ? 'active' : i < active ? 'past' : ''}`}
      onClick={() => onSeekRef.current?.(line.time!)}
    >
      {line.text || '♪'}
    </div>
  )), [lines, active, itemRefs]);

  const openEditor = () => {
    setDraft(stored ?? '');
    setEditing(true);
  };
  const save = () => {
    setLyrics(songKey, draft);
    setEditing(false);
    setStamps(null);
  };
  const shift = (seconds: number) => setLyrics(songKey, toLrc(shiftLyrics(lines, seconds)));

  const stampLine = () => {
    if (!stamps || currentTime === undefined) return;
    const next = [...stamps, currentTime];
    if (next.length < lines.length) return setStamps(next);
    setLyrics(songKey, toLrc(lines.map((l, i) => ({ ...l, time: next[i] }))));
    setStamps(null);
  };

  if (searching) {
    return (
      <LyricsSearch
        title={title}
        duration={duration}
        onPick={(text) => { setLyrics(songKey, text); setSearching(false); setEditing(false); setStamps(null); }}
        onCancel={() => setSearching(false)}
      />
    );
  }

  if (editing) {
    return (
      <div className="card lyrics-editor">
        <h3>Your lyrics</h3>
        <p className="muted small">
          Paste the lyrics one line per row, or an LRC file with [mm:ss] timestamps. Lyrics stay on this device.
        </p>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={'[00:12.00] First line of the song\n[00:15.50] Second line\n\n…or plain lines without timestamps'}
          spellCheck={false}
        />
        <div className="btn-row">
          <button className="btn btn-ghost btn-small" onClick={() => setSearching(true)}>Search online</button>
          <label className="btn btn-ghost btn-small file-btn">
            Load .lrc or .txt file
            <input type="file" accept=".lrc,.txt,text/plain" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setDraft(await f.text()); }} />
          </label>
        </div>
        <div className="btn-row">
          <button className="btn btn-primary" onClick={save} disabled={!draft.trim()}>Save lyrics</button>
          <button className="btn btn-ghost" onClick={() => setEditing(false)}>Cancel</button>
          {stored && <button className="btn btn-ghost" onClick={() => { setLyrics(songKey, null); setEditing(false); }}>Remove</button>}
        </div>
      </div>
    );
  }

  if (!lines.length) {
    return (
      <div className="card lyrics-empty">
        <h3>Lyrics</h3>
        <p className="muted small">
          Add the song's lyrics to follow along line by line as it plays. Synced lyrics also make the chord sheet follow the song.
        </p>
        <div className="btn-row">
          <button className="btn btn-primary" onClick={() => setSearching(true)}>Find lyrics</button>
          <button className="btn btn-ghost" onClick={openEditor}>Paste lyrics</button>
        </div>
      </div>
    );
  }

  if (stamps !== null) {
    const next = stamps.length;
    return (
      <div className="card">
        <div className="row-between">
          <h3>Syncing line {next + 1} of {lines.length}</h3>
          <button className="btn btn-ghost btn-small" onClick={() => setStamps(null)}>Cancel</button>
        </div>
        <div className="scroll-panel lyrics-sheet" ref={containerRef} {...scrollHandlers}>
          {lines.map((l, i) => (
            <div
              key={i}
              ref={(el) => { itemRefs.current[i] = el; }}
              className={`lyric-line ${i === next ? 'active' : i < next ? 'past' : ''}`}
            >
              {l.text || '♪'}
            </div>
          ))}
        </div>
        <div className="sync-bar">
          <button className="btn btn-primary sync-btn" onClick={stampLine} disabled={!playing}>
            {playing ? 'Line starts now' : 'Press play first'}
          </button>
        </div>
      </div>
    );
  }

  if (!synced) {
    return (
      <div className="card">
        <div className="row-between">
          <h3>Lyrics</h3>
          <button className="btn btn-ghost btn-small" onClick={openEditor}>Edit</button>
        </div>
        <p className="muted small">
          These lyrics have no timings yet. Start syncing, play the song, and tap once as each line begins. It takes one listen.
        </p>
        <button className="btn btn-primary" onClick={() => setStamps([])}>Start syncing</button>
        <div className="scroll-panel lyrics-sheet static">
          {lines.map((l, i) => <div key={i} className="lyric-line">{l.text}</div>)}
        </div>
      </div>
    );
  }

  return (
    <div className="card">
      <div className="row-between lyrics-tools">
        <div className="btn-row">
          <button className="btn btn-ghost btn-small" onClick={() => shift(-0.25)} title="Show lyrics earlier">−0.25s</button>
          <button className="btn btn-ghost btn-small" onClick={() => shift(0.25)} title="Show lyrics later">+0.25s</button>
        </div>
        <div className="btn-row">
          <button className="btn btn-ghost btn-small" onClick={() => setStamps([])}>Re-sync</button>
          <button className="btn btn-ghost btn-small" onClick={openEditor}>Edit</button>
        </div>
      </div>

      <div className={`scroll-panel lyrics-sheet ${playing ? 'playing' : ''}`} ref={containerRef} {...scrollHandlers}>
        {syncedLines}
      </div>
    </div>
  );
}
