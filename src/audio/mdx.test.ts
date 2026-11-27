import { describe, expect, it } from 'vitest';
import { MDX, chunkSpectrogram, chunkWaveform, fftMixed, separateInstrumental } from './mdx';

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

describe('separateInstrumental', () => {
  /** The same chunking, reading from zero-padded copies of the whole song instead of in place. */
  async function reference(left: Float32Array, right: Float32Array, run: (s: Float32Array) => Float32Array, config: typeof MDX) {
    const trim = config.nFft / 2;
    const chunk = config.hop * (config.dimT - 1);
    const step = chunk - 2 * trim;
    const chunks = Math.ceil(left.length / step);
    const pad = (src: Float32Array) => {
      const out = new Float32Array(trim + chunks * step + trim + chunk);
      out.set(src, trim);
      return out;
    };
    const [mixL, mixR] = [pad(left), pad(right)];
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(left.length);
    for (let c = 0; c < chunks; c++) {
      const start = c * step;
      const spec = chunkSpectrogram(mixL.subarray(start, start + chunk), mixR.subarray(start, start + chunk), config);
      const [l, r] = chunkWaveform(run(spec), chunk, config);
      for (let i = 0; i < step && start + i < left.length; i++) {
        outL[start + i] = l[trim + i] * config.compensate;
        outR[start + i] = r[trim + i] * config.compensate;
      }
    }
    return { left: outL, right: outR };
  }

  it('writes the same result over its input as reading from untouched copies', async () => {
    // Halving the level and cutting the upper bins spreads each sample over its neighbours, so a
    // chunk that read samples the previous chunk had already overwritten would differ at its start.
    const config = { ...MDX, dimT: 16, compensate: 1.022 };
    const plane = config.dimF * config.dimT;
    const model = (spec: Float32Array) => spec.map((v, k) => ((k % plane) < plane / 8 ? v / 2 : 0));
    const length = 5 * config.hop * config.dimT + 777;
    const left = Float32Array.from({ length }, (_, i) => 0.5 * Math.sin(i * 0.031) + 0.2 * Math.sin(i * 0.9));
    const right = Float32Array.from({ length }, (_, i) => 0.4 * Math.cos(i * 0.017) - 0.1 * Math.sin(i * 0.5));
    const expected = await reference(left, right, model, config);
    const out = await separateInstrumental(left, right, async (spec) => model(spec), config);
    expect(out.left).toBe(left);
    let error = 0;
    for (let i = 0; i < length; i++) error = Math.max(error, Math.abs(out.left[i] - expected.left[i]), Math.abs(out.right[i] - expected.right[i]));
    expect(error).toBeLessThan(1e-5);
  });
});
