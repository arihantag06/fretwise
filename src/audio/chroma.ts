import { ALL_CHORDS, type Chord, chordKey, chordPitchClasses, mod12 } from '../music/theory';

/** Frequency band used to find the bass note, which usually names the chord root. */
export const BASS_RANGE = [50, 260] as const;
const BASS_WEIGHT = 0.12;
/**
 * Pitch energies are log-compressed so one loud note (usually the bass guitar) can't drown out the
 * rest of the chord: a note at 1% of the loudest still counts about a sixth as much, not a hundredth.
 */
const COMPRESSION = 100;

/**
 * Overtones that land on a different pitch class than their fundamental, as [semitones above the
 * fundamental, share of the fundamental's energy to remove]: the 3rd and 6th harmonics (a fifth up)
 * and the 5th (a major third up). Left in, they make F# read as C#m and Bm read as B.
 */
const OVERTONES: [number, number][] = [[19, 0.45], [28, 0.25], [31, 0.2]];

/**
 * Folds a linear FFT magnitude spectrum into 12 pitch-class energies, normalised so the
 * strongest is 1. Only local spectral peaks above `floor` count, and the overtones of lower notes
 * are subtracted first. `tuning` is the recording's offset from A440 in semitones.
 */
export function chromaFromMagnitudes(
  mag: ArrayLike<number>, sampleRate: number, fftSize: number, floor = 0, tuning = 0, loHz = 70, hiHz = 1800,
): number[] {
  const binHz = sampleRate / fftSize;
  const lo = Math.max(1, Math.ceil(loHz / binHz));
  const hi = Math.min(mag.length - 1, Math.floor(hiHz / binHz));
  const baseMidi = Math.floor(69 + 12 * Math.log2(loHz / 440));
  const pitches = new Float64Array(Math.ceil(69 + 12 * Math.log2(hiHz / 440)) - baseMidi + 2);

  for (let bin = lo; bin < hi; bin++) {
    const v = mag[bin];
    if (v <= floor || v < mag[bin - 1] || v < mag[bin + 1]) continue;
    const midi = 69 + 12 * Math.log2((bin * binHz) / 440) - tuning;
    const nearest = Math.round(midi);
    if (Math.abs(midi - nearest) > 0.35) continue;
    pitches[nearest - baseMidi] += v;
  }

  for (let p = 0; p < pitches.length; p++) {
    if (!pitches[p]) continue;
    for (const [interval, share] of OVERTONES) {
      const q = p + interval;
      if (q < pitches.length) pitches[q] = Math.max(0, pitches[q] - share * pitches[p]);
    }
  }

  const loudest = Math.max(...pitches);
  const chroma = new Array<number>(12).fill(0);
  if (loudest > 0) pitches.forEach((v, p) => (chroma[mod12(p + baseMidi)] += Math.log1p((COMPRESSION * v) / loudest)));
  const max = Math.max(...chroma);
  return max > 0 ? chroma.map((c) => c / max) : chroma;
}

/** Spectral peaks quieter than this share of the loudest peak are ignored as noise. */
export const PEAK_FLOOR = 0.02;

/** Linear magnitudes from a dB spectrum (AnalyserNode.getFloatFrequencyData), with the loudest value. */
export function magnitudesFromDb(db: Float32Array): { mag: Float32Array; max: number } {
  const mag = new Float32Array(db.length);
  let max = 0;
  for (let i = 0; i < db.length; i++) {
    mag[i] = db[i] < -85 ? 0 : 10 ** (db[i] / 20);
    if (mag[i] > max) max = mag[i];
  }
  return { mag, max };
}

/** Same as chromaFromMagnitudes, for dB spectra from AnalyserNode.getFloatFrequencyData. */
export function chromaFromSpectrum(db: Float32Array, sampleRate: number, fftSize: number, loHz = 70, hiHz = 1800): number[] {
  const { mag, max } = magnitudesFromDb(db);
  return chromaFromMagnitudes(mag, sampleRate, fftSize, max * PEAK_FLOOR, 0, loHz, hiHz);
}

/**
 * How far this spectrum's peaks sit from equal-tempered A440 pitches, as a magnitude-weighted
 * vector on the unit circle (one turn = one semitone). Sum these over many frames and pass the
 * total to tuningFromEvidence to estimate a recording's tuning.
 */
export function tuningEvidence(mag: ArrayLike<number>, sampleRate: number, fftSize: number, max: number): [number, number] {
  const binHz = sampleRate / fftSize;
  let x = 0;
  let y = 0;
  for (let k = Math.ceil(70 / binHz); k < Math.min(mag.length - 1, 1800 / binHz); k++) {
    if (mag[k] < max * 0.1 || mag[k] < mag[k - 1] || mag[k] < mag[k + 1]) continue;
    const midi = 69 + 12 * Math.log2((k * binHz) / 440);
    const angle = 2 * Math.PI * (midi - Math.round(midi));
    x += mag[k] * Math.cos(angle);
    y += mag[k] * Math.sin(angle);
  }
  return [x, y];
}

/** Tuning offset from A440 in semitones (−0.5 to 0.5) from summed tuningEvidence. */
export const tuningFromEvidence = (x: number, y: number) => (x === 0 && y === 0 ? 0 : Math.atan2(y, x) / (2 * Math.PI));

export interface ChordMatch {
  chord: Chord;
  score: number;
}

const templates = new Map<string, { template: number[]; norm: number; penalty: number }>();

function templateFor(chord: Chord) {
  const key = chordKey(chord);
  let t = templates.get(key);
  if (!t) {
    const pcs = chordPitchClasses(chord);
    const template = new Array<number>(12).fill(0);
    pcs.forEach((pc, i) => (template[pc] = i === 0 ? 1.2 : 1));
    t = { template, norm: Math.hypot(...template), penalty: pcs.length > 3 ? 0.97 : 1 };
    templates.set(key, t);
  }
  return t;
}

/**
 * Cosine similarity between the chroma vector and each candidate's pitch-class template,
 * plus a bonus when the bass note is the chord root and an optional per-candidate prior.
 */
export function chordScores(chroma: number[], candidates: Chord[] = ALL_CHORDS, bass?: number[], prior?: number[]): number[] {
  const norm = Math.hypot(...chroma);
  if (norm === 0) return candidates.map(() => 0);
  return candidates.map((chord, i) => {
    const { template, norm: tNorm, penalty } = templateFor(chord);
    let dot = 0;
    for (let k = 0; k < 12; k++) dot += chroma[k] * template[k];
    let score = (dot / (norm * tNorm)) * penalty;
    if (bass) score += BASS_WEIGHT * bass[chord.root];
    if (prior) score += prior[i];
    return score;
  });
}

export function matchChords(
  chroma: number[], limit = 3, candidates: Chord[] = ALL_CHORDS, bass?: number[], prior?: number[],
): ChordMatch[] {
  if (Math.hypot(...chroma) === 0) return [];
  const scores = chordScores(chroma, candidates, bass, prior);
  return candidates
    .map((chord, i) => ({ chord, score: scores[i] }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
