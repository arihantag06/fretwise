import { describe, expect, it } from 'vitest';
import { MDX, chunkSpectrogram, chunkWaveform, fftMixed } from './mdx';

describe('fftMixed', () => {
  it('matches a direct DFT for lengths of 3·2^m', () => {
    const n = 48;
    const x = Array.from({ length: n }, (_, i) => Math.sin(i * 0.7) + 0.3 * Math.cos(i * 2.1));
    const re = Float64Array.from(x);
    const im = new Float64Array(n);
    fftMixed(re, im);
    for (let k = 0; k < n; k++) {
      let dr = 0;
      let di = 0;
      x.forEach((v, t) => { dr += v * Math.cos((-2 * Math.PI * k * t) / n); di += v * Math.sin((-2 * Math.PI * k * t) / n); });
      expect(re[k]).toBeCloseTo(dr, 9);
      expect(im[k]).toBeCloseTo(di, 9);
    }
  });
});

describe('chunk spectrogram', () => {
  it('turns back into the same audio', () => {
    const length = MDX.hop * (MDX.dimT - 1);
    const left = Float32Array.from({ length }, (_, i) => 0.5 * Math.sin(i * 0.031) + 0.2 * Math.sin(i * 0.9));
    const right = Float32Array.from({ length }, (_, i) => 0.4 * Math.cos(i * 0.017) - 0.1 * Math.sin(i * 0.5));
    const spec = chunkSpectrogram(left, right, MDX);
    expect(spec.length).toBe(4 * MDX.dimF * MDX.dimT);
    const [l, r] = chunkWaveform(spec, length, MDX);
    let error = 0;
    for (let i = 0; i < length; i++) error = Math.max(error, Math.abs(l[i] - left[i]), Math.abs(r[i] - right[i]));
    expect(error).toBeLessThan(1e-4);
  });
});
