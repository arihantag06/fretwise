import { describe, expect, it } from 'vitest';
import { ALL_CHORDS, chordName, chordPitchClasses, mod12, voicingMidi, voicingsFor } from './theory';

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
