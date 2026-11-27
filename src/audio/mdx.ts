import { fft } from './songAnalysis';

/**
 * Settings of UVR-MDX-NET-Inst_HQ_3, from Ultimate Vocal Remover's model data. The model maps a
 * stereo spectrogram chunk to the spectrogram of the instrumental.
 */
export const MDX = {
  url: 'https://huggingface.co/seanghay/uvr_models/resolve/main/UVR-MDX-NET-Inst_HQ_3.onnx',
  bytes: 66_759_214,
  sampleRate: 44100,
  nFft: 6144,
  hop: 1024,
  dimF: 3072,
  dimT: 256,
  compensate: 1.022,
};

/** In-place FFT for lengths of 2^m or 3·2^m (one radix-3 step over three power-of-two FFTs). */
export function fftMixed(re: Float64Array, im: Float64Array) {
  const n = re.length;
  if ((n & (n - 1)) === 0) return fft(re, im);
  const m = n / 3;
  const parts = [0, 1, 2].map((r) => {
    const pr = new Float64Array(m);
    const pi = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      pr[i] = re[3 * i + r];
      pi[i] = im[3 * i + r];
    }
    fft(pr, pi);
    return [pr, pi];
  });
  for (let k = 0; k < n; k++) {
    let sr = 0;
    let si = 0;
    for (let r = 0; r < 3; r++) {
      const [pr, pi] = parts[r];
      const a = (-2 * Math.PI * r * k) / n;
      const c = Math.cos(a);
      const s = Math.sin(a);
      sr += pr[k % m] * c - pi[k % m] * s;
      si += pr[k % m] * s + pi[k % m] * c;
    }
    re[k] = sr;
    im[k] = si;
  }
}

export interface MdxConfig {
  nFft: number;
  hop: number;
  dimF: number;
  dimT: number;
}

/**
 * STFT matching torch.stft(center=True, reflect padding, periodic Hann) for both channels of one
 * chunk, laid out as the model input [L.re, L.im, R.re, R.im] × dimF × dimT.
 */
export function chunkSpectrogram(left: Float32Array, right: Float32Array, { nFft, hop, dimF, dimT }: MdxConfig) {
  const length = left.length;
  const half = nFft / 2;
  const window = Float64Array.from({ length: nFft }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / nFft));
  const reflect = (j: number) => (j < 0 ? -j : j >= length ? 2 * (length - 1) - j : j);
  const out = new Float32Array(4 * dimF * dimT);
  const plane = dimF * dimT;
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  for (let t = 0; t < dimT; t++) {
    for (let i = 0; i < nFft; i++) {
      const j = reflect(t * hop + i - half);
      re[i] = left[j] * window[i];
      im[i] = right[j] * window[i];
    }
    fftMixed(re, im);
    for (let f = 0; f < dimF; f++) {
      const g = (nFft - f) % nFft;
      const at = f * dimT + t;
      out[at] = (re[f] + re[g]) / 2;
      out[plane + at] = (im[f] - im[g]) / 2;
      out[2 * plane + at] = (im[f] + im[g]) / 2;
      out[3 * plane + at] = (re[g] - re[f]) / 2;
    }
  }
  return out;
}

/** Inverse of chunkSpectrogram (torch.istft, center=True); bins above dimF are taken as silent. */
export function chunkWaveform(spec: Float32Array, length: number, { nFft, hop, dimF, dimT }: MdxConfig) {
  const half = nFft / 2;
  const window = Float64Array.from({ length: nFft }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / nFft));
  const plane = dimF * dimT;
  const padded = length + nFft;
  const sumL = new Float64Array(padded);
  const sumR = new Float64Array(padded);
  const norm = new Float64Array(padded);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  for (let t = 0; t < dimT; t++) {
    re.fill(0);
    im.fill(0);
    // Pack as conj(L + iR) so a forward FFT computes the inverse transform of both channels at once.
    for (let f = 0; f < dimF; f++) {
      const at = f * dimT + t;
      const lr = spec[at];
      const li = spec[plane + at];
      const rr = spec[2 * plane + at];
      const ri = spec[3 * plane + at];
      re[f] = lr - ri;
      im[f] = -(li + rr);
      if (f > 0) {
        re[nFft - f] = lr + ri;
        im[nFft - f] = li - rr;
      }
    }
    fftMixed(re, im);
    for (let i = 0; i < nFft; i++) {
      const j = t * hop + i;
      if (j >= padded) break;
      sumL[j] += (re[i] / nFft) * window[i];
      sumR[j] -= (im[i] / nFft) * window[i];
      norm[j] += window[i] * window[i];
    }
  }
  const outL = new Float32Array(length);
  const outR = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const n = norm[i + half] > 1e-8 ? norm[i + half] : 1;
    outL[i] = sumL[i + half] / n;
    outR[i] = sumR[i + half] / n;
  }
  return [outL, outR] as const;
}

/**
 * Runs the model over the whole song in chunks. Each chunk is padded by nFft/2 on both sides and
 * that margin is dropped afterwards, so the edges of the STFT never reach the output.
 *
 * The instrumental is written over `left` and `right`, which are returned: phones run out of memory
 * holding another full-length copy of the song.
 */
export async function separateInstrumental(
  left: Float32Array,
  right: Float32Array,
  run: (spec: Float32Array) => Promise<Float32Array>,
  config: MdxConfig & { compensate: number },
  onProgress?: (p: number) => void,
) {
  const { nFft, hop, dimT, compensate } = config;
  const trim = nFft / 2;
  const chunk = hop * (dimT - 1);
  const step = chunk - 2 * trim;
  const length = left.length;
  // Chunks are copied out one at a time, with silence past either end, rather than padding the whole song.
  const mixL = new Float32Array(chunk);
  const mixR = new Float32Array(chunk);
  // Each chunk starts `trim` samples before its output, where the previous chunk has already written
  // the instrumental; the original samples there are kept aside.
  const carryL = new Float32Array(trim);
  const carryR = new Float32Array(trim);
  const chunks = Math.ceil(length / step);
  for (let c = 0; c < chunks; c++) {
    const start = c * step;
    for (let i = 0; i < chunk; i++) {
      const j = start - trim + i;
      if (j < 0 || j >= length) {
        mixL[i] = 0;
        mixR[i] = 0;
      } else if (i < trim) {
        mixL[i] = carryL[i];
        mixR[i] = carryR[i];
      } else {
        mixL[i] = left[j];
        mixR[i] = right[j];
      }
    }
    const spec = chunkSpectrogram(mixL, mixR, config);
    const [l, r] = chunkWaveform(await run(spec), chunk, config);
    for (let i = 0; i < trim; i++) {
      const j = start + step - trim + i;
      carryL[i] = j < length ? left[j] : 0;
      carryR[i] = j < length ? right[j] : 0;
    }
    for (let i = 0; i < step && start + i < length; i++) {
      left[start + i] = l[trim + i] * compensate;
      right[start + i] = r[trim + i] * compensate;
    }
    onProgress?.((c + 1) / chunks);
  }
  return { left, right };
}
