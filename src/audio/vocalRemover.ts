import { fft } from './songAnalysis';

const FFT_SIZE = 4096;
const HOP = FFT_SIZE / 4;
/** Per-bin smoothing of the channel statistics across frames; steadier masks mean fewer warbling artifacts. */
const SMOOTHING = 0.6;
/** How sharply removal falls off as a sound moves away from the centre of the stereo image. */
const CENTER_POWER = 10;
/** Centred sounds are turned down by this share rather than cut completely, which sounds less hollow. */
const DEPTH = 0.97;
/** Bass and kick drum sit in the centre too; leave everything below the vocal range alone. */
const LOW_KEEP_HZ = 100;
const LOW_FULL_HZ = 200;
/** Above the sibilance range, centred sound is mostly cymbals. */
const HIGH_FULL_HZ = 10000;
const HIGH_KEEP_HZ = 16000;
/** Side (L−R) energy below this share of mid (L+R) energy means both channels carry the same signal. */
const MONO_RATIO = 1e-3;

/** 'ai' runs the separation model; 'stereo' removes whatever sits in the centre of the mix (fast, no download). */
export type RemovalMethod = 'ai' | 'stereo';

export interface VocalRemovalRequest {
  method: RemovalMethod;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  /** Spectrogram frames per AI model run; fewer use less memory, which phones need. */
  chunkFrames: number;
}

export type VocalRemovalResponse =
  | { type: 'progress'; stage: 'model' | 'separating'; value: number; gpu?: boolean }
  | { type: 'mono' }
  /** `gpu` is set when the AI failed on the graphics card, which may work with smaller chunks. */
  | { type: 'error'; message: string; gpu?: boolean }
  | { type: 'done'; left: Float32Array; right: Float32Array };

export function isEffectivelyMono(left: Float32Array, right: Float32Array) {
  let side = 0;
  let mid = 0;
  for (let i = 0; i < left.length; i++) {
    side += (left[i] - right[i]) ** 2;
    mid += (left[i] + right[i]) ** 2;
  }
  return side <= mid * MONO_RATIO;
}

function bandWeight(hz: number) {
  if (hz <= LOW_KEEP_HZ || hz >= HIGH_KEEP_HZ) return 0;
  if (hz < LOW_FULL_HZ) return (hz - LOW_KEEP_HZ) / (LOW_FULL_HZ - LOW_KEEP_HZ);
  if (hz > HIGH_FULL_HZ) return (HIGH_KEEP_HZ - hz) / (HIGH_KEEP_HZ - HIGH_FULL_HZ);
  return 1;
}

/**
 * Removes sound that is identical in both channels (the lead vocal in most studio mixes) while
 * keeping anything panned or stereo-wide. Both channels are packed into one complex FFT per frame,
 * and since each bin gets the same real gain in both channels, the mask applies to the packed
 * spectrum directly.
 */
export function removeCenter(
  left: Float32Array, right: Float32Array, sampleRate: number, onProgress?: (p: number) => void,
): { left: Float32Array; right: Float32Array } {
  const n = FFT_SIZE;
  const half = n / 2;
  const length = left.length;
  const outL = new Float32Array(length);
  const outR = new Float32Array(length);
  const window = Float64Array.from({ length: n }, (_, i) => Math.sin((Math.PI * i) / n));
  const band = Float64Array.from({ length: half + 1 }, (_, k) => bandWeight((k * sampleRate) / n));
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const gain = new Float64Array(half + 1);
  const powL = new Float64Array(half + 1);
  const powR = new Float64Array(half + 1);
  const cross = new Float64Array(half + 1);
  /** sin² windows at a quarter-frame hop overlap-add to 2. */
  const norm = 1 / (2 * n);
  const frames = Math.ceil((length + n - HOP) / HOP);

  for (let f = 0; f < frames; f++) {
    const start = -n + HOP + f * HOP;
    for (let i = 0; i < n; i++) {
      const t = start + i;
      const inside = t >= 0 && t < length;
      re[i] = inside ? left[t] * window[i] : 0;
      im[i] = inside ? right[t] * window[i] : 0;
    }
    fft(re, im);

    for (let k = 0; k <= half; k++) {
      const j = (n - k) % n;
      const lr = (re[k] + re[j]) / 2;
      const li = (im[k] - im[j]) / 2;
      const rr = (im[k] + im[j]) / 2;
      const ri = (re[j] - re[k]) / 2;
      powL[k] = SMOOTHING * powL[k] + (1 - SMOOTHING) * (lr * lr + li * li);
      powR[k] = SMOOTHING * powR[k] + (1 - SMOOTHING) * (rr * rr + ri * ri);
      cross[k] = SMOOTHING * cross[k] + (1 - SMOOTHING) * (lr * rr + li * ri);
      const total = powL[k] + powR[k];
      const similarity = total > 1e-12 ? Math.max(0, (2 * cross[k]) / total) : 0;
      gain[k] = 1 - DEPTH * band[k] * similarity ** CENTER_POWER;
    }

    for (let k = 0; k < n; k++) {
      const g = gain[k <= half ? k : n - k];
      re[k] *= g;
      im[k] *= -g;
    }
    fft(re, im);
    for (let i = 0; i < n; i++) {
      const t = start + i;
      if (t < 0 || t >= length) continue;
      outL[t] += re[i] * window[i] * norm;
      outR[t] -= im[i] * window[i] * norm;
    }

    if (onProgress && f % 256 === 0) onProgress(f / frames);
  }
  return { left: outL, right: outR };
}
