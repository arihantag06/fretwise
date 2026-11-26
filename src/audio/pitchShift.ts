import { fft } from './songAnalysis';

/**
 * Streaming phase-vocoder pitch shifter (after Bernsee's smbPitchShift): each frame's bins are
 * moved to `ratio` times their measured frequency, so the key changes while the tempo stays put.
 * Output lags input by `latency` samples.
 */
export class PitchShifter {
  readonly latency: number;
  private readonly step: number;
  private readonly window: Float64Array;
  private readonly inFifo: Float64Array;
  private readonly outFifo: Float64Array;
  private readonly accum: Float64Array;
  private readonly lastPhase: Float64Array;
  private readonly sumPhase: Float64Array;
  private readonly anaMag: Float64Array;
  private readonly anaFreq: Float64Array;
  private readonly anaPhase: Float64Array;
  private readonly synMag: Float64Array;
  private readonly synPhase: Float64Array;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private rover: number;

  constructor(private readonly size = 4096, private readonly oversample = 8) {
    this.step = size / oversample;
    this.latency = size - this.step;
    this.rover = this.latency;
    this.window = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
    this.inFifo = new Float64Array(size);
    this.outFifo = new Float64Array(size);
    this.accum = new Float64Array(2 * size);
    const bins = size / 2 + 1;
    this.lastPhase = new Float64Array(bins);
    this.sumPhase = new Float64Array(bins);
    this.anaMag = new Float64Array(bins);
    this.anaFreq = new Float64Array(bins);
    this.anaPhase = new Float64Array(bins);
    this.synMag = new Float64Array(bins);
    this.synPhase = new Float64Array(bins);
    this.re = new Float64Array(size);
    this.im = new Float64Array(size);
  }

  reset() {
    for (const a of [this.inFifo, this.outFifo, this.accum, this.lastPhase, this.sumPhase]) a.fill(0);
    this.rover = this.latency;
  }

  process(input: Float32Array, output: Float32Array, ratio: number) {
    for (let i = 0; i < input.length; i++) {
      this.inFifo[this.rover] = input[i];
      output[i] = this.outFifo[this.rover - this.latency];
      if (++this.rover >= this.size) {
        this.rover = this.latency;
        this.frame(ratio);
      }
    }
  }

  private frame(ratio: number) {
    const { size, step, oversample, window, re, im } = this;
    const half = size / 2;
    const expected = (2 * Math.PI * step) / size;

    for (let k = 0; k < size; k++) {
      re[k] = this.inFifo[k] * window[k];
      im[k] = 0;
    }
    fft(re, im);

    // Analysis: each bin's true frequency, in bins, from its phase advance since the last frame.
    const { anaMag, anaFreq, anaPhase, synMag, synPhase, sumPhase: prevPhase } = this;
    for (let k = 0; k <= half; k++) {
      const phase = Math.atan2(im[k], re[k]);
      let delta = phase - this.lastPhase[k] - k * expected;
      this.lastPhase[k] = phase;
      delta -= 2 * Math.PI * Math.round(delta / (2 * Math.PI));
      anaPhase[k] = phase;
      anaMag[k] = 2 * Math.hypot(re[k], im[k]);
      anaFreq[k] = k + (oversample * delta) / (2 * Math.PI);
    }

    // Identity phase locking (Laroche & Dolson): every spectral peak moves to its new frequency
    // together with the bins around it, keeping their phases relative to the peak. Moving bins one
    // by one lets neighbouring bins of the same note drift out of phase and cancel.
    const peaks: number[] = [];
    for (let k = 1; k < half; k++) {
      if (anaMag[k] > anaMag[k - 1] && anaMag[k] >= anaMag[k + 1]) peaks.push(k);
    }
    synMag.fill(0);
    for (let k = 0; k <= half; k++) synPhase[k] = prevPhase[k] + (2 * Math.PI * k) / oversample;
    let lo = 0;
    for (let i = 0; i < peaks.length; i++) {
      const p = peaks[i];
      let hi = half;
      if (i + 1 < peaks.length) {
        hi = p;
        for (let k = p + 1; k < peaks[i + 1]; k++) if (anaMag[k] < anaMag[hi]) hi = k;
      }
      const target = Math.round(p * ratio);
      if (target <= half) {
        const shift = target - p;
        const peakPhase = prevPhase[target] + (2 * Math.PI * anaFreq[p] * ratio) / oversample;
        for (let k = lo; k <= hi; k++) {
          const j = k + shift;
          if (j < 0 || j > half) continue;
          synMag[j] += anaMag[k];
          synPhase[j] = peakPhase + anaPhase[k] - anaPhase[p];
        }
      }
      lo = hi + 1;
    }

    for (let k = 0; k <= half; k++) {
      prevPhase[k] = synPhase[k] % (2 * Math.PI);
      re[k] = synMag[k] * Math.cos(synPhase[k]);
      im[k] = synMag[k] * Math.sin(synPhase[k]);
    }
    for (let k = half + 1; k < size; k++) {
      re[k] = 0;
      im[k] = 0;
    }
    // Inverse FFT of the positive half via conjugation; the real part is the frame.
    for (let k = 0; k < size; k++) im[k] = -im[k];
    fft(re, im);

    const gain = 2 / (half * oversample * 1.5);
    for (let k = 0; k < size; k++) this.accum[k] += window[k] * re[k] * gain;
    this.outFifo.set(this.accum.subarray(0, step));
    this.accum.copyWithin(0, step, step + size);
    this.accum.fill(0, size, size + step);
    this.inFifo.copyWithin(0, step);
  }
}

export const semitoneRatio = (semitones: number) => 2 ** (semitones / 12);

export const PITCH_SHIFT_PROCESSOR = 'fretwise-pitch-shift';

/** About 93 ms of audio per frame: enough resolution for bass notes without smearing drums too much. */
export const shifterSize = (sampleRate: number) => (sampleRate > 50000 ? 8192 : 4096);
export const shifterLatency = (sampleRate: number) => shifterSize(sampleRate) * (7 / 8);
