import { useEffect, useRef, useState } from 'react';
import { formatQuery, parseSongTitle, searchLyrics, type LyricsMatch } from '../../lyrics/search';

interface Props {
  /** Song or video title used to seed the search. */
  title: string;
  /** Song length in seconds, used to rank versions of the right length first. */
  duration: number;
  onPick: (lyrics: string) => void;
  onCancel: () => void;
}

const fmt = (t: number) => `${Math.floor(t / 60)}:${Math.round(t % 60).toString().padStart(2, '0')}`;

export function LyricsSearch({ title, duration, onPick, onCancel }: Props) {
  const [query, setQuery] = useState(() => formatQuery(parseSongTitle(title)));
  const [results, setResults] = useState<LyricsMatch[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const run = async (q: string) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError('');
    setPreview(null);
    try {
      setResults(await searchLyrics(q, duration, ctrl.signal));
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setResults(null);
      if (e instanceof TypeError) setError('Could not reach the lyrics service. Check your connection.');
      else setError(e instanceof Error ? e.message : String(e));
    }
    setLoading(false);
  };

  useEffect(() => {
    if (query.trim()) void run(query);
    return () => abortRef.current?.abort();
  }, []);

  return (
    <div className="card lyrics-search">
      <div className="row-between">
        <h3>Find lyrics</h3>
        <button className="btn btn-ghost btn-small" onClick={onCancel}>Cancel</button>
      </div>
      <form className="link-form" onSubmit={(e) => { e.preventDefault(); if (query.trim()) void run(query); }}>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Artist - Song title"
          aria-label="Artist and song title"
        />
        <button className="btn btn-primary" type="submit" disabled={loading || !query.trim()}>
          {loading ? 'Searching…' : 'Search'}
        </button>
      </form>
      <p className="muted small">Lyrics come from LRCLIB, a free community database. Synced results line up with the song automatically.</p>

      {error && <p className="error small">{error}</p>}
      {results && !results.length && !loading && (
        <p className="muted small">No lyrics found. Try "Artist - Song title", or paste them yourself.</p>
      )}

      {results && results.length > 0 && (
        <ul className="lyrics-results">
          {results.map((r, i) => (
            <li key={r.id} className={`lyrics-result ${preview === i ? 'open' : ''}`}>
              <button className="lyrics-result-info" onClick={() => setPreview(preview === i ? null : i)}>
                <span className="lyrics-result-title">{r.title}</span>
                <span className="muted small">
                  {r.artist}{r.album ? ` · ${r.album}` : ''}{r.duration ? ` · ${fmt(r.duration)}` : ''}
                </span>
                <span className={`lyrics-badge ${r.synced ? 'synced' : ''}`}>{r.synced ? 'Synced' : 'Plain text'}</span>
              </button>
              <button className="btn btn-primary btn-small" onClick={() => onPick(r.lyrics)}>Use</button>
              {preview === i && (
                <pre className="lyrics-preview">{r.lyrics.split('\n').slice(0, 12).join('\n')}</pre>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
