import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { magnitudesFromDb } from '../../audio/chroma';
import { Icon } from '../../components/Icon';
import { getAudioContext } from '../../audio/context';
import { LiveChordTracker } from '../../audio/liveChords';
import { type ChordSegment, type Vocabulary, summarize, vocabularyChords } from '../../audio/songAnalysis';
import { type SongSource, saveSong } from '../../store/songs';
import { usePracticeTimer } from '../../store/practice';
import { ResultView } from './ResultView';
import { ResultSlot } from './resultSlot';

const FFT_SIZE = 16384;
const TICK_MS = 100;
/** Re-decode the chords twice a second; decoding a whole song takes a few milliseconds. */
const DECODE_EVERY_TICKS = 5;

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
  /** Extra controls shown beside the listen button. */
  controls?: ReactNode;
}

interface Session {
  stream: MediaStream;
  node: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  timer: number;
  startedAt: number;
  freq: Float32Array<ArrayBuffer>;
  wave: Float32Array<ArrayBuffer>;
  tracker: LiveChordTracker;
  ticks: number;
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
  const live = useRef({ candidates, clock, paused, segments, elapsed: 0 });
  live.current.candidates = candidates;
  live.current.clock = clock;
  live.current.paused = paused;
  live.current.segments = segments;

  usePracticeTimer('songchords', listening && !paused, () => ({ detail: name }));

  const tick = () => {
    const s = session.current;
    if (!s || live.current.paused) return;
    const now = live.current.clock ? live.current.clock() : (performance.now() - s.startedAt) / 1000;
    live.current.elapsed = now;
    setElapsed(now);

    s.analyser.getFloatTimeDomainData(s.wave);
    let power = 0;
    for (let i = 0; i < s.wave.length; i++) power += s.wave[i] * s.wave[i];
    s.analyser.getFloatFrequencyData(s.freq);
    const sr = s.analyser.context.sampleRate;
    const { mag, max } = magnitudesFromDb(s.freq);
    s.tracker.candidates = live.current.candidates;
    // The analyser window ends now, so its centre is half a window ago.
    s.tracker.push(now - FFT_SIZE / 2 / sr, mag, max, Math.sqrt(power / s.wave.length), sr, FFT_SIZE);
    if (++s.ticks % DECODE_EVERY_TICKS === 0) setSegments(s.tracker.segments());
  };

  const stop = (save = true) => {
    const s = session.current;
    if (!s) return;
    clearInterval(s.timer);
    s.node.disconnect();
    s.stream.getTracks().forEach((t) => t.stop());
    session.current = null;
    setListening(false);
    const final = closeSegments(s.tracker.segments(), live.current.elapsed);
    setSegments(final);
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
        tracker: new LiveChordTracker(live.current.candidates, clock ? live.current.segments : []),
        ticks: 0,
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
  // Recomputed when the chords change (twice a second at most), not on every playback frame.
  const summary = useMemo(() => summarize(segments), [segments]);
  const length = Math.max(elapsed, durationHint ?? 0, shown[shown.length - 1]?.end ?? 0);

  const currentTime = props.currentTime ?? (listening ? elapsed - 0.001 : undefined);

  return (
    <>
      <div className="btn-row">
        {listening
          ? <button className="btn btn-ghost" onClick={() => stop()}>Stop listening</button>
          : segments.length && clock
            ? <button className="btn btn-primary" onClick={start} title="Listen again to improve the chords">Listen again</button>
            : <button className="btn btn-primary" onClick={start}>Start listening</button>}
        {!listening && segments.length > 0 && (
          <button className="icon-btn row-icon" onClick={() => setSegments([])} aria-label="Clear chords" title="Clear chords">
            <Icon name="trash" size={18} />
          </button>
        )}
        {props.controls}
      </div>
      {listening && paused && <p className="muted small">Listening. Press play on the video.</p>}
      {error && <p className="error">{error}</p>}
      {(listening || segments.length > 0 || clock) && (
        <ResultSlot>
          <ResultView
            title={name}
            lyricsKey={lyricsKey}
            analysis={{ duration: length, segments: shown, ...summary }}
            transpose={transpose}
            currentTime={currentTime}
            onSeek={onSeek}
            followEnd={listening && !clock}
          />
        </ResultSlot>
      )}
    </>
  );
}
