import { describe, expect, it } from 'vitest';
import { magnitudesFromDb } from './chroma';
import { LiveChordTracker } from './liveChords';
import { ANALYSIS_RATE, type ChordSegment, analyzeSamples, fft, summarize, vocabularyChords } from './songAnalysis';
import { ALL_CHORDS, chordKey, chordName, chordPitchClasses, midiToFreq, mod12, voicingMidi, voicingsFor } from '../music/theory';

const RATE = ANALYSIS_RATE;
const BAR = 3.25;
const HOTEL_CALIFORNIA = ['Bm', 'F#7', 'A', 'E', 'G', 'D', 'Em', 'F#7'];
const find = (name: string) => ALL_CHORDS.find((c) => chordName(c) === name)!;

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A band arrangement of a chord loop: a loud root–fifth bass, an octave-doubled 12-string arpeggio,
 * rhythm strums, a vocal line with passing notes and drums. Optionally filtered like a laptop
 * microphone (no bass below ~150 Hz, room noise).
 */
function renderBand(loop: string[], loops: number, { detuneCents = 0, mic = false } = {}) {
  const rand = rng(7);
  const bars = loop.length * loops;
  const total = bars * BAR + 1;
  const out = new Float32Array(Math.round(total * RATE));
  const tune = 2 ** (detuneCents / 1200);
  const note = (midi: number, start: number, dur: number, amp: number, harmonics: number[], decay: number) => {
    const f0 = midiToFreq(midi) * tune;
    const s0 = Math.round(start * RATE);
    for (let i = 0; i < Math.round(dur * RATE) && s0 + i < out.length; i++) {
      const t = i / RATE;
      const env = Math.min(1, t / 0.01) * Math.exp(-decay * t) * Math.min(1, (dur - t) / 0.03);
      let v = 0;
      for (let h = 0; h < harmonics.length && f0 * (h + 1) < RATE / 2; h++) v += harmonics[h] * Math.sin(2 * Math.PI * f0 * (h + 1) * t);
      out[s0 + i] += amp * env * v;
    }
  };
  const guitar = [1, 0.7, 0.5, 0.35, 0.25, 0.18, 0.12, 0.08];
  const bassTone = [1, 0.8, 0.45, 0.3, 0.2, 0.12];
  const voice = [0.6, 1, 0.8, 0.5, 0.45, 0.3, 0.2, 0.15, 0.1];
  const truth: ChordSegment[] = [];

  for (let b = 0; b < bars; b++) {
    const chord = find(loop[b % loop.length]);
    const t0 = b * BAR;
    const beat = BAR / 4;
    const triad = chord.quality.id === '7' ? { ...chord, quality: find('C').quality } : chord;
    truth.push({ start: t0, end: t0 + BAR, chord: chordKey(triad) });
    const voicing = voicingMidi(voicingsFor(chord)[0]);
    const root = 40 + mod12(chord.root - 4);
    for (let k = 0; k < 4; k++) note(k % 2 ? root + 7 : root, t0 + k * beat, beat * 0.95, 0.22, bassTone, 1.2);
    for (let k = 0; k < 8; k++) {
      const m = voicing[[0, 2, 3, 4, 5, 4, 3, 2][k] % voicing.length];
      note(m, t0 + (k * beat) / 2, beat * 1.2, 0.05, guitar, 2.5);
      note(m + 12, t0 + (k * beat) / 2, beat, 0.025, guitar, 3);
    }
    for (const k of [1, 3]) voicing.forEach((m, i) => note(m, t0 + k * beat + i * 0.012, beat * 1.5, 0.03, guitar, 3.5));
    if (b % 8 < 6) {
      const tones = chordPitchClasses(chord);
      for (let k = 0; k < 4; k++) {
        const pc = rand() < 0.6 ? tones[Math.floor(rand() * tones.length)] : [11, 1, 2, 4, 6, 7, 9][Math.floor(rand() * 7)];
        note(60 + mod12(pc) - (mod12(pc) > 9 ? 12 : 0), t0 + k * beat, beat * 0.9, 0.06, voice, 0.4);
      }
    }
    for (let k = 0; k < 8; k++) {
      const s0 = Math.round((t0 + (k * beat) / 2) * RATE);
      for (let i = 0; i < RATE * 0.25 && s0 + i < out.length; i++) {
        const t = i / RATE;
        if (k % 4 === 0) out[s0 + i] += 0.35 * Math.exp(-18 * t) * Math.sin(2 * Math.PI * (55 + 80 * Math.exp(-40 * t)) * t);
        if (k % 4 === 2) out[s0 + i] += 0.12 * Math.exp(-22 * t) * (rand() * 2 - 1);
        out[s0 + i] += 0.03 * Math.exp(-60 * t) * (rand() * 2 - 1);
      }
    }
  }

  if (mic) {
    const a = 1 / (1 + (2 * Math.PI * 150) / RATE);
    let y1 = 0, x1 = 0, y2 = 0, x2 = 0;
    for (let i = 0; i < out.length; i++) {
      y1 = a * (y1 + out[i] - x1);
      x1 = out[i];
      y2 = a * (y2 + y1 - x2);
      x2 = y1;
      out[i] = y2 + 0.004 * (rand() * 2 - 1);
    }
  }
  const peak = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  for (let i = 0; i < out.length; i++) out[i] *= 0.5 / peak;
  return { samples: out, truth, total };
}

/** Feeds the mix to LiveChordTracker the way LiveAnalyzer does: an AnalyserNode-style dB spectrum every 100 ms. */
function listenLive(samples: Float32Array, total: number) {
  const size = 4096;
  const blackman = Float64Array.from({ length: size }, (_, i) => 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / size) + 0.08 * Math.cos((4 * Math.PI * i) / size));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const db = new Float32Array(size / 2);
  const tracker = new LiveChordTracker(vocabularyChords('basic'));
  for (let now = size / RATE; now < total; now += 0.1) {
    const end = Math.round(now * RATE);
    let power = 0;
    for (let i = 0; i < size; i++) {
      power += samples[end - size + i] ** 2;
      re[i] = samples[end - size + i] * blackman[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < size / 2; k++) db[k] = 20 * Math.log10(Math.hypot(re[k], im[k]) / size + 1e-20);
    const { mag, max } = magnitudesFromDb(db);
    tracker.push(now - size / 2 / RATE, mag, max, Math.sqrt(power / size), RATE, size);
  }
  return tracker.segments();
}

/** Share of the song (sampled every 50 ms) where the detected chord matches. */
function accuracy(segments: ChordSegment[], truth: ChordSegment[]) {
  let right = 0;
  let n = 0;
  for (let t = 0.5; t < truth[truth.length - 1].end; t += 0.05) {
    n++;
    if (segments.find((s) => t >= s.start && t < s.end)?.chord === truth.find((s) => t >= s.start && t < s.end)?.chord) right++;
  }
  return right / n;
}

const B_MINOR = { root: 11, mode: 'minor' };
const LOOP_KEYS = HOTEL_CALIFORNIA.map((n) => chordKey(n.endsWith('7') ? find(n.slice(0, -1)) : find(n)));

describe('a full band in B minor (Hotel California)', () => {
  const band = renderBand(HOTEL_CALIFORNIA, 2, { detuneCents: 20 });
  const mic = renderBand(HOTEL_CALIFORNIA, 2, { mic: true });

  it('reads an uploaded recording', () => {
    const result = analyzeSamples(band.samples, RATE, 'basic');
    expect(result.key).toEqual(B_MINOR);
    expect(accuracy(result.segments, band.truth)).toBeGreaterThan(0.85);
    expect(result.progression).toEqual(LOOP_KEYS);
  });

  it('reads it live through a laptop microphone', () => {
    const segments = listenLive(mic.samples, mic.total);
    expect(summarize(segments).key).toEqual(B_MINOR);
    expect(accuracy(segments, mic.truth)).toBeGreaterThan(0.85);
  });
});

describe('LiveChordTracker', () => {
  const silence = new Float32Array(2048);

  it('keeps earlier chords outside a stretch that was listened to again', () => {
    const base = [{ start: 0, end: 10, chord: '0:maj' }, { start: 10, end: 20, chord: '7:maj' }];
    const tracker = new LiveChordTracker(vocabularyChords('basic'), base);
    for (let t = 5; t < 8; t += 0.1) tracker.push(t, silence, 0, 0, RATE, 4096);
    const segments = tracker.segments();
    expect(segments[0]).toEqual({ start: 0, end: 5, chord: '0:maj' });
    expect(segments.find((s) => s.start <= 6 && s.end > 6)?.chord).toBeNull();
    expect(segments[segments.length - 1]).toMatchObject({ end: 20, chord: '7:maj' });
  });

  it('starts a new stretch when the clock jumps back', () => {
    const tracker = new LiveChordTracker(vocabularyChords('basic'), [{ start: 0, end: 30, chord: '0:maj' }]);
    for (let t = 10; t < 12; t += 0.1) tracker.push(t, silence, 0, 0, RATE, 4096);
    for (let t = 2; t < 3; t += 0.1) tracker.push(t, silence, 0, 0, RATE, 4096);
    const segments = tracker.segments();
    expect(segments.find((s) => s.start <= 11 && s.end > 11)?.chord).toBeNull();
    expect(segments.find((s) => s.start <= 2.5 && s.end > 2.5)?.chord).toBeNull();
    expect(segments.find((s) => s.start <= 5 && s.end > 5)?.chord).toBe('0:maj');
  });
});
