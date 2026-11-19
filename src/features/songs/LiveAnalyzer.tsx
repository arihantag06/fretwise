import { useEffect, useMemo, useRef, useState } from 'react';
import { BASS_RANGE, chromaFromSpectrum, matchChords } from '../../audio/chroma';
import { getAudioContext } from '../../audio/context';
import {
  type ChordSegment, type Vocabulary, diatonicPrior, summarize, vocabularyChords,
} from '../../audio/songAnalysis';
import { chordKey } from '../../music/theory';
import { type SongSource, saveSong } from '../../store/songs';
import { usePracticeTimer } from '../../store/practice';
import { ResultView } from './ResultView';

const FFT_SIZE = 16384;
const TICK_MS = 100;
const STABLE_TICKS = 3;
const MIN_SCORE = 0.8;
const SILENCE_SECONDS = 1.5;
const KEY_PRIOR_AFTER_SECONDS = 20;

export type LiveInput = 'current-tab' | 'other-tab' | 'mic';

interface Props {
  input: LiveInput;
  vocabulary: Vocabulary;
  transpose: number;
  name: string;
  source: SongSource;
  /** Stable identity for saving, e.g. a YouTube video ID. */
  songRef?: string;
  lyricsKey?: string;
  /** External playback clock in seconds (e.g. a video). Defaults to time since listening began. */
  clock?: () => number;
  /** While true, the microphone is ignored (e.g. the video is paused). */
  paused?: boolean;
  currentTime?: number;
  onSeek?: (t: number) => void;
  initialSegments?: ChordSegment[];
  durationHint?: number;
}

interface Session {
  stream: MediaStream;
  node: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  timer: number;
  startedAt: number;
  freq: Float32Array<ArrayBuffer>;
  wave: Float32Array<ArrayBuffer>;
  smoothed: number[];
  bass: number[];
  candidate: { key: string; ticks: number };
  silentSince: number | null;
}

async function openStream(input: LiveInput): Promise<MediaStream> {
  if (input === 'mic') {
    return navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  }
  const options = {
    video: true,
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    preferCurrentTab: input === 'current-tab',
    selfBrowserSurface: input === 'current-tab' ? 'include' : 'exclude',
    systemAudio: 'include',
  } as DisplayMediaStreamOptions;
  const stream = await navigator.mediaDevices.getDisplayMedia(options);
  stream.getVideoTracks().forEach((t) => t.stop());
  if (!stream.getAudioTracks().length) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('no-audio');
  }
  return stream;
}

function closeSegments(segments: ChordSegment[], now: number): ChordSegment[] {
  if (!segments.length) return segments;
  const last = segments[segments.length - 1];
  return [...segments.slice(0, -1), { ...last, end: Math.max(last.start, last.end, now) }];
}

export function LiveAnalyzer(props: Props) {
  const { input, vocabulary, transpose, name, source, songRef, lyricsKey, clock, paused, onSeek, initialSegments, durationHint } = props;
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [segments, setSegments] = useState<ChordSegment[]>(initialSegments ?? []);
  const [elapsed, setElapsed] = useState(0);

  const candidates = useMemo(() => vocabularyChords(vocabulary), [vocabulary]);
  const session = useRef<Session | null>(null);
  const live = useRef({ candidates, clock, paused, prior: undefined as number[] | undefined, segments, elapsed: 0 });
  live.current.candidates = candidates;
  live.current.clock = clock;
  live.current.paused = paused;
  live.current.segments = segments;

  usePracticeTimer('songchords', listening && !paused, () => ({ detail: name }));

  const commit = (chord: string | null, at: number) => {
    setSegments((prev) => {
      let list = prev;
      if (list.length && at < list[list.length - 1].start - 0.5) list = list.filter((s) => s.start < at);
      const last = list[list.length - 1];
      if (last ? last.chord === chord : chord === null) return list === prev ? prev : list;
      const start = Math.max(at, last?.start ?? 0);
      const closed = last ? [...list.slice(0, -1), { ...last, end: start }] : [];
      return [...closed, { start, end: start, chord }];
    });
  };

  const tick = () => {
    const s = session.current;
    if (!s || live.current.paused) return;
    const now = live.current.clock ? live.current.clock() : (performance.now() - s.startedAt) / 1000;
    live.current.elapsed = now;
    setElapsed(now);

    s.analyser.getFloatTimeDomainData(s.wave);
    let rms = 0;
    for (let i = 0; i < s.wave.length; i++) rms += s.wave[i] * s.wave[i];
    if (Math.sqrt(rms / s.wave.length) < 0.004) {
      s.silentSince ??= now;
      if (now - s.silentSince > SILENCE_SECONDS) commit(null, s.silentSince);
      return;
    }
    s.silentSince = null;

    const sr = s.analyser.context.sampleRate;
    s.analyser.getFloatFrequencyData(s.freq);
    const frame = chromaFromSpectrum(s.freq, sr, FFT_SIZE);
    const bassFrame = chromaFromSpectrum(s.freq, sr, FFT_SIZE, BASS_RANGE[0], BASS_RANGE[1]);
    s.smoothed = s.smoothed.map((c, i) => c * 0.5 + frame[i] * 0.5);
    s.bass = s.bass.map((c, i) => c * 0.5 + bassFrame[i] * 0.5);
    const bassMax = Math.max(...s.bass);
    const bass = bassMax > 0 ? s.bass.map((b) => b / bassMax) : undefined;

    const top = matchChords(s.smoothed, 1, live.current.candidates, bass, live.current.prior)[0];
    if (!top || top.score < MIN_SCORE) return;

    const key = chordKey(top.chord);
    s.candidate = s.candidate.key === key ? { key, ticks: s.candidate.ticks + 1 } : { key, ticks: 1 };
    if (s.candidate.ticks >= STABLE_TICKS) commit(key, now - (STABLE_TICKS * TICK_MS) / 1000);
  };

  const stop = (save = true) => {
    const s = session.current;
    if (!s) return;
    clearInterval(s.timer);
    s.node.disconnect();
    s.stream.getTracks().forEach((t) => t.stop());
    session.current = null;
    setListening(false);
    const final = closeSegments(live.current.segments, live.current.elapsed);
    const length = Math.max(live.current.elapsed, durationHint ?? 0);
    if (save && length > 10 && final.some((x) => x.chord)) {
      saveSong({ name, source, vocabulary, ref: songRef, analysis: { duration: length, segments: final, ...summarize(final) } });
    }
  };

  const start = async () => {
    setError(null);
    try {
      const ctx = getAudioContext();
      const stream = await openStream(input);
      const node = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0;
      node.connect(analyser);
      stream.getAudioTracks()[0].addEventListener('ended', () => stop());
      if (!clock) {
        setSegments([]);
        setElapsed(0);
      }
      session.current = {
        stream, node, analyser,
        timer: window.setInterval(tick, TICK_MS),
        startedAt: performance.now(),
        freq: new Float32Array(analyser.frequencyBinCount),
        wave: new Float32Array(4096),
        smoothed: new Array(12).fill(0),
        bass: new Array(12).fill(0),
        candidate: { key: '', ticks: 0 },
        silentSince: null,
      };
      setListening(true);
    } catch (e) {
      if (e instanceof Error && e.message === 'no-audio') {
        setError('No audio was shared. In the share dialog, pick the tab playing the song and turn on "Also share tab audio".');
      } else if (e instanceof DOMException && e.name === 'NotAllowedError') {
        setError(input === 'mic' ? 'Microphone access was blocked. Allow it in your browser settings.' : 'Sharing was cancelled or blocked.');
      } else if (input !== 'mic' && !navigator.mediaDevices?.getDisplayMedia) {
        setError('This browser cannot share tab audio. Use the microphone instead.');
      } else {
        setError('Could not start listening.');
      }
    }
  };

  useEffect(() => () => stop(false), []);

  const shown = closeSegments(segments, listening ? elapsed : 0);
  const summary = summarize(shown);
  const length = Math.max(elapsed, durationHint ?? 0, shown[shown.length - 1]?.end ?? 0);
  live.current.prior = length > KEY_PRIOR_AFTER_SECONDS && summary.chordTimes.length >= 3
    ? diatonicPrior(summary.key, candidates)
    : undefined;

  const currentTime = props.currentTime ?? (listening ? elapsed - 0.001 : undefined);

  return (
    <>
      <div className="btn-row">
        {listening
          ? <button className="btn btn-ghost" onClick={() => stop()}>Stop listening</button>
          : <button className="btn btn-primary" onClick={start}>{segments.length && clock ? 'Listen again to improve' : 'Start listening'}</button>}
        {!listening && segments.length > 0 && (
          <button className="btn btn-ghost" onClick={() => setSegments([])}>Clear chords</button>
        )}
      </div>
      {listening && paused && <p className="muted small">Listening. Press play on the video.</p>}
      {error && <p className="error">{error}</p>}
      {(listening || segments.length > 0 || clock) && (
        <ResultView
          title={name}
          lyricsKey={lyricsKey}
          analysis={{ duration: length, segments: shown, ...summary }}
          transpose={transpose}
          currentTime={currentTime}
          onSeek={onSeek}
          followEnd={listening && !clock}
        />
      )}
    </>
  );
}
