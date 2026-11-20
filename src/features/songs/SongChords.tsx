import { type FormEvent, useState } from 'react';
import type { Vocabulary } from '../../audio/songAnalysis';
import { Dropdown, type DropdownOption } from '../../components/Dropdown';
import { Icon } from '../../components/Icon';
import { scrollContentToTop } from '../../components/scroll';
import { deleteSong, useSavedSongs } from '../../store/songs';
import { FileAnalyzer } from './FileAnalyzer';
import { type LiveInput, LiveAnalyzer } from './LiveAnalyzer';
import { ResultView, fmtTime } from './ResultView';
import { youtubeId } from './youtube';
import { YouTubeSession } from './YouTubeSession';
import { ResultSlot, ResultSlotProvider } from './resultSlot';

type Mode = 'file' | 'youtube' | 'live';

const SOURCE_LABELS = { file: 'File', youtube: 'YouTube', live: 'Live' } as const;

const VOCABULARY_OPTIONS: DropdownOption<Vocabulary>[] = [
  { value: 'basic', label: 'Major & minor', hint: 'The simplest chords. Best for most songs' },
  { value: 'extended', label: '7ths & sus', hint: 'Also finds 7, m7, maj7, sus2 and sus4 chords' },
];

export function SongChords() {
  const [mode, setMode] = useState<Mode>('file');
  const [vocabulary, setVocabulary] = useState<Vocabulary>('basic');
  const [transpose, setTranspose] = useState(0);
  const [link, setLink] = useState('');
  const [videoId, setVideoId] = useState<string | null>(null);
  const [liveInput, setLiveInput] = useState<LiveInput>('mic');
  const [openId, setOpenId] = useState<string | null>(null);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const saved = useSavedSongs();
  const opened = saved.find((s) => s.id === openId);

  const submitLink = (e: FormEvent) => {
    e.preventDefault();
    setVideoId(youtubeId(link));
    setOpenId(null);
  };
  const changeMode = (next: Mode) => {
    setMode(next);
    setOpenId(null);
  };

  return (
    <section className="page songs-page">
      <div className="songs-grid">
        {/* Sources and settings; their results are shown in .songs-main (the right-hand column on desktop). */}
        <ResultSlotProvider value={slot}>
          <div className="songs-side">
            <header className="page-head">
              <h2>Song chords</h2>
              <p className="muted">Find the chord progression of a song from an audio file, a YouTube video, or anything you can play out loud.</p>
            </header>

            <div className="toolbar">
              <div className="segmented">
                <button className={mode === 'file' ? 'active' : ''} onClick={() => changeMode('file')}>Upload file</button>
                <button className={mode === 'youtube' ? 'active' : ''} onClick={() => changeMode('youtube')}>YouTube link</button>
                <button className={mode === 'live' ? 'active' : ''} onClick={() => changeMode('live')}>Listen live</button>
              </div>
              <Dropdown label="Chord types" value={vocabulary} options={VOCABULARY_OPTIONS} onChange={setVocabulary} />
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

            {opened && (
              <ResultSlot>
                <ResultView title={opened.name} analysis={opened.analysis} transpose={transpose} />
              </ResultSlot>
            )}
          </div>
        </ResultSlotProvider>

        <div className="songs-main" ref={setSlot} />

        {saved.length > 0 && (
          <div className="card songs-saved">
            <h3>Saved analyses <span className="muted small">{saved.length}</span></h3>
            <ul className="saved-list">
              {saved.map((s) => {
                const active = s.id === openId || (mode === 'youtube' && s.source === 'youtube' && s.ref === videoId);
                return (
                  <li key={s.id} className={`saved-item ${active ? 'active' : ''}`}>
                    <button
                      className="saved-open"
                      onClick={() => {
                        if (s.source === 'youtube' && s.ref) {
                          setMode('youtube');
                          setLink(`https://youtu.be/${s.ref}`);
                          setVideoId(s.ref);
                          setOpenId(null);
                          scrollContentToTop('smooth');
                        } else {
                          setOpenId(openId === s.id ? null : s.id);
                        }
                      }}
                    >
                      <span className="saved-thumb">
                        {s.source === 'youtube' && s.ref
                          ? <img src={`https://i.ytimg.com/vi/${s.ref}/default.jpg`} alt="" loading="lazy" />
                          : <Icon name={s.source === 'live' ? 'detect' : 'songs'} size={18} />}
                      </span>
                      <span className="saved-text">
                        <span className="saved-name">{s.name}</span>
                        <span className="saved-meta">
                          {SOURCE_LABELS[s.source]} · {fmtTime(s.analysis.duration)} · {s.analysis.chordTimes.length} chords
                        </span>
                      </span>
                    </button>
                    <button
                      className="icon-btn saved-delete"
                      aria-label={`Delete ${s.name}`}
                      title="Delete"
                      onClick={() => { deleteSong(s.id); if (openId === s.id) setOpenId(null); }}
                    >
                      <Icon name="trash" size={16} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
