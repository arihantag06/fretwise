import { describe, expect, it } from 'vitest';
import { ALL_CHORDS, chordFromName, chordName, chordPitchClasses, mod12, voicingMidi, voicingsFor } from './theory';

describe('chordFromName', () => {
  const read = (name: string) => {
    const r = chordFromName(name);
    return r && `${chordName(r.chord)}${r.bass !== undefined ? `/${r.bass}` : ''}`;
  };

  it('reads the chords this app can voice', () => {
    expect(['Am', 'E7', 'F#', 'Bbmaj7', 'C#m7', 'Dsus4', 'Asus2', 'Bdim', 'Caug'].map(read))
      .toEqual(['Am', 'E7', 'F#', 'A#maj7', 'C#m7', 'Dsus4', 'Asus2', 'Bdim', 'Caug']);
  });

  it('falls back to the closest voiced chord for extensions', () => {
    expect(['Cadd9', 'Em9', 'G6', 'Am6', 'Dmaj9', 'E7sus4', 'Bm7b5', 'A5', 'CM7'].map(read))
      .toEqual(['C', 'Em7', 'G', 'Am', 'Dmaj7', 'Esus4', 'Bdim', 'A', 'Cmaj7']);
  });

  it('keeps the bass note of slash chords', () => {
    expect(read('D/F#')).toBe('D/6');
    expect(read('Am/G')).toBe('Am/7');
  });

  it('rejects anything that is not a chord', () => {
    expect(chordFromName('x2')).toBeNull();
    expect(chordFromName('Hello')).toBeNull();
  });
});

describe('voicingsFor', () => {
  it.each(ALL_CHORDS.map((c) => [chordName(c), c] as const))('%s has a playable voicing of only chord tones', (_, chord) => {
    const voicings = voicingsFor(chord);
    expect(voicings.length).toBeGreaterThan(0);
    const allowed = new Set(chordPitchClasses(chord));
    for (const v of voicings) {
      expect(v).toHaveLength(6);
      const pcs = voicingMidi(v).map(mod12);
      expect(pcs.every((pc) => allowed.has(pc))).toBe(true);
      expect(pcs[0]).toBe(chord.root);
      expect(Math.max(...v)).toBeLessThanOrEqual(15);
    }
  });
});
