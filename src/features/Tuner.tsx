import { useRef, useState } from 'react';
import { centsOff, detectPitch } from '../audio/pitch';
import { pluck } from '../audio/synth';
import { useAnimationFrame, useMicrophone } from '../audio/useMicrophone';
import { Dropdown } from '../components/Dropdown';
import { TUNINGS, freqToMidi, midiToFreq, midiToName, pcName } from '../music/theory';
import { usePracticeTimer } from '../store/practice';

type Mode = 'guitar' | 'chromatic';

interface Reading {
  freq: number;
  target: number;
  cents: number;
}

const IN_TUNE_CENTS = 5;

export function Tuner() {
  const { mic, error, start, stop } = useMicrophone(4096);
  const [tuningId, setTuningId] = useState(TUNINGS[0].id);
  const [mode, setMode] = useState<Mode>('guitar');
  const [lockedString, setLockedString] = useState<number | null>(null);
  const [a4, setA4] = useState(440);
  const [reading, setReading] = useState<Reading | null>(null);
  const [tuned, setTuned] = useState<Set<number>>(new Set());

  const tuning = TUNINGS.find((t) => t.id === tuningId) ?? TUNINGS[0];
  const bufRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const recent = useRef<number[]>([]);
  const lastHeard = useRef(0);
  const inTuneSince = useRef<number | null>(null);

  usePracticeTimer('tuner', mic !== null);

  const toHz = (midi: number) => midiToFreq(midi) * (a4 / 440);

  useAnimationFrame(() => {
    if (!mic) return;
    if (!bufRef.current || bufRef.current.length !== mic.analyser.fftSize) {
      bufRef.current = new Float32Array(mic.analyser.fftSize);
    }
    const buf = bufRef.current;
    mic.analyser.getFloatTimeDomainData(buf);
    const result = detectPitch(buf, mic.sampleRate);
    const now = performance.now();

    if (!result || result.clarity < 0.85) {
      if (now - lastHeard.current > 800) {
        recent.current = [];
        inTuneSince.current = null;
        setReading(null);
      }
      return;
    }
    lastHeard.current = now;
    recent.current = [...recent.current.slice(-4), result.freq];
    const freq = [...recent.current].sort((a, b) => a - b)[Math.floor(recent.current.length / 2)];
    const midi = freqToMidi(freq * (440 / a4));

    let target: number;
    if (mode === 'chromatic') target = Math.round(midi);
    else if (lockedString !== null) target = tuning.strings[lockedString];
    else target = tuning.strings.reduce((best, s) => (Math.abs(s - midi) < Math.abs(best - midi) ? s : best));

    const cents = centsOff(freq, toHz(target));
    setReading({ freq, target, cents });

    const stringIndex = mode === 'guitar' ? tuning.strings.indexOf(target) : -1;
    if (Math.abs(cents) <= IN_TUNE_CENTS && stringIndex >= 0) {
      inTuneSince.current ??= now;
      if (now - inTuneSince.current > 600 && !tuned.has(stringIndex)) {
        setTuned((prev) => new Set(prev).add(stringIndex));
      }
    } else {
      inTuneSince.current = null;
    }
  }, mic !== null);

  const cents = reading ? Math.max(-50, Math.min(50, reading.cents)) : 0;
  const inTune = reading !== null && Math.abs(reading.cents) <= IN_TUNE_CENTS;
  const status = !reading ? (mic ? 'Play a string…' : 'Start the tuner to listen')
    : inTune ? 'In tune' : reading.cents < 0 ? 'Tune up ↑' : 'Tune down ↓';

  const changeTuning = (id: string) => {
    setTuningId(id);
    setTuned(new Set());
    setLockedString(null);
  };

  return (
    <section className="page">
      <header className="page-head">
        <h2>Tuner</h2>
        <p className="muted">Uses your microphone. Pluck one string at a time.</p>
      </header>

      <div className="desk-grid tuner-grid">
        <div className="toolbar">
          <Dropdown
            label="Tuning"
            value={tuningId}
            options={TUNINGS.map((t) => ({ value: t.id, label: t.name }))}
            onChange={changeTuning}
            disabled={mode === 'chromatic'}
          />
          <div className="segmented">
            <button className={mode === 'guitar' ? 'active' : ''} onClick={() => setMode('guitar')}>Guitar</button>
            <button className={mode === 'chromatic' ? 'active' : ''} onClick={() => setMode('chromatic')}>Chromatic</button>
          </div>
          <label className="inline-field">
            A4
            <input type="number" min={415} max={466} value={a4} onChange={(e) => setA4(Number(e.target.value) || 440)} />
            Hz
          </label>
        </div>

        <div className={`card tuner-display ${inTune ? 'in-tune' : ''}`}>
          <svg viewBox="0 0 300 170" className="gauge" aria-hidden>
            <path d="M 30 150 A 120 120 0 0 1 270 150" className="gauge-arc" />
            {[-50, -25, 0, 25, 50].map((c) => {
              const a = ((c / 50) * 60 - 90) * (Math.PI / 180);
              return (
                <g key={c}>
                  <line x1={150 + 108 * Math.cos(a)} y1={150 + 108 * Math.sin(a)} x2={150 + 120 * Math.cos(a)} y2={150 + 120 * Math.sin(a)} className="gauge-tick" />
                  <text x={150 + 94 * Math.cos(a)} y={154 + 94 * Math.sin(a)} textAnchor="middle" className="gauge-label">{c > 0 ? `+${c}` : c}</text>
                </g>
              );
            })}
            <line
              x1="150" y1="150" x2="150" y2="40"
              className="gauge-needle"
              style={{ transform: `rotate(${(cents / 50) * 60}deg)`, transformOrigin: '150px 150px', opacity: reading ? 1 : 0.25 }}
            />
            <circle cx="150" cy="150" r="7" className="gauge-hub" />
          </svg>
          <div className="tuner-note">{reading ? midiToName(reading.target) : '—'}</div>
          <div className="tuner-meta">
            {reading ? `${reading.freq.toFixed(1)} Hz · ${reading.cents > 0 ? '+' : ''}${reading.cents.toFixed(0)} cents` : ' '}
          </div>
          <div className={`tuner-status ${inTune ? 'good' : ''}`}>{status}</div>
          {mic
            ? <button className="btn btn-ghost" onClick={stop}>Stop tuner</button>
            : <button className="btn btn-primary" onClick={start}>Start tuner</button>}
          {error && <p className="error">{error}</p>}
        </div>

        {mode === 'guitar' && (
          <div className="card tuner-strings">
            <h3>Strings</h3>
            <p className="muted small">Tap a string to hear its reference pitch and lock the tuner to it. Tap again to go back to auto.</p>
            <div className="string-row">
              {tuning.strings.map((midi, i) => (
                <button
                  key={i}
                  className={`string-btn ${lockedString === i ? 'active' : ''} ${tuned.has(i) ? 'done' : ''}`}
                  onClick={() => {
                    pluck(midi, { gain: 0.4 });
                    setLockedString(lockedString === i ? null : i);
                  }}
                >
                  <span className="string-note">{pcName(midi)}</span>
                  <small>{midiToName(midi)}</small>
                  {tuned.has(i) && <span className="check">✓</span>}
                </button>
              ))}
            </div>
            {tuned.size === tuning.strings.length && <p className="success-text">All strings in tune. Ready to play!</p>}
          </div>
        )}
      </div>
    </section>
  );
}
