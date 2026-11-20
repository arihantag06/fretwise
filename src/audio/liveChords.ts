import { BASS_RANGE, PEAK_FLOOR, chromaFromMagnitudes, tuningEvidence, tuningFromEvidence } from './chroma';
import { type ChordSegment, cleanSegments, decodeSegments, diatonicPrior, summarize } from './songAnalysis';
import type { Chord } from '../music/theory';

/** Seconds of detected chords before the key is trusted enough to bias chord choices. */
const KEY_PRIOR_AFTER_SECONDS = 20;
/** A clock jump forward larger than this, or any jump back, is a seek and starts a new stretch. */
const MAX_GAP_SECONDS = 1;
const SILENT_RMS = 0.004;
const DEFAULT_FRAME_SECONDS = 0.1;

/** Keeps `base` outside [start, end] and `inside` within it. */
function splice(base: ChordSegment[], inside: ChordSegment[], start: number, end: number): ChordSegment[] {
  const before = base.filter((s) => s.start < start).map((s) => ({ ...s, end: Math.min(s.end, start) }));
  const after = base.filter((s) => s.end > end).map((s) => ({ ...s, start: Math.max(s.start, end) }));
  return cleanSegments([...before, ...inside, ...after]);
}

const chordSeconds = (segments: ChordSegment[]) => segments.reduce((sum, s) => sum + (s.chord ? s.end - s.start : 0), 0);

/**
 * Turns a stream of live spectra into chord segments. The frames of the current stretch of listening
 * are re-decoded as a whole, exactly like an uploaded file, so a chord can still be corrected after it
 * first appears. Segments from earlier stretches (or a saved analysis) are kept outside it.
 */
export class LiveChordTracker {
  private chroma: number[][] = [];
  private bass: number[][] = [];
  private energy: number[] = [];
  private times: number[] = [];
  private tuningX = 0;
  private tuningY = 0;

  constructor(public candidates: Chord[], private base: ChordSegment[] = []) {}

  /** Adds one analyser frame at `time` seconds: a linear magnitude spectrum, its loudest bin and the signal's RMS level. */
  push(time: number, mag: Float32Array, max: number, rms: number, sampleRate: number, fftSize: number) {
    const last = this.times[this.times.length - 1];
    if (last !== undefined && (time < last - 0.5 || time - last > MAX_GAP_SECONDS)) {
      this.base = this.segments();
      this.chroma = [];
      this.bass = [];
      this.energy = [];
      this.times = [];
    } else if (last !== undefined && time <= last) {
      return;
    }

    const silent = rms < SILENT_RMS;
    if (!silent) {
      const [x, y] = tuningEvidence(mag, sampleRate, fftSize, max);
      this.tuningX += x;
      this.tuningY += y;
    }
    const tuning = tuningFromEvidence(this.tuningX, this.tuningY);
    const floor = max * PEAK_FLOOR;
    this.chroma.push(silent ? new Array(12).fill(0) : chromaFromMagnitudes(mag, sampleRate, fftSize, floor, tuning));
    this.bass.push(silent ? new Array(12).fill(0) : chromaFromMagnitudes(mag, sampleRate, fftSize, floor, tuning, BASS_RANGE[0], BASS_RANGE[1]));
    this.energy.push(rms);
    this.times.push(time);
  }

  /** All chord segments so far, re-decoding the current stretch. */
  segments(): ChordSegment[] {
    const { times } = this;
    if (!times.length) return this.base;
    const start = times[0];
    const end = times[times.length - 1] + (times.length > 1 ? times[times.length - 1] - times[times.length - 2] : DEFAULT_FRAME_SECONDS);
    const input = { chroma: this.chroma, bass: this.bass, energy: this.energy, times, end };

    // As for files: a first pass finds the key, then a second prefers chords that belong to it.
    const draft = splice(this.base, decodeSegments(input, this.candidates), start, end);
    if (chordSeconds(draft) < KEY_PRIOR_AFTER_SECONDS) return draft;
    const prior = diatonicPrior(summarize(draft).key, this.candidates);
    return splice(this.base, decodeSegments(input, this.candidates, prior), start, end);
  }
}
