import { type RefObject, memo, useCallback, useMemo, useRef, useState } from 'react';
import { strum } from '../../audio/synth';
import { type SheetLine, alignToLyrics, parseChordSheet, transposeChordName } from '../../chordsheet/sheet';
import { useFollowScroll } from '../../components/scroll';
import { parseLyrics } from '../../lyrics/lyrics';
import { chordFromName, mod12, voicingMidi, voicingsFor } from '../../music/theory';
import { setChordSheet, useChordSheet } from '../../store/chordSheets';
import { useLyrics } from '../../store/lyrics';
import { ChordSheetSearch } from './ChordSheetSearch';

interface Props {
  songKey: string;
  /** Song or video title, used to search for a chord sheet. */
  title: string;
  transpose: number;
  currentTime?: number;
  onSeek?: (t: number) => void;
}

const LOOKAHEAD = 0.15;
const capoFrom = (text: string) => Number(/capo\s*(?:on\s*)?(\d{1,2})/i.exec(text)?.[1] ?? 0);

/** Strums a written chord in its easiest voicing, with the bass note of slash chords underneath. */
function playChord(name: string) {
  const parsed = chordFromName(name);
  if (!parsed) return;
  const notes = voicingMidi(voicingsFor(parsed.chord)[0]);
  if (parsed.bass === undefined) return strum(notes);
  let bass = 40 + mod12(parsed.bass - 4);
  if (bass >= notes[0]) bass -= 12;
  strum([bass, ...notes]);
}

interface LinesProps {
  lines: SheetLine[];
  times: (number | null)[];
  active: number;
  /** Semitones between the written chords and the ones shown. */
  shift: number;
  /** Semitones between the written chords and how they sound (adds the capo). */
  soundShift: number;
  itemRefs: RefObject<(HTMLElement | null)[]>;
  onSeek?: (t: number) => void;
}

/** The sheet itself. Memoised so playback only re-renders it when the current line changes. */
const SheetLines = memo(function SheetLines({ lines, times, active, shift, soundShift, itemRefs, onSeek }: LinesProps) {
  const chord = (name: string, key: number) => (
    <button
      key={key}
      className="sheet-chord"
      onClick={(e) => { e.stopPropagation(); playChord(transposeChordName(name, soundShift)); }}
      title="Tap to hear"
    >
      {transposeChordName(name, shift)}
    </button>
  );

  return (
    <>
      {lines.map((line, i) => {
        if (line.kind === 'section') return <div key={i} className="sheet-section">{line.label}</div>;
        if (line.kind === 'blank') return <div key={i} className="sheet-gap" />;
        if (line.kind === 'chords') {
          return (
            <div key={i} className="sheet-chord-row">
              {line.parts.map((p, j) => (p.chord ? chord(p.chord, j) : <span key={j} className="muted small">{p.text}</span>))}
            </div>
          );
        }
        const time = times[i];
        const hasChords = line.chunks.some((c) => c.chord);
        return (
          <div
            key={i}
            ref={(el) => { itemRefs.current[i] = el; }}
            className={`sheet-line ${hasChords ? '' : 'plain'} ${i === active ? 'active' : ''} ${time !== null && onSeek ? 'seekable' : ''}`}
            onClick={() => time !== null && onSeek?.(time)}
          >
            {line.chunks.map((c, j) => (
              <span key={j} className="sheet-chunk">
                {hasChords && (c.chord ? chord(c.chord, -1) : <span className="sheet-chord-space">{'\u00a0'}</span>)}
                <span className="sheet-words">{c.text || '\u00a0'}</span>
              </span>
            ))}
          </div>
        );
      })}
    </>
  );
});

export function ChordSheetPanel({ songKey, title, transpose, currentTime, onSeek }: Props) {
  const sheet = useChordSheet(songKey);
  const storedLyrics = useLyrics(songKey);
  const [mode, setMode] = useState<'view' | 'search' | 'paste'>('view');
  const [draft, setDraft] = useState('');
  const [sounding, setSounding] = useState(false);

  const lines = useMemo(() => (sheet ? parseChordSheet(sheet.content) : []), [sheet]);
  const times = useMemo(() => {
    const timed = storedLyrics ? parseLyrics(storedLyrics).filter((l): l is { time: number; text: string } => l.time !== null) : [];
    return timed.length ? alignToLyrics(lines, timed) : lines.map(() => null);
  }, [lines, storedLyrics]);

  const active = currentTime !== undefined
    ? times.reduce<number>((acc, t, i) => (t !== null && t <= currentTime + LOOKAHEAD ? i : acc), -1)
    : -1;
  const { containerRef, itemRefs, scrollHandlers } = useFollowScroll(active);
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;
  const seek = useCallback((t: number) => onSeekRef.current?.(t), []);

  if (mode === 'search') {
    return (
      <ChordSheetSearch
        title={title}
        onPick={(s) => { setChordSheet(songKey, s); setSounding(false); setMode('view'); }}
        onPaste={() => { setDraft(''); setMode('paste'); }}
        onCancel={() => setMode('view')}
      />
    );
  }

  if (mode === 'paste') {
    return (
      <div className="card lyrics-editor">
        <h3>Paste a chord sheet</h3>
        <p className="muted small">
          Copy the chords and lyrics from any chord site, with each line of chords above the words it belongs to.
        </p>
        <textarea
          className="mono"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={'[Verse]\nAm                         E7\n  On a dark desert highway, cool wind in my hair'}
          spellCheck={false}
        />
        <div className="btn-row">
          <button
            className="btn btn-primary"
            disabled={!draft.trim()}
            onClick={() => {
              setChordSheet(songKey, { title, artist: '', capo: capoFrom(draft), key: '', content: draft, source: 'Pasted' });
              setMode('view');
            }}
          >
            Save chord sheet
          </button>
          <button className="btn btn-ghost" onClick={() => setMode('view')}>Cancel</button>
        </div>
      </div>
    );
  }

  if (!sheet) {
    return (
      <div className="card lyrics-empty">
        <h3>Chords &amp; lyrics</h3>
        <p className="muted small">
          Load the song's chord sheet, written by guitarists, from Ultimate Guitar and other chord sites. Tap any chord to hear it. With synced lyrics, the current line follows the song.
        </p>
        <div className="btn-row">
          <button className="btn btn-primary" onClick={() => setMode('search')}>Find chords</button>
          <button className="btn btn-ghost" onClick={() => { setDraft(''); setMode('paste'); }}>Paste a chord sheet</button>
        </div>
      </div>
    );
  }

  const details = [
    sheet.source,
    sheet.version ? `Version ${sheet.version}` : '',
    sheet.rating ? `★ ${sheet.rating.toFixed(1)}` : '',
    sheet.key ? `Key ${transposeChordName(sheet.key, transpose)}` : '',
  ].filter(Boolean);

  return (
    <div className="card">
      <div className="row-between">
        <div className="sheet-source">
          <h3>{sheet.title || title}{sheet.artist ? ` · ${sheet.artist}` : ''}</h3>
          <span className="muted small">
            {details.join(' · ')}
            {sheet.url && <> · <a href={sheet.url} target="_blank" rel="noreferrer">Open</a></>}
          </span>
        </div>
        <div className="btn-row">
          <button className="btn btn-ghost btn-small" onClick={() => setMode('search')}>Change</button>
          <button className="btn btn-ghost btn-small" onClick={() => setChordSheet(songKey, null)}>Remove</button>
        </div>
      </div>

      {sheet.capo > 0 && (
        <label className="toggle-row small capo-row">
          <input type="checkbox" checked={sounding} onChange={(e) => setSounding(e.target.checked)} />
          <span>
            {sounding ? `Showing the chords as they sound (capo ${sheet.capo} removed)` : `Capo on fret ${sheet.capo}`}
            <span className="muted"> · {sounding ? 'untick to see the shapes for the capo' : 'tick to see the chords as they sound'}</span>
          </span>
        </label>
      )}
      {!storedLyrics && <p className="muted small">Tap a chord to hear it. Add synced lyrics in the Lyrics tab and the current line will follow the song.</p>}

      <div className="scroll-panel chord-sheet" ref={containerRef} {...scrollHandlers}>
        <SheetLines
          lines={lines}
          times={times}
          active={active}
          shift={transpose + (sounding ? sheet.capo : 0)}
          soundShift={transpose + sheet.capo}
          itemRefs={itemRefs}
          onSeek={onSeek ? seek : undefined}
        />
      </div>
    </div>
  );
}
