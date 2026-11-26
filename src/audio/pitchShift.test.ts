import { describe, expect, it } from 'vitest';
import { PitchShifter, semitoneRatio } from './pitchShift';

const RATE = 44100;
const BLOCK = 128;

const tone = (hz: number, seconds: number) =>
  Float32Array.from({ length: RATE * seconds }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE));

/** Feeds the signal through in audio-worklet-sized blocks. */
function shift(input: Float32Array, semitones: number) {
  const shifter = new PitchShifter();
  const output = new Float32Array(input.length);
  for (let i = 0; i < input.length; i += BLOCK) {
    shifter.process(input.subarray(i, i + BLOCK), output.subarray(i, i + BLOCK), semitoneRatio(semitones));
  }
  return output;
}

/** Amplitude of `hz` over the second half of the signal, once the shifter has filled up. */
function level(samples: Float32Array, hz: number) {
  let re = 0;
  let im = 0;
  const from = samples.length / 2;
  for (let i = from; i < samples.length; i++) {
    re += samples[i] * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += samples[i] * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return (2 * Math.hypot(re, im)) / (samples.length - from);
}

describe('PitchShifter', () => {
  const a4 = tone(440, 2);

  it('keeps pitch and level with no shift', () => {
    expect(level(shift(a4, 0), 440)).toBeCloseTo(0.5, 1);
  });

  it('moves a note up by semitones, keeping its level', () => {
    const out = shift(a4, 3);
    const c5 = 440 * semitoneRatio(3);
    expect(level(out, c5)).toBeCloseTo(0.5, 1);
    expect(level(out, 440)).toBeLessThan(0.05);
  });

  it('moves a note down by semitones, keeping its level', () => {
    for (const semitones of [-1, -2, -5]) {
      const out = shift(a4, semitones);
      expect(level(out, 440 * semitoneRatio(semitones))).toBeCloseTo(0.5, 1);
      expect(level(out, 440)).toBeLessThan(0.05);
    }
  });

  it('keeps chords balanced', () => {
    const chord = tone(262, 2).map((v, i) => v + 0.5 * Math.sin((2 * Math.PI * 330 * i) / RATE) + 0.5 * Math.sin((2 * Math.PI * 392 * i) / RATE));
    for (const semitones of [2, -2]) {
      const out = shift(chord, semitones);
      for (const hz of [262, 330, 392]) expect(level(out, hz * semitoneRatio(semitones))).toBeCloseTo(0.5, 1);
    }
  });

  it('keeps the length of the audio', () => {
    expect(shift(a4, 4).length).toBe(a4.length);
  });
});
