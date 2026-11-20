import { useState } from 'react';
import { ChordDiagram } from '../components/ChordDiagram';
import { pluck, strum } from '../audio/synth';
import { getAudioContext } from '../audio/context';
import {
  NOTE_NAMES, QUALITIES, type Chord, chordFromKey, chordKey, chordName, chordPitchClasses,
  pcName, qualityById, voicingMidi, voicingsFor,
} from '../music/theory';
import { toggleLearned, usePractice, usePracticeTimer } from '../store/practice';

const INTERVAL_NAMES = ['R', 'b2', '2', 'b3', '3', '4', 'b5', '5', '#5', '6', 'b7', '7'];

export function ChordLibrary() {
  const [root, setRoot] = useState(0);
  const [qualityId, setQualityId] = useState('maj');
  const { learnedChords } = usePractice();
  usePracticeTimer('chords', true);

  const chord: Chord = { root, quality: qualityById(qualityId) };
  const key = chordKey(chord);
  const learned = learnedChords.includes(key);
  const voicings = voicingsFor(chord);

  const arpeggio = (notes: number[]) => {
    const t = getAudioContext().currentTime;
    notes.forEach((m, i) => pluck(m, { when: t + i * 0.22 }));
  };

  return (
    <section className="page">
      <header className="page-head">
        <h2>Chord library</h2>
        <p className="muted">{NOTE_NAMES.length * QUALITIES.length} chords with diagrams and sound.</p>
      </header>

      <div className="desk-grid library-grid">
        <div className="pill-row scroll-x library-roots" role="group" aria-label="Root note">
          {NOTE_NAMES.map((n, i) => (
            <button key={n} className={`pill ${i === root ? 'active' : ''}`} onClick={() => setRoot(i)}>{n}</button>
          ))}
        </div>
        <div className="pill-row scroll-x library-qualities" role="group" aria-label="Chord type">
          {QUALITIES.map((q) => (
            <button key={q.id} className={`pill ${q.id === qualityId ? 'active' : ''}`} onClick={() => setQualityId(q.id)}>
              {q.name}
            </button>
          ))}
        </div>

        <div className="card chord-summary">
          <div>
            <div className="chord-title">{chordName(chord)}</div>
            <div className="muted">{chord.quality.name}</div>
          </div>
          <div className="note-list">
            {chordPitchClasses(chord).map((pc, i) => (
              <span key={pc} className="note-chip">
                {pcName(pc)}<small>{INTERVAL_NAMES[chord.quality.intervals[i]]}</small>
              </span>
            ))}
          </div>
          <button className={`btn ${learned ? 'btn-success' : 'btn-ghost'}`} onClick={() => toggleLearned(key)}>
            {learned ? '✓ Learned' : 'Mark as learned'}
          </button>
        </div>

        <div className="voicing-grid">
          {voicings.map((v) => (
            <div key={v.join(',')} className="card voicing-card">
              <ChordDiagram voicing={v} />
              <div className="btn-row">
                <button className="btn" onClick={() => strum(voicingMidi(v), 'down')}>Strum</button>
                <button className="btn btn-ghost" onClick={() => arpeggio(voicingMidi(v))}>Pick</button>
              </div>
            </div>
          ))}
        </div>

        {learnedChords.length > 0 && (
          <div className="card library-learned">
            <h3>Your learned chords ({learnedChords.length})</h3>
            <div className="pill-row">
              {learnedChords.map((k) => {
                const c = chordFromKey(k);
                return (
                  <button key={k} className="pill" onClick={() => { setRoot(c.root); setQualityId(c.quality.id); }}>
                    {chordName(c)}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
