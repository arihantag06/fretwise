import { useEffect, useRef, useState } from 'react';
import { formatQuery, parseSongTitle } from '../../lyrics/search';
import { type ChordSheet, type SheetResult, type SourceName, SourceUnavailable } from '../../chordsheet/common';
import { fetchChordSheet, searchChordSheets } from '../../chordsheet/sources';

interface Props {
  /** Song or video title used to seed the search. */
  title: string;
  onPick: (sheet: ChordSheet) => void;
  onPaste: () => void;
  onCancel: () => void;
}

const describe = (r: SheetResult) => {
  if (r.rating) return `★ ${r.rating.toFixed(1)} · ${r.votes!.toLocaleString()} ratings`;
  if (r.hits) return `${r.hits.toLocaleString()} views`;
  return '';
};

export function ChordSheetSearch({ title, onPick, onPaste, onCancel }: Props) {
  const [query, setQuery] = useState(() => formatQuery(parseSongTitle(title)));
  const [results, setResults] = useState<SheetResult[] | null>(null);
  const [failed, setFailed] = useState<SourceName[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const run = async (task: (signal: AbortSignal) => Promise<void>, what: string) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(what);
    setError('');
    try {
      await task(ctrl.signal);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setError(e instanceof SourceUnavailable
        ? 'Chord sites can only be reached while Fretwise runs on its dev server (npm run dev). You can still paste a chord sheet.'
        : e instanceof Error ? e.message : String(e));
    }
    setBusy(null);
  };

  const search = (q: string) => {
    const text = q.trim();
    if (!text) return;
    if (/^https?:\/\//.test(text)) {
      void run(async (signal) => onPick(await fetchChordSheet(text, signal)), 'search');
      return;
    }
    void run(async (signal) => {
      const outcome = await searchChordSheets(text, signal);
      setResults(outcome.results);
      setFailed(outcome.failed);
    }, 'search');
  };

  useEffect(() => {
    search(query);
    return () => abortRef.current?.abort();
  }, []);

  return (
    <div className="card chord-sheet-search">
      <div className="row-between">
        <h3>Find chords</h3>
        <button className="btn btn-ghost btn-small" onClick={onCancel}>Cancel</button>
      </div>
      <form className="link-form" onSubmit={(e) => { e.preventDefault(); search(query); }}>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Artist - Song, or a link to a chord sheet"
          aria-label="Artist and song, or a link to a chord sheet"
        />
        <button className="btn btn-primary" type="submit" disabled={busy !== null || !query.trim()}>
          {busy === 'search' ? 'Searching…' : 'Search'}
        </button>
      </form>
      <p className="muted small">Searches Ultimate Guitar, GuitareTab and GuitarTabs.cc. Sheets are written by guitarists, so versions differ; the most rated or viewed come first.</p>

      {error && <p className="error small">{error}</p>}
      {failed.length > 0 && !error && <p className="muted small">Couldn't reach {failed.join(' or ')} this time.</p>}
      {results && !results.length && busy === null && (
        <p className="muted small">No chord sheets found. Try "Artist - Song", or paste the sheet yourself.</p>
      )}

      {results && results.length > 0 && (
        <ul className="lyrics-results">
          {results.map((r) => (
            <li key={r.url} className="lyrics-result">
              <div className="lyrics-result-info">
                <span className="lyrics-result-title">{r.title}</span>
                <span className="muted small">{r.artist}{r.version ? ` · Version ${r.version}` : ''}</span>
                <span className="muted small">
                  <span className="lyrics-badge">{r.source}</span>
                  {describe(r) && ` ${describe(r)}`}
                </span>
              </div>
              <button
                className="btn btn-primary btn-small"
                disabled={busy !== null}
                onClick={() => void run(async (signal) => onPick(await fetchChordSheet(r.url, signal)), r.url)}
              >
                {busy === r.url ? 'Loading…' : 'Use'}
              </button>
            </li>
          ))}
        </ul>
      )}

      <button className="btn btn-ghost btn-small file-btn" onClick={onPaste}>Paste a chord sheet instead</button>
    </div>
  );
}
