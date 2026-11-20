import { useRef, useState } from 'react';
import { ChordDiagram } from '../components/ChordDiagram';
import { type ChordMatch, chromaFromSpectrum, matchChords } from '../audio/chroma';
import { detectPitch } from '../audio/pitch';
import { useAnimationFrame, useMicrophone } from '../audio/useMicrophone';
import {
  NOTE_NAMES, type Chord, chordFromKey, chordKey, chordName, freqToMidi, midiToName, voicingsFor,
} from '../music/theory';
import { usePracticeTimer } from '../store/practice';

const FFT_SIZE = 16384;
const PITCH_WINDOW = 4096;
const STABLE_FRAMES = 8;
const MIN_SCORE = 0.82;
const PRACTICE_CHORDS = ['0:maj', '7:maj', '2:maj', '9:min', '4:min', '4:maj', '9:maj', '2:min'];

const randomTarget = (exclude?: string) => {
  const options = PRACTICE_CHORDS.filter((k) => k !== exclude);
  return options[Math.floor(Math.random() * options.length)];
};

export function ChordDetector() {
  const { mic, error, start, stop } = useMicrophone(FFT_SIZE);
  const [chroma, setChroma] = useState<number[]>(new Array(12).fill(0));
  const [matches, setMatches] = useState<ChordMatch[]>([]);
  const [current, setCurrent] = useState<Chord | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [practicing, setPracticing] = useState(false);
  const [target, setTarget] = useState(randomTarget);
  const [hits, setHits] = useState(0);

  const freqBuf = useRef<Float32Array<ArrayBuffer> | null>(null);
  const timeBuf = useRef<Float32Array<ArrayBuffer> | null>(null);
  const smoothed = useRef<number[]>(new Array(12).fill(0));
  const candidate = useRef<{ key: string; frames: number }>({ key: '', frames: 0 });
  const committed = useRef('');

  usePracticeTimer('detector', mic !== null, () => ({ detail: practicing ? `${hits} target chords hit` : undefined }));

  useAnimationFrame(() => {
    if (!mic) return;
    const { analyser, sampleRate } = mic;
    freqBuf.current ??= new Float32Array(analyser.frequencyBinCount);
    timeBuf.current ??= new Float32Array(analyser.fftSize);
    analyser.getFloatFrequencyData(freqBuf.current);
    analyser.getFloatTimeDomainData(timeBuf.current);

    const recent = timeBuf.current.subarray(timeBuf.current.length - PITCH_WINDOW);
    let rms = 0;
    for (let i = 0; i < recent.length; i++) rms += recent[i] * recent[i];
    rms = Math.sqrt(rms / recent.length);

    if (rms < 0.01) {
      smoothed.current = smoothed.current.map((c) => c * 0.85);
      setChroma(smoothed.current);
      candidate.current = { key: '', frames: 0 };
      setNote(null);
      return;
    }

    const frame = chromaFromSpectrum(freqBuf.current, sampleRate, FFT_SIZE);
    smoothed.current = smoothed.current.map((c, i) => c * 0.6 + frame[i] * 0.4);
    setChroma(smoothed.current);

    const pitch = detectPitch(recent, sampleRate);
    setNote(pitch && pitch.clarity > 0.9 ? midiToName(freqToMidi(pitch.freq)) : null);

    const ranked = matchChords(smoothed.current, 3);
    setMatches(ranked);
    const top = ranked[0];
    if (!top) return;

    const key = chordKey(top.chord);
    candidate.current = candidate.current.key === key
      ? { key, frames: candidate.current.frames + 1 }
      : { key, frames: 1 };

    if (candidate.current.frames >= STABLE_FRAMES && top.score >= MIN_SCORE && committed.current !== key) {
      committed.current = key;
      setCurrent(top.chord);
      setHistory((h) => [...h.slice(-15), key]);
      if (practicing && key === target) {
        setHits((n) => n + 1);
        setTarget(randomTarget(key));
      }
    }
  }, mic !== null);

  const confidence = matches[0] ? Math.round(matches[0].score * 100) : 0;
  const voicing = current ? voicingsFor(current)[0] : undefined;

  return (
    <section className="page">
      <header className="page-head">
        <h2>Chord detector</h2>
        <p className="muted">Strum a chord and let it ring. Works best in a quiet room with the guitar close to the mic.</p>
      </header>

      <div className="desk-grid detector-grid">
        <div className="detector-layout">
          <div className="card detector-main">
            <div className="detected-chord">{current ? chordName(current) : '—'}</div>
            <div className="muted">
              {mic ? (matches[0] ? `Confidence ${confidence}%` : 'Listening…') : 'Microphone off'}
              {note && <> · Loudest note <strong>{note}</strong></>}
            </div>
            {matches.length > 1 && (
              <div className="alt-row">
                Also possible:{' '}
                {matches.slice(1).map((m) => (
                  <span key={chordKey(m.chord)} className="note-chip">{chordName(m.chord)}</span>
                ))}
              </div>
            )}
            <div className="chroma-bars" aria-label="Pitch-class energy">
              {chroma.map((v, i) => (
                <div key={i} className="chroma-col">
                  <div className="chroma-bar" style={{ height: `${Math.round(v * 100)}%` }} />
                  <span>{NOTE_NAMES[i]}</span>
                </div>
              ))}
            </div>
            {mic
              ? <button className="btn btn-ghost" onClick={stop}>Stop listening</button>
              : <button className="btn btn-primary" onClick={start}>Start listening</button>}
            {error && <p className="error">{error}</p>}
          </div>

          <div className="card detector-side">
            <h3>Shape</h3>
            {voicing ? <ChordDiagram voicing={voicing} /> : <p className="muted small">Play a chord to see its diagram.</p>}
          </div>
        </div>

        <div className="card detector-challenge">
          <div className="row-between">
            <h3>Chord challenge</h3>
            <button
              className={`btn ${practicing ? 'btn-ghost' : 'btn-primary'}`}
              onClick={() => { setPracticing(!practicing); setHits(0); setTarget(randomTarget()); }}
            >
              {practicing ? 'End challenge' : 'Start challenge'}
            </button>
          </div>
          {practicing ? (
            <div className="challenge">
              <div>
                <div className="muted small">Play this chord</div>
                <div className="chord-title">{chordName(chordFromKey(target))}</div>
              </div>
              <ChordDiagram voicing={voicingsFor(chordFromKey(target))[0]} width={100} />
              <div className="stat"><span className="stat-value">{hits}</span><span className="muted small">hit</span></div>
            </div>
          ) : (
            <p className="muted small">You'll get a random beginner chord. Play it cleanly to score and move on to the next one.</p>
          )}
        </div>

        {history.length > 0 && (
          <div className="card detector-history">
            <div className="row-between">
              <h3>Recently detected</h3>
              <button className="btn btn-ghost btn-small" onClick={() => setHistory([])}>Clear</button>
            </div>
            <div className="pill-row">
              {history.map((k, i) => <span key={i} className="note-chip">{chordName(chordFromKey(k))}</span>)}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
