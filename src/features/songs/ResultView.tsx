import { memo, useMemo, useState } from 'react';
import { ChordDiagram } from '../../components/ChordDiagram';
import { useFollowScroll } from '../../components/scroll';
import { strum } from '../../audio/synth';
import type { ChordSegment, SongAnalysis } from '../../audio/songAnalysis';
import {
  type Spelling, chordFromKey, chordName, keySpelling, mod12, pcName, transposeChord, voicingMidi, voicingsFor,
} from '../../music/theory';
import { useChordSheet } from '../../store/chordSheets';
import { useLyrics } from '../../store/lyrics';
import { ChordSheetPanel } from './ChordSheetPanel';
import { LyricsPanel } from './LyricsPanel';

interface Props {
  title: string;
  analysis: SongAnalysis;
  transpose: number;
  /** Key under which the user's lyrics for this song are stored; defaults to the title. */
  lyricsKey?: string;
  /** Playback position; omit for a static chord sheet. */
  currentTime?: number;
  onSeek?: (t: number) => void;
  /** Keep the newest chord in view (live listening). */
  followEnd?: boolean;
}

const CHORDS_PER_LINE = 4;
const STRIP_BEFORE = 1;
const STRIP_AFTER = 3;

export const fmtTime = (t: number) => `${Math.floor(t / 60)}:${Math.floor(t % 60).toString().padStart(2, '0')}`;

interface Line {
  start: number;
  items: { seg: ChordSegment; index: number }[];
}

export function ResultView({ title, analysis, transpose, lyricsKey, currentTime, onSeek, followEnd }: Props) {
  const [copied, setCopied] = useState(false);
  const songKey = lyricsKey ?? title;
  const hasLyrics = Boolean(useLyrics(songKey));
  const hasSheet = Boolean(useChordSheet(songKey));
  const [view, setView] = useState<'sheet' | 'lyrics' | 'chart'>(hasSheet ? 'sheet' : hasLyrics ? 'lyrics' : 'chart');
  const { segments, key, progression, chordTimes, duration } = analysis;
  const playing = currentTime !== undefined;

  const spelling = keySpelling(mod12(key.root + transpose), key.mode);
  const transposed = (k: string) => transposeChord(chordFromKey(k), transpose);
  const name = (k: string | null) => (k ? chordName(transposed(k), spelling) : 'N.C.');
  const keyName = `${pcName(key.root + transpose, spelling)} ${key.mode}`;

  const chordSegments = useMemo(
    () => segments.map((seg, index) => ({ seg, index })).filter((x) => x.seg.chord !== null),
    [segments],
  );

  const lines = useMemo(() => {
    const out: Line[] = [];
    for (const item of chordSegments) {
      let line = out[out.length - 1];
      if (!line || line.items.length >= CHORDS_PER_LINE) {
        line = { start: item.seg.start, items: [] };
        out.push(line);
      }
      line.items.push(item);
    }
    return out;
  }, [chordSegments]);

  const current = playing ? segments.findIndex((s) => currentTime >= s.start && currentTime < s.end) : -1;
  let stripPos = -1;
  if (playing) {
    for (let i = 0; i < chordSegments.length && chordSegments[i].seg.start <= currentTime; i++) stripPos = i;
  }
  const activeLine = playing ? lines.reduce((acc, l, i) => (l.start <= currentTime ? i : acc), -1) : -1;
  const upcoming = stripPos + 1 < chordSegments.length ? chordSegments[stripPos + 1].seg : undefined;
  const chart = useFollowScroll(view !== 'chart' ? -1 : followEnd ? lines.length - 1 : activeLine);

  const copySheet = async () => {
    const body = lines.map((l) => `${fmtTime(l.start).padStart(5)}  ${l.items.map((x) => name(x.seg.chord).padEnd(6)).join(' ')}`.trimEnd());
    const header = [title, `Key: ${keyName}`];
    if (progression.length) header.push(`Main progression: ${progression.map(name).join(' – ')}`);
    await navigator.clipboard.writeText([...header, '', ...body].join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const strip = playing
    ? Array.from({ length: STRIP_BEFORE + 1 + STRIP_AFTER }, (_, i) => chordSegments[stripPos - STRIP_BEFORE + i])
    : [];

  return (
    <div className="result">
      {playing && currentTime > 0 && chordSegments.length > 0 && (
        <>
          <div className="chord-strip" aria-label="Chords around the current position">
            {strip.map((item, i) => {
              if (!item) return <div key={i} className="strip-item empty" />;
              const role = i < STRIP_BEFORE ? 'past' : i === STRIP_BEFORE ? 'current' : 'next';
              const chord = transposed(item.seg.chord!);
              return (
                <button
                  key={`${item.index}-${i}`}
                  className={`strip-item ${role}`}
                  onClick={() => onSeek?.(item.seg.start)}
                  disabled={!onSeek}
                >
                  <span className="strip-name">{chordName(chord, spelling)}</span>
                  <ChordDiagram voicing={voicingsFor(chord)[0]} width={role === 'current' ? 64 : 52} />
                </button>
              );
            })}
          </div>
          <div className="strip-next muted small">
            {upcoming ? `Next: ${name(upcoming.chord)} in ${Math.max(0, upcoming.start - currentTime).toFixed(1)}s` : ' '}
          </div>
        </>
      )}

      {chordTimes.length > 0 && <div className="card song-summary">
        <div className="song-title">
          <h3>{title}</h3>
        </div>
        <div className="row-between">
          <div className="summary-stats">
            <span>Key <strong>{keyName}</strong></span>
            <span><strong>{chordTimes.length}</strong> chords</span>
            <span><strong>{fmtTime(duration)}</strong></span>
          </div>
          <button className="btn btn-ghost btn-small" onClick={copySheet} disabled={!lines.length}>
            {copied ? 'Copied!' : 'Copy'}
          </button>
        </div>
        {progression.length > 0 && (
          <div className="main-progression">
            <span className="muted small">Main progression</span>
            <div className="pill-row">
              {progression.map((k, i) => <span key={i} className="note-chip">{name(k)}</span>)}
            </div>
          </div>
        )}
      </div>}

      <div className="segmented view-toggle">
        <button className={view === 'sheet' ? 'active' : ''} onClick={() => setView('sheet')}>Chords &amp; lyrics</button>
        <button className={view === 'lyrics' ? 'active' : ''} onClick={() => setView('lyrics')}>Lyrics</button>
        <button className={view === 'chart' ? 'active' : ''} onClick={() => setView('chart')}>Detected chords</button>
      </div>

      <div className="result-panel">
        {view === 'sheet' && (
          <ChordSheetPanel songKey={songKey} title={title} transpose={transpose} currentTime={currentTime} onSeek={onSeek} />
        )}

        {view === 'lyrics' && (
          <LyricsPanel songKey={songKey} title={title} duration={duration} currentTime={currentTime} onSeek={onSeek} />
        )}

        {view === 'chart' && lines.length === 0 && (
          <p className="muted small">No chords yet. They'll appear here as soon as the song is analysed.</p>
        )}

        {view === 'chart' && lines.length > 0 && (
          <div className="card">
            <ChordTiles chordTimes={chordTimes} transpose={transpose} spelling={spelling} duration={duration} />
            <div className={`scroll-panel chord-lines ${playing ? 'playing' : ''}`} ref={chart.containerRef} {...chart.scrollHandlers}>
              {lines.map((line, li) => (
                <div
                  key={li}
                  ref={(el) => { chart.itemRefs.current[li] = el; }}
                  className={`chord-line ${li === activeLine ? 'active' : ''}`}
                >
                  <span className="line-time">{fmtTime(line.start)}</span>
                  <div className="line-chords">
                    {line.items.map(({ seg, index }) => (
                      <button
                        key={index}
                        className={`chord-pill ${index === current ? 'now' : ''}`}
                        onClick={() => onSeek?.(seg.start)}
                        disabled={!onSeek}
                      >
                        {name(seg.chord)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface TilesProps {
  chordTimes: SongAnalysis['chordTimes'];
  transpose: number;
  spelling: Spelling;
  duration: number;
}

/** A row of diagrams for every detected chord, most used first. Memoised so playback doesn't redraw them each frame. */
const ChordTiles = memo(function ChordTiles({ chordTimes, transpose, spelling, duration }: TilesProps) {
  return (
    <div className="chord-tiles" aria-label="Chords in this song">
      {chordTimes.map(({ chord, seconds }) => {
        const c = transposeChord(chordFromKey(chord), transpose);
        const voicing = voicingsFor(c)[0];
        return (
          <button key={chord} className="chord-tile" onClick={() => strum(voicingMidi(voicing))} title="Tap to hear">
            <span className="chord-tile-name">{chordName(c, spelling)}</span>
            <ChordDiagram voicing={voicing} width={60} />
            <span className="muted small">{Math.round((seconds / Math.max(1, duration)) * 100)}%</span>
          </button>
        );
      })}
    </div>
  );
});
