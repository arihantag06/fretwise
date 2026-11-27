/**
 * Settings of UVR-MDX-NET-Inst_HQ_3, from Ultimate Vocal Remover's model data. The model maps a
 * stereo spectrogram chunk to the spectrogram of the instrumental.
 */
export const MDX = {
  url: 'https://huggingface.co/seanghay/uvr_models/resolve/main/UVR-MDX-NET-Inst_HQ_3.onnx',
  bytes: 66_759_214,
  /**
   * The same weights in half precision (inputs and outputs stay float32), for GPUs that support it:
   * about 30% faster on an M2, with output within 2.5% of the full-precision model.
   */
  fp16Url: '/models/UVR-MDX-NET-Inst_HQ_3.fp16.onnx',
  fp16Bytes: 33_398_584,
  sampleRate: 44100,
  nFft: 6144,
  hop: 1024,
  dimF: 3072,
  dimT: 256,
  compensate: 1.022,
};

/**
 * In-place FFT for lengths of 2^m or 3·2^m: one radix-3 step over three power-of-two FFTs. The
 * tables and scratch buffers are built once per length, since the model needs thousands per chunk.
 */
class MixedFft {
  private readonly m: number;
  private readonly rev: Uint32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  /** e^(-2πik/n) and e^(-4πik/n) for the radix-3 step. */
  private readonly w1: Float64Array;
  private readonly w2: Float64Array;
  private readonly pr: Float64Array;
  private readonly pi: Float64Array;

  constructor(private readonly n: number) {
    const m = (this.m = (n & (n - 1)) === 0 ? n : n / 3);
    this.rev = new Uint32Array(m);
    for (let i = 1, j = 0; i < m; i++) {
      let bit = m >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      this.rev[i] = j;
    }
    this.cos = Float64Array.from({ length: m / 2 }, (_, k) => Math.cos((-2 * Math.PI * k) / m));
    this.sin = Float64Array.from({ length: m / 2 }, (_, k) => Math.sin((-2 * Math.PI * k) / m));
    this.w1 = new Float64Array(2 * m);
    this.w2 = new Float64Array(2 * m);
    for (let k = 0; k < m; k++) {
      this.w1[2 * k] = Math.cos((-2 * Math.PI * k) / n);
      this.w1[2 * k + 1] = Math.sin((-2 * Math.PI * k) / n);
      this.w2[2 * k] = Math.cos((-4 * Math.PI * k) / n);
      this.w2[2 * k + 1] = Math.sin((-4 * Math.PI * k) / n);
    }
    this.pr = new Float64Array(n);
    this.pi = new Float64Array(n);
  }

  /** Radix-2 FFT of re/im[offset .. offset+m), reading the input with the given stride. */
  private radix2(re: Float64Array, im: Float64Array, from: number, stride: number, outRe: Float64Array, outIm: Float64Array, offset: number) {
    const { m, rev, cos, sin } = this;
    for (let i = 0; i < m; i++) {
      const src = from + rev[i] * stride;
      outRe[offset + i] = re[src];
      outIm[offset + i] = im[src];
    }
    for (let len = 2, step = m >> 1; len <= m; len <<= 1, step >>= 1) {
      const half = len >> 1;
      for (let i = offset; i < offset + m; i += len) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const a = i + k;
          const b = a + half;
          const c = cos[t];
          const s = sin[t];
          const tr = outRe[b] * c - outIm[b] * s;
          const ti = outRe[b] * s + outIm[b] * c;
          outRe[b] = outRe[a] - tr;
          outIm[b] = outIm[a] - ti;
          outRe[a] += tr;
          outIm[a] += ti;
        }
      }
    }
  }

  transform(re: Float64Array, im: Float64Array) {
    const { n, m, pr, pi, w1, w2 } = this;
    if (m === n) {
      this.radix2(re, im, 0, 1, pr, pi, 0);
      re.set(pr);
      im.set(pi);
      return;
    }
    for (let r = 0; r < 3; r++) this.radix2(re, im, r, 3, pr, pi, r * m);
    // X[k + j·m] = A + ω^j·B + ω^2j·C, with B and C twiddled and ω = e^(-2πi/3).
    const h = Math.sqrt(3) / 2;
    for (let k = 0; k < m; k++) {
      const ar = pr[k];
      const ai = pi[k];
      const br = pr[m + k] * w1[2 * k] - pi[m + k] * w1[2 * k + 1];
      const bi = pr[m + k] * w1[2 * k + 1] + pi[m + k] * w1[2 * k];
      const cr = pr[2 * m + k] * w2[2 * k] - pi[2 * m + k] * w2[2 * k + 1];
      const ci = pr[2 * m + k] * w2[2 * k + 1] + pi[2 * m + k] * w2[2 * k];
      const sr = br + cr;
      const si = bi + ci;
      const dr = (bi - ci) * h;
      const di = (cr - br) * h;
      re[k] = ar + sr;
      im[k] = ai + si;
      re[k + m] = ar - sr / 2 + dr;
      im[k + m] = ai - si / 2 + di;
      re[k + 2 * m] = ar - sr / 2 - dr;
      im[k + 2 * m] = ai - si / 2 - di;
    }
  }
}

const ffts = new Map<number, MixedFft>();
const windows = new Map<number, Float64Array>();
const fftOf = (n: number) => ffts.get(n) ?? ffts.set(n, new MixedFft(n)).get(n)!;
/** Periodic Hann window. */
const hann = (n: number) => windows.get(n)
  ?? windows.set(n, Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n))).get(n)!;

export function fftMixed(re: Float64Array, im: Float64Array) {
  fftOf(re.length).transform(re, im);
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
export function chunkSpectrogram(
  left: Float32Array,
  right: Float32Array,
  { nFft, hop, dimF, dimT }: MdxConfig,
  out = new Float32Array(4 * dimF * dimT),
) {
  const length = left.length;
  const half = nFft / 2;
  const window = hann(nFft);
  const fft = fftOf(nFft);
  const reflect = (j: number) => (j < 0 ? -j : j >= length ? 2 * (length - 1) - j : j);
  const plane = dimF * dimT;
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  for (let t = 0; t < dimT; t++) {
    const from = t * hop - half;
    if (from >= 0 && from + nFft <= length) {
      for (let i = 0; i < nFft; i++) {
        re[i] = left[from + i] * window[i];
        im[i] = right[from + i] * window[i];
      }
    } else {
      for (let i = 0; i < nFft; i++) {
        const j = reflect(from + i);
        re[i] = left[j] * window[i];
        im[i] = right[j] * window[i];
      }
    }
    fft.transform(re, im);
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
  const window = hann(nFft);
  const fft = fftOf(nFft);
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
    fft.transform(re, im);
    const end = Math.min(nFft, padded - t * hop);
    for (let i = 0, j = t * hop; i < end; i++, j++) {
      const w = window[i];
      sumL[j] += (re[i] / nFft) * w;
      sumR[j] -= (im[i] / nFft) * w;
      norm[j] += w * w;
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
  const { nFft, hop, dimF, dimT, compensate } = config;
  const trim = nFft / 2;
  const chunk = hop * (dimT - 1);
  const step = chunk - 2 * trim;
  const length = left.length;
  const chunks = Math.ceil(length / step);
  // Chunks are copied out one at a time, with silence past either end, rather than padding the whole song.
  const mixL = new Float32Array(chunk);
  const mixR = new Float32Array(chunk);
  // Two inputs, since the next one is filled while the model reads the current one.
  const specs = [new Float32Array(4 * dimF * dimT), new Float32Array(4 * dimF * dimT)];
  const prepare = (c: number) => {
    const from = c * step - trim;
    for (let i = 0; i < chunk; i++) {
      const j = from + i;
      const inside = j >= 0 && j < length;
      mixL[i] = inside ? left[j] : 0;
      mixR[i] = inside ? right[j] : 0;
    }
    return chunkSpectrogram(mixL, mixR, config, specs[c % 2]);
  };

  // The CPU work (spectrograms) overlaps the model: the next chunk is prepared and the previous one
  // turned back into audio while the model runs. A chunk starts `trim` samples before its output, so
  // it must be prepared before the previous chunk's output overwrites those samples.
  let pending = run(prepare(0));
  let next = chunks > 1 ? prepare(1) : null;
  for (let c = 0; c < chunks; c++) {
    const result = await pending;
    if (next) pending = run(next);
    // Let the model start on the GPU before the CPU gets busy.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const [l, r] = chunkWaveform(result, chunk, config);
    next = c + 2 < chunks ? prepare(c + 2) : null;
    const start = c * step;
    for (let i = 0; i < step && start + i < length; i++) {
      left[start + i] = l[trim + i] * compensate;
      right[start + i] = r[trim + i] * compensate;
    }
    onProgress?.((c + 1) / chunks);
  }
  return { left, right };
}
