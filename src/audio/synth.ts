import { midiToFreq } from '../music/theory';
import { getAudioContext } from './context';

const bufferCache = new Map<string, AudioBuffer>();

/** Karplus-Strong plucked string: a noise burst fed through a decaying averaging delay line. */
function pluckBuffer(ctx: BaseAudioContext, freq: number, seconds: number): AudioBuffer {
  const key = `${ctx.sampleRate}:${freq.toFixed(2)}:${seconds}`;
  const cached = bufferCache.get(key);
  if (cached) return cached;

  const sr = ctx.sampleRate;
  const length = Math.floor(sr * seconds);
  const buffer = ctx.createBuffer(1, length, sr);
  const out = buffer.getChannelData(0);
  const period = Math.max(2, Math.round(sr / freq));
  const ring = new Float32Array(period);
  for (let i = 0; i < period; i++) ring[i] = Math.random() * 2 - 1;

  const decay = freq < 150 ? 0.998 : 0.996;
  let idx = 0;
  for (let i = 0; i < length; i++) {
    const next = (idx + 1) % period;
    out[i] = ring[idx];
    ring[idx] = decay * 0.5 * (ring[idx] + ring[next]);
    idx = next;
  }
  bufferCache.set(key, buffer);
  return buffer;
}

export interface PluckOptions {
  when?: number;
  gain?: number;
  seconds?: number;
  destination?: AudioNode;
}

export function pluck(midi: number, opts: PluckOptions = {}) {
  const ctx = getAudioContext();
  const { when = ctx.currentTime, gain = 0.35, seconds = 2.5, destination = ctx.destination } = opts;
  const src = ctx.createBufferSource();
  src.buffer = pluckBuffer(ctx, midiToFreq(midi), seconds);
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(gain, when);
  amp.gain.exponentialRampToValueAtTime(0.0001, when + seconds);
  src.connect(amp).connect(destination);
  src.start(when);
  src.stop(when + seconds);
}

export type StrumDirection = 'down' | 'up';

/** Plays chord tones staggered like a pick moving across the strings. */
export function strum(notes: number[], direction: StrumDirection = 'down', when?: number, gain = 0.28) {
  const ctx = getAudioContext();
  const start = when ?? ctx.currentTime;
  const ordered = direction === 'down' ? notes : [...notes].reverse();
  const spread = direction === 'down' ? 0.018 : 0.012;
  ordered.forEach((midi, i) => pluck(midi, { when: start + i * spread, gain: direction === 'up' ? gain * 0.8 : gain }));
}

export function click(when: number, accent: boolean) {
  const ctx = getAudioContext();
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.frequency.value = accent ? 1600 : 1000;
  amp.gain.setValueAtTime(accent ? 0.5 : 0.3, when);
  amp.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
  osc.connect(amp).connect(ctx.destination);
  osc.start(when);
  osc.stop(when + 0.06);
}
