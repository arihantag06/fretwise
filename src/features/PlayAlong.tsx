import { useEffect, useRef, useState } from 'react';
import { chromaFromSpectrum, matchChords } from '../audio/chroma';
import { getAudioContext } from '../audio/context';
import { useAnimationFrame } from '../audio/useMicrophone';
import { chordName } from '../music/theory';
import { usePracticeTimer } from '../store/practice';
import { useTheme } from '../theme';

const PEAK_COUNT = 900;
const FFT_SIZE = 16384;

const fmt = (t: number) => {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
};

function computePeaks(buffer: AudioBuffer): number[] {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const size = Math.floor(buffer.length / PEAK_COUNT) || 1;
  const peaks: number[] = [];
  for (let p = 0; p < PEAK_COUNT; p++) {
    let max = 0;
    for (let i = p * size; i < Math.min((p + 1) * size, buffer.length); i += 4) {
      for (const ch of channels) max = Math.max(max, Math.abs(ch[i]));
    }
    peaks.push(max);
  }
  const top = Math.max(...peaks) || 1;
  return peaks.map((v) => v / top);
}

export function PlayAlong() {
  const [file, setFile] = useState<{ name: string; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [looping, setLooping] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [songChord, setSongChord] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const freqBuf = useRef<Float32Array<ArrayBuffer> | null>(null);
  const smoothed = useRef<number[]>(new Array(12).fill(0));
  const drag = useRef<{ startX: number; moved: boolean } | null>(null);

  usePracticeTimer('playalong', playing, () => ({ detail: file?.name }));
  const { theme } = useTheme();

  const hasLoop = loopA !== null && loopB !== null && loopB > loopA;

  const loadFile = async (f: File) => {
    setError(null);
    if (file) URL.revokeObjectURL(file.url);
    setFile({ name: f.name, url: URL.createObjectURL(f) });
    setPeaks([]);
    setTime(0);
    setLoopA(null);
    setLoopB(null);
    setLooping(false);
    try {
      const decoded = await getAudioContext().decodeAudioData(await f.arrayBuffer());
      setPeaks(computePeaks(decoded));
    } catch {
      setError('Could not read that file for the waveform. Playback may still work.');
    }
  };

  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = rate;
    audio.preservesPitch = true;
  }, [rate, file]);

  useAnimationFrame(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (looping && hasLoop && audio.currentTime >= loopB!) audio.currentTime = loopA!;
    setTime(audio.currentTime);

    const analyser = analyserRef.current;
    if (detecting && analyser) {
      freqBuf.current ??= new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(freqBuf.current);
      const frame = chromaFromSpectrum(freqBuf.current, getAudioContext().sampleRate, FFT_SIZE);
      smoothed.current = smoothed.current.map((c, i) => c * 0.85 + frame[i] * 0.15);
      const top = matchChords(smoothed.current, 1)[0];
      setSongChord(top && top.score > 0.8 ? chordName(top.chord) : null);
    }
  }, playing);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const g = canvas.getContext('2d')!;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, h);

    const css = getComputedStyle(document.documentElement);
    const color = (name: string) => css.getPropertyValue(name).trim();
    const accent = color('--accent');

    const xOf = (t: number) => (duration ? (t / duration) * w : 0);
    if (hasLoop) {
      g.fillStyle = looping ? color('--accent-soft') : color('--surface-2');
      g.fillRect(xOf(loopA!), 0, xOf(loopB!) - xOf(loopA!), h);
    }
    const barW = w / Math.max(1, peaks.length);
    const playedX = xOf(time);
    const dim = color('--wave-dim');
    peaks.forEach((p, i) => {
      const x = i * barW;
      const bh = Math.max(1, p * (h * 0.9));
      g.fillStyle = x < playedX ? accent : dim;
      g.fillRect(x, (h - bh) / 2, Math.max(1, barW - 0.5), bh);
    });
    for (const [t, label] of [[loopA, 'A'], [loopB, 'B']] as const) {
      if (t === null) continue;
      g.fillStyle = accent;
      g.fillRect(xOf(t) - 1, 0, 2, h);
      g.font = 'bold 11px Inter, system-ui';
      g.fillText(label, xOf(t) + 4, 12);
    }
    g.fillStyle = color('--text');
    g.fillRect(playedX - 1, 0, 2, h);
  }, [peaks, time, duration, loopA, loopB, looping, hasLoop, theme]);

  const timeAt = (clientX: number) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(duration, ((clientX - rect.left) / rect.width) * duration));
  };

  const seek = (t: number) => {
    if (audioRef.current) audioRef.current.currentTime = t;
    setTime(t);
  };

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    getAudioContext();
    if (audio.paused) void audio.play();
    else audio.pause();
  };

  const enableDetection = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!sourceRef.current) {
      const ctx = getAudioContext();
      const source = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0;
      source.connect(ctx.destination);
      source.connect(analyser);
      sourceRef.current = source;
      analyserRef.current = analyser;
    }
    setDetecting(!detecting);
    setSongChord(null);
  };

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) return;
      if (ev.code === 'Space' && file) {
        ev.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <section className="page">
      <header className="page-head">
        <h2>Play along</h2>
        <p className="muted">Load a song from your device, slow it down without changing pitch, and loop the tricky part.</p>
      </header>

      <label className="card dropzone">
        <input
          type="file"
          accept="audio/*"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void loadFile(f); }}
        />
        <span className="drop-title">{file ? file.name : 'Choose an audio file'}</span>
        <span className="muted small">MP3, WAV, M4A, OGG or FLAC. Files stay on your device.</span>
      </label>
      {error && <p className="error">{error}</p>}

      {file && (
        <>
          <audio
            ref={audioRef}
            src={file.url}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
          />
          <div className="card">
            <canvas
              ref={canvasRef}
              className="waveform"
              onPointerDown={(e) => { drag.current = { startX: e.clientX, moved: false }; e.currentTarget.setPointerCapture(e.pointerId); }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (!d || Math.abs(e.clientX - d.startX) < 5) return;
                d.moved = true;
                const a = timeAt(d.startX);
                const b = timeAt(e.clientX);
                setLoopA(Math.min(a, b));
                setLoopB(Math.max(a, b));
                setLooping(true);
              }}
              onPointerUp={(e) => {
                if (drag.current && !drag.current.moved) seek(timeAt(e.clientX));
                drag.current = null;
              }}
            />
            <div className="row-between muted small">
              <span>{fmt(time)}</span>
              <span>Click to seek · drag to select a loop</span>
              <span>{fmt(duration)}</span>
            </div>

            <div className="transport">
              <button className="btn btn-ghost" onClick={() => seek(Math.max(0, time - 5))}>−5s</button>
              <button className="btn btn-primary play-btn" onClick={togglePlay}>{playing ? 'Pause' : 'Play'}</button>
              <button className="btn btn-ghost" onClick={() => seek(Math.min(duration, time + 5))}>+5s</button>
            </div>
          </div>

          <div className="card-grid">
            <div className="card">
              <h3>Speed</h3>
              <div className="tempo-value"><span>{Math.round(rate * 100)}%</span></div>
              <input type="range" min={0.5} max={1.25} step={0.05} value={rate} onChange={(e) => setRate(Number(e.target.value))} aria-label="Playback speed" />
              <div className="pill-row scroll-x">
                {[0.5, 0.75, 0.9, 1].map((r) => (
                  <button key={r} className={`pill ${rate === r ? 'active' : ''}`} onClick={() => setRate(r)}>{r * 100}%</button>
                ))}
              </div>
            </div>

            <div className="card">
              <h3>A–B loop</h3>
              <p className="muted small">
                {hasLoop ? `${fmt(loopA!)} → ${fmt(loopB!)}` : 'Set A and B while listening, or drag across the waveform.'}
              </p>
              <div className="btn-row">
                <button className="btn btn-ghost" onClick={() => setLoopA(time)}>Set A</button>
                <button className="btn btn-ghost" onClick={() => { setLoopB(time); if (loopA !== null && time > loopA) setLooping(true); }}>Set B</button>
                <button className={`btn ${looping ? 'btn-primary' : 'btn-ghost'}`} disabled={!hasLoop} onClick={() => setLooping(!looping)}>
                  {looping ? 'Looping' : 'Loop off'}
                </button>
                <button className="btn btn-ghost" onClick={() => { setLoopA(null); setLoopB(null); setLooping(false); }}>Clear</button>
              </div>
            </div>

            <div className="card">
              <h3>Chord hints</h3>
              <p className="muted small">Guesses the chord currently playing in the song. Most accurate on simple acoustic recordings.</p>
              <div className="detected-chord small-chord">{detecting ? (songChord ?? '…') : '—'}</div>
              <button className={`btn ${detecting ? 'btn-primary' : 'btn-ghost'}`} onClick={enableDetection}>
                {detecting ? 'Hints on' : 'Turn on hints'}
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
