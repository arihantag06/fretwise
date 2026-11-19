import { ALL_CHORDS, type Chord, chordKey, chordPitchClasses, mod12 } from '../music/theory';

/** Frequency band used to find the bass note, which usually names the chord root. */
export const BASS_RANGE = [50, 260] as const;
const BASS_WEIGHT = 0.12;

/**
 * Folds a linear FFT magnitude spectrum into 12 pitch-class energies, normalised so the
 * strongest is 1. Only local spectral peaks above `floor` count. `tuning` is the recording's
 * offset from A440 in semitones.
 */
export function chromaFromMagnitudes(
  mag: ArrayLike<number>, sampleRate: number, fftSize: number, floor = 0, tuning = 0, loHz = 70, hiHz = 1800,
): number[] {
  const chroma = new Array<number>(12).fill(0);
  const binHz = sampleRate / fftSize;
  const lo = Math.max(1, Math.ceil(loHz / binHz));
  const hi = Math.min(mag.length - 1, Math.floor(hiHz / binHz));

  for (let bin = lo; bin < hi; bin++) {
    const v = mag[bin];
    if (v <= floor || v < mag[bin - 1] || v < mag[bin + 1]) continue;
    const midi = 69 + 12 * Math.log2((bin * binHz) / 440) - tuning;
    const nearest = Math.round(midi);
    if (Math.abs(midi - nearest) > 0.35) continue;
    chroma[mod12(nearest)] += v;
  }

  const max = Math.max(...chroma);
  return max > 0 ? chroma.map((c) => c / max) : chroma;
}

/** Same as chromaFromMagnitudes, for dB spectra from AnalyserNode.getFloatFrequencyData. */
export function chromaFromSpectrum(db: Float32Array, sampleRate: number, fftSize: number, loHz = 70, hiHz = 1800): number[] {
  const mag = new Float32Array(db.length);
  for (let i = 0; i < db.length; i++) mag[i] = db[i] < -85 ? 0 : 10 ** (db[i] / 20);
  return chromaFromMagnitudes(mag, sampleRate, fftSize, 0, 0, loHz, hiHz);
}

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
