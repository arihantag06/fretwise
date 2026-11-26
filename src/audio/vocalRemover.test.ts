import { describe, expect, it } from 'vitest';
import { isEffectivelyMono, removeCenter } from './vocalRemover';
import { encodeWav } from './wav';

const RATE = 44100;
const SECONDS = 3;

const tone = (hz: number, amp: number) =>
  Float32Array.from({ length: RATE * SECONDS }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / RATE));
const add = (...parts: Float32Array[]) => parts[0].map((_, i) => parts.reduce((sum, p) => sum + p[i], 0));

/** Amplitude of `hz` in the middle second, away from the edges. */
function level(samples: Float32Array, hz: number) {
  let re = 0;
  let im = 0;
  for (let i = RATE; i < 2 * RATE; i++) {
    re += samples[i] * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += samples[i] * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return (2 * Math.hypot(re, im)) / RATE;
}
const db = (ratio: number) => 20 * Math.log10(ratio);

describe('removeCenter', () => {
  const vocal = add(tone(440, 0.2), tone(880, 0.1), tone(1320, 0.05));
  const bass = tone(55, 0.3);
  const guitarL = tone(330, 0.15);
  const guitarR = tone(554, 0.15);
  const left = add(vocal, bass, guitarL);
  const right = add(vocal, bass, guitarR);
  const out = removeCenter(left, right, RATE);

  it('removes sound that is the same in both channels', () => {
    for (const hz of [440, 880, 1320]) {
      expect(db(level(out.left, hz) / level(left, hz))).toBeLessThan(-20);
      expect(db(level(out.right, hz) / level(right, hz))).toBeLessThan(-20);
    }
  });

  it('keeps panned instruments and the bass', () => {
    expect(Math.abs(db(level(out.left, 330) / level(left, 330)))).toBeLessThan(1);
    expect(Math.abs(db(level(out.right, 554) / level(right, 554)))).toBeLessThan(1);
    expect(Math.abs(db(level(out.left, 55) / level(left, 55)))).toBeLessThan(1);
  });

  it('passes a mix with nothing in the centre through unchanged', () => {
    const passthrough = removeCenter(guitarL, guitarR, RATE);
    let error = 0;
    for (let i = 0; i < guitarL.length; i++) error = Math.max(error, Math.abs(passthrough.left[i] - guitarL[i]));
    expect(db(error / 0.15)).toBeLessThan(-30);
  });
});

describe('isEffectivelyMono', () => {
  it('spots identical channels', () => {
    const signal = add(tone(220, 0.3), tone(55, 0.3));
    expect(isEffectivelyMono(signal, signal)).toBe(true);
    expect(isEffectivelyMono(signal, add(signal, tone(330, 0.15)))).toBe(false);
  });
});

describe('encodeWav', () => {
  it('writes a stereo 16-bit header and interleaved samples', async () => {
    const blob = encodeWav([new Float32Array([0, 1]), new Float32Array([-1, 0.5])], RATE);
    const view = new DataView(await blob.arrayBuffer());
    expect(blob.size).toBe(44 + 8);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(RATE);
    expect([view.getInt16(44, true), view.getInt16(46, true), view.getInt16(48, true), view.getInt16(50, true)])
      .toEqual([0, -32768, 32767, 16383]);
  });
});
