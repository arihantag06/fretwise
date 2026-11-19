import { describe, expect, it } from 'vitest';
import { chromaFromSpectrum, matchChords } from './chroma';
import { chordName, midiToFreq, voicingMidi, voicingsFor, ALL_CHORDS } from '../music/theory';

const SR = 48000;
const FFT = 16384;

/** Synthetic dB spectrum with peaks at each note's first three harmonics. */
function spectrumFor(midiNotes: number[]) {
  const db = new Float32Array(FFT / 2).fill(-120);
  const binHz = SR / FFT;
  for (const m of midiNotes) {
    [0, -8, -14].forEach((level, h) => {
      const bin = Math.round((midiToFreq(m) * (h + 1)) / binHz);
      if (bin < db.length) db[bin] = Math.max(db[bin], -20 + level);
    });
  }
  return db;
}

const find = (name: string) => ALL_CHORDS.find((c) => chordName(c) === name)!;

describe('chord matching', () => {
  it.each(['C', 'G', 'D', 'A', 'E', 'Am', 'Em', 'Dm', 'F', 'Bm'])('recognises a strummed %s', (name) => {
    const notes = voicingMidi(voicingsFor(find(name))[0]);
    const chroma = chromaFromSpectrum(spectrumFor(notes), SR, FFT);
    expect(chordName(matchChords(chroma, 1)[0].chord)).toBe(name);
  });

  it('returns nothing for a silent spectrum', () => {
    expect(matchChords(chromaFromSpectrum(new Float32Array(FFT / 2).fill(-120), SR, FFT))).toEqual([]);
  });
});
