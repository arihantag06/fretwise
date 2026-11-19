import { type FormEvent, useState } from 'react';
import type { Vocabulary } from '../../audio/songAnalysis';
import { deleteSong, useSavedSongs } from '../../store/songs';
import { FileAnalyzer } from './FileAnalyzer';
import { type LiveInput, LiveAnalyzer } from './LiveAnalyzer';
import { ResultView, fmtTime } from './ResultView';
import { youtubeId } from './youtube';
import { YouTubeSession } from './YouTubeSession';

type Mode = 'file' | 'youtube' | 'live';

const SOURCE_LABELS = { file: 'File', youtube: 'YouTube', live: 'Live' } as const;

export function SongChords() {
  const [mode, setMode] = useState<Mode>('file');
  const [vocabulary, setVocabulary] = useState<Vocabulary>('basic');
  const [transpose, setTranspose] = useState(0);
  const [link, setLink] = useState('');
  const [videoId, setVideoId] = useState<string | null>(null);
  const [liveInput, setLiveInput] = useState<LiveInput>('mic');
  const [openId, setOpenId] = useState<string | null>(null);
  const saved = useSavedSongs();
  const opened = saved.find((s) => s.id === openId);

  const submitLink = (e: FormEvent) => {
    e.preventDefault();
    setVideoId(youtubeId(link));
  };

  return (
    <section className="page">
      <header className="page-head">
        <h2>Song chords</h2>
        <p className="muted">Find the chord progression of a song from an audio file, a YouTube video, or anything you can play out loud.</p>
      </header>

      <div className="toolbar">
        <div className="segmented">
          <button className={mode === 'file' ? 'active' : ''} onClick={() => setMode('file')}>Upload file</button>
          <button className={mode === 'youtube' ? 'active' : ''} onClick={() => setMode('youtube')}>YouTube link</button>
          <button className={mode === 'live' ? 'active' : ''} onClick={() => setMode('live')}>Listen live</button>
        </div>
        <select value={vocabulary} onChange={(e) => setVocabulary(e.target.value as Vocabulary)} aria-label="Chord types">
          <option value="basic">Major &amp; minor chords</option>
          <option value="extended">Include 7ths &amp; sus chords</option>
        </select>
        <div className="transpose">
          <button className="btn btn-ghost btn-small" onClick={() => setTranspose(transpose - 1)}>−</button>
          <span>Transpose {transpose > 0 ? `+${transpose}` : transpose}</span>
          <button className="btn btn-ghost btn-small" onClick={() => setTranspose(transpose + 1)}>+</button>
          {transpose !== 0 && <button className="btn btn-ghost btn-small" onClick={() => setTranspose(0)}>Reset</button>}
        </div>
      </div>

      {mode === 'file' && <FileAnalyzer vocabulary={vocabulary} transpose={transpose} />}

      {mode === 'youtube' && (
        <>
          <form className="card link-form" onSubmit={submitLink}>
            <input
              type="url"
              placeholder="Paste a YouTube link, e.g. https://www.youtube.com/watch?v=…"
              value={link}
              onChange={(e) => setLink(e.target.value)}
            />
            <button className="btn btn-primary" type="submit">Load video</button>
          </form>
          {link && videoId === null && <p className="muted small">Paste a full YouTube video link and press Load video.</p>}
          {videoId && <YouTubeSession key={videoId} videoId={videoId} vocabulary={vocabulary} transpose={transpose} />}
        </>
      )}

      {mode === 'live' && (
        <div className="card">
          <div className="segmented">
            <button className={liveInput === 'mic' ? 'active' : ''} onClick={() => setLiveInput('mic')}>Microphone</button>
            <button className={liveInput === 'other-tab' ? 'active' : ''} onClick={() => setLiveInput('other-tab')}>Another browser tab</button>
          </div>
          <p className="muted small">
            {liveInput === 'mic'
              ? 'Play the song out loud (speakers, a band, or your own guitar) near the microphone.'
              : 'Open the song in another tab (YouTube, Spotify web, SoundCloud…), then pick that tab and turn on "Also share tab audio".'}
          </p>
          <LiveAnalyzer
            key={liveInput}
            input={liveInput}
            vocabulary={vocabulary}
            transpose={transpose}
            name={`Live ${new Date().toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`}
            source="live"
          />
        </div>
      )}

      {saved.length > 0 && (
        <div className="card">
          <h3>Saved analyses</h3>
          <ul className="session-list">
            {saved.map((s) => (
              <li key={s.id}>
                <button
                  className="link-btn"
                  onClick={() => {
                    if (s.source === 'youtube' && s.ref) {
                      setMode('youtube');
                      setLink(`https://youtu.be/${s.ref}`);
                      setVideoId(s.ref);
                      setOpenId(null);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    } else {
                      setOpenId(openId === s.id ? null : s.id);
                    }
                  }}
                >
                  {s.name}
                </button>
                <span className="muted small">
                  {SOURCE_LABELS[s.source]} · {fmtTime(s.analysis.duration)} · {s.analysis.chordTimes.length} chords
                </span>
                <button className="btn btn-ghost btn-small" onClick={() => { deleteSong(s.id); if (openId === s.id) setOpenId(null); }}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {opened && <ResultView title={opened.name} analysis={opened.analysis} transpose={transpose} />}
    </section>
  );
}
