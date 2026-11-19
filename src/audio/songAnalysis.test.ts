import { describe, expect, it } from 'vitest';
import { ANALYSIS_RATE, analyzeSamples, cleanSegments, diatonicPrior, estimateKey, mainProgression } from './songAnalysis';
import { ALL_CHORDS, chordFromKey, chordName, keySpelling, midiToFreq, voicingMidi, voicingsFor } from '../music/theory';

const find = (name: string) => ALL_CHORDS.find((c) => chordName(c) === name)!;

/** Renders chords as strummed tones (re-attacked every half second) with a few harmonics. */
function render(parts: { chord: string; seconds: number }[], detuneCents = 0) {
  const total = parts.reduce((s, p) => s + p.seconds, 0);
  const out = new Float32Array(Math.round(total * ANALYSIS_RATE));
  let offset = 0;
  for (const part of parts) {
    const freqs = voicingMidi(voicingsFor(find(part.chord))[0]).map((m) => midiToFreq(m) * 2 ** (detuneCents / 1200));
    const n = Math.round(part.seconds * ANALYSIS_RATE);
    for (let i = 0; i < n; i++) {
      const t = i / ANALYSIS_RATE;
      const env = Math.exp(-3 * (t % 0.5));
      let v = 0;
      for (const f of freqs) for (let h = 1; h <= 3; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
      out[offset + i] = (v * env * 0.05);
    }
    offset += n;
  }
  return out;
}

const names = (keys: (string | null)[]) => keys.map((k) => (k ? chordName(chordFromKey(k)) : 'N.C.'));

describe('analyzeSamples', () => {
  const parts = [
    { chord: 'G', seconds: 4 }, { chord: 'D', seconds: 3 }, { chord: 'Em', seconds: 3 }, { chord: 'C', seconds: 4 },
  ];

  it('recovers the chord sequence and change times', () => {
    const result = analyzeSamples(render(parts), ANALYSIS_RATE, 'basic');
    expect(names(result.segments.map((s) => s.chord))).toEqual(['G', 'D', 'Em', 'C']);
    const expectedStarts = [0, 4, 7, 10];
    result.segments.forEach((s, i) => expect(Math.abs(s.start - expectedStarts[i])).toBeLessThan(0.5));
  });

  it('handles a recording tuned 30 cents flat', () => {
    const result = analyzeSamples(render(parts, -30), ANALYSIS_RATE, 'basic');
    expect(names(result.segments.map((s) => s.chord))).toEqual(['G', 'D', 'Em', 'C']);
  });

  it('estimates the key from the harmony', () => {
    const result = analyzeSamples(render(parts), ANALYSIS_RATE, 'basic');
    expect(result.key).toEqual({ root: 7, mode: 'major' });
  });

  it('spells a minor-key loop with flats', () => {
    const loop = ['Fm', 'G#', 'Cm', 'Gm'].map((chord) => ({ chord, seconds: 3 }));
    const result = analyzeSamples(render([...loop, ...loop]), ANALYSIS_RATE, 'basic');
    const spelling = keySpelling(result.key.root, result.key.mode);
    const spelled = result.segments.map((s) => chordName(chordFromKey(s.chord!), spelling));
    expect(spelled).toEqual(['Fm', 'Ab', 'Cm', 'Gm', 'Fm', 'Ab', 'Cm', 'Gm']);
    expect(result.progression.map((k) => chordName(chordFromKey(k), spelling))).toEqual(['Fm', 'Ab', 'Cm', 'Gm']);
  });
});

describe('diatonicPrior', () => {
  it('favours chords in C minor and penalises ones outside it', () => {
    const candidates = ['Cm', 'G#', 'A#', 'Gm', 'G', 'Dm'].map(find);
    const prior = diatonicPrior({ root: 0, mode: 'minor' }, candidates);
    expect(prior.slice(0, 4).every((p) => p === prior[0] && p > 0)).toBe(true);
    expect(prior[4]).toBeGreaterThan(0);
    expect(prior[4]).toBeLessThan(prior[0]);
    expect(prior[5]).toBe(0);
  });
});

describe('cleanSegments', () => {
  it('folds short blips into the longer neighbour and merges repeats', () => {
    const cleaned = cleanSegments([
      { start: 0, end: 3, chord: 'a' }, { start: 3, end: 3.1, chord: 'b' },
      { start: 3.1, end: 5, chord: 'a' }, { start: 5, end: 6, chord: 'c' },
    ]);
    expect(cleaned).toEqual([{ start: 0, end: 5, chord: 'a' }, { start: 5, end: 6, chord: 'c' }]);
  });
});

describe('mainProgression', () => {
  it('finds the repeating four-chord loop', () => {
    const seq = ['x', 'a', 'b', 'c', 'd', 'a', 'b', 'c', 'd', 'a', 'b', 'c', 'd', 'y'];
    const segments = seq.map((chord, i) => ({ start: i, end: i + 1, chord }));
    expect(mainProgression(segments)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('estimateKey', () => {
  it('picks A minor for an A-minor-weighted profile', () => {
    const chroma = new Array(12).fill(0.1);
    [9, 0, 4].forEach((pc) => (chroma[pc] = 1));
    chroma[2] = 0.5;
    chroma[7] = 0.4;
    expect(estimateKey(chroma)).toEqual({ root: 9, mode: 'minor' });
  });
});
