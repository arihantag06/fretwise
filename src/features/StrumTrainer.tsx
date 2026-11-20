import { useEffect, useRef, useState } from 'react';
import { getAudioContext } from '../audio/context';
import { click, strum } from '../audio/synth';
import { useAnimationFrame } from '../audio/useMicrophone';
import { scrollContentToTop } from '../components/scroll';
import { chordFromKey, chordName, voicingMidi, voicingsFor } from '../music/theory';
import { usePracticeTimer } from '../store/practice';

type Step = 'D' | 'U' | '-';
type Judgement = 'perfect' | 'good' | 'off' | 'wrong' | 'miss' | 'stray';

const parse = (s: string) => s.split('') as Step[];
const STEPS_PER_BAR = 8;
const COUNTS = ['1', '&', '2', '&', '3', '&', '4', '&'];
const LATE_WINDOW = 0.2;

const PATTERNS = [
  { name: 'Quarter downs', steps: parse('D-D-D-D-') },
  { name: 'Straight eighths', steps: parse('DUDUDUDU') },
  { name: 'Campfire', steps: parse('D-DU-UDU') },
  { name: 'Driving', steps: parse('D-D-DUDU') },
  { name: 'Push', steps: parse('D-DU-UD-') },
  { name: 'Offbeat', steps: parse('-U-U-U-U') },
];

const PROGRESSIONS = [
  ['7:maj', '0:maj', '2:maj', '7:maj'],
  ['0:maj', '9:min', '5:maj', '7:maj'],
  ['9:min', '5:maj', '0:maj', '7:maj'],
  ['4:min', '0:maj', '7:maj', '2:maj'],
  ['2:maj', '9:maj', '11:min', '7:maj'],
];

const LABELS: Record<Judgement, string> = {
  perfect: 'Perfect!', good: 'Good', off: 'Off beat', wrong: 'Wrong direction', miss: 'Missed', stray: 'Extra strum',
};

interface Expected { time: number; dir: 'D' | 'U'; judged: boolean }
interface Engine {
  nextTime: number;
  step: number;
  bar: number;
  timer: number;
  queue: { time: number; step: number; bar: number }[];
  expected: Expected[];
}

type Score = Record<Judgement, number>;
const emptyScore = (): Score => ({ perfect: 0, good: 0, off: 0, wrong: 0, miss: 0, stray: 0 });
const accuracyOf = (s: Score) => {
  const total = Object.values(s).reduce((a, b) => a + b, 0);
  return total ? (s.perfect + 0.7 * s.good + 0.3 * s.off) / total : null;
};

const cycle: Record<Step, Step> = { D: 'U', U: '-', '-': 'D' };
const label = (k: string) => chordName(chordFromKey(k));

export function StrumTrainer() {
  const [bpm, setBpm] = useState(80);
  const [steps, setSteps] = useState<Step[]>(PATTERNS[2].steps);
  const [progression, setProgression] = useState(0);
  const [playGuitar, setPlayGuitar] = useState(true);
  const [metronome, setMetronome] = useState(true);
  const [running, setRunning] = useState(false);
  const [pos, setPos] = useState<{ bar: number; step: number } | null>(null);
  const [score, setScore] = useState<Score>(emptyScore);
  const [last, setLast] = useState<{ j: Judgement; ms?: number } | null>(null);

  const chords = PROGRESSIONS[progression];
  const settings = useRef({ bpm, steps, chords, playGuitar, metronome });
  settings.current = { bpm, steps, chords, playGuitar, metronome };
  const engine = useRef<Engine | null>(null);
  const tapped = useRef(false);
  const scoreRef = useRef(score);
  scoreRef.current = score;

  usePracticeTimer('trainer', running, () => {
    const acc = tapped.current ? accuracyOf(scoreRef.current) : null;
    return { accuracy: acc ?? undefined, detail: `${settings.current.bpm} BPM` };
  });

  const judge = (j: Judgement, count = 1, ms?: number) => {
    setScore((s) => ({ ...s, [j]: s[j] + count }));
    setLast({ j, ms });
  };

  const schedule = (e: Engine) => {
    const ctx = getAudioContext();
    const s = settings.current;
    while (e.nextTime < ctx.currentTime + 0.12) {
      const t = e.nextTime;
      if ((s.metronome || e.bar < 0) && e.step % 2 === 0) click(t, e.step === 0);
      const stroke = s.steps[e.step];
      if (e.bar >= 0 && stroke !== '-') {
        e.expected.push({ time: t, dir: stroke, judged: false });
        if (s.playGuitar) {
          const chord = chordFromKey(s.chords[e.bar % s.chords.length]);
          strum(voicingMidi(voicingsFor(chord)[0]), stroke === 'D' ? 'down' : 'up', t);
        }
      }
      e.queue.push({ time: t, step: e.step, bar: e.bar });
      e.nextTime += 60 / s.bpm / 2;
      if (++e.step >= STEPS_PER_BAR) {
        e.step = 0;
        e.bar++;
      }
    }
  };

  const start = () => {
    const ctx = getAudioContext();
    const e: Engine = { nextTime: ctx.currentTime + 0.15, step: 0, bar: -1, timer: 0, queue: [], expected: [] };
    e.timer = window.setInterval(() => schedule(e), 25);
    schedule(e);
    engine.current = e;
    tapped.current = false;
    setScore(emptyScore());
    setLast(null);
    setRunning(true);
    scrollContentToTop();
  };

  const stop = () => {
    if (engine.current) clearInterval(engine.current.timer);
    engine.current = null;
    setRunning(false);
    setPos(null);
  };

  useEffect(() => () => { if (engine.current) clearInterval(engine.current.timer); }, []);

  useAnimationFrame(() => {
    const e = engine.current;
    if (!e) return;
    const now = getAudioContext().currentTime;
    while (e.queue.length > 1 && e.queue[1].time <= now) e.queue.shift();
    const head = e.queue[0];
    if (head && head.time <= now) setPos((p) => (p?.bar === head.bar && p.step === head.step ? p : { bar: head.bar, step: head.step }));

    let missed = 0;
    for (const x of e.expected) {
      if (!x.judged && x.time < now - LATE_WINDOW) {
        x.judged = true;
        if (tapped.current) missed++;
      }
    }
    if (missed) judge('miss', missed);
    e.expected = e.expected.filter((x) => x.time > now - 2);
  }, running);

  const tap = (dir: 'D' | 'U') => {
    const e = engine.current;
    if (!e) return;
    const ctx = getAudioContext();
    const now = ctx.currentTime - (ctx.outputLatency || 0);
    tapped.current = true;
    let best: Expected | null = null;
    for (const x of e.expected) {
      const d = Math.abs(x.time - now);
      if (!x.judged && d < LATE_WINDOW && (!best || d < Math.abs(best.time - now))) best = x;
    }
    if (!best) return judge('stray');
    best.judged = true;
    if (best.dir !== dir) return judge('wrong');
    const offsetMs = Math.round((now - best.time) * 1000);
    const d = Math.abs(offsetMs);
    judge(d <= 50 ? 'perfect' : d <= 100 ? 'good' : 'off', 1, offsetMs);
  };

  useEffect(() => {
    if (!running) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.repeat || ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) return;
      const k = ev.key.toLowerCase();
      if (k === 'arrowdown' || k === 'd' || k === 'j') { ev.preventDefault(); tap('D'); }
      if (k === 'arrowup' || k === 'u' || k === 'k') { ev.preventDefault(); tap('U'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const accuracy = accuracyOf(score);
  const currentBar = pos && pos.bar >= 0 ? pos.bar % chords.length : -1;
  const countIn = running && currentBar < 0;
  const changeTempo = (delta: number) => setBpm((b) => Math.min(200, Math.max(40, b + delta)));

  const patternRow = (editable: boolean) => (
    <div className="pattern">
      {steps.map((s, i) => (
        <button
          key={i}
          className={`pattern-step ${s === '-' ? 'rest' : ''} ${pos && pos.bar >= 0 && pos.step === i ? 'now' : ''}`}
          onClick={editable ? () => setSteps(steps.map((x, j) => (j === i ? cycle[x] : x))) : undefined}
          tabIndex={editable ? 0 : -1}
          aria-label={`${COUNTS[i]}: ${s === 'D' ? 'down' : s === 'U' ? 'up' : 'rest'}`}
        >
          <span className="arrow">{s === 'D' ? '↓' : s === 'U' ? '↑' : '·'}</span>
          <small>{COUNTS[i]}</small>
        </button>
      ))}
    </div>
  );

  if (running) {
    return (
      <section className="page trainer-session">
        <div className="session-head">
          <div className="session-chord">
            <span className="muted small">{countIn ? 'Get ready' : 'Now'}</span>
            <span className="session-now">{countIn ? (pos ? Math.floor(pos.step / 2) + 1 : '·') : label(chords[currentBar])}</span>
          </div>
          <div className="session-chord">
            <span className="muted small">{countIn ? 'First' : 'Next'}</span>
            <span className="session-next">{label(chords[countIn ? 0 : (currentBar + 1) % chords.length])}</span>
          </div>
          <div className="session-tempo">
            <button className="icon-btn" onClick={() => changeTempo(-5)} aria-label="Slower">−</button>
            <span><strong>{bpm}</strong><small>BPM</small></span>
            <button className="icon-btn" onClick={() => changeTempo(5)} aria-label="Faster">+</button>
          </div>
        </div>

        {patternRow(false)}

        <div className="progression compact">
          {chords.map((k, i) => <div key={i} className={`bar-chip ${i === currentBar ? 'now' : ''}`}>{label(k)}</div>)}
        </div>

        <div className={`judgement ${last?.j ?? ''}`}>
          {last
            ? `${LABELS[last.j]}${last.ms !== undefined && last.j !== 'perfect' ? ` (${last.ms > 0 ? '+' : ''}${last.ms} ms)` : ''}`
            : 'Tap the pads in time with the arrows'}
        </div>

        <div className="tap-buttons">
          <button className="tap-btn" onPointerDown={() => tap('D')}>↓<small>Down</small></button>
          <button className="tap-btn" onPointerDown={() => tap('U')}>↑<small>Up</small></button>
        </div>

        <div className="score-row">
          <span>Accuracy <strong>{accuracy === null ? '—' : `${Math.round(accuracy * 100)}%`}</strong></span>
          <span>Perfect <strong>{score.perfect}</strong></span>
          <span>Good <strong>{score.good}</strong></span>
          <span>Missed <strong>{score.miss + score.wrong + score.stray + score.off}</strong></span>
        </div>

        <button className="btn btn-ghost session-stop" onClick={stop}>Stop</button>
      </section>
    );
  }

  return (
    <section className="page">
      <header className="page-head">
        <h2>Strum trainer</h2>
        <p className="muted">Pick a pattern, chords and tempo, then strum along and tap the pads in time.</p>
      </header>

      <div className="desk-grid trainer-grid">
        <div className="card trainer-pattern">
          <h3>Pattern</h3>
          <div className="choice-grid">
            {PATTERNS.map((p) => (
              <button
                key={p.name}
                className={`choice ${p.steps.join('') === steps.join('') ? 'active' : ''}`}
                onClick={() => setSteps(p.steps)}
              >
                {p.name}
              </button>
            ))}
          </div>
          {patternRow(true)}
          <p className="muted small">Tap any step to switch it between down, up and rest.</p>
        </div>

        <div className="card trainer-chords">
          <h3>Chords</h3>
          <div className="choice-grid">
            {PROGRESSIONS.map((p, i) => (
              <button key={i} className={`choice ${i === progression ? 'active' : ''}`} onClick={() => setProgression(i)}>
                {p.map(label).join(' – ')}
              </button>
            ))}
          </div>
        </div>

        <div className="card trainer-controls">
          <h3 className="tempo-heading">Tempo</h3>
          <div className="tempo">
            <button className="btn btn-ghost" onClick={() => changeTempo(-5)} aria-label="Slower">−</button>
            <div className="tempo-value"><span>{bpm}</span><small>BPM</small></div>
            <button className="btn btn-ghost" onClick={() => changeTempo(5)} aria-label="Faster">+</button>
          </div>
          <input type="range" min={40} max={200} value={bpm} onChange={(e) => setBpm(Number(e.target.value))} aria-label="Tempo" />
          <div className="toggles">
            <label><input type="checkbox" checked={metronome} onChange={(e) => setMetronome(e.target.checked)} /> Metronome</label>
            <label><input type="checkbox" checked={playGuitar} onChange={(e) => setPlayGuitar(e.target.checked)} /> Guitar sound</label>
          </div>
        </div>
      </div>

      <div className="sticky-action">
        <button className="btn btn-primary" onClick={start}>Start · {chords.map(label).join(' ')} at {bpm} BPM</button>
      </div>
    </section>
  );
}
