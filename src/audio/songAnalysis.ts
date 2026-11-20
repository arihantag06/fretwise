import { BASS_RANGE, PEAK_FLOOR, chordScores, chromaFromMagnitudes, tuningEvidence, tuningFromEvidence } from './chroma';
import { ALL_CHORDS, type Chord, chordFromKey, chordKey, chordPitchClasses, mod12 } from '../music/theory';

/** Songs are resampled to this rate before analysis; chords live well below its 5.5 kHz Nyquist. */
export const ANALYSIS_RATE = 11025;
/** 8192 samples gives ~1.3 Hz bins, enough to separate neighbouring bass notes. */
const FFT_SIZE = 8192;
const HOP = 1024;
const SMOOTH_FRAMES = 7;
const SWITCH_PENALTY = 0.45;
const MIN_SEGMENT_SECONDS = 0.4;
const TUNING_FRAME_STRIDE = 8;

export type Vocabulary = 'basic' | 'extended';

const VOCABULARY_QUALITIES: Record<Vocabulary, string[]> = {
  basic: ['maj', 'min'],
  extended: ['maj', 'min', '7', 'm7', 'maj7', 'sus2', 'sus4'],
};

export const vocabularyChords = (v: Vocabulary) =>
  ALL_CHORDS.filter((c) => VOCABULARY_QUALITIES[v].includes(c.quality.id));

export interface ChordSegment {
  start: number;
  end: number;
  /** chordKey, or null where no chord is playing. */
  chord: string | null;
}

export interface SongKey {
  root: number;
  mode: 'major' | 'minor';
}

export interface SongSummary {
  key: SongKey;
  progression: string[];
  chordTimes: { chord: string; seconds: number }[];
}

export interface SongAnalysis extends SongSummary {
  duration: number;
  segments: ChordSegment[];
}

export interface WorkerRequest {
  samples: Float32Array;
  sampleRate: number;
  vocabulary: Vocabulary;
}

export type WorkerResponse =
  | { type: 'progress'; value: number }
  | { type: 'done'; result: SongAnalysis };

/** In-place iterative radix-2 FFT. Length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

interface Chromagram {
  frames: number[][];
  bass: number[][];
  energy: number[];
  tuning: number;
}

export function chromagram(samples: Float32Array, sampleRate: number, onProgress?: (p: number) => void): Chromagram {
  const frameCount = Math.max(0, Math.floor((samples.length - FFT_SIZE) / HOP) + 1);
  const hann = Float64Array.from({ length: FFT_SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const mag = new Float32Array(FFT_SIZE / 2);

  const spectrum = (frame: number) => {
    const offset = frame * HOP;
    let power = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const s = samples[offset + i];
      power += s * s;
      re[i] = s * hann[i];
      im[i] = 0;
    }
    fft(re, im);
    let max = 0;
    for (let k = 0; k < mag.length; k++) {
      mag[k] = Math.hypot(re[k], im[k]);
      if (mag[k] > max) max = mag[k];
    }
    return { max, rms: Math.sqrt(power / FFT_SIZE) };
  };

  // Recordings are often a few cents off A440; estimate the offset as the circular mean of peak deviations.
  let sx = 0;
  let sy = 0;
  for (let f = 0; f < frameCount; f += TUNING_FRAME_STRIDE) {
    const [x, y] = tuningEvidence(mag, sampleRate, FFT_SIZE, spectrum(f).max);
    sx += x;
    sy += y;
  }
  const tuning = tuningFromEvidence(sx, sy);

  const frames: number[][] = [];
  const bass: number[][] = [];
  const energy: number[] = [];
  for (let f = 0; f < frameCount; f++) {
    const { max, rms } = spectrum(f);
    frames.push(chromaFromMagnitudes(mag, sampleRate, FFT_SIZE, max * PEAK_FLOOR, tuning));
    bass.push(chromaFromMagnitudes(mag, sampleRate, FFT_SIZE, max * PEAK_FLOOR, tuning, BASS_RANGE[0], BASS_RANGE[1]));
    energy.push(rms);
    if (onProgress && f % 100 === 0) onProgress(0.9 * (f / frameCount));
  }
  return { frames, bass, energy, tuning };
}

const normalise = (v: number[]) => {
  const max = Math.max(...v);
  return max > 0 ? v.map((x) => x / max) : v;
};

function smooth(frames: number[][], width: number): number[][] {
  const half = Math.floor(width / 2);
  return frames.map((_, t) => {
    const sum = new Array<number>(12).fill(0);
    for (let k = Math.max(0, t - half); k <= Math.min(frames.length - 1, t + half); k++) {
      for (let i = 0; i < 12; i++) sum[i] += frames[k][i];
    }
    return sum;
  });
}

/**
 * Viterbi decoding over chord states plus a "no chord" state. Changing chord costs a fixed
 * penalty, so brief spectral noise doesn't fragment the timeline. Returns a state per frame;
 * index === candidates.length means no chord.
 */
function decode(frames: number[][], bass: number[][], energy: number[], candidates: Chord[], prior?: number[]): number[] {
  const states = candidates.length + 1;
  const audible = energy.filter((e) => e > 0).sort((a, b) => a - b);
  const silence = (audible[Math.floor(audible.length / 2)] ?? 0) * 0.08;

  let prev = new Float64Array(states);
  let cur = new Float64Array(states);
  const back: Int16Array[] = [];

  frames.forEach((chroma, t) => {
    const scores = chordScores(chroma, candidates, normalise(bass[t]), prior);
    scores.push(energy[t] <= silence ? 1 : 0.25);
    const step = new Int16Array(states);
    if (t === 0) {
      for (let s = 0; s < states; s++) {
        cur[s] = scores[s];
        step[s] = s;
      }
    } else {
      let best = 0;
      for (let s = 1; s < states; s++) if (prev[s] > prev[best]) best = s;
      for (let s = 0; s < states; s++) {
        const jump = prev[best] - SWITCH_PENALTY;
        const fromSelf = s === best || prev[s] >= jump;
        cur[s] = (fromSelf ? prev[s] : jump) + scores[s];
        step[s] = fromSelf ? s : best;
      }
    }
    back.push(step);
    [prev, cur] = [cur, prev];
  });

  if (!frames.length) return [];
  let state = 0;
  for (let s = 1; s < states; s++) if (prev[s] > prev[state]) state = s;
  const path = new Array<number>(frames.length);
  for (let t = frames.length - 1; t >= 0; t--) {
    path[t] = state;
    state = back[t][state];
  }
  return path;
}

/** Absorbs segments shorter than minSeconds into their longer neighbour, then merges repeats. */
export function cleanSegments(input: ChordSegment[], minSeconds = MIN_SEGMENT_SECONDS): ChordSegment[] {
  const segs = input.map((s) => ({ ...s }));
  for (let i = 0; i < segs.length && segs.length > 1; ) {
    const seg = segs[i];
    if (seg.end - seg.start >= minSeconds) {
      i++;
      continue;
    }
    const prev = segs[i - 1];
    const next = segs[i + 1];
    if (prev && (!next || prev.end - prev.start >= next.end - next.start)) prev.end = seg.end;
    else next.start = seg.start;
    segs.splice(i, 1);
    i = Math.max(0, i - 1);
  }
  return segs.reduce<ChordSegment[]>((out, s) => {
    const last = out[out.length - 1];
    if (last && last.chord === s.chord) last.end = s.end;
    else out.push(s);
    return out;
  }, []);
}

// Krumhansl-Kessler key profiles.
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearson(a: number[], b: number[]) {
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

export function estimateKey(chromaSum: number[]): SongKey {
  let best: SongKey & { r: number } = { root: 0, mode: 'major', r: -Infinity };
  for (let root = 0; root < 12; root++) {
    for (const [mode, profile] of [['major', MAJOR_PROFILE], ['minor', MINOR_PROFILE]] as const) {
      const rotated = profile.map((_, i) => profile[mod12(i - root)]);
      const r = pearson(chromaSum, rotated);
      if (r > best.r) best = { root, mode, r };
    }
  }
  return { root: best.root, mode: best.mode };
}

const MIN_LOOP = 2;
const MAX_LOOP = 8;

const isRepeat = (gram: string[]) =>
  gram.some((_, d) => d > 0 && gram.length % d === 0 && gram.every((c, i) => c === gram[i % d]));

/**
 * The song's main loop: the run of 2–8 chord changes whose non-overlapping repeats cover the most
 * of the song. Shorter loops win ties, and a run that is just a shorter loop played twice is skipped.
 */
export function mainProgression(segments: ChordSegment[]): string[] {
  const seq = segments
    .map((s) => s.chord)
    .filter((c): c is string => c !== null)
    .filter((c, i, arr) => i === 0 || c !== arr[i - 1]);
  if (seq.length <= 4) return seq;
  let best: string[] = seq.slice(0, 4);
  let bestCoverage = 0;
  for (let len = MIN_LOOP; len <= MAX_LOOP; len++) {
    const runs = new Map<string, { count: number; nextFree: number }>();
    for (let i = 0; i + len <= seq.length; i++) {
      const gram = seq.slice(i, i + len);
      if (isRepeat(gram)) continue;
      const key = gram.join('|');
      const run = runs.get(key) ?? { count: 0, nextFree: 0 };
      if (i < run.nextFree) continue;
      run.count++;
      run.nextFree = i + len;
      runs.set(key, run);
      if (run.count >= 2 && run.count * len > bestCoverage) {
        bestCoverage = run.count * len;
        best = gram;
      }
    }
  }
  return best;
}

/** Key is estimated from the detected chords' notes, weighted by duration with extra weight on roots. */
export function summarize(segments: ChordSegment[]): SongSummary {
  const times = new Map<string, number>();
  const profile = new Array<number>(12).fill(0);
  for (const s of segments) {
    if (!s.chord) continue;
    const seconds = s.end - s.start;
    times.set(s.chord, (times.get(s.chord) ?? 0) + seconds);
    chordPitchClasses(chordFromKey(s.chord)).forEach((pc, i) => (profile[pc] += seconds * (i === 0 ? 1.5 : 1)));
  }
  return {
    key: estimateKey(profile),
    progression: mainProgression(segments),
    chordTimes: [...times].map(([chord, seconds]) => ({ chord, seconds })).sort((a, b) => b.seconds - a.seconds),
  };
}

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const NATURAL_MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10];

/**
 * Score bonus per candidate for fitting the key. In minor keys, chords that need just the raised
 * 6th or 7th also count, as songs freely borrow them: the major V (F# in B minor) and the major IV
 * (E in B minor) are as common as their natural-minor versions.
 */
export function diatonicPrior(key: SongKey, candidates: Chord[], weight = 0.05): number[] {
  const scale = new Set((key.mode === 'major' ? MAJOR_SCALE : NATURAL_MINOR_SCALE).map((i) => mod12(key.root + i)));
  const raised = key.mode === 'minor' ? [mod12(key.root + 9), mod12(key.root + 11)] : [];
  return candidates.map((c) => {
    const outside = chordPitchClasses(c).filter((pc) => !scale.has(pc));
    return outside.length === 0 || (outside.length === 1 && raised.includes(outside[0])) ? weight : 0;
  });
}

export function analyzeSamples(
  samples: Float32Array, sampleRate: number, vocabulary: Vocabulary, onProgress?: (p: number) => void,
): SongAnalysis {
  const duration = samples.length / sampleRate;
  const { frames, bass, energy } = chromagram(samples, sampleRate, onProgress);
  const candidates = vocabularyChords(vocabulary);
  const hopSeconds = HOP / sampleRate;
  const centre = (FFT_SIZE - HOP) / 2 / sampleRate;
  const input = { chroma: frames, bass, energy, times: frames.map((_, t) => (t === 0 ? 0 : t * hopSeconds + centre)), end: duration };

  // First pass finds the key; the second re-decodes preferring chords that belong to it.
  const draft = decodeSegments(input, candidates);
  const prior = diatonicPrior(summarize(draft).key, candidates);
  onProgress?.(0.95);
  const segments = decodeSegments(input, candidates, prior);
  onProgress?.(1);
  return { duration, segments, ...summarize(segments) };
}

export interface ChromaFrames {
  chroma: number[][];
  bass: number[][];
  energy: number[];
  /** Start time of each frame in seconds. */
  times: number[];
  /** When the last frame ends. */
  end: number;
}

/** Smooths chroma frames, decodes them into the most likely chord sequence and tidies it into segments. */
export function decodeSegments(input: ChromaFrames, candidates: Chord[], prior?: number[]): ChordSegment[] {
  const path = decode(smooth(input.chroma, SMOOTH_FRAMES), smooth(input.bass, SMOOTH_FRAMES), input.energy, candidates, prior);
  const raw: ChordSegment[] = [];
  path.forEach((state, t) => {
    const chord = state < candidates.length ? chordKey(candidates[state]) : null;
    const start = input.times[t];
    const last = raw[raw.length - 1];
    if (last && last.chord === chord) return;
    if (last) last.end = start;
    raw.push({ start, end: input.end, chord });
  });
  return cleanSegments(raw);
}
