import { describe, expect, it } from 'vitest';
import { centsOff, detectPitch } from './pitch';

const SR = 48000;

/** A plucked-string-like tone: fundamental plus decaying harmonics. */
function tone(freq: number, length = 4096, harmonics = [1, 0.6, 0.4, 0.25]) {
  const buf = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    buf[i] = harmonics.reduce((s, a, h) => s + a * Math.sin((2 * Math.PI * freq * (h + 1) * i) / SR), 0) * 0.3;
  }
  return buf;
}

describe('detectPitch', () => {
  it.each([82.41, 110, 146.83, 196, 246.94, 329.63, 440])('finds %f Hz within 3 cents', (freq) => {
    const result = detectPitch(tone(freq), SR);
    expect(result).not.toBeNull();
    expect(Math.abs(centsOff(result!.freq, freq))).toBeLessThan(3);
  });

  it('does not jump an octave when the second harmonic is strong', () => {
    const result = detectPitch(tone(110, 4096, [0.5, 1, 0.3]), SR);
    expect(Math.abs(centsOff(result!.freq, 110))).toBeLessThan(3);
  });

  it('returns null for silence', () => {
    expect(detectPitch(new Float32Array(4096), SR)).toBeNull();
  });
});
