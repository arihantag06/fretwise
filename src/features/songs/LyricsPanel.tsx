import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChordSegment } from '../../audio/songAnalysis';
import { attachToWords, isSynced, parseLyrics, placeChords, shiftLyrics, toLrc } from '../../lyrics/lyrics';
import { setLyrics, useLyrics } from '../../store/lyrics';
import { LyricsSearch } from './LyricsSearch';

interface Props {
  songKey: string;
  /** Song or video title, used to search for lyrics online. */
  title: string;
  segments: ChordSegment[];
  duration: number;
  currentTime?: number;
  onSeek?: (t: number) => void;
  name: (chordKey: string) => string;
}

const LOOKAHEAD = 0.15;

export function LyricsPanel({ songKey, title, segments, duration, currentTime, onSeek, name }: Props) {
  const stored = useLyrics(songKey);
  const [editing, setEditing] = useState(false);
  const [searching, setSearching] = useState(false);
  const [draft, setDraft] = useState('');
  const [stamps, setStamps] = useState<number[] | null>(null);
  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);

  const lines = useMemo(() => (stored ? parseLyrics(stored) : []), [stored]);
  const synced = isSynced(lines);
  const placed = useMemo(() => (synced ? placeChords(lines, segments, duration) : null), [synced, lines, segments, duration]);
  const playing = currentTime !== undefined;
  const active = placed && playing
    ? placed.lines.reduce((acc, l, i) => (l.time <= currentTime + LOOKAHEAD ? i : acc), -1)
    : -1;
  const currentSeg = playing ? segments.findIndex((s) => currentTime >= s.start && currentTime < s.end) : -1;

  useEffect(() => {
    if (active > 0) lineRefs.current[active]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [active]);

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

  const seekTo = (t: number) => onSeek?.(t);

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
        <h3>Lyrics with chords</h3>
        <p className="muted small">
          Add the song's lyrics to see each chord above the word where it changes, highlighted line by line as the song plays.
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
        <div className="lyrics-sheet">
          {lines.map((l, i) => (
            <div
              key={i}
              ref={(el) => { lineRefs.current[i] = el; if (i === next) el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }}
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

  if (!placed) {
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
        <div className="lyrics-sheet static">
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

      <div className={`lyrics-sheet ${playing ? 'playing' : ''}`}>
        {placed.intro.length > 0 && (
          <div className="lyrics-intro">
            <span className="muted small">Intro</span>
            {placed.intro.map((c) => (
              <button key={c.index} className={`lyric-chord ${c.index === currentSeg ? 'now' : ''}`} onClick={() => seekTo(segments[c.index].start)}>
                {name(c.chord)}
              </button>
            ))}
          </div>
        )}
        {placed.lines.map((line, i) => (
          <div
            key={i}
            ref={(el) => { lineRefs.current[i] = el; }}
            className={`lyric-line ${i === active ? 'active' : i < active ? 'past' : ''}`}
            onClick={() => seekTo(line.time)}
          >
            {attachToWords(line.text || '♪', line.chords).map((w, wi) => (
              <span key={wi} className="word">
                <span className="word-chords">
                  {w.chords.map((c) => (
                    <button
                      key={c.index}
                      className={`lyric-chord ${c.index === currentSeg ? 'now' : ''}`}
                      onClick={(e) => { e.stopPropagation(); seekTo(segments[c.index].start); }}
                    >
                      {name(c.chord)}
                    </button>
                  ))}
                </span>
                <span className="word-text">{w.text}</span>
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
