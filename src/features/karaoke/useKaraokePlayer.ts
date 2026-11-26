import { useEffect, useRef, useState } from 'react';
import { getAudioContext } from '../../audio/context';
import { createPitchShiftNode } from '../../audio/pitchShiftNode';

interface Tracks {
  original: AudioBuffer;
  instrumental: AudioBuffer;
}

interface Graph {
  original: GainNode;
  instrumental: GainNode;
  /** Null if the browser can't run audio worklets; the song then plays in its own key. */
  shift: AudioWorkletNode | null;
}

/** Lets both sources be scheduled before they start, so they begin on the same sample. */
const START_DELAY = 0.03;

/**
 * Plays the original song and its instrumental in lockstep and crossfades between them, so the
 * vocal level can change mid-song without a gap: instrumental + v · (original − instrumental).
 * The mix then goes through a pitch shifter for the key change.
 */
export function useKaraokePlayer(tracks: Tracks | null, vocals: number, semitones: number) {
  const [playing, setPlaying] = useState(false);
  const sources = useRef<AudioBufferSourceNode[]>([]);
  const graph = useRef<Promise<Graph> | null>(null);
  const ready = useRef<Graph | null>(null);
  const startToken = useRef(0);
  const offset = useRef(0);
  const startedAt = useRef(0);
  const settings = useRef({ vocals, semitones });
  settings.current = { vocals, semitones };
  const duration = tracks?.original.duration ?? 0;

  const getGraph = () => (graph.current ??= (async () => {
    const ctx = getAudioContext();
    const shift = await createPitchShiftNode(ctx, settings.current.semitones).catch(() => null);
    const out = shift ?? ctx.destination;
    shift?.connect(ctx.destination);
    const g = { original: ctx.createGain(), instrumental: ctx.createGain(), shift };
    g.original.connect(out);
    g.instrumental.connect(out);
    ready.current = g;
    return g;
  })());

  const position = () => {
    if (!sources.current.length) return offset.current;
    return Math.min(duration, getAudioContext().currentTime - startedAt.current);
  };

  const stopSources = () => {
    startToken.current++;
    const playingNow = sources.current;
    sources.current = [];
    playingNow.forEach((s) => { s.onended = null; s.stop(); s.disconnect(); });
  };

  const start = async (from: number) => {
    if (!tracks) return;
    const token = ++startToken.current;
    const ctx = getAudioContext();
    const g = await getGraph();
    if (token !== startToken.current) return;
    g.original.gain.value = settings.current.vocals;
    g.instrumental.gain.value = 1 - settings.current.vocals;
    const when = ctx.currentTime + START_DELAY;
    const pair = [tracks.original, tracks.instrumental].map((buffer, i) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(i === 0 ? g.original : g.instrumental);
      source.start(when, from);
      return source;
    });
    pair[0].onended = () => {
      if (sources.current !== pair) return;
      sources.current = [];
      offset.current = 0;
      setPlaying(false);
    };
    sources.current = pair;
    startedAt.current = when - from;
    setPlaying(true);
  };

  const pause = () => {
    offset.current = position();
    stopSources();
    setPlaying(false);
  };

  const toggle = () => (sources.current.length ? pause() : void start(offset.current >= duration ? 0 : offset.current));

  const seek = (t: number, keepPaused = false) => {
    const to = Math.min(Math.max(0, t), duration);
    const wasPlaying = sources.current.length > 0;
    stopSources();
    offset.current = to;
    if (wasPlaying || !keepPaused) void start(to);
  };

  useEffect(() => {
    const g = ready.current;
    if (!g) return;
    const now = getAudioContext().currentTime;
    g.original.gain.setTargetAtTime(vocals, now, 0.03);
    g.instrumental.gain.setTargetAtTime(1 - vocals, now, 0.03);
  }, [vocals]);

  useEffect(() => {
    ready.current?.shift?.parameters.get('semitones')!.setValueAtTime(semitones, getAudioContext().currentTime);
  }, [semitones]);

  useEffect(() => {
    offset.current = 0;
    setPlaying(false);
    if (tracks) void getGraph();
    return stopSources;
  }, [tracks]);

  return { playing, duration, position, toggle, seek };
}
